import { ParticleContainer, Sprite, type Texture } from 'pixi.js'
import type { IParticleGroup, IParticleGroupOptions, IParticleVisualState } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'

/**
 * Maps Perseon blend modes onto Pixi v7's numeric `BLEND_MODES` enum — the values
 * a v7 host expects at runtime. The classic Photoshop set (NORMAL=0 … EXCLUSION=12)
 * is stable across v7, and so is SUBTRACT=28: it has been in `@pixi/constants`
 * since 7.0.0, with a real `FUNC_REVERSE_SUBTRACT` equation behind it, which
 * covers the whole `^7` peer range. PixiJS 6 uses the same values.
 *
 * Declared as literals (not imported) because this adapter is type-checked against
 * the v8 `pixi.js` in-repo but only ever instantiated by a v6 or v7 host, mirroring the
 * `ParticleContainer` constructor cast below.
 */
const PIXI_V7_BLEND_MODES: Record<ParticleBlendMode, number> = {
    normal: 0,
    add: 1,
    multiply: 2,
    screen: 3,
    subtract: 28,
    overlay: 4,
    darken: 5,
    lighten: 6,
    'color-dodge': 7,
    'color-burn': 8,
    'hard-light': 9,
    'soft-light': 10,
    difference: 11,
    exclusion: 12,
}

/**
 * How many sprites each buffer of the `ParticleContainer` draws: one fewer than Pixi's default
 * and maximum, 16 384. PixiJS 6 and 7 draw each buffer with 16-bit indices, four vertices per
 * sprite, so a full buffer of 16 384 sprites names vertex 65 535, which WebGL 2 always reads
 * as the primitive restart index: the last sprite of every full buffer would lose one of its
 * two triangles. With 16 383 the highest vertex is 65 531.
 */
export const PARTICLES_PER_BUFFER = 16_383

/** What the group reaches on a PixiJS 6 or 7 sprite, which the v8 typings this file is checked against do not describe. */
interface PixiV7Child {
    parent: unknown
    visible: boolean
    transform: { _parentID: number }
    emit(event: string, ...args: unknown[]): boolean
}

/** What the group reaches on a PixiJS 6 or 7 `ParticleContainer`, for the same reason. */
interface PixiV7Container {
    children: PixiV7Child[]
    _boundsID: number
    onChildrenChange(smallestChildIndex: number): void
    emit(event: string, ...args: unknown[]): boolean
    addChild(child: Sprite): Sprite
    addChildAt(child: Sprite, index: number): Sprite
    removeChildren(): Sprite[]
    render(renderer: unknown): void
}

/**
 * One render group per particle layer, for PixiJS 6 and 7. Wraps a Pixi `ParticleContainer` and keeps
 * a mirror map between engine particles (`IParticleVisualState`) and the
 * `Pixi.Sprite` instances inside the container.
 *
 * Differences from v8 (the same in PixiJS 6 and 7):
 * - Children are `Sprite`s, not `Particle`s.
 * - `position`, `scale`, `anchor` are `Point` objects (use `.set(x, y)`).
 * - Alpha and tint are independent properties (no encoded color).
 *
 * Removals are deferred while every particle is added at the end of the draw order, which is what a layer that
 * spawns at the back does (adding to an empty group counts as the end). The particles that die are mostly the
 * oldest, at the start of the list, and taking each sprite out at once (`removeChild`) would shift the whole list
 * on every death. Instead `removeParticle` hides the sprite and clears the particle's `renderHandle`, which holds
 * its sprite, and the next `syncFrame` takes every removed sprite out of the container in one pass that keeps the
 * order of the rest. Pixi's particle renderer draws every child whether it is visible or not, so the container
 * also runs that pass before it is drawn, if a removal came after the last `syncFrame`: a removed particle is
 * never drawn.
 *
 * The first particle added anywhere but the end of a group that holds particles (a layer that spawns at the
 * front, or at random places in the order) ends that for the rest of the group's life: the pass runs once, and
 * from then on a removal takes the sprite out at once. An insertion before the end shifts the list anyway, and
 * with deaths and births alternating, deferred removals would make each insertion look for its place among the
 * removed slots too. So does finding children in the container that the group did not put there.
 */
