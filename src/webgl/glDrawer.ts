import type { IRendererCapabilities } from '../core/rendering'
import type { AtlasPage } from './atlasPage'
import type { BlendState } from './blendModes'
import { BATCH_QUADS, bindResources, createResources, deleteResources } from './glResources'
import type { GLResources } from './glResources'
import type { StageDrawer } from './stageDrawer'
import { QUAD_WORDS } from './WebGLParticleGroup'
import type { WebGLParticleGroup } from './WebGLParticleGroup'
import { WebGLRendererCapabilities } from './WebGLRendererCapabilities'
import type { WebGLStageBackend } from './WebGLStage'

/** How the context is asked for: a transparent canvas over the page, premultiplied, and nothing it does not use. */
const CONTEXT_ATTRIBUTES: WebGLContextAttributes = {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
}

/**
 * The `WEBGL_lose_context` of each context, kept while the context is alive: a browser gives no extension of a
 * lost context, and the next stage made over the same canvas (a framework that mounts, unmounts and mounts
 * again) needs it to ask for the context back.
 */
const loseContextExtensions = new WeakMap<WebGLRenderingContext, WEBGL_lose_context>()

/**
 * The contexts a destroyed stage gave back whose loss the browser has announced and that was cancelled: only
 * then does `restoreContext` work. A browser announces a loss in a task after `loseContext`, so a stage made
 * over the canvas in between waits for that announcement before it asks. The mark is for one loss: it goes when
 * the context comes back, and before a stage loses it again.
 */
const announcedLosses = new WeakSet<WebGLRenderingContext>()

/** How long a stage made over a lost context waits for it before it says so, in milliseconds. */
const LOST_CONTEXT_WARNING_DELAY = 2000

/** What WebGL does with each blend mode: the same for every stage. */
const WEBGL_CAPABILITIES = new WebGLRendererCapabilities()

/** The WebGL context of `canvas`, as a stage asks for it, or `null` where the canvas cannot give one. */
export const webglContextOf = (canvas: HTMLCanvasElement): WebGLRenderingContext | null =>
    canvas.getContext('webgl', CONTEXT_ATTRIBUTES)

/**
 * Draws a stage with WebGL: one program and two buffers, a texture per atlas image, and the groups in batches of
 * up to `BATCH_QUADS` particles. Its context can be lost (a GPU reset, too many contexts on the page): it draws
 * nothing meanwhile and builds everything again when the context comes back. Destroying it gives the context back
 * to the browser, which keeps only a few per page.
 */
export class GLDrawer implements StageDrawer {
    /** Which way it draws. */
    readonly backend: WebGLStageBackend = 'webgl'
    /** What WebGL does with each blend mode. */
    readonly capabilities: IRendererCapabilities = WEBGL_CAPABILITIES
    /** The canvas. */
    protected readonly _canvas: HTMLCanvasElement
    /** The context of the canvas. */
    protected readonly _gl: WebGLRenderingContext
    /** Asks the stage for a draw. */
    protected readonly _invalidate: () => void
    /** The program and buffers, or `null` while the context is lost. */
    protected _resources: GLResources | null = null
    /** The texture of each atlas image drawn here, or `null` for one that cannot be put on the GPU (not tried again). */
    protected readonly _textures: Map<AtlasPage, WebGLTexture | null> = new Map()
    /** The blend state set for the current flush, to set it only when it changes. */
    protected _currentBlend: BlendState | null = null
    /** The texture bound for the current flush, to bind it only when it changes. */
    protected _currentTexture: WebGLTexture | null = null
    /** Whether the context is lost. */
    protected _lost: boolean = false
    /** Whether the stage was made over a lost context and wants it back: until `webglcontextrestored` comes. */
    protected _restorePending: boolean = false
    /** Counts the losses of the context, so a wait started for one loss does not speak for a later one. */
    protected _losses: number = 0
    /** Whether the stage has said that its context did not come back, which it says once. */
    protected _toldLost: boolean = false
    /** Set by `destroy`. */
    protected _destroyed: boolean = false

    /**
     * A context loss the stage did not start (its own `destroy` stops listening first): cancelled, so the context
     * can come back, and nothing is drawn until it does. A browser that has more contexts than it keeps takes the
     * oldest away for good, so a loss that does not end is told.
     */
    protected readonly _onLost = (event: Event): void => {
        event.preventDefault()
        this._lost = true
        this._waitForContext()
        this._resources = null
        this._forgetTextures()
        // The loss a destroyed stage started, announced after this stage was made: the browser allows the restore
        // once this event is over, so in a task of its own. Asked at each announcement, as one ask can come too early.
        if (this._restorePending) setTimeout(() => this._askForContext(), 0)
    }
    /** The context is back: rebuild the GPU side and draw everything. */
    protected readonly _onRestored = (): void => {
        announcedLosses.delete(this._gl)
        this._lost = false
        this._restorePending = false
        this._build()
        this._invalidate()
    }
    /** An atlas image was destroyed: delete its texture and draw again without it. */
    protected readonly _onPageGone = (page: AtlasPage): void => {
        const texture = this._textures.get(page)
        this._textures.delete(page)
        if (texture && !this._lost) this._gl.deleteTexture(texture)
        this._invalidate()
    }

