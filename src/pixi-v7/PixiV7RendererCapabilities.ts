import type { BlendModeSupport, IRendererCapabilities } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'

/**
 * The modes PixiJS 6 and 7 really blend on the GPU.
 *
 * Their `mapWebGLBlendModesToPixi` (the same in both majors) gives these five their own blend function —
 * `SUBTRACT` included, with a real `FUNC_REVERSE_SUBTRACT` equation. Every other
 * mode in the catalog is listed in v7's `BLEND_MODES` enum and maps to
 * `[ONE, ONE_MINUS_SRC_ALPHA]` there, which is the entry for `NORMAL`: they were
 * only ever honored by v7's canvas renderer, and on WebGL they draw as normal
 * without saying so.
 *
 * This is why capability is asked of a renderer instead of being tagged onto
 * the catalog. The same two lists come out different on the v8 adapter, and in
 * both directions: `subtract` is a shader pass there, and the nine below are
 * honored rather than dropped.
 */
const FIXED_FUNCTION_BLEND_MODES: ReadonlySet<ParticleBlendMode> = new Set<ParticleBlendMode>([
    'normal',
    'add',
    'multiply',
    'screen',
    'subtract',
])

/**
 * What the PixiJS 6 and 7 adapters can do — see `IRendererCapabilities`.
 *
 * There is no filter path here to make the rest work: 6 and 7 render particles
 * through their own `ParticleContainer`, whose children never reach the advanced
 * blend pipeline that arrived with v8. So the answer for those modes is
 * `unsupported`, said out loud, rather than a promise the frame will not keep.
 */
export class PixiV7RendererCapabilities implements IRendererCapabilities {
    public blendModeSupport(mode: ParticleBlendMode): BlendModeSupport {
        return FIXED_FUNCTION_BLEND_MODES.has(mode) ? 'fixed-function' : 'unsupported'
    }
}