export class PixiV7ParticleGroup implements IParticleGroup {
    /**
     * The Pixi `ParticleContainer` that draws this layer's sprites. The render node that created the group adds it to its own container; `destroy` destroys it.
     */
    public readonly container: ParticleContainer
    /** Pairs each engine particle with the `Sprite` that mirrors it inside the container. */
    protected _mirror: Map<IParticleVisualState, Sprite> = new Map()
    /**
     * Sprites taken out of the container and kept for the next particles. Sprites are only created when this is empty, so the sprites that exist never outnumber the most particles the group has held between two `syncFrame` calls. A spare keeps the texture it last drew with until a particle reuses it or the group is destroyed.
     */
    protected _spare: Sprite[] = []
    /**
     * While removals are deferred, the particle of each child of the container, slot for slot; a removed slot
     * stays until the next pass. A slot is live while its particle's handle is the sprite in the same slot.
     * Empty once removals are immediate.
     * @internal
     */
    protected readonly _particles: IParticleVisualState[] = []
    /**
     * The sprites of removed slots still in the container.
     * @internal
     */
    protected readonly _pending: Sprite[] = []
    /**
     * Whether an addition already ran the pass since the last `syncFrame`.
     * @internal
     */
    protected _droppedSinceSync: boolean = false
    /**
     * Whether removals take the sprite out at once (see the class description). Never goes back.
     * @internal
     */
    protected _immediate: boolean = false

    get size(): number {
        return this._mirror.size
    }

    /** On the container: hidden, its sprites are not drawn and stay in it. */
    get visible(): boolean {
        return this.container.visible
    }
    set visible(value: boolean) {
        this.container.visible = value
    }

    /**
     * Creates an auto-resizing `ParticleContainer`. Only the properties that `options.dynamicProperties` marks as changing (plus position, always) are re-uploaded each frame, and `options.blendMode` (`normal` when omitted) becomes the container's numeric blend mode. Modes PixiJS 6 and 7 cannot blend on WebGL draw as `normal`; `PixiV7RendererCapabilities` reports them as `unsupported`.
     *
     * @param options - The layer's dynamic properties and blend mode.
     */
    constructor(options: IParticleGroupOptions) {
        // v7 ParticleContainer constructor: (maxSize?, properties?, batchSize?, autoResize?)
        // properties keys: vertices, position, rotation, uvs, tint.
        // We always allow position; map our dynamicProperties to the rest.
        const ContainerCtor = ParticleContainer as unknown as new (
            maxSize: number,
            properties: { vertices?: boolean; position?: boolean; rotation?: boolean; uvs?: boolean; tint?: boolean },
            batchSize: number,
            autoResize: boolean,
        ) => ParticleContainer
        // Without autoResize, v7 stops drawing whatever goes past maxSize. The batch size is
        // one below Pixi's default, see `PARTICLES_PER_BUFFER`.
        this.container = new ContainerCtor(
            15000,
            {
                vertices: options.dynamicProperties.vertex,
                position: true,
                rotation: options.dynamicProperties.rotation,
                uvs: options.dynamicProperties.uvs,
                tint: options.dynamicProperties.color,
            },
            PARTICLES_PER_BUFFER,
            true,
        )
        // Blend mode is a container-level property in v7 (numeric enum). Fall
        // back to NORMAL for any mode the map doesn't cover.
        ;(this.container as unknown as { blendMode: number }).blendMode =
            PIXI_V7_BLEND_MODES[options.blendMode ?? 'normal'] ?? PIXI_V7_BLEND_MODES.normal
        // Pixi's particle renderer ignores `visible` on the children: removed slots go before the container draws.
        const container = this.container as unknown as PixiV7Container
        const render = container.render
        container.render = (renderer: unknown) => {
            if (this._pending.length > 0) this._dropRetired()
            render.call(container, renderer)
        }
    }

    addParticle(particle: IParticleVisualState, index: number): void {
        if (this._immediate) {
            this._addNow(particle, index)
            return
        }
        const held = this._mirror.get(particle)
        // Held already: it moves to `index`, and its old slot is removed first.
        if (held) this._retire(particle, held)
        // Live particles only: removed slots are not counted. An index of 0 or below is the start, so it counts too.
        if (this._mirror.size > 0 && index < this._mirror.size) {
            this._toImmediate()
            this._addNow(particle, index)
            return
        }
        // The first addition since the last `syncFrame` that finds no spare sprite runs the pass, which in the
        // engine's order (the deaths of a step before its births) frees the sprites of the step's deaths. Later
        // ones make a new sprite instead, so deaths and births that alternate do not cost a pass per birth.
        if (this._pending.length > 0 && !this._droppedSinceSync && this._spare.length === 0) {
            this._dropRetired()
            this._droppedSinceSync = true
            // The pass found children the group did not put there.
            if (this._immediate) {
                this._addNow(particle, index)
                return
            }
        }
        const sprite = this._takeSprite(particle)
        // Everything lands at the end of the container. Removed slots are not drawn, so they can stay before the
        // first live slot.
        this._particles.push(particle)
        ;(this.container as unknown as PixiV7Container).addChild(sprite)
    }