    /**
     * Builds the GPU side of `gl` and listens for its loss.
     *
     * @param canvas - The canvas `gl` is the context of.
     * @param gl - The context.
     * @param invalidate - Asks the stage for a draw.
     * @throws When the shaders do not compile or link; the canvas is left as it was.
     */
    constructor(canvas: HTMLCanvasElement, gl: WebGLRenderingContext, invalidate: () => void) {
        this._canvas = canvas
        this._gl = gl
        this._invalidate = invalidate

        // Built before anything is registered: a shader that does not compile throws and leaves the canvas as it was.
        const lostAtBirth = gl.isContextLost()
        if (!lostAtBirth) {
            const extension = gl.getExtension('WEBGL_lose_context')
            if (extension) loseContextExtensions.set(gl, extension)
            this._build()
        }

        canvas.addEventListener('webglcontextlost', this._onLost)
        canvas.addEventListener('webglcontextrestored', this._onRestored)

        if (lostAtBirth) {
            // Most likely the context a stage destroyed before on this canvas: ask for it back, and build when it
            // returns. If its loss is not announced yet, `_onLost` asks once it is. A context lost for another
            // reason may never come back, and the stage says so rather than wait in silence.
            this._lost = true
            this._restorePending = true
            if (announcedLosses.has(gl)) this._askForContext()
            this._waitForContext()
        }
    }

    /** Whether the context is lost. */
    get isContextLost(): boolean {
        return this._lost
    }

    /** Whether it can draw: the context is there and the program and buffers are built. */
    get canDraw(): boolean {
        return !this._lost && this._resources !== null
    }

    /** Clears the canvas to transparent, binds the program and the buffers, and sets the size of the projection. */
    begin(cssWidth: number, cssHeight: number): void {
        const gl = this._gl
        const resources = this._resources as GLResources
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
        gl.clearColor(0, 0, 0, 0)
        gl.clear(gl.COLOR_BUFFER_BIT)
        bindResources(gl, resources)
        gl.uniform2f(resources.size, cssWidth, cssHeight)
        this._currentBlend = null
        this._currentTexture = null
    }

    /**
     * Draws one group: its blend state and position once, then each batch of up to `BATCH_QUADS` particles with
     * one upload of only the part in use, and one draw per run of particles on one image within the batch.
     */
    drawGroup(group: WebGLParticleGroup, x: number, y: number): void {
        // Particles added or removed with no syncFrame after: the engine wrote no state since its last one.
        if (group.stale) group.writeVertices()
        const count = group.size
        const runCount = group.runCount
        if (count === 0 || runCount === 0) return
        const gl = this._gl
        const resources = this._resources as GLResources
        const blend = group.blendState
        if (blend !== this._currentBlend) {
            gl.blendEquationSeparate(blend.equationRGB, blend.equationAlpha)
            gl.blendFuncSeparate(blend.srcRGB, blend.dstRGB, blend.srcAlpha, blend.dstAlpha)
            this._currentBlend = blend
        }
        gl.uniform2f(resources.offset, x, y)

        const starts = group.runStarts
        const pages = group.runPages
        const floats = group.floats
        let run = 0
        for (let first = 0; first < count; first += BATCH_QUADS) {
            const end = first + BATCH_QUADS < count ? first + BATCH_QUADS : count
            let uploaded = false
            while (run < runCount && starts[run] < end) {
                const runEnd = run + 1 < runCount ? starts[run + 1] : count
                const texture = this._textureOf(pages[run], resources)
                if (texture !== null) {
                    if (!uploaded) {
                        // A view of the group's own bytes: nothing is copied on the CPU.
                        gl.bufferSubData(gl.ARRAY_BUFFER, 0, floats.subarray(first * QUAD_WORDS, end * QUAD_WORDS))
                        uploaded = true
                    }
                    if (texture !== this._currentTexture) {
                        gl.bindTexture(gl.TEXTURE_2D, texture)
                        this._currentTexture = texture
                    }
                    const from = starts[run] > first ? starts[run] : first
                    const to = runEnd < end ? runEnd : end
                    gl.drawElements(gl.TRIANGLES, (to - from) * 6, gl.UNSIGNED_SHORT, (from - first) * 12)
                }
                // A run that goes on past the batch is drawn again, for the rest, in the next one.
                if (runEnd > end) break
                run++
            }
        }
    }

