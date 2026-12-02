import type { IParticleGroup, IParticleGroupOptions, IRenderNode, IRenderRootNode } from '../core/rendering'
import { PHASER_SKIP_BLEND_CHECK } from './blendModes'
import { PhaserParticleGroup } from './PhaserParticleGroup'
import type {
    PhaserContainer,
    PhaserContainerLike,
    PhaserFrameLike,
    PhaserParent,
    PhaserSceneLike,
} from './phaserTypes'

/**
 * Takes `object` out of the container it is in, or off the display list (of the scene or of a layer) it is on.
 *
 * `Container.remove` alone is not enough in Phaser 3.80 and later (still so in 4.2.1): it puts the child back on the
 * scene's display list, and the listener `Container.add` registered on the child stays, one more per cycle. So the
 * listener is taken off by hand, where the container has it, and the object is taken off the display list after.
 */
export function detachFromParent(object: PhaserContainer): void {
    const parent = object.parentContainer
    if (parent !== null) {
        parent.remove(object)
        if (typeof parent.onChildDestroyed === 'function') object.off('destroy', parent.onChildDestroyed, parent)
    }
    object.removeFromDisplayList()
}

/**
 * A node of a playback in a Phaser scene: a `Container`. The root of a playback is one, which the host mounts in
 * the scene, in a `Container` or in a `Layer`; each emitter has one under the root; each particle layer is a group
 * under its emitter's, in the order the layers are drawn.
 *
 * A Phaser object cannot change scene, so a root is mounted only under a parent of the scene its renderer was
 * built over. Mounted on the scene, the root is at depth 0 of the scene's display list: to order an effect among
 * the game's objects, mount it in a `Layer` or a `Container` of the game. Destroying a node releases it from what
 * created it; destroying it again does nothing.
 *
 * Created by `PhaserRenderer.createRootNode` and `createChildNode`, not directly.
 */
export class PhaserRenderNode implements IRenderRootNode<PhaserParent> {
    /** The node's container. */
    protected readonly _container: PhaserContainer
    /** The scene the node draws in. */
    protected readonly _scene: PhaserSceneLike
    /** Every group alive under the renderer that made this node, which it tells when a texture is removed. */
    protected readonly _liveGroups: Set<PhaserParticleGroup>
    /** Phaser's transparent frame, which the groups draw instead of a frame whose texture was removed. */
    protected readonly _empty: PhaserFrameLike
    /** The groups made through this node and not destroyed yet. */
    protected readonly _groups: PhaserParticleGroup[] = []
    /** The child nodes (an emitter's each, when this is a root). */
    protected readonly _children: PhaserRenderNode[] = []
    /** Called once, from `destroy`, so whoever made this node stops holding it. */
    protected readonly _release: (node: PhaserRenderNode) => void
    /** Set by the first `destroy`. */
    protected _destroyed: boolean = false

    /**
     * Makes the node's container: detached for a root, under `parent` for an emitter's node.
     *
     * @param scene - The scene the node draws in.
     * @param liveGroups - Where the groups of the node are kept while they are alive, for the renderer.
     * @param empty - Phaser's transparent `__DEFAULT` frame, for the groups.
     * @param release - Called with this node when it is destroyed.
     * @param parent - The container of the root, for an emitter's node.
     */
    constructor(
        scene: PhaserSceneLike,
        liveGroups: Set<PhaserParticleGroup>,
        empty: PhaserFrameLike,
        release: (node: PhaserRenderNode) => void,
        parent?: PhaserContainerLike,
    ) {
        this._scene = scene
        this._liveGroups = liveGroups
        this._empty = empty
        this._release = release
        // `blendMode` in the config: `make.container` would give the node `NORMAL`, which WebGL imposes on the layers.
        this._container = scene.make.container({ blendMode: PHASER_SKIP_BLEND_CHECK }, false) as PhaserContainer
        parent?.add(this._container)
    }

    /** The node's container. */
    get container(): PhaserContainerLike {
        return this._container
    }

    /** Whether the host took the root away: its container was destroyed, by the host or with the scene. */
    get hostDestroyed(): boolean {
        return this._container.scene === undefined
    }

    /** Whether the node's container is drawn. Hidden, it keeps its groups and their particles. */
    get visible(): boolean {
        return this._container.visible
    }
    set visible(value: boolean) {
        this._container.visible = value
    }

    /** Horizontal position of the node's container, in its parent's coordinates. */
    get x(): number {
        return this._container.x
    }
    set x(value: number) {
        this._container.x = value
    }

    /** Vertical position of the node's container, in its parent's coordinates. */
    get y(): number {
        return this._container.y
    }
    set y(value: number) {
        this._container.y = value
    }

    /**
     * Mounts the root under `parent`, taking it out of where it was first. Throws, and leaves the root where it
     * was, if `parent` belongs to another scene, or if the root was destroyed.
     */
    mount(parent: PhaserParent): void {
        const scene = this._container.scene
        if (scene === undefined) throw new Error('Perseon - cannot mount a playback whose root was destroyed')
        const onScene = 'sys' in parent
        if ((onScene ? parent : parent.scene) !== scene) {
            throw new Error("Perseon - cannot mount a playback under a parent of another scene than its renderer's")
        }
        this.unmount()
        if (onScene) this._container.addToDisplayList()
        else parent.add(this._container)
    }

    /** Takes the root out of where it is mounted, keeping it alive. */
    unmount(): void {
        if (this._container.scene === undefined) return
        detachFromParent(this._container)
    }

    /** Makes the node of one emitter, under this one. */
    createChildNode(): IRenderNode {
        const node = new PhaserRenderNode(
            this._scene,
            this._liveGroups,
            this._empty,
            (released) => this._releaseChild(released),
            this._container,
        )
        this._children.push(node)
        return node
    }

    /** Makes the group of one particle layer, drawn above the groups made before it. */
    createParticleGroup(options: IParticleGroupOptions): IParticleGroup {
        const group = new PhaserParticleGroup(this._scene, this._container, options, this._empty)
        this._groups.push(group)
        this._liveGroups.add(group)
        return group
    }

    /** Moves one of this node's groups to `index` among them; throws when `index` is out of the list, as Phaser does. A group of another node is ignored. */
    setGroupIndex(group: IParticleGroup, index: number): void {
        if (!this._groups.includes(group as PhaserParticleGroup)) return
        this._container.moveTo((group as PhaserParticleGroup).container, index)
    }

    /** Destroys one of this node's groups; the ones above it come down a place. A group of another node is ignored. */
    destroyParticleGroup(group: IParticleGroup): void {
        const index = this._groups.indexOf(group as PhaserParticleGroup)
        if (index < 0) return
        this._groups.splice(index, 1)
        this._liveGroups.delete(group as PhaserParticleGroup)
        // Destroying the container is what takes it out of this node's list.
        group.destroy()
    }

    /** Destroys the node, its child nodes, their groups and their images. */
    destroy(): void {
        if (this._destroyed) return
        this._destroyed = true
        // Copies: each child releases itself from the list.
        for (const child of [...this._children]) child.destroy()
        for (const group of this._groups) {
            this._liveGroups.delete(group)
            group.destroy()
        }
        this._groups.length = 0
        this._container.destroy()
        this._release(this)
    }

    /** Drops a destroyed child node from this node's list. */
    protected _releaseChild(node: PhaserRenderNode): void {
        const index = this._children.indexOf(node)
        if (index >= 0) this._children.splice(index, 1)
    }
}
