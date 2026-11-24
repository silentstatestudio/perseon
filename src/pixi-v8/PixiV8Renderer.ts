import { Container, Ticker as PixiTicker } from 'pixi.js'
import type { IRenderer, IRenderRootNode, IRendererCapabilities, ITextureRef, ITicker } from '../core/rendering'
import { PixiV8RendererCapabilities } from './PixiV8RendererCapabilities'
import { PixiV8RenderNode } from './PixiV8RenderNode'
import { PixiV8TickerAdapter } from './PixiV8TickerAdapter'
import { textureFromSource } from './textureLoader'

/** Options for `PixiV8Renderer`. */
export interface PixiV8RendererOptions {
    /**
     * Optional Pixi v8 `Ticker` to drive engine updates. When omitted,
     * `Ticker.shared` is used.
     */
    ticker?: PixiTicker
}

/**
 * PixiJS v8 implementation of `IRenderer`. Creates one detached root
 * `PixiV8RenderNode` per playback, which the host mounts; each emitter gets a
 * child node holding its layer groups (`ParticleContainer`s).
 */
export class PixiV8Renderer implements IRenderer<Container> {
    /** An adapter over `options.ticker`, or over Pixi's shared one, that drives the engine's updates. */
    public readonly ticker: ITicker
    /** What this backend does with each blend mode — see `IRendererCapabilities`. */
    public readonly capabilities: IRendererCapabilities = new PixiV8RendererCapabilities()
    /**
     * Textures already resolved, keyed by the `source` value given to `resolveTexture`. Emptied by `clearTextureCache` and `destroy`.
     */
    protected _textureCache: Map<unknown, ITextureRef> = new Map()
    /**
     * The root nodes this renderer created and that are still alive, so `destroy` can tear them down. A node leaves the list when it is destroyed.
     */
    protected _nodes: PixiV8RenderNode[] = []

    /**
     * Creates the renderer, wrapping `options.ticker` (or Pixi's shared ticker) in an adapter.
     *
     * @param options - Optional settings; see `PixiV8RendererOptions`.
     */
    constructor(options: PixiV8RendererOptions = {}) {
        this.ticker = new PixiV8TickerAdapter(options.ticker ?? PixiTicker.shared)
    }

    /** Detached: the caller mounts it where the animation should appear. */
    createRootNode(): IRenderRootNode<Container> {
        const node = new PixiV8RenderNode((released) => this._releaseNode(released))
        this._nodes.push(node)
        return node
    }

    /** Called by a node when it is destroyed, so the renderer holds only live ones. */
    protected _releaseNode(node: PixiV8RenderNode): void {
        const index = this._nodes.indexOf(node)
        if (index >= 0) this._nodes.splice(index, 1)
    }

    /**
     * The texture a scene's `texture.source` names. The id must have been published to
     * Pixi's `Assets.cache` beforehand (see `PixiV8ParticleAtlas`); an unknown id, or a
     * source that is not a string, resolves to an empty texture. Answers are memoized
     * until `clearTextureCache`, so an id resolved before it was published stays empty
     * until then.
     */
    resolveTexture(source: unknown): ITextureRef {
        const cached = this._textureCache.get(source)
        if (cached) return cached
        // No cast: `textureFromSource` always answers with a `Texture`, and a
        // `Texture` is an `ITextureRef`. The cast this replaces was wide enough
        // to launder an `undefined` into the cache and on into the render group.
        const resolved = textureFromSource(source)
        this._textureCache.set(source, resolved)
        return resolved
    }

    /** See `IRenderer.clearTextureCache` — what a host calls after republishing an atlas. */
    clearTextureCache(): void {
        this._textureCache.clear()
    }

    /** Destroys every root node this renderer created and empties its texture cache. */
    destroy(): void {
        // Each destroy releases its own node, so iterate over a copy.
        ;[...this._nodes].forEach((node) => node.destroy())
        this._nodes.length = 0
        this._textureCache.clear()
    }
}