    /**
     * Deletes the program, buffers and textures, stops listening, and gives the context back to the browser, so a
     * later stage over the canvas can ask for it again.
     */
    destroy(): void {
        if (this._destroyed) return
        this._destroyed = true
        const gl = this._gl
        if (!this._lost) {
            for (const texture of this._textures.values()) if (texture) gl.deleteTexture(texture)
            if (this._resources) deleteResources(gl, this._resources)
        }
        this._resources = null
        this._forgetTextures()
        const canvas = this._canvas
        canvas.removeEventListener('webglcontextlost', this._onLost)
        canvas.removeEventListener('webglcontextrestored', this._onRestored)
        // Last, once everything is deleted: a lost context ignores every call.
        if (!gl.isContextLost()) {
            const extension = loseContextExtensions.get(gl)
            if (extension) {
                // The loss must be cancelled for the context to come back to a later stage over this canvas. The
                // browser announces it after this call, when this stage no longer listens: this listener does it,
                // once.
                const allowRestore = (event: Event): void => {
                    event.preventDefault()
                    announcedLosses.add(gl)
                    canvas.removeEventListener('webglcontextlost', allowRestore)
                }
                canvas.addEventListener('webglcontextlost', allowRestore)
                // A mark of an earlier loss would make the next stage ask before this one is announced.
                announcedLosses.delete(gl)
                extension.loseContext()
            }
        }
    }

    /**
     * Asks the browser for the context back; the stage builds when `webglcontextrestored` comes. An ask the browser
     * refuses (the loss not announced yet) changes nothing, so the stage keeps wanting it until it is back.
     */
    protected _askForContext(): void {
        if (!this._restorePending || this._destroyed || !this._gl.isContextLost()) return
        const gl = this._gl
        const extension = loseContextExtensions.get(gl) ?? gl.getExtension('WEBGL_lose_context')
        extension?.restoreContext()
    }

    /** Starts the wait after a loss: if the context is not back in time, the stage says so. */
    protected _waitForContext(): void {
        this._losses += 1
        const loss = this._losses
        setTimeout(() => this._warnIfStillLost(loss), LOST_CONTEXT_WARNING_DELAY)
    }

    /**
     * Says, once per stage, that its context has not come back from the loss `loss`. While the page is hidden its
     * timers are slowed and a GPU may still be resetting, so the wait starts again rather than speak too soon.
     */
    protected _warnIfStillLost(loss: number): void {
        if (this._destroyed || !this._lost || this._toldLost || loss !== this._losses) return
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            setTimeout(() => this._warnIfStillLost(loss), LOST_CONTEXT_WARNING_DELAY)
            return
        }
        this._toldLost = true
        console.warn(
            'Perseon - The WebGL context of this canvas is lost and has not come back yet, so nothing is drawn on it. It may be that the page has more WebGL contexts than the browser keeps (each stage is one): share one canvas among the effects, or destroy the stages that are not in use.',
        )
    }

    /** Makes the program and the buffers; on a context lost meanwhile, waits for it to come back. */
    protected _build(): void {
        this._resources = createResources(this._gl)
        if (this._resources === null) this._lost = this._gl.isContextLost()
    }

    /** Forgets the textures of the atlas images, which the context no longer has or which are deleted. */
    protected _forgetTextures(): void {
        for (const page of this._textures.keys()) page.unwatch(this._onPageGone)
        this._textures.clear()
    }

    /** The texture of an atlas image, put on the GPU the first time it is drawn; `null` when it cannot be drawn. */
    protected _textureOf(page: AtlasPage | null, resources: GLResources): WebGLTexture | null {
        if (page === null || page.destroyed) return null
        const known = this._textures.get(page)
        if (known !== undefined) return known
        const gl = this._gl
        page.watch(this._onPageGone)
        if (page.width > resources.maxTextureSize || page.height > resources.maxTextureSize) {
            console.warn(
                `Perseon - An atlas image of ${page.width} by ${page.height} pixels is larger than this device takes as a texture (${resources.maxTextureSize}), and its particles are not drawn. Export the atlas at a smaller size.`,
            )
            this._textures.set(page, null)
            return null
        }
        const texture = gl.createTexture()
        if (texture === null) return null
        gl.bindTexture(gl.TEXTURE_2D, texture)
        this._currentTexture = texture
        // An image decoded here is premultiplied already; an element of the page is premultiplied by the upload.
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !page.premultiplied)
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
        try {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, page.image)
        } catch (error) {
            // Most often an <img> of another origin without CORS, which taints it. Told once; the rest of the
            // draw goes on without this image, and it is not tried again at every frame.
            gl.deleteTexture(texture)
            this._currentTexture = null
            this._textures.set(page, null)
            const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
            console.warn(
                `Perseon - An atlas image could not be put on the GPU (${reason}), and its particles are not drawn. An image from another origin needs CORS: serve it with Access-Control-Allow-Origin, and give an <img> crossOrigin="anonymous" before its src.`,
            )
            return null
        }
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        this._textures.set(page, texture)
        return texture
    }
}
