import type { BlendModeSupport, IRendererCapabilities } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'
import { PHASER_BLEND_MODES, WEBGL_FIXED_FUNCTION } from './blendModes'
import type { PhaserRendererLike } from './phaserTypes'

/** Phaser's number for its Canvas renderer (its `CANVAS` constant). */
const CANVAS = 1

/**
 * What the Phaser adapter can do on the renderer the game runs, see `IRendererCapabilities`. The answer depends on
 * that renderer, so this is built over it:
 *
 * - WebGL blends `normal`, `add`, `multiply` and `screen`; the other nine modes draw as `normal`.
 * - Canvas blends every mode the browser's 2D context has a composite operation for, from `normal` to `exclusion`.
 *   Phaser fills its table with `source-over` where the browser has none, and those modes draw as `normal`.
 * - `subtract` does not exist in Phaser, on either.
 *
 * No mode is a filter pass: the adapter has none. Blend modes are all this reports; note also that the Canvas
 * renderer of Phaser does not apply the color (tint) of a particle, which is WebGL only in Phaser.
 */
export class PhaserRendererCapabilities implements IRendererCapabilities {
    /** The renderer of the game, as Phaser keeps it in `scene.sys.renderer`. */
    protected readonly _renderer: PhaserRendererLike

    /**
     * Reports for the renderer the game draws with.
     *
     * @param renderer - The renderer the game draws with: `scene.sys.renderer`.
     */
    constructor(renderer: PhaserRendererLike) {
        this._renderer = renderer
    }

    /** What the renderer does with `mode`, see `BlendModeSupport`. */
    blendModeSupport(mode: ParticleBlendMode): BlendModeSupport {
        if (mode === 'subtract') return 'unsupported'
        if (this._renderer.type !== CANVAS) return WEBGL_FIXED_FUNCTION.has(mode) ? 'fixed-function' : 'unsupported'
        const operations = this._renderer.blendModes ?? []
        const index = PHASER_BLEND_MODES[mode]
        const operation = operations[index]
        const blends =
            operation !== undefined && (mode === 'normal' || operation !== operations[PHASER_BLEND_MODES.normal])
        return blends ? 'fixed-function' : 'unsupported'
    }
}
