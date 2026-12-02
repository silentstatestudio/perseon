import { EMPTY_TEXTURE_REF } from '../core/rendering'
import type { IRenderer, IRenderRootNode, ITextureRef } from '../core/rendering'
import { AnimationFrameTicker } from './AnimationFrameTicker'
import { publishedFrame } from './frameRegistry'
import { WebGLRendererCapabilities } from './WebGLRendererCapabilities'
import { WebGLRenderNode } from './WebGLRenderNode'
import { WebGLStage } from './WebGLStage'
import type { WebGLStageOptions } from './WebGLStage'

/**
 * The renderer of the WebGL adapter: what the engine asks of a renderer, on a page with no other library. It
 * makes a stage for each canvas the page gives it, one detached root node per playback, which the host mounts on
 * a stage, one node per emitter and one group per particle layer under it.
 *
 * A texture id resolves to the frame a `WebGLParticleAtlas` of the page published under it, or to the empty
 * texture, which is not drawn. Answers are memoized until `clearTextureCache`.
 *
 * Making the renderer needs no browser: it asks for no frame and touches no canvas until it is used. `Perseon`
 * builds one; a host that wires playbacks by hand can build its own.
 */
export class WebGLParticleRenderer implements IRenderer<WebGLStage> {
    /** The clock on animation frames, which asks for frames only while something plays. */
    readonly ticker: AnimationFrameTicker = new AnimationFrameTicker()
    /**
     * What the adapter does with each blend mode, for the stages of this renderer alive when it is asked: those of
     * WebGL, except that `subtract` is `unsupported` while one of them draws with Canvas 2D. One instance for good,
     * whose answer can change: a stage made later on Canvas 2D makes `subtract` `unsupported` from then on, and an
     * answer read before (a warning the engine gave or did not give) is not taken back. Each stage has its own, in
     * `WebGLStage.capabilities`.
     */
    readonly capabilities: WebGLRendererCapabilities = new WebGLRendererCapabilities(() =>
        this._drawsWithCanvas2D() ? 'canvas2d' : 'webgl',
    )
    /** Answers of `resolveTexture`, by source, until `clearTextureCache`. */
    protected readonly _textureCache: Map<string, ITextureRef> = new Map()
    /** The root nodes made here and still alive. */
    protected readonly _roots: Set<WebGLRenderNode> = new Set()
    /** The stages made here and not destroyed. */
    protected readonly _stages: Set<WebGLStage> = new Set()
    /** Whether a stage fell back to Canvas 2D by itself, which the renderer says once. */
    protected _warnedFallback: boolean = false

    /**
     * Makes a stage over `canvas`, which the page owns and sizes with CSS. One stage per canvas: a WebGL context
     * each, and a browser keeps only a few alive per page, so many effects share one canvas.
     *
     * By default the stage draws with WebGL, and with Canvas 2D where the canvas gives no WebGL context; the first
     * stage of the renderer that falls back says so in the console, once. See `WebGLStageOptions.backend` for what
     * the fallback does not do.
     *
     * @param canvas - The `<canvas>` to draw on.
     * @param options - The pixel ratio and the backend; see `WebGLStageOptions`.
     * @throws With `backend: 'webgl'`, when WebGL is not available on the canvas: the message starts with
     * `Perseon - WebGL is not available`. Otherwise, when the canvas gives neither: the message starts with
     * `Perseon - neither WebGL nor Canvas 2D is available`. A `RangeError` for an option that is not valid.
     */
    createStage(canvas: HTMLCanvasElement, options: WebGLStageOptions = {}): WebGLStage {
        const stage = new WebGLStage(canvas, options, this, (released) => this._stages.delete(released))
        this._stages.add(stage)
        if (stage.backend === 'canvas2d' && (options.backend ?? 'auto') === 'auto' && !this._warnedFallback) {
            this._warnedFallback = true
            console.warn(
                "Perseon - WebGL is not available on this canvas (the browser has none, it is turned off, or the canvas already has a 2D context), so it is drawn with Canvas 2D: slower, with approximate colors and no subtract. Pass { backend: 'canvas2d' } to choose it quietly, or { backend: 'webgl' } to get an error instead.",
            )
        }
        return stage
    }

    /** A new root node, mounted nowhere: the host mounts it on a stage of this renderer. */
    createRootNode(): IRenderRootNode<WebGLStage> {
        const root = new WebGLRenderNode(this, (released) => this._roots.delete(released))
        this._roots.add(root)
        return root
    }

    /**
     * The frame `source` names in the atlases the page loaded, or the empty texture for an id no atlas published,
     * an empty string or a source that is not a string. Memoized until `clearTextureCache`, so an id asked for
     * before its atlas was loaded stays empty until then.
     */
    resolveTexture(source: unknown): ITextureRef {
        if (typeof source !== 'string' || source === '') return EMPTY_TEXTURE_REF
        const cached = this._textureCache.get(source)
        if (cached !== undefined) return cached
        const resolved = publishedFrame(source) ?? EMPTY_TEXTURE_REF
        this._textureCache.set(source, resolved)
        return resolved
    }

    /** See `IRenderer.clearTextureCache`: what a host calls after it loaded an atlas again. */
    clearTextureCache(): void {
        this._textureCache.clear()
    }

    /**
     * Destroys the stages made here, so the roots mounted on them end with `hostDestroyed`, then the root nodes
     * that are alive, and empties the texture cache. The atlases are the page's and stay loaded. Idempotent.
     */
    destroy(): void {
        for (const stage of [...this._stages]) stage.destroy()
        for (const root of [...this._roots]) root.destroy()
        this._textureCache.clear()
    }

    /** Whether a stage of this renderer alive draws with Canvas 2D. */
    protected _drawsWithCanvas2D(): boolean {
        for (const stage of this._stages) if (stage.backend === 'canvas2d') return true
        return false
    }
}
