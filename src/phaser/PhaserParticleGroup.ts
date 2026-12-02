import type { IParticleGroup, IParticleGroupOptions, IParticleVisualState } from '../core/rendering'
import { PHASER_BLEND_MODES } from './blendModes'
import type { PhaserTextureRef } from './PhaserTextureRef'
import type { PhaserContainer, PhaserContainerLike, PhaserFrameLike, PhaserImage, PhaserSceneLike } from './phaserTypes'

/**
 * One render group per particle layer: a Phaser `Container` with one `Image` per particle.
 *
 * An image enters the container once and never leaves it until the group is destroyed. In Phaser 3.80 and later,
 * up to 4.2.1 at least, `Container.remove` puts the child back on the scene's display list and leaves on it the
 * listener `add` registered, so an image recycled through `remove` and `add` would be drawn loose on the scene and
 * gain a listener each time. Instead, `container.list` starts with one slot per particle, in draw order, and the
 * images kept for reuse come after them, hidden. The group writes `container.list` itself, in place: it is the
 * documented array Phaser draws from.
 *
 * Removals are deferred, as in the PixiJS 8 adapter: `removeParticle` hides the image and clears the particle's
 * `renderHandle` (which holds its image), and the next `syncFrame` drops every removed slot in one pass that keeps
 * the order of the rest. The particles that die are mostly the oldest, at the start of the list, so removing each
 * one at once would shift the whole list on every death. A slot is live while its particle's handle is the image
 * in the same slot. A hidden image is not drawn, so what is drawn is in order at every moment.
 *
 * The blend mode is set on the container, which is the one WebGL uses, and on each image as it is made, which is
 * the one Canvas uses. An image never changes group, so that costs nothing per frame.
 *
 * Created by `PhaserRenderNode.createParticleGroup`, not directly.
 */
export class PhaserParticleGroup implements IParticleGroup {
    /** The container that holds the images, a child of the node's container. */
    protected readonly _container: PhaserContainer
    /** The scene, which makes the images. */
    protected readonly _scene: PhaserSceneLike
    /** Phaser's transparent frame, drawn instead of a frame whose texture was removed. */
    protected readonly _empty: PhaserFrameLike
    /** `container.list` seen as images: one per slot of `_live`, then the reserve. */
    protected readonly _images: PhaserImage[]
    /** The particle of each slot, aligned with `_images`; a removed slot stays until the next `syncFrame`. */
    protected readonly _live: IParticleVisualState[] = []
    /** How many slots of `_live` were removed and not dropped yet. */
    protected _retired: number = 0
    /** Whether an insertion has dropped the removed slots since the last `syncFrame`. */
    protected _droppedSinceSync: boolean = false
    /** Where `_dropRetired` keeps the images of removed slots while it compacts; reused, so it allocates nothing once grown. */
    protected readonly _scratch: PhaserImage[] = []
    /** Phaser's number for the group's blend mode. */
    protected readonly _blendMode: number
    /** Scale and anchor change after a particle is added. */
    protected readonly _vertex: boolean
    /** Rotation changes after a particle is added. */
    protected readonly _rotation: boolean
    /** Alpha and tint change after a particle is added. */
    protected readonly _color: boolean
    /** The texture frame changes after a particle is added. */
    protected readonly _uvs: boolean

    /**
     * Makes the group's container under `parent`.
     *
     * @param scene - The scene the images are made in.
     * @param parent - The container of the node the group belongs to.
     * @param options - The layer's dynamic properties and blend mode (`normal` when omitted).
     * @param empty - Phaser's transparent `__DEFAULT` frame, drawn instead of a frame whose texture was removed.
     */
    constructor(
        scene: PhaserSceneLike,
        parent: PhaserContainerLike,
        options: IParticleGroupOptions,
        empty: PhaserFrameLike,
    ) {
        this._scene = scene
        this._empty = empty
        this._container = scene.make.container({}, false) as PhaserContainer
        this._images = this._container.list as PhaserImage[]
        this._blendMode = PHASER_BLEND_MODES[options.blendMode ?? 'normal'] ?? PHASER_BLEND_MODES.normal
        this._container.blendMode = this._blendMode
        const dynamic = options.dynamicProperties
        this._vertex = dynamic.vertex
        this._rotation = dynamic.rotation
        this._color = dynamic.color
        this._uvs = dynamic.uvs
        parent.add(this._container)
    }

