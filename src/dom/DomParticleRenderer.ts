import { EMPTY_TEXTURE_REF } from '../core/rendering'
import type { IRenderer, IRenderRootNode, ITextureRef } from '../core/rendering'
import { AnimationFrameTicker } from '../webgl/AnimationFrameTicker'
import type { DomDefinitions } from './DomParticleGroup'
import { DomRendererCapabilities } from './DomRendererCapabilities'
import { DomRenderNode } from './DomRenderNode'
import { DomStage } from './DomStage'
import { DomTextureRef } from './DomTextureRef'
import type { DomElementContent, DomElementSize } from './DomTextureRef'
import { isElement } from './elements'
import { publishedFrame } from './frameRegistry'

const isPositive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0

/**
 * The renderer of the DOM adapter: what the engine asks of a renderer, on a page with no other library. It makes
 * a stage for each element the page gives it, one detached root node per playback, which the host mounts on a
 * stage, one node per emitter and one group per particle layer under it; every one of them is an element of the
 * page, and every particle too.
 *
 * A texture id resolves to an element the page defined on this renderer (`defineElement`), or else to the frame a
 * `DomParticleAtlas` of the page published under it, or else to the empty texture, which shows nothing. Answers
 * are memoized until `clearTextureCache`; defining or undefining an id forgets its answer by itself.
 *
 * Elements the page defined take the tint of a particle as their `color`; frames of an atlas are not tinted.
 * Making the renderer needs no browser: it asks for no frame and touches no page until it is used. `Perseon`
 * builds one; a host that wires playbacks by hand can build its own.
 */
export class DomParticleRenderer implements IRenderer<DomStage> {
    /** The clock on animation frames, which asks for frames only while something plays. */
    readonly ticker: AnimationFrameTicker = new AnimationFrameTicker()
    /** What the adapter does with each blend mode; see `DomRendererCapabilities`. */
    readonly capabilities: DomRendererCapabilities = new DomRendererCapabilities()
    /** Answers of `resolveTexture`, by source, until `clearTextureCache`. */
    protected readonly _textureCache: Map<string, ITextureRef> = new Map()
    /** The elements the page defined here, by id. */
    protected readonly _elements: Map<string, DomTextureRef> = new Map()
    /** How many times a definition was replaced or taken back, which the groups follow to let go of its elements. */
    protected readonly _definitions: DomDefinitions = { generation: 0 }
    /** The root nodes made here and still alive. */
    protected readonly _roots: Set<DomRenderNode> = new Set()
    /** The stages made here and not destroyed. */
    protected readonly _stages: Set<DomStage> = new Set()
    /** Set by the first `destroy`. */
    protected _destroyed: boolean = false

    /**
     * Makes a stage over `element`, an element of the page that the effects mounted on it are drawn in, from its
     * top left corner. See `DomStage` for what it changes in the page.
     *
     * @param element - The element of the page, such as a `<div>` that covers the area of the effects.
     * @throws A `TypeError` when `element` is not an element of a page, and an error when the renderer was destroyed.
     */
    createStage(element: HTMLElement): DomStage {
        if (this._destroyed) throw new Error('Perseon - cannot create a stage on a destroyed renderer')
        const stage = new DomStage(element, this, (released) => this._stages.delete(released))
        this._stages.add(stage)
        return stage
    }

    /** A new root node, mounted nowhere: the host mounts it on a stage of this renderer. */
    createRootNode(): IRenderRootNode<DomStage> {
        const root = new DomRenderNode(this, this.capabilities, this._definitions, (released) =>
            this._roots.delete(released),
        )
        this._roots.add(root)
        return root
    }

    /**
     * The element defined here under `source`, else the frame `source` names in the atlases the page loaded, else
     * the empty texture: for an id nothing has, an empty string or a source that is not a string. Memoized until
     * `clearTextureCache`, so an id asked for before its atlas was loaded stays empty until then.
     */
    resolveTexture(source: unknown): ITextureRef {
        if (typeof source !== 'string' || source === '') return EMPTY_TEXTURE_REF
        const cached = this._textureCache.get(source)
        if (cached !== undefined) return cached
        const resolved = this._elements.get(source) ?? publishedFrame(source) ?? EMPTY_TEXTURE_REF
        this._textureCache.set(source, resolved)
        return resolved
    }

    /** See `IRenderer.clearTextureCache`: what a host calls after it loaded an atlas again. */
    clearTextureCache(): void {
        this._textureCache.clear()
    }

