import { Particle, ParticleContainer, Rectangle, Texture, type BLEND_MODES, type Filter } from 'pixi.js'
import type { IParticleGroup, IParticleGroupOptions, IParticleVisualState } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'
import { ADVANCED_BLEND_FILTERS } from './PixiV8RendererCapabilities'

type AdvancedBlendMode = keyof typeof ADVANCED_BLEND_FILTERS

/**
 * Maps the fixed-function Perseon blend modes onto Pixi v8 `BLEND_MODES` (same
 * string ids). Together with `ADVANCED_BLEND_FILTERS` it is exhaustive: a mode
 * is either a key there or one here, so extending the catalog forces an entry.
 */
const PIXI_V8_BLEND_MODES: Record<Exclude<ParticleBlendMode, AdvancedBlendMode>, BLEND_MODES> = {
    normal: 'normal',
    add: 'add',
    screen: 'screen',
    multiply: 'multiply',
}

const isAdvancedBlendMode = (mode: ParticleBlendMode): mode is AdvancedBlendMode =>
    Object.hasOwn(ADVANCED_BLEND_FILTERS, mode)

/**
 * Half the side of the advanced blend pass's `filterArea`, in the group's local
 * space: far past any viewport at any realistic camera zoom. `FilterSystem`
 * clips the area to the screen, so the pass always starts at the target's
 * origin.
 */
const BLEND_PASS_EXTENT = 1e7

/**
 * The Pixi `Particle` a group creates: it remembers which group made it, so a
 * group can tell its own particles from any other in constant time. A group
 * only ever reuses the ones it made, so the owner never changes.
 */
class GroupParticle extends Particle {
    public readonly owner: PixiV8ParticleGroup

    constructor(owner: PixiV8ParticleGroup, texture: Texture) {
        super({ texture })
        this.owner = owner
    }
}

let tintNeedsSwap: boolean | undefined

/**
 * Whether `Particle.tint` must be given its colour with red and blue already
 * swapped. The GPU reads the packed colour as BGR. Newer Pixi 8 releases convert
 * a numeric tint to that order in the setter; older ones (8.5) store the number
 * as given. Probed once, from the setter's own behaviour, so no version number
 * is compared.
 */
const needsSwappedTint = (): boolean => {
    if (tintNeedsSwap === undefined) {
        const probe = new Particle({ texture: Texture.EMPTY })
        probe.tint = 0x0000ff
        // Pure blue: stored as given, the lowest byte (red on the GPU) is 0xff.
        tintNeedsSwap = (probe.color & 0xff) === 0xff
    }
    return tintNeedsSwap
}

