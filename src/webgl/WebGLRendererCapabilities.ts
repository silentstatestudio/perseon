import type { BlendModeSupport, IRendererCapabilities } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'
import { isFixedFunction } from './blendModes'
import type { WebGLStageBackend } from './WebGLStage'

/**
 * What the WebGL adapter can do with each blend mode, see `IRendererCapabilities`. With WebGL the answer is the
 * same on every page and every canvas: it uses nothing beyond the core of WebGL 1.
 *
 * - `normal`, `add`, `multiply`, `screen`, `subtract` and `exclusion` are `fixed-function`: a GPU blend state
 *   draws them exactly, with the alpha of each particle.
 * - The other eight are `unsupported` and draw as `normal`: `darken` and `lighten` cannot be written as blend
 *   factors that respect alpha, and `overlay`, `color-dodge`, `color-burn`, `hard-light`, `soft-light` and
 *   `difference` need to read what is under them, which takes a composition pass the adapter does not have.
 *
 * The Canvas 2D fallback does the same, except `subtract`, which it draws as `normal` (Canvas 2D has no
 * subtraction): there `subtract` is `unsupported`. A stage answers for the way it draws (`WebGLStage.capabilities`);
 * the renderer answers for all its stages alive, so `subtract` is `unsupported` there while one of them draws with
 * Canvas 2D.
 *
 * No mode is a filter pass. The modes act among the particles of one canvas; the canvas itself is composited
 * over the page as `normal`, as any transparent canvas is.
 */
export class WebGLRendererCapabilities implements IRendererCapabilities {
    /** Says which way the stages being answered for draw. */
    protected readonly _backend: () => WebGLStageBackend

    /**
     * Makes the answers for the stages `backend` speaks of; with no argument, those of WebGL.
     *
     * @param backend - Says, when asked, which way the stages answered for draw: `'canvas2d'` while one of them
     * draws with Canvas 2D. Without it the answer is that of WebGL.
     */
    constructor(backend: () => WebGLStageBackend = () => 'webgl') {
        this._backend = backend
    }

    /** What the adapter does with `mode`, see `BlendModeSupport`. */
    blendModeSupport(mode: ParticleBlendMode): BlendModeSupport {
        if (mode === 'subtract' && this._backend() === 'canvas2d') return 'unsupported'
        return isFixedFunction(mode) ? 'fixed-function' : 'unsupported'
    }
}
