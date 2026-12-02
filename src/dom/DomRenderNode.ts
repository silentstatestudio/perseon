import type { IParticleGroup, IParticleGroupOptions, IRenderNode, IRenderRootNode } from '../core/rendering'
import { DomParticleGroup } from './DomParticleGroup'
import type { DomDefinitions } from './DomParticleGroup'
import type { DomRendererCapabilities } from './DomRendererCapabilities'
import { DomStage } from './DomStage'

/**
 * Makes the `div` of a node or a group: absolutely placed at the origin of its parent, and nothing else. A
 * container carries no `transform`, `opacity`, `z-index`, `will-change`, `contain` or `isolation`: any of them
 * would make a stacking context, which would cut the blend modes of the particles off from the page.
 */
function makeContainer(document: Document): HTMLElement {
    const div = document.createElement('div')
    const style = div.style
    style.position = 'absolute'
    style.left = '0'
    style.top = '0'
    return div
}

/**
 * A node of a playback: its root, which the host mounts on a `DomStage`, or the node of one emitter under it.
 * Each is a `div` of the page. A node is a position (its `left` and `top`, never a transform, which would make a
 * stacking context and shut the blending of its particles in), a visibility (`display: none` when hidden) and one
 * ordered list of what it draws, where child nodes and particle groups share the order, as the children of a
 * PixiJS `Container` do. The order of the list is the order of the `div`s in the page, which is the order they
 * are drawn in. Moving a node rewrites no particle.
 *
 * The effects of a stage are drawn in the order they were mounted; mounting a root again puts it on top.
 *
 * Made by `DomParticleRenderer.createRootNode` and `createChildNode`, not directly.
 */
export class DomRenderNode implements IRenderRootNode<DomStage> {
    /**
     * The `div` of the node.
     * @internal
     */
    readonly element: HTMLElement
    /**
     * What the node draws, in order: its child nodes and its groups.
     * @internal
     */
    readonly drawList: Array<DomRenderNode | DomParticleGroup> = []
    /**
     * The stage the root is mounted on, or `null`. Only a root has one.
     * @internal
     */
    mountedOn: DomStage | null = null
    /** The renderer that made the node, whose stages it can be mounted on. */
    protected readonly _owner: object
    /** What the renderer can blend, which the groups write their mode by. */
    protected readonly _capabilities: DomRendererCapabilities
    /** The changes of the definitions of the renderer, which the groups follow. */
    protected readonly _definitions: DomDefinitions
    /** The parent node, or `null` for a root. */
    protected readonly _parent: DomRenderNode | null
    /** Called once, from `destroy`, so whoever made this node stops holding it. */
    protected readonly _release: (node: DomRenderNode) => void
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
     * @param capabilities - What that renderer can blend.
     * @param definitions - The changes of the definitions of that renderer.
     * @param release - Called with the node when it is destroyed.
     * @param parent - The parent node, for the node of an emitter.
     * @internal
     */
    constructor(
        owner: object,
        capabilities: DomRendererCapabilities,
        definitions: DomDefinitions,
        release: (node: DomRenderNode) => void,
        parent: DomRenderNode | null = null,
    ) {
        this._owner = owner
        this._capabilities = capabilities
        this._definitions = definitions
        this._release = release
        this._parent = parent
        // A root is made apart, with the document of the page; a child with the one its parent is in now.
        this.element = makeContainer(parent === null ? document : parent.element.ownerDocument)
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
        this.element.style.display = value ? '' : 'none'
    }

    /** Horizontal offset in CSS pixels, from the parent node or, for a root, from the left edge of the element of the stage. */
    get x(): number {
        return this._x
    }
    set x(value: number) {
        if (value === this._x) return
        this._x = value
        this.element.style.left = `${value}px`
    }

    /** Vertical offset in CSS pixels, from the parent node or, for a root, from the top edge of the element of the stage. */
    get y(): number {
        return this._y
    }
    set y(value: number) {
        if (value === this._y) return
        this._y = value
        this.element.style.top = `${value}px`
    }

    /**
     * Mounts the root on `stage`, on top of what is mounted there, taking it off where it was first. Throws, and
     * leaves the root where it was, when `stage` is not a stage of this renderer or is destroyed.
     */
    mount(stage: DomStage): void {
        if (this._destroyed) throw new Error('Perseon - cannot mount a playback whose root was destroyed')
        if (this._parent !== null) throw new Error('Perseon - only the root node of a playback can be mounted')
        if (!(stage instanceof DomStage)) {
            throw new Error('Perseon - a playback is mounted on a DomStage, made with createStage(element)')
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
        const child = new DomRenderNode(
            this._owner,
            this._capabilities,
            this._definitions,
            (released) => this._forget(released),
            this,
        )
        this.drawList.push(child)
        this.element.appendChild(child.element)
        return child
    }

    /** Makes the group of one particle layer, drawn above what this node already draws. */
    createParticleGroup(options: IParticleGroupOptions): IParticleGroup {
        const container = makeContainer(this.element.ownerDocument)
        const group = new DomParticleGroup(
            container,
            this._capabilities.cssBlendMode(options.blendMode),
            this._definitions,
        )
        this.drawList.push(group)
        this.element.appendChild(container)
        return group
    }

    /**
     * Moves one of this node's groups to `index` of its list, which counts the child nodes too, and its `div`
     * with it. A group of another node is ignored; an index outside the list throws a `RangeError`, as PixiJS's
     * `setChildIndex` does.
     */
    setGroupIndex(group: IParticleGroup, index: number): void {
        const items = this.drawList
        const from = items.indexOf(group as DomParticleGroup)
        if (from < 0) return
        if (!Number.isInteger(index) || index < 0 || index >= items.length) {
            throw new RangeError(`Perseon - group index ${index} is out of the range 0 to ${items.length - 1}`)
        }
        if (from === index) return
        const moved = group as DomParticleGroup
        items.splice(from, 1)
        items.splice(index, 0, moved)
        const next = items[index + 1]
        this.element.insertBefore(moved.element, next === undefined ? null : next.element)
    }

    /** Destroys one of this node's groups and takes its `div` out; a group of another node is ignored. */
    destroyParticleGroup(group: IParticleGroup): void {
        const at = this.drawList.indexOf(group as DomParticleGroup)
        if (at < 0) return
        this.drawList.splice(at, 1)
        group.destroy()
    }

    /** Destroys the node, its child nodes and its groups, and takes its `div` out; a mounted root leaves its stage. Idempotent. */
    destroy(): void {
        if (this._destroyed) return
        this._destroyed = true
        // A copy: each child takes itself out of the list.
        for (const item of [...this.drawList]) item.destroy()
        this.drawList.length = 0
        this.unmount()
        this.element.remove()
        this._release(this)
    }

    /**
     * Called by the stage when it is destroyed under the root: the root is no longer mounted, for good. Its `div`
     * left the page with the one of the stage.
     * @internal
     */
    hostGone(): void {
        this._hostDestroyed = true
        this.mountedOn = null
    }

    /** Drops a destroyed child from the list. */
    protected _forget(child: DomRenderNode): void {
        const at = this.drawList.indexOf(child)
        if (at >= 0) this.drawList.splice(at, 1)
    }
}
