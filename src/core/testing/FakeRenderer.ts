import type { IRenderer, IRenderRootNode, ITextureRef } from '../rendering'
import type { FakeParticleGroup } from './FakeParticleGroup'
import { FakeRenderNode } from './FakeRenderNode'
import { FakeTicker } from './FakeTicker'

/**
 * In-memory IRenderer for tests, so the engine can be driven without
 * instantiating any PixiJS Container, Particle, or Texture.
 */
export class FakeRenderer implements IRenderer {
    public readonly ticker = new FakeTicker()
    /** The root nodes created through `createRootNode` that have not been destroyed. */
    public nodes: FakeRenderNode[] = []
    /** The texture references handed out so far, by source, until `clearTextureCache` or `destroy`. */
    public textureCache: Map<unknown, ITextureRef> = new Map()
    /** Whether `destroy` has been called. */
    public destroyed = false

    /** Every emitter node, across every playback root. */
    get emitterNodes(): FakeRenderNode[] {
        return this.nodes.flatMap((node) => node.children)
    }

    /** Every group of every node, in creation order. */
    get groups(): FakeParticleGroup[] {
        return this.nodes.flatMap((node) => [node, ...node.children].flatMap((n) => n.groups))
    }

    createRootNode(): IRenderRootNode {
        const node = new FakeRenderNode((released) => this._releaseNode(released))
        this.nodes.push(node)
        return node
    }

    /** Mirrors the adapters: a destroyed node stops being a live one. */
    protected _releaseNode(node: FakeRenderNode): void {
        const index = this.nodes.indexOf(node)
        if (index >= 0) this.nodes.splice(index, 1)
    }

    /** Returns a 1x1 texture reference for any source, the same one each time for the same source. */
    resolveTexture(source: unknown): ITextureRef {
        const cached = this.textureCache.get(source)
        if (cached) return cached
        // Fake textures expose stable dimensions so the AABB containment math
        // produces non-degenerate values in tests that exercise regions.
        const reference: ITextureRef = { width: 1, height: 1 }
        this.textureCache.set(source, reference)
        return reference
    }

    clearTextureCache(): void {
        this.textureCache.clear()
    }

    destroy(): void {
        this.destroyed = true
        // Each destroy releases its own node, so iterate over a copy.
        ;[...this.nodes].forEach((node) => node.destroy())
        this.nodes.length = 0
        this.textureCache.clear()
    }
}
