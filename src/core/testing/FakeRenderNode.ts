import type { IParticleGroup, IParticleGroupOptions, IRenderNode, IRenderRootNode } from '../rendering'
import { FakeParticleGroup } from './FakeParticleGroup'

/**
 * In-memory `IRenderNode` for tests: records its groups and their z-order, and
 * releases itself from its renderer on destroy, exactly as the Pixi adapters do
 * — so a leaked node shows up as a live node the renderer still holds.
 */
export class FakeRenderNode implements IRenderRootNode {
    public visible = true
    public x = 0
    public y = 0
    /** The groups this node created and still holds, in z-order. After `destroy` they stay listed, destroyed, for inspection. */
    public groups: FakeParticleGroup[] = []
    /** Whether `destroy` has been called. */
    public destroyed = false

    /** Called once, at the end of `destroy`, so the owner can stop tracking this node. */
    protected _release: (node: FakeRenderNode) => void

    /** The same flag as `destroyed`, under the name of `IRenderRootNode`. */
    public get hostDestroyed(): boolean {
        return this.destroyed
    }

    /** Creates a detached, visible node at (0, 0). `release` is called when the node is destroyed. */
    constructor(release: (node: FakeRenderNode) => void = () => {}) {
        this._release = release
    }

    /** Whatever a test mounted this under, or `undefined` while detached. */
    public parent: unknown = undefined
    /** The child nodes created through `createChildNode` and not yet destroyed. */
    public children: FakeRenderNode[] = []

    mount(parent: unknown): void {
        this.parent = parent
    }

    unmount(): void {
        this.parent = undefined
    }

    createChildNode(): IRenderNode {
        const node = new FakeRenderNode((released) => {
            const index = this.children.indexOf(released)
            if (index >= 0) this.children.splice(index, 1)
        })
        this.children.push(node)
        return node
    }

    createParticleGroup(options: IParticleGroupOptions): IParticleGroup {
        const group = new FakeParticleGroup(options)
        this.groups.push(group)
        return group
    }

    setGroupIndex(group: IParticleGroup, index: number): void {
        const current = this.groups.indexOf(group as FakeParticleGroup)
        if (current < 0) return
        const [moved] = this.groups.splice(current, 1)
        this.groups.splice(index, 0, moved)
    }

    destroyParticleGroup(group: IParticleGroup): void {
        const index = this.groups.indexOf(group as FakeParticleGroup)
        // Ignores a group it does not own, like the real adapters — a double
        // that destroyed one would hide the bug instead of catching it.
        if (index < 0) return
        this.groups.splice(index, 1)
        group.destroy()
    }

    destroy(): void {
        if (this.destroyed) return
        this.destroyed = true
        // Cascades like both Pixi adapters: a leak assertion driven through
        // `renderer.destroy()` is worthless if the double stops at the root.
        // Copies, since each child releases itself out of the list.
        ;[...this.children].forEach((child) => child.destroy())
        // Whatever is still listed here was never removed layer by layer, so
        // this is the cascade: destroyed in place, and left inspectable, which a
        // test double should be. Children do NOT stay: each one splices itself
        // out through the release callback, mirroring both adapters.
        this.groups.forEach((group) => group.destroy())
        this._release(this)
    }
}