    /**
     * Says what the texture `id` of an animation looks like: an element of the page, made from `content`, of the
     * declared `size`. From now on the id resolves to it on this renderer, over a frame of an atlas with the same
     * id; defining the id again replaces it. No `clearTextureCache` is needed. Particles already drawn with the
     * previous definition keep it.
     *
     * - A string is text, never HTML: a character or an emoji, as tall as the box and centered in it.
     * - An element (HTML, or SVG with `fill="currentColor"` to follow the tint) is a prototype: each particle
     *   gets a deep clone of it, and the prototype is never inserted or changed. An `id` inside it is repeated in
     *   every clone.
     * - A function returns a new element with no parent at each call. It is called only when no element of the
     *   definition is free, inside a step of the engine: it must be cheap and must not read the layout. The adapter
     *   reuses the elements it returns for other particles, with whatever was put on them, and lets go of them
     *   without telling (when a group or the renderer is destroyed, or the definition is replaced); whatever the
     *   function sets up apart from the element is the page's to manage. A function that throws, or returns
     *   something that is not an element, an element with a parent or one the adapter already uses, draws its
     *   particles empty, and the console says so once per definition.
     *
     * The size is never measured: the engine places the particle by it (its anchor, its regions). The adapter
     * owns, and writes inline, the `position`, `left`, `top`, `margin`, `box-sizing`, `width`, `height`,
     * `transform-origin`, `transform`, `opacity`, `color`, `will-change` and `mix-blend-mode` of each element, and
     * for text its `font-size`, `line-height`, `text-align` and `white-space`; everything else (a class, a
     * background, a border, `pointer-events: auto` to take clicks) is the definition's. The tint of a particle is
     * the `color` of its element, so text and `currentColor` follow it; it does not reach colors the definition sets
     * itself, and a white tint gives the element back its own `color`. A particle has no identity on the page: a
     * click says which element, not which particle, and elements are reused.
     *
     * @param id - The texture id the animations name, not empty.
     * @param content - A string, an element to clone, or a function that makes an element.
     * @param size - The width and height in CSS pixels, finite and positive.
     * @throws When `id`, `content` or `size` is not valid; the definition that was there stays.
     */
    defineElement(id: string, content: DomElementContent, size: DomElementSize): void {
        if (typeof id !== 'string' || id === '') {
            throw new Error(`Perseon - the id of an element must be a string that is not empty; it is ${String(id)}`)
        }
        if (typeof content !== 'string' && typeof content !== 'function' && !isElement(content)) {
            throw new Error(
                `Perseon - the element "${id}" must be made from a string, an element or a function that returns one`,
            )
        }
        const width = (size as Partial<DomElementSize> | undefined)?.width
        const height = (size as Partial<DomElementSize> | undefined)?.height
        if (!isPositive(width) || !isPositive(height)) {
            throw new Error(
                `Perseon - the element "${id}" needs a size of { width, height } in CSS pixels, finite and positive`,
            )
        }
        this._retire(this._elements.get(id))
        this._elements.set(id, new DomTextureRef(id, width, height, null, content))
        this._textureCache.delete(id)
    }

    /**
     * Takes back the definition of `id`: from now on it resolves to a frame of an atlas with that id, or to
     * nothing. Particles already drawn with it keep it. An id that was never defined is ignored.
     *
     * @param id - The texture id.
     */
    undefineElement(id: string): void {
        const definition = this._elements.get(id)
        if (definition === undefined) return
        this._elements.delete(id)
        this._textureCache.delete(id)
        this._retire(definition)
    }

    /**
     * Destroys the stages made here, so the roots mounted on them end with `hostDestroyed`, then the root nodes
     * that are alive, and forgets the textures it resolved and the elements defined here: everything the renderer
     * put in the page leaves it. The atlases are the page's and stay loaded. Idempotent; no stage can be made
     * afterwards.
     */
    destroy(): void {
        this._destroyed = true
        for (const stage of [...this._stages]) stage.destroy()
        for (const root of [...this._roots]) root.destroy()
        this._textureCache.clear()
        for (const definition of this._elements.values()) this._retire(definition)
        this._elements.clear()
    }

    /** Marks a definition gone, so the groups let go of the free elements they keep for it at their next frame. */
    protected _retire(definition: DomTextureRef | undefined): void {
        if (definition === undefined) return
        definition.retired = true
        this._definitions.generation += 1
    }
}
