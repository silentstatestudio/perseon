import { Container } from 'pixi.js'
import type { IParticleGroup, IParticleGroupOptions, IRenderNode, IRenderRootNode } from '../core/rendering'
import { PixiV7ParticleGroup } from './PixiV7ParticleGroup'

/**
 * One emitter's node in the PixiJS 6 or 7 scene graph: a plain `Container` whose
 * children are that emitter's Particle Layer groups, in z-order.
 *
 * Destroying a node releases it from the renderer that created it, so a scene
 * that adds and removes emitters leaves nothing behind. Destroy is idempotent —
 * a renderer tearing down after the engine already did must be a no-op.
 */
export class PixiV7RenderNode implements IRenderRootNode<Container> {
    /**
     * The Pixi `Container` this node wraps. It is created with the node and destroyed when the node is destroyed.
     */
    public readonly container: Container = new Container()

    /** The particle groups created through this node and not yet removed with `destroyParticleGroup`. They are destroyed with it. */
    protected _groups: PixiV7ParticleGroup[] = []
    /** Child nodes (an emitter's, when this is a playback root). */
    protected _children: PixiV7RenderNode[] = []
    /**
     * Callback run once, from `destroy`, so whoever created this node (the renderer for a root, the parent node for a child) stops tracking it.
     */
    protected _release: (node: PixiV7RenderNode) => void
    /** Set by the first `destroy`, so that later calls do nothing. */
    protected _destroyed: boolean = false

    /**
     * Creates the node with an empty Pixi container.
     *
     * @param release - Called with this node when it is destroyed, so its creator can drop it.
     */
    constructor(release: (node: PixiV7RenderNode) => void) {
        this._release = release
    }

    get hostDestroyed(): boolean {
        return this.container.destroyed
    }

    /** Whether the node's container is shown. Hidden, Pixi draws neither it nor anything under it. */
    get visible(): boolean {
        return this.container.visible
    }
    set visible(value: boolean) {
        this.container.visible = value
    }

    /** Horizontal position of the node's container, in its parent's local coordinates. */
    get x(): number {
        return this.container.x
    }
    set x(value: number) {
        this.container.x = value
    }

    /** Vertical position of the node's container, in its parent's local coordinates. */
    get y(): number {
        return this.container.y
    }
    set y(value: number) {
        this.container.y = value
    }

    /**
     * Attach under a host container, moving the node if it was mounted
     * elsewhere — `addChild` already reparents, so a pooled playback replayed
     * under a different container needs nothing more.
     *
     * Only a playback's root is ever mounted; an emitter's child node is
     * parented by `createChildNode` and never leaves.
     */
    mount(parent: Container): void {
        parent.addChild(this.container)
    }

    unmount(): void {
        // `removeChild` on the parent, which is all `removeFromParent()` does.
        this.container.parent?.removeChild(this.container)
    }

    createChildNode(): IRenderNode {
        // Released into THIS node's list, not the renderer's: the renderer only
        // ever tracks roots, and a child that outlived its bookkeeping would
        // leave its groups undestroyed when the root goes.
        const node = new PixiV7RenderNode((released) => this._releaseChild(released))
        this.container.addChild(node.container)
        this._children.push(node)
        return node
    }

    /**
     * Drops a destroyed child node from this node's list. It is the release callback `createChildNode` hands to each child.
     */
    protected _releaseChild(node: PixiV7RenderNode): void {
        const index = this._children.indexOf(node)
        if (index >= 0) this._children.splice(index, 1)
    }

    createParticleGroup(options: IParticleGroupOptions): IParticleGroup {
        const group = new PixiV7ParticleGroup(options)
        this.container.addChild(group.container)
        this._groups.push(group)
        return group
    }

    setGroupIndex(group: IParticleGroup, index: number): void {
        const pixiGroup = group as PixiV7ParticleGroup
        if (pixiGroup.container.parent !== this.container) return
        this.container.setChildIndex(pixiGroup.container, index)
    }

    destroyParticleGroup(group: IParticleGroup): void {
        const index = this._groups.indexOf(group as PixiV7ParticleGroup)
        // Only ours to destroy — the same rule `setGroupIndex` follows. Destroying
        // another node's group would leave that node holding a destroyed one and
        // destroying it a second time in its own teardown, which is exactly the
        // dead reference this method exists to prevent.
        if (index < 0) return
        this._groups.splice(index, 1)
        // Destroying the container is also what takes it out of this node's
        // children, so the groups above it compact down on their own and their
        // sibling indices stay the ones `setGroupIndex` addresses.
        group.destroy()
    }

    destroy(): void {
        if (this._destroyed) return
        this._destroyed = true
        // Copies: each destroy releases itself out of the list it is in.
        ;[...this._children].forEach((child) => child.destroy())
        this._children.length = 0
        this._groups.forEach((group) => group.destroy())
        this._groups.length = 0
        this.container.destroy()
        this._release(this)
    }
}
