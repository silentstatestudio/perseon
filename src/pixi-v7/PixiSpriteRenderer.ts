import { type Container, Ticker as PixiTicker, type Texture } from 'pixi.js'
import type { IRenderer, IRenderRootNode, IRendererCapabilities, ITextureRef, ITicker } from '../core/rendering'
import { PixiV7RendererCapabilities } from './PixiV7RendererCapabilities'
import { PixiV7RenderNode } from './PixiV7RenderNode'
import { PixiV7TickerAdapter } from './PixiV7TickerAdapter'

/** Options for `PixiV7Renderer`. */
export interface PixiV7RendererOptions {
    /** Optional PixiJS 6 or 7 `Ticker`. Falls back to `Ticker.shared` when omitted. */
    ticker?: PixiTicker
}

/**
 * What the PixiJS 6 and 7 renderers share: everything but where a texture id is
 * looked up. Same architecture as the v8 adapter: one detached root
 * `PixiV7RenderNode` per playback, which the host mounts; each emitter gets a
 * child node holding its layer groups (`ParticleContainer`s of `Sprite`s).
 *
 * Not exported on its own: use the renderer of the entry for your PixiJS major,
 * which hands this class the lookup that major's texture cache needs.
 */
export class PixiSpriteRenderer implements IRenderer<Container> {
    /** An adapter over `options.ticker`, or over Pixi's shared one, that drives the engine's updates. */
    public readonly ticker: ITicker
    /** What this backend does with each blend mode — see `IRendererCapabilities`. */
    public readonly capabilities: IRendererCapabilities = new PixiV7RendererCapabilities()
    /**
     * Textures already resolved, keyed by the `source` value given to `resolveTexture`. Emptied by `clearTextureCache` and `destroy`.
     */
    protected _textureCache: Map<unknown, ITextureRef> = new Map()
    /**
     * The root nodes this renderer created and that are still alive, so `destroy` can tear them down. A node leaves the list when it is destroyed.
     */
    protected _nodes: PixiV7RenderNode[] = []
    /**
     * Looks a scene's `texture.source` up where the entry's PixiJS major keeps it: `Assets.cache`
     * on PixiJS 7, `utils.TextureCache` on PixiJS 6.
     */
    // eslint-disable-next-line no-restricted-syntax -- private on purpose: each renderer hands its lookup to the constructor once, and a protected member would let a host's subclass of any renderer read or swap it, which is not part of the API
    private readonly _textureFromSource: (source: unknown) => Texture

    /**
     * Creates the renderer, wrapping `options.ticker` (or Pixi's shared ticker) in an adapter.
     *
     * @param textureFromSource - Resolves a scene's `texture.source` to a texture, answering `Texture.EMPTY` for an unknown one.
     * @param options - Optional settings; see `PixiV7RendererOptions`.
     */
    constructor(textureFromSource: (source: unknown) => Texture, options: PixiV7RendererOptions = {}) {
        this._textureFromSource = textureFromSource
        this.ticker = new PixiV7TickerAdapter(options.ticker ?? PixiTicker.shared)
    }

    /** Detached: the caller mounts it where the animation should appear. */
    createRootNode(): IRenderRootNode<Container> {
        const node = new PixiV7RenderNode((released) => this._releaseNode(released))
        this._nodes.push(node)
        return node
    }

    /** Called by a node when it is destroyed, so the renderer holds only live ones. */
    protected _releaseNode(node: PixiV7RenderNode): void {
        const index = this._nodes.indexOf(node)
        if (index >= 0) this._nodes.splice(index, 1)
    }

    /**
     * The texture a scene's `texture.source` names. The id must have been published beforehand,
     * with the particle atlas of your entry, where that entry looks it up: `Assets.cache` on
     * PixiJS 7, `utils.TextureCache` on PixiJS 6. An unknown id, or a source that is not a
     * string, resolves to an empty texture. Answers are memoized until `clearTextureCache`, so
     * an id resolved before it was published stays empty until then.
     */
    resolveTexture(source: unknown): ITextureRef {
        const cached = this._textureCache.get(source)
        if (cached) return cached
        // No cast: the lookup always answers with a `Texture`, and a `Texture`
        // is an `ITextureRef`. The cast this replaces was wide enough to
        // launder an `undefined` into the cache and on into the render group.
        const resolved = this._textureFromSource(source)
        this._textureCache.set(source, resolved)
        return resolved
    }

    /** See `IRenderer.clearTextureCache` — what a host calls after republishing an atlas. */
    clearTextureCache(): void {
        this._textureCache.clear()
    }

    destroy(): void {
        // Each destroy releases its own node, so iterate over a copy.
        ;[...this._nodes].forEach((node) => node.destroy())
        this._nodes.length = 0
        this._textureCache.clear()
    }
}
