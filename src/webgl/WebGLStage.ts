import type { IRendererCapabilities } from '../core/rendering'
import { Canvas2DDrawer, context2dOf } from './canvas2dDrawer'
import { GLDrawer, webglContextOf } from './glDrawer'
import type { StageDrawer } from './stageDrawer'
import { WebGLParticleGroup } from './WebGLParticleGroup'
import type { WebGLRenderNode } from './WebGLRenderNode'

/** Which way a stage draws: with WebGL, or with the Canvas 2D fallback where there is no WebGL. */
export type WebGLStageBackend = 'webgl' | 'canvas2d'

/** Options for a stage. */
export interface WebGLStageOptions {
    /**
     * Drawing-buffer pixels per CSS pixel. Defaults to `devicePixelRatio`, read at each draw, so the canvas stays
     * sharp on any screen; 1 draws fewer pixels, for example on a phone.
     */
    pixelRatio?: number
    /**
     * Which way the stage draws. Defaults to `'auto'`: WebGL, and Canvas 2D where the canvas gives no WebGL context
     * (the browser has none, it is turned off, or the canvas already has a 2D context), which the renderer says once
     * in the console. `'webgl'` never falls back: where there is no WebGL, the stage is not made and the error says
     * so. `'canvas2d'` never asks for WebGL and says nothing.
     *
     * Canvas 2D is a fallback so that the effects show, not the same drawing: it is limited by the CPU (about 6 000
     * particles at 60 frames per second on a desktop, against more than 50 000 with WebGL, and fewer on laptops and
     * phones), the color of a particle is approximated to 16 levels per channel (an error of up to 8 of 255 per
     * channel), `subtract` draws as `normal`, `multiply`, `screen` and `exclusion` differ from WebGL over the
     * transparent parts of the canvas, and the edges are not the same (a frame that is not white gets a light halo on
     * its soft edges). A colored particle is drawn from a copy of its frame in that color, and a stage makes at most
     * 32 copies per draw: until its copy is made, a particle is drawn without color. The copies of a stage take up to
     * 16 MB; when that is full no more are made, and a color that has none stays without it until the stage draws a
     * frame that uses none of its copies and wants a new one, when they are all made again as needed.
     * `stage.backend` says which one came out. A WebGL context lost later does not fall back to Canvas 2D: see
     * `WebGLStage.isContextLost`.
     */
    backend?: 'auto' | WebGLStageBackend
}

const isCanvas = (value: unknown): value is HTMLCanvasElement =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as HTMLCanvasElement).getContext === 'function' &&
    typeof (value as HTMLCanvasElement).addEventListener === 'function'

/**
 * One `<canvas>` of the page and the context it is drawn with: what the effects mounted on it are drawn into. The
 * page owns the canvas and gives it its CSS size; the stage sizes the drawing buffer from that size and the pixel
 * ratio, so the `x` and `y` of an effect are CSS pixels from the top left corner of the canvas at any ratio. The
 * canvas is transparent: the page shows through where nothing is drawn.
 *
 * A stage draws with WebGL, or with Canvas 2D where the canvas gives no WebGL context (see
 * `WebGLStageOptions.backend`); `backend` says which, for good. The names of this entry say WebGL for both. The
 * Canvas 2D fallback is there so that the effects show: it is not the same drawing. It is limited by the CPU, to
 * about 6 000 particles at 60 frames per second on a desktop; the color of a particle is approximated to 16 levels
 * per channel (up to 8 of 255 off); `subtract` draws as `normal`; and the edges and the blend modes over transparent parts of the canvas
 * differ from WebGL. A 2D context the page already used is taken as it is and cleared at each draw; the stage sets
 * the transform, `globalAlpha`, `globalCompositeOperation` and `imageSmoothingEnabled` it draws with, but nothing
 * else of the state the page left (a shadow, a `filter`, a clip), which then applies to the effects too. An atlas image
 * of another origin served without CORS, which WebGL refuses, is drawn with Canvas 2D (and taints the canvas).
 *
 * Every change in what is mounted (a frame of the engine, a move, a mount) marks the stage, and the stage draws
 * once, in a microtask, after everything the task changed: all the effects of a frame of the clock are drawn in
 * one go, before the browser paints. Nothing changed, nothing is drawn, and the canvas keeps what it shows.
 *
 * The page gives the canvas its CSS size (a width and a height, or `inset` on a positioned canvas). A canvas
 * with none takes its size from its `width` and `height` attributes, which the stage sets for the drawing
 * buffer, so the buffer would feed back into the size it is made from. The stage keeps that from happening: when
 * setting the attributes changes the size the canvas is laid out at, it fixes `style.width` and `style.height`
 * (only the ones that changed) at the size the canvas had, once, and says so in the console. The browser limits
 * the size of a canvas (Safari its area): a larger one draws nothing, with no error.
 *
 * A change of the pixel ratio with nothing animating (the window moved to another screen, the zoom of the page)
 * is drawn at once where the page has `matchMedia`.
 *
 * The context can be lost (a GPU reset, too many WebGL contexts on the page, memory pressure); the stage draws
 * nothing meanwhile, the effects keep simulating, and everything is drawn again when the context comes back.
 * `destroy` gives a WebGL context back to the browser, which keeps only a few per page.
 *
 * The types of this entry name `HTMLCanvasElement`, `HTMLImageElement` and `Blob`: the project that uses
 * them needs `DOM` in its `lib`.
 *
 * Made by `Perseon.createStage(canvas)` or `WebGLParticleRenderer.createStage(canvas)`, not directly.
 */