    removeParticle(particle: IParticleVisualState): void {
        const sprite = this._mirror.get(particle)
        if (!sprite) return
        if (this._immediate) {
            this._removeNow(particle, sprite)
            return
        }
        this._retire(particle, sprite)
        // Nothing live is left: the container is emptied now, so an empty group holds nothing.
        if (this._mirror.size === 0) this._dropAll()
    }

    removeAll(): void {
        this._mirror.forEach((sprite, p) => {
            if (p.renderHandle === sprite) p.renderHandle = undefined
        })
        this._dropAll()
    }

    syncFrame(): void {
        const particles = this._particles
        const children = this.container.children as unknown as Sprite[]
        if (children.length !== particles.length) {
            // Removals are immediate, or the container holds children the group did not put there.
            if (!this._immediate) this._toImmediate()
            this._mirror.forEach((sprite, p) => this._writeState(p, sprite))
            return
        }
        if (this._pending.length > 0) this._compact()
        this._droppedSinceSync = false
        for (let i = 0; i < particles.length; i++) this._writeState(particles[i], children[i])
    }

    destroy(): void {
        // The sprites of removed slots become spares: destroyed below, like the others.
        if (this._pending.length > 0) this._dropRetired()
        this._mirror.forEach((sprite, p) => {
            if (p.renderHandle === sprite) p.renderHandle = undefined
        })
        this._particles.length = 0
        this.container.destroy()
        this._mirror.clear()
        for (let i = 0; i < this._spare.length; i++) this._spare[i].destroy()
        this._spare.length = 0
    }

    /**
     * A spare sprite, or a new one, holding the state of `particle`, paired with it.
     * @internal
     */
    protected _takeSprite(particle: IParticleVisualState): Sprite {
        let sprite = this._spare.pop()
        if (sprite) {
            // A spare was hidden when its particle was removed, or from outside; a new sprite is visible.
            sprite.visible = true
        } else {
            sprite = new Sprite(particle.texture as unknown as Texture)
        }
        this._writeState(particle, sprite)
        this._mirror.set(particle, sprite)
        particle.renderHandle = sprite
        return sprite
    }

    /**
     * Adds `particle` at `index` of the container's children, once removals are immediate.
     * @internal
     */
    protected _addNow(particle: IParticleVisualState, index: number): void {
        const held = this._mirror.get(particle)
        if (held) this._removeNow(particle, held)
        const sprite = this._takeSprite(particle)
        const container = this.container as unknown as PixiV7Container
        const count = container.children.length
        if (index > 0 && index < count) container.addChildAt(sprite, index)
        else if (index <= 0 && count > 0) container.addChildAt(sprite, 0)
        else container.addChild(sprite)
    }

    /**
     * Takes the sprite of `particle` out of the container at once.
     * @internal
     */
    protected _removeNow(particle: IParticleVisualState, sprite: Sprite): void {
        this._mirror.delete(particle)
        if (particle.renderHandle === sprite) particle.renderHandle = undefined
        ;(this.container as unknown as { removeChild(child: Sprite): Sprite }).removeChild(sprite)
        this._spare.push(sprite)
    }

    /**
     * Marks the slot of `particle`, whose sprite is `sprite`, as removed: the sprite is hidden now and leaves the
     * container on the next pass.
     * @internal
     */
    protected _retire(particle: IParticleVisualState, sprite: Sprite): void {
        this._mirror.delete(particle)
        if (particle.renderHandle === sprite) particle.renderHandle = undefined
        sprite.visible = false
        this._pending.push(sprite)
    }

    /**
     * Runs the pass, or, if the container holds children the group did not put there, makes removals immediate.
     * @internal
     */
    protected _dropRetired(): void {
        if (this._immediate) return
        if ((this.container as unknown as PixiV7Container).children.length !== this._particles.length) {
            this._toImmediate()
        } else {
            this._compact()
        }
    }

