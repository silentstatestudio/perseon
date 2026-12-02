import type { IRendererCapabilities } from '../core/rendering'
import type { AtlasPage } from './atlasPage'
import { compositeOperationOf } from './blendModes'
import type { StageDrawer } from './stageDrawer'
import { PLACE, TintSheet } from './tintSheet'
import { QUAD_WORDS } from './WebGLParticleGroup'
import type { WebGLParticleGroup } from './WebGLParticleGroup'
import { WebGLRendererCapabilities } from './WebGLRendererCapabilities'
import type { WebGLStageBackend } from './WebGLStage'

/** What Canvas 2D does with each blend mode: the same for every stage. */
const CANVAS2D_CAPABILITIES = new WebGLRendererCapabilities(() => 'canvas2d')

/** The alpha of each byte the group packs, so a draw divides nothing. */
const ALPHAS = new Float64Array(256)
for (let byte = 0; byte < 256; byte++) ALPHAS[byte] = byte / 255

/** The 2D context of `canvas`, or `null` where the canvas cannot give one. */
export const context2dOf = (canvas: HTMLCanvasElement): CanvasRenderingContext2D | null => canvas.getContext('2d')

/**
 * Draws a stage with Canvas 2D, where there is no WebGL: from the same vertices the groups write for WebGL. Three
 * corners of a quad make the matrix of a `setTransform` (size, scale, rotation, anchor, the offset of the nodes and
 * the ratio of the buffer to the CSS size), its texture coordinates the rectangle of the frame on the atlas image,
 * and each particle is one `drawImage` of the unit square. The state of the context (alpha, operation) is set only
 * when it changes. A color that is not white is drawn from a `TintSheet`.
 *
 * A 2D context can be lost too (Chrome takes it back under memory pressure): it draws nothing meanwhile and
 * everything when the browser gives it back. The loss is not cancelled: cancelling it would keep a 2D context from
 * coming back.
 */
export class Canvas2DDrawer implements StageDrawer {
    /** Which way it draws. */
    readonly backend: WebGLStageBackend = 'canvas2d'
    /** What Canvas 2D does with each blend mode. */
    readonly capabilities: IRendererCapabilities = CANVAS2D_CAPABILITIES
    /** The canvas. */
    protected readonly _canvas: HTMLCanvasElement
    /** Its context. */
    protected readonly _ctx: CanvasRenderingContext2D
    /** Asks the stage for a draw. */
    protected readonly _invalidate: () => void
    /** The copies of the frames in their colors. */
    protected readonly _tints: TintSheet = new TintSheet()
    /** The atlas images drawn here, watched so that one destroyed is drawn no more. */
    protected readonly _pages: Set<AtlasPage> = new Set()
    /** Buffer pixels per CSS pixel across, for the current draw. */
    protected _ratioX: number = 1
    /** Buffer pixels per CSS pixel down, for the current draw. */
    protected _ratioY: number = 1
    /** The alpha set in the current draw, or -1 before the first: set only when it changes. */
    protected _alpha: number = -1
    /** The operation set in the current draw, or `null` before the first: set only when it changes. */
    protected _operation: GlobalCompositeOperation | null = null
    /** Whether the context is lost. */
    protected _lost: boolean
    /** Whether it has said that a draw failed, which it says once. */
    protected _toldDrawError: boolean = false

    /** The context is gone: nothing is drawn until it comes back. Not cancelled, so that it can. */
    protected readonly _onLost = (): void => {
        this._lost = true
    }
    /** The context is back, clean: the copies are made again and everything is drawn. */
    protected readonly _onRestored = (): void => {
        this._lost = false
        this._tints.empty()
        this._invalidate()
    }
    /** An atlas image was destroyed: forget it and its copies, and draw again without it. */
    protected readonly _onPageGone = (page: AtlasPage): void => {
        this._pages.delete(page)
        this._tints.forget(page)
        this._invalidate()
    }

    /**
     * Takes `ctx` as it is, whatever the page did with it before, and listens for its loss.
     *
     * @param canvas - The canvas `ctx` is the context of.
     * @param ctx - The context.
     * @param invalidate - Asks the stage for a draw.
     */
    constructor(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, invalidate: () => void) {
        this._canvas = canvas
        this._ctx = ctx
        this._invalidate = invalidate
        // A context lost already comes back by itself, and `contextrestored` says so.
        this._lost = typeof ctx.isContextLost === 'function' && ctx.isContextLost()
        canvas.addEventListener('contextlost', this._onLost)
        canvas.addEventListener('contextrestored', this._onRestored)
    }

    /** Whether the context is lost. */
    get isContextLost(): boolean {
        return this._lost
    }

    /** Whether it can draw: the context is there. */
    get canDraw(): boolean {
        return !this._lost
    }