/** Swaps the red and blue bytes of a 0xRRGGBB colour. */
const swapRedBlue = (rgb: number) => ((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff)

/**
 * Inserts `item` at `index` of `list`, shifting the rest up by one. Unlike
 * `splice`, it does not allocate the array of removed items.
 */
const insertAt = <T>(list: T[], index: number, item: T) => {
    let i = list.length
    list.push(item)
    for (; i > index; i--) list[i] = list[i - 1]
    list[index] = item
}

/**
 * One render group per particle layer. Wraps a Pixi v8 `ParticleContainer`; each
 * engine particle mirrors a `Pixi.Particle` stored in the container's buffer.
 *
 * The mirror `Pixi.Particle` is stashed on the engine particle's
 * `renderHandle` slot (see `IParticleVisualState.renderHandle`), so the
 * per-frame `syncFrame` reads a direct field instead of a per-particle map
 * lookup in the hot loop. Copying ~10 fields per particle is a tight loop and
 * is dominated by GPU rasterization at any realistic particle count.
 *
 * Removals are deferred: `removeParticle` only clears the particle's handle
 * and counts it out of `size`; its slot stays in both lists until the next
 * `syncFrame`, which drops every retired slot in one order-preserving pass and
 * tells Pixi once. Removing the oldest particle of a long list therefore no
 * longer shifts the whole list on every death. A slot is live when its engine
 * particle's handle is still the Pixi particle in the same slot: removal
 * clears the handle, and a particle added again before the pass gets another
 * Pixi particle, so its old slot still reads as retired. The Pixi particles of
 * retired slots are kept and reused by later additions.
 */
export class PixiV8ParticleGroup implements IParticleGroup {
    /**
     * The Pixi `ParticleContainer` that draws this layer's particles. The render node that created the group adds it to its own container; `destroy` destroys it.
     */
    public readonly container: ParticleContainer

    /**
     * Engine particles mirrored by this group, slot for slot with the
     * container's `particleChildren`. Kept so `syncFrame` iterates only this
     * layer's particles and reads each one's `renderHandle` directly. Between a
     * removal and the next `syncFrame` it still holds the removed particle's
     * slot (see the class description).
     */
    protected _particles: IParticleVisualState[] = []

    /** The advanced blend filter on `container`, if the mode needs one. */
    protected _blendFilter: Filter | undefined

    /** Whether this Pixi needs the tint's red and blue swapped (see `needsSwappedTint`). */
    protected readonly _swapTint = needsSwappedTint()

    /** How many slots of `_particles` were removed and not yet dropped. */
    protected _retired = 0

    /**
     * Pixi particles of dropped slots, reused by `addParticle` before it creates one. While the group has live particles, a spare keeps the texture it last drew with; once the group is empty they are all reset to `Texture.EMPTY`, so a texture the host replaces is not kept reachable. `addParticle` writes the texture again on reuse.
     */
    protected _spare: Particle[] = []

    /**
     * On the container, where the advanced blend filter also is: hidden, Pixi
     * collects neither its particles nor the filter's pass.
     */
    public get visible(): boolean {
        return this.container.visible
    }
    public set visible(value: boolean) {
        this.container.visible = value
    }

    /**
     * Creates the `ParticleContainer` with `options.dynamicProperties` (position stays dynamic, Pixi's default) and applies `options.blendMode` (`normal` when omitted). Fixed-function modes are set as the container's blend mode; every other mode puts a blend filter on the container itself.
     *
     * @param options - The layer's dynamic properties and blend mode.
     */
    constructor(options: IParticleGroupOptions) {
        this.container = new ParticleContainer({ dynamicProperties: options.dynamicProperties })
        const mode = options.blendMode ?? 'normal'
        if (isAdvancedBlendMode(mode)) {
            // Not through `blendMode`: Pixi's advanced blend pipe sizes its pass
            // with the container's bounds, which a ParticleContainer leaves
            // empty, so the pass is skipped and the layer draws as normal. The
            // filter goes on the container itself instead, over an area that
            // covers the screen. Its pass then starts at the target's origin,
            // which Pixi 8.14's ParticleContainer pipe needs (it ignores the
            // filter offset), and the particles composite among themselves as
            // normal on both WebGL and WebGPU.
            this.container.blendMode = 'normal'
            this._blendFilter = new ADVANCED_BLEND_FILTERS[mode]()
            // The target's resolution, not Filter's default of 1: at a device
            // pixel ratio of 2 the layer would come out blurrier than in a
            // fixed-function mode.
            this._blendFilter.resolution = 'inherit'
            this._syncBlendPass()
            this.container.filters = [this._blendFilter]
            this.container.filterArea = new Rectangle(
                -BLEND_PASS_EXTENT,
                -BLEND_PASS_EXTENT,
                2 * BLEND_PASS_EXTENT,
                2 * BLEND_PASS_EXTENT,
            )
        } else {
            // Blend mode is a container-level property in Pixi v8. Fall back to
            // 'normal' for any mode the map doesn't cover.
            this.container.blendMode = PIXI_V8_BLEND_MODES[mode] ?? 'normal'
        }
    }

    get size(): number {
        return this._particles.length - this._retired
    }

    addParticle(particle: IParticleVisualState, index: number): void {
        const texture = particle.texture as unknown as Texture
        const pixi = this._spare.pop() ?? new GroupParticle(this, texture)
        // Every field a Pixi particle has is written here, so a reused one
        // carries nothing over from its previous engine particle.
        this._writeState(particle, pixi)
        particle.renderHandle = pixi
        const particles = this._particles
        const children = this.container.particleChildren
        // Retired slots are invisible at either end: past the last live
        // particle, or before the first. In between, `index` only counts live
        // slots, so they are dropped first.
        if (index >= this.size) {
            particles.push(particle)
            children.push(pixi)
        } else if (index <= 0) {
            particles.unshift(particle)
            children.unshift(pixi)
        } else {
            if (this._retired > 0) this._dropRetired()
            insertAt(particles, index, particle)
            insertAt(children, index, pixi)
        }
        this.container.update()
        this._syncBlendPass()
    }

    removeParticle(particle: IParticleVisualState): void {
        const pixi = particle.renderHandle
        // Not one of this group's live particles: no handle (never added, or
        // already removed), or a Pixi particle another group made.
        if (!(pixi instanceof GroupParticle) || pixi.owner !== this) return
        particle.renderHandle = undefined
        this._retired++
        if (this.size === 0) {
            // Every slot is retired: drop them all now, without a pass, so an
            // empty group holds nothing even before the next `syncFrame`.
            this._dropAll()
            this._releaseTexture()
        }
        this._syncBlendPass()
    }

    removeAll(): void {
        // The engine clears the handles as it returns each particle to the
        // pool (ParticleItem.reset); the group clears any left on its live
        // slots too, so a later removal of one of them is ignored.
        const particles = this._particles
        const children = this.container.particleChildren
        for (let i = 0; i < particles.length; i++) {
            if (particles[i].renderHandle === children[i]) particles[i].renderHandle = undefined
        }
        this._dropAll()
        this._releaseTexture()
        this._syncBlendPass()
    }

    syncFrame(): void {
        if (this._retired > 0) this._dropRetired()
        for (let i = 0; i < this._particles.length; i++) {
            const p = this._particles[i]
            const pixi = p.renderHandle as Particle | undefined
            if (pixi) this._writeState(p, pixi)
        }
    }

    destroy(): void {
        // `Container.destroy` drops the filters without destroying them. Only
        // the group's own goes: `container.filters` is the host's to change (or
        // Pixi already emptied it, destroying a scene before the playback), and
        // a filter the host added may be shared with other objects.
        this.container.destroy()
        this._blendFilter?.destroy()
        this._blendFilter = undefined
        // Drop the mirrored particles: a destroyed group must not keep the
        // pool's items (and their textures) reachable.
        this._particles.length = 0
        this._retired = 0
        this._spare.length = 0
    }

    /**
     * Drops every retired slot in one pass over both lists, keeping the order
     * of the live ones, and tells Pixi once that its list changed. The Pixi
     * particles of the dropped slots go to the spares only now: until their
     * slot is gone they are still in `particleChildren`, and reusing one
     * earlier would put it in two slots.
     */
    protected _dropRetired() {
        const particles = this._particles
        const children = this.container.particleChildren
        const spare = this._spare
        const length = particles.length
        let kept = 0
        for (let i = 0; i < length; i++) {
            const p = particles[i]
            const pixi = children[i]
            if (p.renderHandle === pixi) {
                if (kept !== i) {
                    particles[kept] = p
                    children[kept] = pixi
                }
                kept++
            } else {
                spare.push(pixi as Particle)
            }
        }
        particles.length = kept
        children.length = kept
        this._retired = 0
        // Pixi's documented way to say `particleChildren` was changed in place:
        // the next draw uploads every particle again.
        this.container.update()
    }

    /** Drops every slot, live or retired, and keeps all their Pixi particles as spares. */
    protected _dropAll() {
        const children = this.container.particleChildren
        for (let i = 0; i < children.length; i++) this._spare.push(children[i] as Particle)
        children.length = 0
        this._particles.length = 0
        this._retired = 0
        this.container.update()
    }

    /**
     * Pixi pins the container's texture to the first particle it draws and never
     * lets go. An empty group drops it, so the next particles, whatever image
     * they come from, set it again. The spare Pixi particles drop theirs too.
     */
    protected _releaseTexture() {
        ;(this.container as unknown as { texture: Texture | null }).texture = null
        const spare = this._spare
        for (let i = 0; i < spare.length; i++) spare[i].texture = Texture.EMPTY
    }

    /**
     * The blend pass covers the whole screen whether or not the layer has
     * anything to draw. A layer with no live particles turns it off, and Pixi
     * skips a filter stack whose filters are all disabled.
     */
    protected _syncBlendPass() {
        if (this._blendFilter) this._blendFilter.enabled = this._particles.length > 0
    }

    /**
     * Copies the engine particle's position, scale, rotation, alpha, tint, anchor and texture onto its Pixi `Particle`.
     */
    protected _writeState(p: IParticleVisualState, pixi: Particle) {
        pixi.x = p.x
        pixi.y = p.y
        pixi.scaleX = p.scaleX
        pixi.scaleY = p.scaleY
        pixi.rotation = p.rotation
        pixi.alpha = p.alpha
        pixi.tint = this._swapTint ? swapRedBlue(p.tint) : p.tint
        pixi.anchorX = p.anchorX
        pixi.anchorY = p.anchorY
        pixi.texture = p.texture as unknown as Texture
    }
}
