import type { ITicker } from '../core/rendering'
import { PerseonIntegration } from '../core/simulation'
import { DomParticleRenderer } from './DomParticleRenderer'
import type { DomStage } from './DomStage'
import type { DomElementContent, DomElementSize } from './DomTextureRef'

/** Options for the `Perseon` constructor of the DOM entry. Both are optional: `new Perseon()` runs on animation frames. */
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
 * Perseon on a web page with no other library and no canvas: each particle is an element of the page, inside an
 * element the page gives, with the same API as on PixiJS. A particle is a frame of an atlas the editor exported, or
 * an element the page defines: a character or an emoji, an element to clone (HTML or SVG), or one a function makes.
 * From the `@silentstatestudio/perseon/dom` entry:
 *
 * ```ts
 * const perseon = new Perseon()                                   // once, in the app
 * const stage = perseon.createStage(element)                      // once per element
 * perseon.defineElement('party', '🎉', { width: 28, height: 28 })  // once per element of the page
 * const confetti = perseon.createAnimation(confettiConfig)        // once per effect
 *
 * confetti.play({ parent: stage, x: 120, y: 80 })                 // as often as you like
 * ```
 *
 * `x` and `y` are CSS pixels from the top left corner of the element. Every particle is an element of the page,
 * with its memory and its style: this entry suits effects of up to a couple of thousand particles (fewer with text,
 * SVG, an animated color or a blend mode); for large effects, the WebGL entry. Frames of an atlas are not tinted.
 * Blend modes blend against the page under the effect. Making the integration, compiling animations and defining
 * elements need no browser. The types of this entry name `HTMLElement`, `Element` and `Blob`: the project that uses
 * them needs `DOM` in its `lib`.
 */
export class Perseon extends PerseonIntegration<DomStage> {
    /** Re-typed, not re-assigned: the DOM renderer this integration built. */
    declare public readonly renderer: DomParticleRenderer

    /**
     * Creates the integration, with a renderer that draws with elements of the page.
     *
     * @param options - Optionally a clock and a diagnostics policy; see `PerseonOptions`.
     */
    constructor(options: PerseonOptions = {}) {
        super(new DomParticleRenderer(), options.ticker, options.diagnostics)
    }

    /**
     * Makes a stage over `element`, where playbacks are mounted with `play({ parent: stage })`. See `DomStage`
     * for what it changes in the page. Destroying the integration destroys its stages.
     *
     * @param element - The element of the page the effects are drawn in, from its top left corner.
     * @throws A `TypeError` when `element` is not an element of a page, and an error when the integration was
     * destroyed.
     */
    createStage(element: HTMLElement): DomStage {
        if (this.isDestroyed) throw new Error('Perseon - cannot create a stage on a destroyed instance')
        return this.renderer.createStage(element)
    }

    /**
     * Says what the texture `id` of an animation looks like: an element of the page, made from `content`, of the
     * declared `size`. See `DomParticleRenderer.defineElement`, which this calls.
     *
     * @param id - The texture id the animations name, not empty.
     * @param content - A string (text, never HTML), an element to clone, or a function that makes an element.
     * @param size - The width and height in CSS pixels, finite and positive.
     * @throws When `id`, `content` or `size` is not valid.
     */
    defineElement(id: string, content: DomElementContent, size: DomElementSize): void {
        this.renderer.defineElement(id, content, size)
    }

    /**
     * Takes back the definition of `id`. See `DomParticleRenderer.undefineElement`, which this calls.
     *
     * @param id - The texture id.
     */
    undefineElement(id: string): void {
        this.renderer.undefineElement(id)
    }

    /**
     * Tears the integration down, as `PerseonIntegration.destroy` does: its animations and their playbacks first,
     * then its stages, which take their elements out of the page. In that order nothing ends as `hostDestroyed` and
     * nothing is warned. The atlases are the page's and stay loaded. Idempotent.
     */
    destroy(): void {
        super.destroy()
    }
}
