import type { IParticleGroup, IParticleGroupOptions, IRenderNode, IRenderRootNode } from '../core/rendering'
import { WebGLParticleGroup } from './WebGLParticleGroup'
import { WebGLStage } from './WebGLStage'

/**
 * A node of a playback: its root, which the host mounts on a `WebGLStage`, or the node of one emitter under it.
 * A node holds nothing on the GPU. It is a position, a visibility and one ordered list of what it draws, where
 * child nodes and particle groups share the order, as the children of a PixiJS `Container` do. Its position is
 * not in the vertices: the stage adds up the positions of the nodes above a group when it draws it, so moving an
 * effect rewrites nothing.
 *
 * The effects of a stage are drawn in the order they were mounted; mounting a root again puts it on top. Every
 * change (a position, a visibility, a mount) asks the stage of the root for a draw.
 *
 * Made by `WebGLParticleRenderer.createRootNode` and `createChildNode`, not directly.
 */
export class WebGLRenderNode implements IRenderRootNode<WebGLStage> {
    /**
     * What the node draws, in order: its child nodes and its groups.
     * @internal
     */
    readonly drawList: Array<WebGLRenderNode | WebGLParticleGroup> = []
    /**
     * The root of the playback the node belongs to; a root is its own.
     * @internal
     */
    readonly root: WebGLRenderNode
    /**
     * The stage the root is mounted on, or `null`. Only a root has one.
     * @internal
     */
    mountedOn: WebGLStage | null = null
    /** The renderer that made the node, whose stages it can be mounted on. */
    protected readonly _owner: object
    /** The parent node, or `null` for a root. */
    protected readonly _parent: WebGLRenderNode | null
    /** Called once, from `destroy`, so whoever made this node stops holding it. */
    protected readonly _release: (node: WebGLRenderNode) => void
    /** Whether the node is drawn. */
    protected _visible: boolean = true
    /** Horizontal offset in the parent's coordinates. */
    protected _x: number = 0
    /** Vertical offset in the parent's coordinates. */
    protected _y: number = 0
    /** Set when the stage the root was mounted on is destroyed; never cleared. */
    protected _hostDestroyed: boolean = false
    /** Set by the first `destroy`. */
    protected _destroyed: boolean = false

    /**
     * @param owner - The renderer that makes the node.
     * @param release - Called with the node when it is destroyed.
     * @param parent - The parent node, for the node of an emitter.
     * @internal
     */
    constructor(owner: object, release: (node: WebGLRenderNode) => void, parent: WebGLRenderNode | null = null) {
        this._owner = owner
        this._release = release
        this._parent = parent
        this.root = parent === null ? this : parent.root
    }

    /** Whether the stage this root was mounted on has been destroyed. It stays `true` once it is. */
    get hostDestroyed(): boolean {
        return this._hostDestroyed
    }

    /** Whether the node and everything under it is drawn. Hidden, it keeps its groups and their particles. */
    get visible(): boolean {
        return this._visible
    }
    set visible(value: boolean) {
        if (value === this._visible) return
        this._visible = value
        this.markChanged()
    }

    /** Horizontal offset in CSS pixels, from the parent node or, for a root, from the left edge of the canvas. */
    get x(): number {
        return this._x
    }
    set x(value: number) {
        if (value === this._x) return
        this._x = value
        this.markChanged()
    }

    /** Vertical offset in CSS pixels, from the parent node or, for a root, from the top edge of the canvas. */
    get y(): number {
        return this._y
    }
    set y(value: number) {
        if (value === this._y) return
        this._y = value
        this.markChanged()
    }

    /**
     * Mounts the root on `stage`, on top of what is mounted there, taking it off where it was first. Throws, and
     * leaves the root where it was, when `stage` is not a stage of this renderer or is destroyed.
     */
    mount(stage: WebGLStage): void {
        if (this._destroyed) throw new Error('Perseon - cannot mount a playback whose root was destroyed')
        if (this._parent !== null) throw new Error('Perseon - only the root node of a playback can be mounted')
        if (!(stage instanceof WebGLStage)) {
            throw new Error('Perseon - a playback is mounted on a WebGLStage, made with createStage(canvas)')
        }
        if (stage.isDestroyed) throw new Error('Perseon - cannot mount a playback on a stage that was destroyed')
        if (stage.owner !== this._owner) {
            throw new Error('Perseon - cannot mount a playback on a stage of another renderer')
        }
        this.unmount()
        this.mountedOn = stage
        stage.attachRoot(this)
    }

    /** Takes the root off its stage, keeping it and what it holds. Does nothing when it is not mounted. */
    unmount(): void {
        const stage = this.mountedOn
        if (stage === null) return
        this.mountedOn = null
        stage.detachRoot(this)
    }

    /** Makes the node of one emitter, drawn above what this node already draws. */
    createChildNode(): IRenderNode {
        const child = new WebGLRenderNode(this._owner, (released) => this._forget(released), this)
        this.drawList.push(child)
        this.markChanged()
        return child
    }

    /** Makes the group of one particle layer, drawn above what this node already draws. */
    createParticleGroup(options: IParticleGroupOptions): IParticleGroup {
        const group = new WebGLParticleGroup(this, options)
        this.drawList.push(group)
        return group
    }

    /**
     * Moves one of this node's groups to `index` of its list, which counts the child nodes too. A group of another
     * node is ignored; an index outside the list throws a `RangeError`, as PixiJS's `setChildIndex` does.
     */
    setGroupIndex(group: IParticleGroup, index: number): void {
        const items = this.drawList
        const from = items.indexOf(group as WebGLParticleGroup)
        if (from < 0) return
        if (!Number.isInteger(index) || index < 0 || index >= items.length) {
            throw new RangeError(`Perseon - group index ${index} is out of the range 0 to ${items.length - 1}`)
        }
        if (from === index) return
        items.splice(from, 1)
        items.splice(index, 0, group as WebGLParticleGroup)
        this.markChanged()
    }

    /** Destroys one of this node's groups; a group of another node is ignored. */
    destroyParticleGroup(group: IParticleGroup): void {
        const at = this.drawList.indexOf(group as WebGLParticleGroup)
        if (at < 0) return
        this.drawList.splice(at, 1)
        group.destroy()
        this.markChanged()
    }

    /** Destroys the node, its child nodes and its groups; a mounted root leaves its stage. Idempotent. */
    destroy(): void {
        if (this._destroyed) return
        this._destroyed = true
        // A copy: each child takes itself out of the list.
        for (const item of [...this.drawList]) item.destroy()
        this.drawList.length = 0
        this.markChanged()
        this.unmount()
        this._release(this)
    }

    /**
     * Asks the stage of the root for a draw; a root that is not mounted draws nowhere.
     * @internal
     */
    markChanged(): void {
        const stage = this.root.mountedOn
        if (stage !== null) stage.invalidate()
    }

    /**
     * Called by the stage when it is destroyed under the root: the root is no longer mounted, for good.
     * @internal
     */
    hostGone(): void {
        this._hostDestroyed = true
        this.mountedOn = null
    }

    /** Drops a destroyed child from the list. */
    protected _forget(child: WebGLRenderNode): void {
        const at = this.drawList.indexOf(child)
        if (at < 0) return
        this.drawList.splice(at, 1)
        this.markChanged()
    }
}
