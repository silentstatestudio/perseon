// Maintainers: no `pixi.js` (or any other rendering library) import belongs in this file.

/**
 * Renderer-agnostic contracts: these interfaces name no rendering library, and
 * each adapter implements them.
 */

import type { ParticleBlendMode } from '../types'
import type { IRendererCapabilities } from './rendererCapabilities'

/** Opaque reference to a renderer-resolved texture resource. */
export interface ITextureRef {
    /** Width of the texture, in the units it is drawn at (in Pixi, image pixels divided by the texture's resolution). */
    readonly width: number
    /** Height of the texture, in the same units as `width`. */
    readonly height: number
}

/** Geometric containment test, used for spawn areas and regions. */
export interface IShape {
    /** Whether the point (`x`, `y`) lies inside the shape, in the same coordinate space the shape is defined in. */
    contains(x: number, y: number): boolean
}

/** Frame ticker abstraction (Pixi.Ticker, requestAnimationFrame, etc.). */
export interface ITicker {
    /**
     * Calls `fn` on every frame, with the time since the previous frame in milliseconds. The engine counts at
     * most 0.1 s of each frame, or one interval of its `maxUpdateRate` when that is longer: a frame that took
     * longer, such as one after the tab was in the background, does not simulate the whole gap.
     */
    add(fn: (deltaMS: number) => void): void
    /** Stops calling `fn`; the same function that was passed to `add`. */
    remove(fn: (deltaMS: number) => void): void
}

/**
 * Visual state of a particle read by the renderer each frame.
 * The engine writes these fields; the renderer mirrors them to its backend.
 */
export interface IParticleVisualState {
    /** Horizontal position, in the local coordinates of the node the particle is drawn under. */
    x: number
    /** Vertical position, in the same coordinates as `x`. */
    y: number
    /** Horizontal scale factor: 1 draws the texture at its own width. */
    scaleX: number
    /** Vertical scale factor: 1 draws the texture at its own height. */
    scaleY: number
    /** Rotation, in radians, around the anchor. */
    rotation: number
    /** Opacity, from 0 (invisible) to 1 (opaque). */
    alpha: number
    /** Color multiplied over the texture, as a `0xRRGGBB` number; `0xffffff` leaves it as it is. */
    tint: number
    /** Horizontal anchor as a fraction of the texture's width; 0.5 is the center. */
    anchorX: number
    /** Vertical anchor as a fraction of the texture's height; 0.5 is the center. */
    anchorY: number
    /**
     * The texture to draw, as returned by `IRenderer.resolveTexture`. With the Pixi
     * adapters, every particle of one layer must use frames of the same image.
     */
    texture: ITextureRef
    /**
     * Opaque backend slot. A render adapter may stash the object mirroring this
     * particle (e.g. its `Pixi.Particle`) here so the per-frame sync reads a
     * direct field instead of a per-particle map lookup in the hot loop. Typed
     * `unknown` to keep this file renderer-agnostic. A particle belongs to a
     * single render group at a time, so one slot suffices; the adapter sets it
     * on add and clears it on remove/reset.
     */
    renderHandle?: unknown
}

/** What a node needs to know to create a particle group: which per-particle properties change at runtime and how the group is composited. */
export interface IParticleGroupOptions {
    /** Which per-particle properties change at runtime. A backend can use it to keep the ones declared `false` in static buffers, so a particle's value for them should not be expected to update after it is added. */
    dynamicProperties: {
        /** Scale, anchor and texture size (the corners of each particle's quad) change at runtime. Position is updated every frame regardless. */
        vertex: boolean
        /** Rotation changes at runtime. */
        rotation: boolean
        /** tint/alpha change at runtime. */
        color: boolean
        /** Sprite-sheet (texture frame changes at runtime). */
        uvs: boolean
    }
    /**
     * Compositing mode for the group's container. Defaults to `'normal'` when
     * omitted. Blend is a container-level property (the GPU sets it per draw
     * call, not per instance), so the engine creates one group per Particle
     * Layer, each with a fixed blend mode.
     */
    blendMode?: ParticleBlendMode
}

/**
 * A render group is a sub-buffer/sub-container owned by a single Particle Layer
 * of an emitter. The engine asks the renderer for one per layer in its
 * constructor — the creation order sets the z-order between layers — and uses it
 * to insert, remove, and flush per-frame state. Each group tracks its own live
 * particles, so `syncFrame` takes no argument.
 */
