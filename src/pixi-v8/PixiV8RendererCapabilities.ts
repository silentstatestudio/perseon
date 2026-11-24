import {
    ColorBurnBlend,
    ColorDodgeBlend,
    DarkenBlend,
    DifferenceBlend,
    ExclusionBlend,
    extensions,
    HardLightBlend,
    LightenBlend,
    OverlayBlend,
    SoftLightBlend,
    SubtractBlend,
    type BlendModeFilter,
} from 'pixi.js'
import type { BlendModeSupport, IRendererCapabilities } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'

type FixedFunctionBlendMode = 'normal' | 'add' | 'multiply' | 'screen'

/**
 * The modes PixiJS v8 blends on the GPU, with no pass of their own.
 *
 * This is v8's own WebGL and WebGPU blend tables, which agree on these four and
 * carry nothing else this catalog offers. Written out rather than read off Pixi
 * because those tables are internal to the renderer and only exist once a GL
 * context does — and this answer has to be available to a host that is deciding
 * what to offer, before anything has been drawn.
 */
const FIXED_FUNCTION_BLEND_MODES: ReadonlySet<ParticleBlendMode> = new Set<FixedFunctionBlendMode>([
    'normal',
    'add',
    'multiply',
    'screen',
])

/**
 * The blend filters behind every other mode in the catalog, registered on the
 * first capabilities instance rather than on import: this package declares
 * `sideEffects: false`, and a module that registers something as it loads makes
 * that a lie.
 *
 * They have to be registered by somebody. PixiJS v8 ships advanced blending as
 * an opt-in extension (`import 'pixi.js/advanced-blend-modes'`), and a mode with
 * no filter behind it does not fail — `BlendModePipe` finds nothing, warns into
 * the console, and the state system falls through to `normal`, which is a scene
 * that draws the wrong thing in silence. The registration is no longer what
 * draws Perseon's layers: each carries its blend filter in the container's
 * `filters`. It stays for the host's
 * own sprites, so an advertised mode set as their `blendMode` draws as offered,
 * and it covers exactly the ten advertised rather than Pixi's twenty-one.
 *
 * Keyed by mode because `PixiV8ParticleGroup` puts the filter on the layer's
 * container itself (see there why `blendMode` is not enough). Every mode that is
 * not fixed-function needs an entry, so extending the catalog forces one here.
 */
export const ADVANCED_BLEND_FILTERS: Readonly<
    Record<Exclude<ParticleBlendMode, FixedFunctionBlendMode>, new () => BlendModeFilter>
> = {
    subtract: SubtractBlend,
    overlay: OverlayBlend,
    darken: DarkenBlend,
    lighten: LightenBlend,
    'color-dodge': ColorDodgeBlend,
    'color-burn': ColorBurnBlend,
    'hard-light': HardLightBlend,
    'soft-light': SoftLightBlend,
    difference: DifferenceBlend,
    exclusion: ExclusionBlend,
}

let areAdvancedBlendFiltersRegistered = false

const registerAdvancedBlendFilters = () => {
    if (areAdvancedBlendFiltersRegistered) return
    // Idempotent on Pixi's side too: the registry is a map keyed by the
    // extension's name, so a host that imported the set itself is not disturbed.
    extensions.add(...Object.values(ADVANCED_BLEND_FILTERS))
    areAdvancedBlendFiltersRegistered = true
}

/**
 * What the PixiJS v8 adapter can do — see `IRendererCapabilities`.
 *
 * Every mode in the catalog is honored here, the advanced ones by the filter
 * each `PixiV8ParticleGroup` carries; what differs is the price, and that is
 * what a host is told so it can say it.
 */
export class PixiV8RendererCapabilities implements IRendererCapabilities {
    /**
     * Registers the advanced blend filters with Pixi the first time any instance is created; later instances reuse that registration.
     */
    constructor() {
        registerAdvancedBlendFilters()
    }

    public blendModeSupport(mode: ParticleBlendMode): BlendModeSupport {
        return FIXED_FUNCTION_BLEND_MODES.has(mode) ? 'fixed-function' : 'filter-pass'
    }
}
