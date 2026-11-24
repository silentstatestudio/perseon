import { Particle, ParticleContainer, Rectangle, type BLEND_MODES, type Filter, type Texture } from 'pixi.js'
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
 * One render group per particle layer. Wraps a Pixi v8 `ParticleContainer`; each
 * engine particle mirrors a `Pixi.Particle` stored in the container's buffer.
 *
 * The mirror `Pixi.Particle` is stashed on the engine particle's
 * `renderHandle` slot (see `IParticleVisualState.renderHandle`), so the
 * per-frame `syncFrame` reads a direct field instead of a per-particle map
 * lookup in the hot loop. Copying ~10 fields per particle is a tight loop and
 * is dominated by GPU rasterization at any realistic particle count.
 */
export class PixiV8ParticleGroup implements IParticleGroup {
    /**
     * The Pixi `ParticleContainer` that draws this layer's particles. The render node that created the group adds it to its own container; `destroy` destroys it.
     */
    public readonly container: ParticleContainer

    /**
     * Engine particles mirrored by this group, in the same order as the
     * container's buffer. Kept so `syncFrame` iterates only this layer's
     * particles and reads each one's `renderHandle` directly.
     */
    protected _particles: IParticleVisualState[] = []

    /** The advanced blend filter on `container`, if the mode needs one. */
    protected _blendFilter: Filter | undefined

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
        return this._particles.length
    }

    addParticle(particle: IParticleVisualState, index: number): void {
        const pixi = new Particle({ texture: particle.texture as unknown as Texture })
        this._writeState(particle, pixi)
        particle.renderHandle = pixi
        this.container.addParticleAt(pixi, index)
        this._particles.splice(index, 0, particle)
        this._syncBlendPass()
    }

    removeParticle(particle: IParticleVisualState): void {
        const pixi = particle.renderHandle as Particle | undefined
        if (!pixi) return
        this.container.removeParticle(pixi)
        particle.renderHandle = undefined
        const i = this._particles.indexOf(particle)
        if (i >= 0) this._particles.splice(i, 1)
        if (this._particles.length === 0) this._releaseTexture()
        this._syncBlendPass()
    }

    removeAll(): void {
        // Handles are cleared as the engine returns each particle to the pool
        // (ParticleItem.reset); this only has to drop the Pixi-side buffer.
        this.container.removeParticles(0, this.container.particleChildren.length)
        this._particles.length = 0
        this._releaseTexture()
        this._syncBlendPass()
    }

    syncFrame(): void {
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
    }

    /**
     * Pixi pins the container's texture to the first particle it draws and never
     * lets go. An empty group drops it, so the next particles, whatever image
     * they come from, set it again.
     */
    protected _releaseTexture() {
        ;(this.container as unknown as { texture: Texture | null }).texture = null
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
        pixi.tint = p.tint
        pixi.anchorX = p.anchorX
        pixi.anchorY = p.anchorY
        pixi.texture = p.texture as unknown as Texture
    }
}
