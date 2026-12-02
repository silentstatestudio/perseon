import type { ITicker } from '../core/rendering'
import { PerseonIntegration } from '../core/simulation'
import { WebGLParticleRenderer } from './WebGLParticleRenderer'
import type { WebGLStage, WebGLStageOptions } from './WebGLStage'

/** Options for the `Perseon` constructor of the WebGL entry. Both are optional: `new Perseon()` runs on animation frames. */
export interface PerseonOptions {
    /**
     * A clock to run on instead of the animation frames of the browser: the loop of a game, or the `FakeTicker` of
     * `@silentstatestudio/perseon/testing`, whose frames a test pumps by hand.
     */
    ticker?: ITicker
    /**
     * What a recoverable misuse does (a Linked source that resolves to nothing, a number a `set` clips to its
     * domain, a stale handle, a value of `setGlobalParameter` an animation that declares the global cannot take):
     * `'warn'` prints it once per animation with the `Perseon - ` prefix, `'throw'` turns it into an error,
     * `'silent'` drops it. Defaults to `'warn'`.
     */
    diagnostics?: 'warn' | 'throw' | 'silent'
}

/**
 * Perseon on a web page with no other library: the effects are drawn with WebGL on `<canvas>` elements the page
 * gives, or with Canvas 2D where there is no WebGL (a fallback so that they show, slower and not the same
 * drawing: see `WebGLStageOptions.backend`), with the same API as on PixiJS. From the
 * `@silentstatestudio/perseon/webgl` entry:
 *
 * ```ts
 * const perseon = new Perseon()                                   // once, in the app
 * const stage = perseon.createStage(canvas)                       // once per canvas
 * await new WebGLParticleAtlas().load(atlasImageUrl, atlasData)   // once per atlas
 * const confetti = perseon.createAnimation(confettiConfig)        // once per effect
 *
 * confetti.play({ parent: stage, x: 120, y: 80 })                 // as often as you like
 * ```
 *
 * `x` and `y` are CSS pixels from the top left corner of the canvas. One canvas can hold every effect of a page
 * (for example, fixed over the whole window with `pointer-events: none`): each stage is a WebGL context, and a
 * browser keeps only a few alive per page. Making the integration and compiling animations need no browser. The
 * types of this entry name `HTMLCanvasElement`, `HTMLImageElement` and `Blob`: the project that uses them needs
 * `DOM` in its `lib`. The page gives each canvas its CSS size (see `WebGLStage`).
 */
export class Perseon extends PerseonIntegration<WebGLStage> {
    /** Re-typed, not re-assigned: the WebGL renderer this integration built. */
    declare public readonly renderer: WebGLParticleRenderer

    /**
     * Creates the integration, with a renderer that draws with WebGL.
     *
     * @param options - Optionally a clock and a diagnostics policy; see `PerseonOptions`.
     */
    constructor(options: PerseonOptions = {}) {
        super(new WebGLParticleRenderer(), options.ticker, options.diagnostics)
    }

    /**
     * Makes a stage over `canvas`, where playbacks are mounted with `play({ parent: stage })`. Destroying the
     * integration destroys its stages.
     *
     * By default the stage draws with WebGL, and with Canvas 2D where the canvas gives no WebGL context, which is
     * said once in the console; see `WebGLStageOptions.backend` for what the fallback does not do.
     *
     * @param canvas - The `<canvas>` to draw on, which the page owns and sizes with CSS.
     * @param options - The pixel ratio and the backend; see `WebGLStageOptions`.
     * @throws With `backend: 'webgl'`, when WebGL is not available on the canvas (the message starts with
     * `Perseon - WebGL is not available`); otherwise, when the canvas gives neither WebGL nor Canvas 2D (the message
     * starts with `Perseon - neither WebGL nor Canvas 2D is available`); and when the integration was destroyed.
     */
    createStage(canvas: HTMLCanvasElement, options?: WebGLStageOptions): WebGLStage {
        if (this.isDestroyed) throw new Error('Perseon - cannot create a stage on a destroyed instance')
        return this.renderer.createStage(canvas, options)
    }

    /**
     * Tears the integration down, as `PerseonIntegration.destroy` does: its animations and their playbacks first,
     * then its stages, whose contexts go back to the browser. In that order nothing ends as `hostDestroyed` and
     * nothing is warned. The atlases are the page's and stay loaded. Idempotent.
     */
    destroy(): void {
        super.destroy()
    }
}
