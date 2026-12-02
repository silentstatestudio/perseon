import type Phaser from 'phaser'
import type { IParticleGroupOptions, IRenderNode, IRenderRootNode } from '../core/rendering'
import { PhaserRenderer } from './PhaserRenderer'
import type { PhaserParent } from './phaserTypes'
import { bootHeadless, type BootOptions, type HeadlessGame } from './phaserTestSupport'

/*
 * What the adapter's tests share on top of `phaserTestSupport.ts`: a booted game with a renderer over its scene,
 * and a way to reach the Phaser objects the adapter makes. The adapter does not expose its containers, so the
 * tests find them where the host would: under the container they mounted the root in. Tests only.
 */

/** Every per-particle property is dynamic: what a layer that animates everything asks for. */
export const ALL_DYNAMIC: IParticleGroupOptions['dynamicProperties'] = {
    vertex: true,
    rotation: true,
    color: true,
    uvs: true,
}

/** Nothing but the position changes after a particle is added. */
export const NONE_DYNAMIC: IParticleGroupOptions['dynamicProperties'] = {
    vertex: false,
    rotation: false,
    color: false,
    uvs: false,
}

/** A booted headless game, a renderer over its scene, and a container of the game for roots to be mounted in. */
export interface World extends HeadlessGame {
    readonly renderer: PhaserRenderer
    /** A container the game owns, on the scene's display list, where the tests mount roots. */
    readonly host: Phaser.GameObjects.Container
}

/** Boots a headless game, a renderer over its scene and a host container. */
export async function bootWorld(options: BootOptions = {}): Promise<World> {
    const headless = await bootHeadless(options)
    const renderer = new PhaserRenderer({ scene: headless.scene })
    const host = headless.scene.add.container(0, 0)
    return Object.assign(headless, { renderer, host })
}

/** The Phaser objects of one mounted playback, found under the host. */
export interface MountedRoot {
    readonly root: IRenderRootNode<PhaserParent>
    /** The root's container: the last child of the host. */
    readonly container: Phaser.GameObjects.Container
}

/** Creates a root node and mounts it in the host of `world`. */
export function mountRoot(world: World): MountedRoot {
    const root = world.renderer.createRootNode()
    root.mount(world.host)
    return { root, container: lastOf(world.host) }
}

/** The last child of `container`, as a container. */
export function lastOf(container: Phaser.GameObjects.Container): Phaser.GameObjects.Container {
    return container.list[container.list.length - 1] as Phaser.GameObjects.Container
}

/** The Phaser objects of one emitter's node, under a mounted root. */
export interface MountedChild {
    readonly node: IRenderNode
    readonly container: Phaser.GameObjects.Container
}

/** Creates an emitter node under `mounted` and finds its container. */
export function childOf(mounted: MountedRoot): MountedChild {
    const node = mounted.root.createChildNode()
    return { node, container: lastOf(mounted.container) }
}

/** A particle group of a node, and the container that holds its images. */
export interface MountedGroup {
    readonly group: ReturnType<IRenderNode['createParticleGroup']>
    readonly container: Phaser.GameObjects.Container
    /** The images of the group, in `container.list` order: the live ones first, then the reserve. */
    images(): Phaser.GameObjects.Image[]
}

/** Creates a group under `child` and finds its container. */
export function groupOf(child: MountedChild, options: Partial<IParticleGroupOptions> = {}): MountedGroup {
    const group = child.node.createParticleGroup({ dynamicProperties: ALL_DYNAMIC, ...options })
    const container = lastOf(child.container)
    return { group, container, images: () => container.list as Phaser.GameObjects.Image[] }
}

/** A group in a fresh root and emitter node, mounted in the host of `world`. */
export function aGroup(world: World, options: Partial<IParticleGroupOptions> = {}): MountedGroup {
    return groupOf(childOf(mountRoot(world)), options)
}
