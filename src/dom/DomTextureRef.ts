import type { ITextureRef } from '../core/rendering'

/**
 * What an element the page defines is made from (see `DomParticleRenderer.defineElement`):
 *
 * - a string, shown as text and never read as HTML: a character or an emoji;
 * - an element (HTML or SVG), which is a prototype: each particle gets a deep clone of it, and the prototype
 *   itself is never inserted or changed;
 * - a function that returns a new element with no parent at each call. It is called only when no element of that
 *   definition is free, inside a step of the engine, so it must be cheap and must not read the layout. The adapter
 *   reuses the elements it returns for other particles and lets go of them without telling, so whatever the
 *   function sets up apart from the element (a listener elsewhere, a component) is the page's to manage. A
 *   function that throws, or returns something else or an element the adapter already uses, draws its particles
 *   empty, and the console says so once per definition.
 */
export type DomElementContent = string | Element | (() => Element)

/**
 * The size of an element the page defines, in CSS pixels: finite and positive. It is the page's word and is
 * never measured: the engine places the particle (its anchor, its regions) by it, and content that overflows it
 * still shows but does not count.
 */
export interface DomElementSize {
    /** Width in CSS pixels. */
    width: number
    /** Height in CSS pixels. */
    height: number
}

/**
 * The background of one frame of an atlas, as the strings written on the element of a particle: worked out once
 * per frame, so drawing a particle builds none.
 * @internal
 */
export interface DomFrameStyle {
    /** `background-image`: the `blob:` URL of the image of the atlas. */
    readonly image: string
    /** `background-size`: the image in CSS pixels. */
    readonly size: string
    /** `background-position`: the offset that shows only the frame. */
    readonly position: string
}

/**
 * The texture of a particle of the DOM adapter: one frame of an atlas the page loaded with `DomParticleAtlas`
 * (`kind: 'frame'`), drawn as the background of an element, or an element the page defined with
 * `defineElement` (`kind: 'element'`). It carries the size the engine does its arithmetic in, in CSS pixels.
 * `DomParticleRenderer.resolveTexture` makes them; a host only reads them.
 */
export class DomTextureRef implements ITextureRef {
    /** What the texture is: a frame of an atlas, or an element the page defined. */
    readonly kind: 'frame' | 'element'
    /**
     * The id the texture was resolved from.
     * @internal
     */
    readonly id: string
    /** Width in CSS pixels: for a frame, its pixels divided by the scale of the atlas; for an element, the declared one. */
    readonly width: number
    /** Height in CSS pixels, as `width`. */
    readonly height: number
    /**
     * The background of a frame, or `null` for an element.
     * @internal
     */
    readonly frame: DomFrameStyle | null
    /**
     * What an element is made from, or `null` for a frame.
     * @internal
     */
    readonly content: DomElementContent | null
    /**
     * Set when the renderer no longer resolves the id to this definition (redefined, undefined, or the renderer
     * destroyed): the groups let go of the free elements they keep for it.
     * @internal
     */
    retired: boolean = false
    /**
     * Whether a failure of the function of this definition was said in the console.
     * @internal
     */
    warned: boolean = false

    /**
     * @param id - The id of the frame or of the definition.
     * @param width - Width in CSS pixels.
     * @param height - Height in CSS pixels.
     * @param frame - The background of a frame of an atlas, or `null`.
     * @param content - What an element the page defined is made from, or `null`.
     * @internal
     */
    constructor(
        id: string,
        width: number,
        height: number,
        frame: DomFrameStyle | null,
        content: DomElementContent | null,
    ) {
        this.id = id
        this.kind = frame !== null ? 'frame' : 'element'
        this.width = width
        this.height = height
        this.frame = frame
        this.content = content
    }
}