export class WebGLStage {
    /** The canvas the stage draws on. */
    readonly canvas: HTMLCanvasElement
    /**
     * Which way the stage draws: `'webgl'`, or `'canvas2d'` where it fell back or was asked to. Set when the stage is
     * made and never changed: a canvas keeps the kind of its first context.
     */
    readonly backend: WebGLStageBackend
    /**
     * The renderer that made the stage: only its playbacks are mounted here.
     * @internal
     */
    readonly owner: object
    /** What draws on the canvas, chosen when the stage is made. */
    protected readonly _drawer: StageDrawer
    /** The ratio of the options, or `undefined` to follow the screen. */
    protected readonly _pixelRatio: number | undefined
    /** Called once, from `destroy`, so the renderer stops holding the stage. */
    protected readonly _release: (stage: WebGLStage) => void
    /** The mounted roots, in the order they are drawn. */
    protected readonly _roots: WebGLRenderNode[] = []
    /** Watches the pixel ratio of the screen, where the page has `matchMedia` and the options do not fix it. */
    protected _ratioQuery: MediaQueryList | null = null
    /** Whether the stage had to give the canvas a CSS size, which it says once. */
    protected _fixedCssSize: boolean = false
    /** Draws again at the new ratio, and watches for the next change. */
    protected readonly _onRatioChange = (): void => {
        this._watchRatio()
        this.invalidate()
    }
    /** Watches the layout size of the canvas, where the page has a `ResizeObserver`. */
    protected _observer: ResizeObserver | null = null
    /** The layout width the observer last reported. */
    protected _observedWidth: number = 0
    /** The layout height the observer last reported. */
    protected _observedHeight: number = 0
    /** Whether the observer has reported: until it does, the size is read from the canvas. */
    protected _observed: boolean = false
    /** The width the projection uses, in CSS pixels. */
    protected _cssWidth: number = 0
    /** The height the projection uses, in CSS pixels. */
    protected _cssHeight: number = 0
    /** Whether a flush is queued. */
    protected _queued: boolean = false
    /** Set by `destroy`. */
    protected _destroyed: boolean = false

    /** Draws what changed, once per task. */
    protected readonly _flushBound = (): void => this._flush()

    /**
     * Takes the context of `canvas` that `options.backend` asks for.
     *
     * @param canvas - The canvas, which the page owns and sizes with CSS.
     * @param options - The pixel ratio and the backend; see `WebGLStageOptions`.
     * @param owner - The renderer that makes the stage.
     * @param release - Called with the stage when it is destroyed.
     * @throws When `canvas` is not a canvas, an option is not valid, or the canvas gives no context of the kind
     * asked for.
     * @internal
     */
    constructor(
        canvas: HTMLCanvasElement,
        options: WebGLStageOptions,
        owner: object,
        release: (stage: WebGLStage) => void,
    ) {
        if (!isCanvas(canvas)) throw new TypeError('Perseon - a stage is made over a <canvas> element')
        const ratio = options.pixelRatio
        if (ratio !== undefined && !(Number.isFinite(ratio) && ratio > 0)) {
            throw new RangeError(`Perseon - the pixelRatio of a stage must be a positive number; it is ${ratio}`)
        }
        const asked = options.backend ?? 'auto'
        if (asked !== 'auto' && asked !== 'webgl' && asked !== 'canvas2d') {
            throw new RangeError(
                `Perseon - the backend of a stage is 'auto', 'webgl' or 'canvas2d'; it is ${JSON.stringify(asked) ?? String(asked)}`,
            )
        }
        this._drawer = this._openDrawer(canvas, asked)
        this.canvas = canvas
        this.backend = this._drawer.backend
        this.owner = owner
        this._release = release
        this._pixelRatio = ratio

        if (typeof ResizeObserver === 'function') {
            this._observer = new ResizeObserver((entries) => {
                const rect = entries[entries.length - 1]?.contentRect
                if (!rect) return
                this._observedWidth = rect.width
                this._observedHeight = rect.height
                this._observed = true
                this.invalidate()
            })
            this._observer.observe(canvas, { box: 'content-box' })
        }
        this._watchRatio()
    }