    /** The container that holds the group's images. */
    get container(): PhaserContainerLike {
        return this._container
    }

    /** Number of live particles. */
    get size(): number {
        return this._live.length - this._retired
    }

    /** Whether the group's container is drawn. Hidden, it keeps its particles and `syncFrame` still writes them. */
    get visible(): boolean {
        return this._container.visible
    }
    set visible(value: boolean) {
        this._container.visible = value
    }

    /** Draws `particle` at position `index` of the group, on an image of the reserve when there is one. */
    addParticle(particle: IParticleVisualState, index: number): void {
        const size = this.size
        // Removed slots are hidden, so they can stay before the first live slot or after the last one. In between,
        // `index` counts live slots only. The first such insertion of a frame drops them, which in the engine's
        // order (the deaths of a step before its births) leaves none for the rest. When deaths and births alternate
        // (a full pool evicting one per birth), dropping on each would cost a pass over the whole list per birth, so
        // later ones look up the slot instead, which only reads up to it.
        const between = index > 0 && index < size
        if (between && this._retired > 0 && !this._droppedSinceSync) {
            this._dropRetired()
            this._droppedSinceSync = true
        }
        const images = this._images
        const live = this._live
        const slots = live.length
        // With the reserve empty a new image is made, rather than compacting early: so the group holds at most one
        // image per slot it had between two syncs.
        const image = slots < images.length ? images[slots] : this._makeImage()
        const at = index >= size ? slots : !between ? 0 : this._retired > 0 ? this._slotOf(index) : index
        // Shift the slots from `at` up one place, in place: no `splice`, which would allocate. The image taken was
        // at `images[slots]`, which the shift overwrites.
        live.push(particle)
        for (let slot = slots; slot > at; slot -= 1) {
            images[slot] = images[slot - 1]
            live[slot] = live[slot - 1]
        }
        images[at] = image
        live[at] = particle
        particle.renderHandle = image
        image.visible = true
        this._writeAll(particle, image)
    }

    /** Stops drawing `particle`: its image is hidden now and goes to the reserve on the next `syncFrame`. A particle the group does not hold is ignored. */
    removeParticle(particle: IParticleVisualState): void {
        const image = particle.renderHandle as PhaserImage | null | undefined
        if (image?.parentContainer !== this._container) return
        particle.renderHandle = undefined
        image.visible = false
        this._retired += 1
        // Every slot removed: none is left to keep in order, so the group is emptied now.
        if (this._retired === this._live.length) {
            this._live.length = 0
            this._retired = 0
        }
    }

    /** Stops drawing every particle; their images stay, hidden, for the next ones. */
    removeAll(): void {
        const images = this._images
        const live = this._live
        for (let slot = 0; slot < live.length; slot += 1) {
            const image = images[slot]
            if (live[slot].renderHandle === image) live[slot].renderHandle = undefined
            image.visible = false
        }
        live.length = 0
        this._retired = 0
    }

    /**
     * Drops the removed slots, then copies the state of every live particle to its image: the position always,
     * and the rest only where the layer declared it dynamic. Each property is assigned as a plain field or through
     * its own setter, never a `set*` method, which in Phaser checks and defaults its arguments first. The tint is
     * only written when it changed, since its setter writes four corners; the origin only when it changed, since
     * it recomputes the origin in pixels; the frame only when it changed.
     */
    syncFrame(): void {
        if (this._retired > 0) this._dropRetired()
        this._droppedSinceSync = false
        const images = this._images
        const live = this._live
        const count = live.length
        const vertex = this._vertex
        const rotation = this._rotation
        const color = this._color
        const uvs = this._uvs
        for (let at = 0; at < count; at += 1) {
            const particle = live[at]
            const image = images[at]
            image.x = particle.x
            image.y = particle.y
            if (uvs && image.frame !== (particle.texture as PhaserTextureRef).frame) {
                // `false`: keep the origin, which a frame with a pivot of its own would otherwise replace.
                image.setFrame(this._drawableFrame(particle.texture as PhaserTextureRef), true, false)
                image.updateDisplayOrigin()
            }
            if (vertex) {
                image.scaleX = particle.scaleX
                image.scaleY = particle.scaleY
                if (image.originX !== particle.anchorX || image.originY !== particle.anchorY) {
                    image.setOrigin(particle.anchorX, particle.anchorY)
                }
            }
            if (rotation) image.rotation = particle.rotation
            if (color) {
                image.alpha = particle.alpha
                if (image.tintTopLeft !== particle.tint) image.tint = particle.tint
            }
        }
    }

