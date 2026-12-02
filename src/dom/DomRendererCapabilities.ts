import type { BlendModeSupport, IRendererCapabilities } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'

/** The modes CSS has under the same name as the engine. */
const SAME_NAME: ReadonlySet<ParticleBlendMode> = new Set<ParticleBlendMode>([
    'multiply',
    'screen',
    'overlay',
    'darken',
    'lighten',
    'color-dodge',
    'color-burn',
    'hard-light',
    'soft-light',
    'difference',
    'exclusion',
])

/**
 * What the DOM adapter can do with each blend mode, see `IRendererCapabilities`. A mode is written on each
 * particle as its `mix-blend-mode`:
 *
 * - `normal` is `fixed-function`: nothing is written, and it costs nothing.
 * - `multiply`, `screen`, `overlay`, `darken`, `lighten`, `color-dodge`, `color-burn`, `hard-light`,
 *   `soft-light`, `difference` and `exclusion` are `filter-pass`: drawn exactly, under the same name, but each
 *   particle with a mode is composited on its own, which makes them expensive (about 500 particles at 60 frames
 *   per second on a desktop, against about 2 500 with `normal`).
 * - `add` is `plus-lighter`, the sum of colors a GPU blend of one plus one makes: `filter-pass` where the browser
 *   has it, and `unsupported` (drawn as `normal`) where it does not. Whether it has it is asked once, at the first
 *   question; with no `CSS` to ask, as in Node, the answer is the one of a current browser.
 * - `subtract` is `unsupported` and draws as `normal`: CSS has no subtraction.
 *
 * Unlike a canvas, the modes blend against the page under the effect, not only among the particles. An ancestor
 * that isolates (`transform`, `opacity` below 1, `isolation`, `z-index` on a positioned element, `will-change`)
 * stops the blending there, and the particles then blend only among themselves.
 */
export class DomRendererCapabilities implements IRendererCapabilities {
    /** Whether the browser has `plus-lighter`, once asked. */
    protected _plusLighter: boolean | undefined = undefined

    /** What the adapter does with `mode`, see `BlendModeSupport`. */
    blendModeSupport(mode: ParticleBlendMode): BlendModeSupport {
        if (mode === 'normal') return 'fixed-function'
        if (mode === 'add') return this._hasPlusLighter() ? 'filter-pass' : 'unsupported'
        return SAME_NAME.has(mode) ? 'filter-pass' : 'unsupported'
    }

    /**
     * The `mix-blend-mode` a particle of a layer with `mode` is written with, or `null` for none: `normal`, and
     * every mode that is `unsupported`, which draws as `normal`.
     * @internal
     */
    cssBlendMode(mode: ParticleBlendMode | undefined): string | null {
        if (mode === undefined || this.blendModeSupport(mode) !== 'filter-pass') return null
        return mode === 'add' ? 'plus-lighter' : mode
    }

    /** Whether `plus-lighter` exists, asked of `CSS.supports` the first time. */
    protected _hasPlusLighter(): boolean {
        if (this._plusLighter === undefined) {
            const css = (globalThis as { CSS?: { supports?: (property: string, value: string) => boolean } }).CSS
            this._plusLighter =
                typeof css?.supports === 'function' ? css.supports('mix-blend-mode', 'plus-lighter') : true
        }
        return this._plusLighter
    }
}