    /** Whether `destroy` has run. */
    get isDestroyed(): boolean {
        return this._destroyed
    }

    /**
     * Whether the context is lost: nothing is drawn until the browser gives it back. A lost WebGL context does not
     * make the stage fall back to Canvas 2D (a canvas gives no other kind of context once it has one); if it does
     * not come back, the stage says so in the console, and the way out is to destroy the stage and make another
     * over a new `<canvas>`, with `backend: 'canvas2d'` if WebGL keeps failing there. A lost 2D context comes back
     * by itself.
     */
    get isContextLost(): boolean {
        return this._drawer.isContextLost
    }

    /**
     * What this stage does with each blend mode, for the way it draws: with Canvas 2D, `subtract` is
     * `unsupported` (it draws as `normal`); otherwise as `WebGLRendererCapabilities` says. It does not change when
     * the stage is destroyed or its context is lost.
     */
    get capabilities(): IRendererCapabilities {
        return this._drawer.capabilities
    }

    /**
     * Asks for a draw at the end of the current task. However many times it is called in one task, the stage
     * draws once. The adapter calls it on every change; a host needs it only after changing what it cannot see,
     * such as the content of a `<canvas>` used as an atlas image (after `clearTextureCache` and a new load).
     */
    invalidate(): void {
        if (this._queued || this._destroyed) return
        this._queued = true
        queueMicrotask(this._flushBound)
    }

    /**
     * Destroys the stage: the roots mounted on it end with `hostDestroyed` on their next step, the observer and
     * the listeners come off the canvas, and what was made for the drawing goes. With WebGL, the program, buffers
     * and textures are deleted and the context is given back to the browser; with Canvas 2D, the canvas is cleared
     * and the sheet of colored copies is freed. Idempotent. The canvas stays the page's, and a new stage can be
     * made over it.
     *
     * A playback still on the stage ends as `hostDestroyed` and the engine warns about it. To take a canvas away
     * quietly, stop or release its playbacks first (`playback.stop()`, `playback.release()`), then destroy the
     * stage. `Perseon.destroy` does it in that order by itself.
     */
    destroy(): void {
        if (this._destroyed) return
        this._destroyed = true
        for (const root of this._roots) root.hostGone()
        this._roots.length = 0
        this._observer?.disconnect()
        this._observer = null
        this._ratioQuery?.removeEventListener('change', this._onRatioChange)
        this._ratioQuery = null
        this._drawer.destroy()
        this._release(this)
    }

    /**
     * Puts `root` on top of what is drawn.
     * @internal
     */
    attachRoot(root: WebGLRenderNode): void {
        this._roots.push(root)
        this.invalidate()
    }

    /**
     * Takes `root` off what is drawn.
     * @internal
     */
    detachRoot(root: WebGLRenderNode): void {
        const at = this._roots.indexOf(root)
        if (at < 0) return
        this._roots.splice(at, 1)
        this.invalidate()
    }

    /** The drawer of the backend asked for, over the context the canvas gives; throws where it gives none. */
    protected _openDrawer(canvas: HTMLCanvasElement, asked: 'auto' | WebGLStageBackend): StageDrawer {
        const invalidate = (): void => this.invalidate()
        const gl = asked === 'canvas2d' ? null : webglContextOf(canvas)
        if (gl !== null) return new GLDrawer(canvas, gl, invalidate)
        if (asked === 'webgl') {
            throw new Error(
                'Perseon - WebGL is not available on this canvas: the browser has no WebGL, it is turned off, or the canvas already has a context of another kind.',
            )
        }
        const ctx = context2dOf(canvas)
        if (ctx === null) {
            throw new Error(
                'Perseon - neither WebGL nor Canvas 2D is available on this canvas: it already has a context of another kind.',
            )
        }
        return new Canvas2DDrawer(canvas, ctx, invalidate)
    }