    /**
     * Clears the whole buffer with the identity, turns smoothing on (a new size of the canvas resets the context, and
     * the page may have turned it off), and keeps the ratio of the buffer to the CSS size for the matrices.
     */
    begin(cssWidth: number, cssHeight: number): void {
        const ctx = this._ctx
        const width = this._canvas.width
        const height = this._canvas.height
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.clearRect(0, 0, width, height)
        ctx.imageSmoothingEnabled = true
        this._ratioX = width / cssWidth
        this._ratioY = height / cssHeight
        this._alpha = -1
        this._operation = null
        this._tints.newDraw()
    }

    /** Draws the particles of one group in order, each with one `setTransform` and one `drawImage`. */
    drawGroup(group: WebGLParticleGroup, x: number, y: number): void {
        // Particles added or removed with no syncFrame after: the engine wrote no state since its last one.
        if (group.stale) group.writeVertices()
        const count = group.size
        const runCount = group.runCount
        if (count === 0 || runCount === 0) return
        const ctx = this._ctx
        const operation = compositeOperationOf(group.blendState)
        if (operation !== this._operation) {
            ctx.globalCompositeOperation = operation
            this._operation = operation
        }
        const tints = this._tints
        const rx = this._ratioX
        const ry = this._ratioY
        const f = group.floats
        const words = group.words
        const starts = group.runStarts
        const pages = group.runPages
        let lastAlpha = this._alpha
        // One guard for the whole group, outside the loop of particles: an image the browser refuses to draw from
        // (one that broke, or a canvas of no size) ends this group for this frame, not the frame.
        try {
            for (let run = 0; run < runCount; run++) {
                const page = pages[run]
                if (page === null || page.destroyed) continue
                if (!this._pages.has(page)) {
                    page.watch(this._onPageGone)
                    this._pages.add(page)
                }
                const image = page.image
                const imageWidth = page.width
                const imageHeight = page.height
                const end = run + 1 < runCount ? starts[run + 1] : count
                for (let i = starts[run]; i < end; i++) {
                    const o = i * QUAD_WORDS
                    const color = words[o + 4]
                    const alpha = ALPHAS[color >>> 24]
                    if (alpha === 0) continue
                    if (alpha !== lastAlpha) {
                        ctx.globalAlpha = alpha
                        lastAlpha = alpha
                    }
                    // Top left corner; the edges to the top right and to the bottom left corners.
                    const left = f[o]
                    const top = f[o + 1]
                    ctx.setTransform(
                        rx * (f[o + 5] - left),
                        ry * (f[o + 6] - top),
                        rx * (f[o + 10] - left),
                        ry * (f[o + 11] - top),
                        rx * (left + x),
                        ry * (top + y),
                    )
                    // The frame in whole pixels of the image: the texture coordinates are 32-bit floats, so 16 can
                    // come back as 15.9999, which would read a sliver off the frame.
                    const sx = Math.round(f[o + 2] * imageWidth)
                    const sy = Math.round(f[o + 3] * imageHeight)
                    const sw = Math.round(f[o + 7] * imageWidth) - sx
                    const sh = Math.round(f[o + 13] * imageHeight) - sy
                    if ((color & 0xffffff) === 0xffffff) {
                        ctx.drawImage(image, sx, sy, sw, sh, 0, 0, 1, 1)
                        continue
                    }
                    const place = tints.placeOf(page, sx, sy, sw, sh, color)
                    if (place < 0) ctx.drawImage(image, sx, sy, sw, sh, 0, 0, 1, 1)
                    else ctx.drawImage(tints.image, place % PLACE, (place / PLACE) | 0, sw, sh, 0, 0, 1, 1)
                }
            }
            this._alpha = lastAlpha
        } catch (error) {
            // The alpha the failed particle set is not known.
            this._alpha = -1
            if (this._toldDrawError) return
            this._toldDrawError = true
            const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
            console.warn(
                `Perseon - Canvas 2D could not draw a particle (${reason}); the rest of its layer is not drawn in that frame. This is said once per stage.`,
            )
        }
    }

    /**
     * Clears the canvas one last time, so no effect is left on it, frees the sheet of copies and stops listening.
     * There is no context to give back: a new stage over the canvas gets the same one.
     */
    destroy(): void {
        if (!this._lost) {
            this._ctx.setTransform(1, 0, 0, 1, 0, 0)
            this._ctx.clearRect(0, 0, this._canvas.width, this._canvas.height)
        }
        for (const page of this._pages) page.unwatch(this._onPageGone)
        this._pages.clear()
        this._tints.destroy()
        this._canvas.removeEventListener('contextlost', this._onLost)
        this._canvas.removeEventListener('contextrestored', this._onRestored)
    }
}
