import type { IRenderer, IRenderRootNode, ITextureRef } from '../core/rendering'
import { publishedFrame } from './frameRegistry'
import type { PhaserParticleGroup } from './PhaserParticleGroup'
import { PhaserRenderNode } from './PhaserRenderNode'
import { PhaserRendererCapabilities } from './PhaserRendererCapabilities'
import { PhaserTextureRef } from './PhaserTextureRef'
import { PhaserTickerAdapter } from './PhaserTickerAdapter'
import type { PhaserFrameLike, PhaserParent, PhaserSceneLike } from './phaserTypes'

/** The texture Phaser keeps in every game as a transparent placeholder. */
const EMPTY_TEXTURE_KEY = '__DEFAULT'
/** The event the texture manager emits after it destroyed a texture. */
const REMOVE_TEXTURE = 'removetexture'

/** Options for `PhaserRenderer`. */
export interface PhaserRendererOptions {
    /** The scene the renderer draws in. Its playbacks are mounted under this scene or objects of it. */
    scene: PhaserSceneLike
}

/**
 * The renderer of the Phaser adapter, for Phaser 3 and 4: one detached root node per playback, which the host
 * mounts in the scene, a `Container` or a `Layer`, one node per emitter under it, and one group per particle layer.
 * Everything is made with the scene's own factory (`scene.make`), so the adapter needs nothing from `phaser`.
 *
 * A texture id resolves, in this order, to a frame published by `PhaserParticleAtlas` in the game, to the key of a
 * texture the game loaded (its whole image), or to the empty texture. Nothing is fetched. Answers are memoized
 * until `clearTextureCache`.
 *
 * Phaser's Canvas renderer does not apply the color of a particle (its tint is WebGL only); alpha, scale, rotation
 * and blend modes it does. In a game that does not draw (`HEADLESS`) there are no capabilities.
 *
 * When the game removes a texture while particles show it, those particles and the memoized answers move to the
 * empty texture, since Phaser fails to draw a removed one: they show nothing until the host clears the cache and
 * rebuilds the effects, as with PixiJS.
 *
 * The renderer is not tied to the life of the scene; whoever builds it destroys it. `Perseon` does that for its
 * own when the scene shuts down.
 */
export class PhaserRenderer implements IRenderer<PhaserParent> {
    /** The scene clock: `postupdate` of the scene. */
    public readonly ticker: PhaserTickerAdapter
    /** What the renderer the game draws with can do; absent when the game does not draw (`HEADLESS`). */
    public readonly capabilities?: PhaserRendererCapabilities
    /** The scene the renderer draws in. */
    protected readonly _scene: PhaserSceneLike
    /** The 1×1 empty texture, over Phaser's transparent `__DEFAULT`. */
    protected readonly _empty: PhaserTextureRef
    /** Answers of `resolveTexture`, by source, until `clearTextureCache`. */
    protected readonly _textureCache: Map<string, PhaserTextureRef> = new Map()
    /** The root nodes made here and still alive. */
    protected readonly _nodes: PhaserRenderNode[] = []
    /** Every group alive under the roots made here. */
    protected readonly _liveGroups: Set<PhaserParticleGroup> = new Set()
    /** Moves what showed a removed texture to the empty one. */
    protected readonly _onTextureRemoved = (): void => {
        const empty = this._empty.frame
        for (const texture of this._textureCache.values()) if (texture.frame.source === null) texture.frame = empty
        for (const group of this._liveGroups) group.dropDeadFrames(empty)
    }

    /**
     * Creates the renderer over a scene, with a ticker on its clock and the capabilities of the renderer it draws with.
     *
     * @param options - The scene to draw in; see `PhaserRendererOptions`.
     */
    constructor(options: PhaserRendererOptions) {
        const { scene } = options
        this._scene = scene
        this.ticker = new PhaserTickerAdapter(scene)
        const renderer = scene.sys.renderer
        if (renderer !== null) this.capabilities = new PhaserRendererCapabilities(renderer)
        this._empty = new PhaserTextureRef(scene.sys.textures.getFrame(EMPTY_TEXTURE_KEY) as PhaserFrameLike, 1, 1)
        scene.sys.textures.on(REMOVE_TEXTURE, this._onTextureRemoved)
    }

    /** A new root node, on no list: the host mounts it where the playback should appear. */
    createRootNode(): IRenderRootNode<PhaserParent> {
        const node = new PhaserRenderNode(this._scene, this._liveGroups, this._empty.frame, (released) =>
            this._releaseNode(released),
        )
        this._nodes.push(node)
        return node
    }

    /**
     * The texture `source` names: a frame a `PhaserParticleAtlas` published in this game, else the whole image of
     * a texture the game loaded under that key, else the empty texture. A source that is not a string, or is
     * blank, is the empty texture. Memoized until `clearTextureCache`, so an id asked for before it was published
     * stays empty until then.
     */
    resolveTexture(source: unknown): ITextureRef {
        if (typeof source !== 'string') return this._empty
        const cached = this._textureCache.get(source)
        if (cached !== undefined) return cached
        const resolved = this._lookUp(source.trim())
        this._textureCache.set(source, resolved)
        return resolved
    }

    /** See `IRenderer.clearTextureCache`: what a host calls after it republished an atlas or replaced a texture. */
    clearTextureCache(): void {
        this._textureCache.clear()
    }

    /** Destroys the root nodes made here that are alive, empties the texture cache and stops listening to the game's textures. */
    destroy(): void {
        // Copies: each node releases itself from the list.
        for (const node of [...this._nodes]) node.destroy()
        this._nodes.length = 0
        this._liveGroups.clear()
        this._textureCache.clear()
        this._scene.sys.textures.off(REMOVE_TEXTURE, this._onTextureRemoved)
    }

    /** A new reference to the frame `id` names, or the empty texture. */
    protected _lookUp(id: string): PhaserTextureRef {
        if (id === '') return this._empty
        const textures = this._scene.sys.textures
        const frame = publishedFrame(textures, id) ?? (textures.exists(id) ? textures.getFrame(id) : undefined)
        // A frame whose texture was removed under the atlas that published it would fail to draw.
        return frame === undefined || frame.source === null ? this._empty : new PhaserTextureRef(frame)
    }

    /** Called by a root node when it is destroyed. */
    protected _releaseNode(node: PhaserRenderNode): void {
        const index = this._nodes.indexOf(node)
        if (index >= 0) this._nodes.splice(index, 1)
    }
}