    /**
     * Takes the removed sprites out of the container and makes removals immediate from now on.
     * @internal
     */
    protected _toImmediate(): void {
        if (this._pending.length > 0) {
            if ((this.container as unknown as PixiV7Container).children.length === this._particles.length) {
                this._compact()
            } else {
                this._takeOut(new Set<unknown>(this._pending))
            }
        }
        this._particles.length = 0
        this._immediate = true
    }

    /**
     * Takes the sprites of every removed slot out of the container in one pass, keeping the order of the live
     * ones, and puts them with the spares. The children must be the group's own, slot for slot with `_particles`.
     * @internal
     */
    protected _compact(): void {
        const particles = this._particles
        const children = (this.container as unknown as PixiV7Container).children
        const spare = this._spare
        const mirror = this._mirror
        const firstSpare = spare.length
        const length = particles.length
        let kept = 0
        let first = -1
        for (let i = 0; i < length; i++) {
            const p = particles[i]
            const child = children[i]
            if (p.renderHandle === child) {
                if (kept !== i) {
                    particles[kept] = p
                    children[kept] = child
                }
                kept++
            } else {
                if (first < 0) first = i
                spare.push(child as unknown as Sprite)
                // A handle cleared from outside: the particle is no longer held either.
                if (mirror.get(p) === (child as unknown as Sprite)) mirror.delete(p)
            }
        }
        this._pending.length = 0
        if (first < 0) return
        particles.length = kept
        children.length = kept
        this._released(firstSpare, first)
    }

    /**
     * Takes `sprites` out of the container in one pass, leaving every other child where it is in the order, and
     * puts them with the spares.
     * @internal
     */
    protected _takeOut(sprites: Set<unknown>): void {
        const children = (this.container as unknown as PixiV7Container).children
        const spare = this._spare
        const firstSpare = spare.length
        let kept = 0
        let first = -1
        for (let i = 0; i < children.length; i++) {
            const child = children[i]
            if (sprites.has(child)) {
                if (first < 0) first = i
                spare.push(child as unknown as Sprite)
            } else {
                children[kept] = child
                kept++
            }
        }
        this._pending.length = 0
        if (first < 0) return
        children.length = kept
        this._released(firstSpare, first)
    }

    /**
     * What `removeChild` does for each sprite it takes out, for the spares from `firstSpare` on, which left the
     * container from child `first` on: their parent and transform are cleared, the bounds of the container are
     * marked stale, the buffers of the container from that child on are flagged so Pixi uploads their static
     * properties again, and the `removed` and `childRemoved` events are sent, with the list already consistent.
     * @internal
     */
    protected _released(firstSpare: number, first: number): void {
        const container = this.container as unknown as PixiV7Container
        const spare = this._spare
        for (let i = firstSpare; i < spare.length; i++) {
            const child = spare[i] as unknown as PixiV7Child
            child.parent = null
            child.transform._parentID = -1
        }
        container._boundsID++
        container.onChildrenChange(first)
        for (let i = firstSpare; i < spare.length; i++) {
            const child = spare[i] as unknown as PixiV7Child
            child.emit('removed', container)
            container.emit('childRemoved', child, container, i - firstSpare)
        }
    }

    /**
     * Takes every sprite of the group out of the container, live or removed, and keeps them all as spares; the
     * handles of the live ones are the caller's to clear. Children the group did not put there stay.
     * @internal
     */
    protected _dropAll(): void {
        const container = this.container as unknown as PixiV7Container
        const own = this._immediate ? this._mirror.size : this._particles.length
        if (container.children.length === own) {
            const removed = container.removeChildren()
            for (let i = 0; i < removed.length; i++) this._spare.push(removed[i])
        } else {
            const sprites = new Set<unknown>(this._pending)
            this._mirror.forEach((sprite) => sprites.add(sprite))
            this._takeOut(sprites)
        }
        this._mirror.clear()
        this._particles.length = 0
        this._pending.length = 0
    }

    /** Copies the engine particle's position, scale, rotation, anchor, alpha, tint and texture onto its `Sprite`. */
    protected _writeState(p: IParticleVisualState, sprite: Sprite) {
        sprite.position.set(p.x, p.y)
        sprite.scale.set(p.scaleX, p.scaleY)
        sprite.rotation = p.rotation
        sprite.anchor.set(p.anchorX, p.anchorY)
        sprite.alpha = p.alpha
        sprite.tint = p.tint
        if (sprite.texture !== (p.texture as unknown as Texture)) {
            sprite.texture = p.texture as unknown as Texture
        }
    }
}