    /**
     * Fixes the CSS size of a canvas whose layout size followed the attributes just set: one the page gave no CSS
     * size, whose drawing buffer would otherwise grow it at every draw. Only the sides that moved are fixed, at
     * the CSS size the stage draws at. Reading the layout here costs a layout only when the buffer was resized.
     */
    protected _keepLayoutSize(laidOutWidth: number, laidOutHeight: number, width: number, height: number): void {
        const canvas = this.canvas
        // A pixel of slack: the width and the height are rounded apart, which can move a height the page left to
        // the aspect ratio by one pixel, and fixing it would stop the canvas keeping its proportions.
        const fixWidth = Math.abs(canvas.clientWidth - laidOutWidth) > 1
        const fixHeight = Math.abs(canvas.clientHeight - laidOutHeight) > 1
        if (!fixWidth && !fixHeight) return
        if (fixWidth) canvas.style.width = `${width}px`
        if (fixHeight) canvas.style.height = `${height}px`
        if (this._fixedCssSize) return
        this._fixedCssSize = true
        console.warn(
            `Perseon - The canvas has no CSS size, so its size came from its width and height attributes, which the stage sets for the drawing buffer. Its CSS size is now fixed in its style (${[fixWidth ? `width ${width}px` : '', fixHeight ? `height ${height}px` : ''].filter(Boolean).join(' and ')}). Give the canvas a CSS size to choose it.`,
        )
    }

    /** Watches for the next change of the pixel ratio of the screen, unless the options fix the ratio. */
    protected _watchRatio(): void {
        this._ratioQuery?.removeEventListener('change', this._onRatioChange)
        this._ratioQuery = null
        if (this._pixelRatio !== undefined || this._destroyed || typeof matchMedia !== 'function') return
        const query = matchMedia(`(resolution: ${globalThis.devicePixelRatio || 1}dppx)`)
        // An older browser whose query lists have no addEventListener is not watched: the canvas follows a new
        // ratio at its next draw.
        if (typeof query.addEventListener !== 'function') return
        this._ratioQuery = query
        query.addEventListener('change', this._onRatioChange)
    }

    /** Draws every mounted root, in order, over a transparent canvas. */
    protected _flush(): void {
        this._queued = false
        const drawer = this._drawer
        if (this._destroyed || !drawer.canDraw) return
        this._fitSize()
        drawer.begin(this._cssWidth, this._cssHeight)
        const roots = this._roots
        for (let i = 0; i < roots.length; i++) {
            const root = roots[i]
            if (root.visible) this._drawNode(root, 0, 0)
        }
    }

    /** Draws what a visible node holds, in its order, offset by the nodes above it. */
    protected _drawNode(node: WebGLRenderNode, parentX: number, parentY: number): void {
        const x = parentX + node.x
        const y = parentY + node.y
        const items = node.drawList
        for (let i = 0; i < items.length; i++) {
            const item = items[i]
            if (!item.visible) continue
            if (item instanceof WebGLParticleGroup) this._drawer.drawGroup(item, x, y)
            else this._drawNode(item, x, y)
        }
    }

    /**
     * Sizes the drawing buffer from the layout size of the canvas and the pixel ratio, and keeps the CSS size for
     * the projection. A canvas with no layout size (not in the document, or hidden) keeps its buffer as it is,
     * which is then taken to be at the pixel ratio: growing it would make it grow again at every draw.
     */
    protected _fitSize(): void {
        const canvas = this.canvas
        const ratio = this._pixelRatio ?? (globalThis.devicePixelRatio || 1)
        const width = this._observed ? this._observedWidth : canvas.clientWidth
        const height = this._observed ? this._observedHeight : canvas.clientHeight
        if (width > 0 && height > 0) {
            const bufferWidth = Math.round(width * ratio)
            const bufferHeight = Math.round(height * ratio)
            // Setting the size clears the canvas, so only when it changes.
            if (canvas.width !== bufferWidth || canvas.height !== bufferHeight) {
                const laidOutWidth = canvas.clientWidth
                const laidOutHeight = canvas.clientHeight
                if (canvas.width !== bufferWidth) canvas.width = bufferWidth
                if (canvas.height !== bufferHeight) canvas.height = bufferHeight
                this._keepLayoutSize(laidOutWidth, laidOutHeight, width, height)
            }
            this._cssWidth = width
            this._cssHeight = height
        } else {
            this._cssWidth = canvas.width / ratio
            this._cssHeight = canvas.height / ratio
        }
    }
}