    /**
     * Moves to `empty` every live particle, and its image, whose frame belongs to a texture that was removed:
     * Phaser fails to draw such a frame. The renderer calls it when the game removes a texture.
     *
     * @param empty - The frame to draw instead: Phaser's `__DEFAULT`, which is transparent.
     */
    dropDeadFrames(empty: PhaserFrameLike): void {
        const images = this._images
        const live = this._live
        for (let at = 0; at < live.length; at += 1) {
            const image = images[at]
            if (live[at].renderHandle !== image) continue
            const texture = live[at].texture as PhaserTextureRef
            if (texture.frame.texture === null) texture.frame = empty
            if (image.frame.texture === null) {
                image.setFrame(empty, true, false)
                image.updateDisplayOrigin()
            }
        }
    }

    /** Destroys the container and every image in it. */
    destroy(): void {
        this._live.length = 0
        this._retired = 0
        this._scratch.length = 0
        this._container.destroy()
    }

    /**
     * Drops every removed slot in one pass, keeping the order of the live ones, and puts the images of the removed
     * ones, hidden, right after them, ahead of the rest of the reserve.
     */
    protected _dropRetired(): void {
        const images = this._images
        const live = this._live
        const scratch = this._scratch
        const slots = live.length
        let kept = 0
        let dropped = 0
        for (let slot = 0; slot < slots; slot += 1) {
            const particle = live[slot]
            const image = images[slot]
            if (particle.renderHandle === image) {
                if (kept !== slot) {
                    images[kept] = image
                    live[kept] = particle
                }
                kept += 1
            } else {
                scratch[dropped] = image
                dropped += 1
            }
        }
        for (let at = 0; at < dropped; at += 1) images[kept + at] = scratch[at]
        live.length = kept
        this._retired = 0
    }

    /** The slot of the live particle at `index` of the draw order, counting live slots only; `index` is below `size`. */
    protected _slotOf(index: number): number {
        const images = this._images
        const live = this._live
        let seen = 0
        let slot = 0
        for (; slot < live.length; slot += 1) {
            if (live[slot].renderHandle !== images[slot]) continue
            if (seen === index) break
            seen += 1
        }
        return slot
    }

    /**
     * The frame of `texture`, or the empty frame if its texture was removed (Phaser's `setFrame` reads the texture
     * of the frame, which is `null` then). A dead reference is pointed at the empty frame, so this runs once for it.
     * Only called when the frame of an image changes.
     */
    protected _drawableFrame(texture: PhaserTextureRef): PhaserFrameLike {
        if (texture.frame.texture === null) texture.frame = this._empty
        return texture.frame
    }

    /** Makes an image for the reserve, at the end of the container, with the group's blend mode. */
    protected _makeImage(): PhaserImage {
        const image = this._scene.make.image({}, false) as unknown as PhaserImage
        image.blendMode = this._blendMode
        this._container.add(image)
        return image
    }

    /** Writes the whole state of `particle` on `image`, whatever the layer declared dynamic: an image just added, or reused. */
    protected _writeAll(particle: IParticleVisualState, image: PhaserImage): void {
        image.x = particle.x
        image.y = particle.y
        image.scaleX = particle.scaleX
        image.scaleY = particle.scaleY
        image.rotation = particle.rotation
        image.alpha = particle.alpha
        if (image.tintTopLeft !== particle.tint) image.tint = particle.tint
        const texture = particle.texture as PhaserTextureRef
        if (image.frame !== texture.frame) {
            const frame = this._drawableFrame(texture)
            if (image.frame !== frame) image.setFrame(frame, true, false)
            image.setOrigin(particle.anchorX, particle.anchorY)
        } else if (image.originX !== particle.anchorX || image.originY !== particle.anchorY) {
            image.setOrigin(particle.anchorX, particle.anchorY)
        }
    }
}