export interface IParticleGroup {
    /** Number of live particles currently in this group. */
    readonly size: number
    /**
     * A group is created visible. Hidden, the renderer draws none of its
     * particles; it still holds them and `syncFrame` still runs.
     */
    visible: boolean
    /**
     * Starts drawing `particle` at position `index` of the group, which is its draw
     * order among the group's particles: 0 is drawn first, beneath the rest.
     */
    addParticle(particle: IParticleVisualState, index: number): void
    /** Stops drawing `particle`. A particle the group does not hold is ignored. */
    removeParticle(particle: IParticleVisualState): void
    /** Stops drawing every particle of the group, which stays usable. */
    removeAll(): void
    /**
     * Copies the visual state of every particle of the group to the backend. The engine calls it at the end of
     * each step of the animation in which the emitter advanced (not on frames the frame rate cap skips), after
     * a step a listener's error broke off, and once when the warm-up before the first frame is over.
     */
    syncFrame(): void
    /** Releases the group's backend resources. It is not used again afterwards. */
    destroy(): void
}

/**
 * A node of the scene graph. Two roles share this shape, one nested in the
 * other: a playback's **root** node, and one **child** node per emitter under
 * it. Visibility and transform are per node, so a whole animation can be moved
 * or hidden, and so can one of its emitters.
 *
 * The order in which a node's groups are created is the z-order between layers;
 * `setGroupIndex` re-sequences them in place, without recreating any container.
 */
export interface IRenderNode {
    /** Whether the node and everything under it is drawn. A hidden node keeps its groups and particles. */
    visible: boolean
    /** Horizontal offset of the node in its parent's local coordinates; it moves everything under the node. */
    x: number
    /** Vertical offset of the node in its parent's local coordinates; it moves everything under the node. */
    y: number

    /** One group per Particle Layer of the emitter that owns this node. */
    createParticleGroup(options: IParticleGroupOptions): IParticleGroup

    /** Move an existing group to `index` among its siblings (z-order). */
    setGroupIndex(group: IParticleGroup, index: number): void

    /**
     * Destroy one group and let go of it. The node is what created the group and
     * what holds the list of them, so it has to be what removes one — a group
     * destroyed behind the node's back leaves a dead entry there, which is a
     * leak per Particle Layer a host removes at runtime.
     */
    destroyParticleGroup(group: IParticleGroup): void

    /** Detaches and destroys the node and every group created from it. */
    destroy(): void
}

/**
 * The root node of one playback — the only node that attaches to something the
 * host owns, and therefore the only one whose parent has a host-specific type.
 *
 * It is created detached. A host mounts it where the animation should appear,
 * and can move it later: re-mounting is what lets a pooled playback be replayed
 * under a different container without being rebuilt.
 */
export interface IRenderRootNode<TParent = unknown> extends IRenderNode {
    /**
     * One child per emitter. Declared here and not on `IRenderNode` because only
     * a root has children: nesting a node under an emitter's would silently
     * create an emitter inside an emitter.
     */
    createChildNode(): IRenderNode

    /** Attach under `parent`, moving the node if it was mounted elsewhere. */
    mount(parent: TParent): void

    /** Detach without destroying — how a pool parks a playback between uses. */
    unmount(): void

    /**
     * Whether the host destroyed this root (in Pixi, its container's `destroyed`).
     * The instance reads it at the start of every tick, when it is claimed and
     * in `prepare()`: a destroyed root can no longer draw, so the instance ends.
     */
    readonly hostDestroyed: boolean
}

/**
 * Renderer host: a factory of scene nodes and a resolver of textures.
 *
 * It is deliberately **not** the scene root. One renderer serves many playbacks,
 * and those go into different containers of the host's own graph — a thruster
 * under the ship, an explosion under the world — so a single root owned here
 * could not serve them. Each playback asks for its own root and mounts it.
 *
 * `TParent` is the host's container type (e.g. `PIXI.Container`). It defaults to
 * `unknown` so untyped references to `IRenderer` stay valid without an argument.
 */
export interface IRenderer<TParent = unknown> {
    /** Optional frame ticker provided by the renderer (e.g. Pixi.Application.ticker). */
    readonly ticker?: ITicker

    /**
     * What this renderer can actually do, when it is a renderer that draws —
     * see `IRendererCapabilities`. Absent on a renderer that has no screen to
     * answer for, which is why a host checks before it asks.
     */
    readonly capabilities?: IRendererCapabilities

    /** Creates one detached root node per playback, for the host to mount. */
    createRootNode(): IRenderRootNode<TParent>

    /**
     * Turns a texture source from an animation's configuration into a texture
     * reference, memoizing the result per source until `clearTextureCache`. The
     * Pixi adapters answer an unknown source with an empty texture.
     */
    resolveTexture(source: unknown): ITextureRef

    /**
     * Forget every memoized texture lookup, so the next `resolveTexture` asks the
     * host's assets again.
     *
     * Required because a renderer outlives what it resolved: one serves the whole
     * app, and a host that republishes an atlas destroys the textures behind ids
     * that are still memoized here. Without this the ids keep resolving to dead
     * resources and the animation renders nothing — correctly, and in silence.
     * Live particles keep the reference they were spawned with; call it before
     * the animations that use those ids are rebuilt.
     */
    clearTextureCache(): void

    /** Destroys every root node it created that is still alive, and empties its texture cache. */
    destroy(): void
}
