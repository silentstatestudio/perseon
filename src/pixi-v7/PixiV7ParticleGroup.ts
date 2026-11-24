import { ParticleContainer, Sprite, type Texture } from 'pixi.js'
import type { IParticleGroup, IParticleGroupOptions, IParticleVisualState } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'

/**
 * Maps Perseon blend modes onto Pixi v7's numeric `BLEND_MODES` enum — the values
 * a v7 host expects at runtime. The classic Photoshop set (NORMAL=0 … EXCLUSION=12)
 * is stable across v7, and so is SUBTRACT=28: it has been in `@pixi/constants`
 * since 7.0.0, with a real `FUNC_REVERSE_SUBTRACT` equation behind it, which
 * covers the whole `^7` peer range.
 *
 * Declared as literals (not imported) because this adapter is type-checked against
 * the v8 `pixi.js` in-repo but only ever instantiated by a v7 host, mirroring the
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
 * One render group per particle layer. Wraps a Pixi v7 `ParticleContainer` and keeps
 * a mirror map between engine particles (`IParticleVisualState`) and the
 * `Pixi.Sprite` instances inside the container.
 *
 * v7 differences from v8:
 * - Children are `Sprite`s, not `Particle`s.
 * - `position`, `scale`, `anchor` are `Point` objects (use `.set(x, y)`).
 * - Alpha and tint are independent properties (no encoded color).
 */
export class PixiV7ParticleGroup implements IParticleGroup {
    /**
     * The Pixi `ParticleContainer` that draws this layer's sprites. The render node that created the group adds it to its own container; `destroy` destroys it.
     */
    public readonly container: ParticleContainer
    /** Pairs each engine particle with the `Sprite` that mirrors it inside the container. */
    protected _mirror: Map<IParticleVisualState, Sprite> = new Map()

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
     * Creates an auto-resizing `ParticleContainer`. Only the properties that `options.dynamicProperties` marks as changing (plus position, always) are re-uploaded each frame, and `options.blendMode` (`normal` when omitted) becomes the container's numeric blend mode. Modes v7 cannot blend on WebGL draw as `normal`; `PixiV7RendererCapabilities` reports them as `unsupported`.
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
        // Without autoResize, v7 stops drawing whatever goes past maxSize. 16384
        // is Pixi's own default batchSize, spelled out because autoResize comes after it.
        this.container = new ContainerCtor(
            15000,
            {
                vertices: options.dynamicProperties.vertex,
                position: true,
                rotation: options.dynamicProperties.rotation,
                uvs: options.dynamicProperties.uvs,
                tint: options.dynamicProperties.color,
            },
            16384,
            true,
        )
        // Blend mode is a container-level property in v7 (numeric enum). Fall
        // back to NORMAL for any mode the map doesn't cover.
        ;(this.container as unknown as { blendMode: number }).blendMode =
            PIXI_V7_BLEND_MODES[options.blendMode ?? 'normal'] ?? PIXI_V7_BLEND_MODES.normal
    }

    addParticle(particle: IParticleVisualState, index: number): void {
        const sprite = new Sprite(particle.texture as unknown as Texture)
        this._writeState(particle, sprite)
        this._mirror.set(particle, sprite)
        ;(this.container as unknown as { addChildAt(child: Sprite, index: number): Sprite }).addChildAt(sprite, index)
    }

    removeParticle(particle: IParticleVisualState): void {
        const sprite = this._mirror.get(particle)
        if (!sprite) return
        ;(this.container as unknown as { removeChild(child: Sprite): Sprite }).removeChild(sprite)
        this._mirror.delete(particle)
    }

    removeAll(): void {
        ;(this.container as unknown as { removeChildren(): Sprite[] }).removeChildren()
        this._mirror.clear()
    }

    syncFrame(): void {
        this._mirror.forEach((sprite, p) => this._writeState(p, sprite))
    }

    destroy(): void {
        this.container.destroy()
        this._mirror.clear()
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
