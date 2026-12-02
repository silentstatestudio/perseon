import type Phaser from 'phaser'
import { describe, expect, test } from 'vitest'
import { bootHeadless } from './phaserTestSupport'
import { ALL_DYNAMIC, bootWorld, childOf, groupOf, lastOf, mountRoot, type World } from './phaserWorld'

/**
 * Roots and emitter nodes against real Phaser containers. A root is a `Container` that is born on no list; the
 * host mounts it in a scene, a `Container` or a `Layer` of its own, and can move it. An emitter node is a container
 * under the root, and a layer's group is a container under that, in the order the layers are drawn.
 *
 * `Container.remove` in Phaser puts the child back on the display list of the scene and keeps a listener on it
 * (`phaserContainerRemove.test.ts`), so unmounting does the opposite by hand, and these tests count both the
 * lists and the listeners.
 */
type Container = Phaser.GameObjects.Container

const sceneList = (world: World): unknown[] => world.scene.sys.displayList.list
/** Whether two lists hold the same objects in the same order, as a boolean: a failed matcher on Phaser objects prints the whole game. */
const same = (list: unknown[], expected: unknown[]): boolean =>
    list.length === expected.length && list.every((object, index) => object === expected[index])
const onSceneList = (world: World, object: unknown): boolean => sceneList(world).includes(object)

describe('a root node is detached until it is mounted', () => {
    test('mounting in a Container of the game puts it in that container, off the display list of the scene', async () => {
        const world = await bootWorld()
        const { root, container } = mountRoot(world)

        expect(world.host.list.includes(container)).toBe(true)
        expect(container.parentContainer === world.host).toBe(true)
        expect(onSceneList(world, container)).toBe(false)
        expect(root.hostDestroyed).toBe(false)
    })

    test('mounting in the scene puts it on the display list of the scene', async () => {
        const world = await bootWorld()
        const root = world.renderer.createRootNode()
        const before = [...sceneList(world)]

        root.mount(world.scene)

        const added = sceneList(world).filter((object) => !before.includes(object))
        expect(added.length).toBe(1)
        expect((added[0] as Container).type).toBe('Container')
    })

    test('mounting in a Layer puts it in the layer', async () => {
        const world = await bootWorld()
        const layer = world.scene.add.layer()
        const root = world.renderer.createRootNode()

        root.mount(layer)

        expect(layer.list.length).toBe(1)
        expect((layer.list[0] as Container).type).toBe('Container')
    })

    test('mounting in another container moves it out of the first, which has nothing left', async () => {
        const world = await bootWorld()
        const second = world.scene.add.container(0, 0)
        const { root, container } = mountRoot(world)

        root.mount(second)

        expect(world.host.list.length).toBe(0)
        expect(second.list.includes(container)).toBe(true)
        expect(onSceneList(world, container)).toBe(false)
    })

    test('mounting in the scene a root that was in a container takes it out of the container', async () => {
        const world = await bootWorld()
        const { root, container } = mountRoot(world)

        root.mount(world.scene)

        expect(world.host.list.length).toBe(0)
        expect(container.parentContainer).toBeNull()
        expect(onSceneList(world, container)).toBe(true)
    })

    test('mounting in a container a root that was in the scene takes it off the display list of the scene', async () => {
        const world = await bootWorld()
        const root = world.renderer.createRootNode()
        root.mount(world.scene)
        root.mount(world.host)

        const container = lastOf(world.host)
        expect(world.host.list.length).toBe(1)
        expect(onSceneList(world, container)).toBe(false)
    })

    test('mounting in the same container again does not duplicate it', async () => {
        const world = await bootWorld()
        const { root } = mountRoot(world)

        root.mount(world.host)

        expect(world.host.list.length).toBe(1)
    })

    test('a container of another scene is refused, with an error that says so', async () => {
        const world = await bootWorld()
        const elsewhere = await bootHeadless()
        const root = world.renderer.createRootNode()

        expect(() => root.mount(elsewhere.scene.add.container(0, 0))).toThrow(/scene/i)
        expect(() => root.mount(elsewhere.scene)).toThrow(/scene/i)
    })

    test('a refused mount leaves the root where it was', async () => {
        const world = await bootWorld()
        const elsewhere = await bootHeadless()
        const { root } = mountRoot(world)

        expect(() => root.mount(elsewhere.scene.add.container(0, 0))).toThrow()

        expect(world.host.list.length).toBe(1)
        expect(root.hostDestroyed).toBe(false)
    })
})

describe('unmounting a root', () => {
    test('takes it out of its container and off the display list, and keeps it alive', async () => {
        const world = await bootWorld()
        const { root, container } = mountRoot(world)

        root.unmount()

        expect(world.host.list.length).toBe(0)
        expect(container.parentContainer).toBeNull()
        expect(onSceneList(world, container)).toBe(false)
        expect(root.hostDestroyed).toBe(false)
        expect(container.scene === undefined).toBe(false)
    })

    test('takes a root mounted in the scene off its display list', async () => {
        const world = await bootWorld()
        const root = world.renderer.createRootNode()
        const before = [...sceneList(world)]
        root.mount(world.scene)
        const container = sceneList(world).find((object) => !before.includes(object)) as Container

        root.unmount()

        expect(onSceneList(world, container)).toBe(false)
        expect(root.hostDestroyed).toBe(false)
    })

    test('a root that was never mounted, or is unmounted twice, is left alone', async () => {
        const world = await bootWorld()
        const loose = world.renderer.createRootNode()
        const { root } = mountRoot(world)

        expect(() => loose.unmount()).not.toThrow()
        root.unmount()
        expect(() => root.unmount()).not.toThrow()
    })

    // The pool of the engine parks a playback with `unmount` and puts it back with `mount`, once per play.
    test('a pooled root mounted and unmounted again and again gains no listener and does not drift onto the scene list', async () => {
        const world = await bootWorld()
        const { root, container } = mountRoot(world)
        const listeners = container.listenerCount('destroy')

        for (let cycle = 0; cycle < 25; cycle += 1) {
            root.unmount()
            root.mount(cycle % 2 === 0 ? world.host : world.scene.add.container(0, 0))
        }
        root.unmount()
        root.mount(world.host)

        expect(container.listenerCount('destroy')).toBeLessThanOrEqual(listeners)
        expect(onSceneList(world, container)).toBe(false)
        expect(world.host.list.filter((object) => object === container).length).toBe(1)
    })

    test('a root that goes back to the same container goes back as a child of it, not of the scene', async () => {
        const world = await bootWorld()
        const { root, container } = mountRoot(world)

        root.unmount()
        root.mount(world.host)

        expect(container.parentContainer === world.host).toBe(true)
        expect(onSceneList(world, container)).toBe(false)
    })
})

describe('the transform and visibility of a node are those of its container', () => {
    test('x, y and visible of a root', async () => {
        const world = await bootWorld()
        const { root, container } = mountRoot(world)

        root.x = 30
        root.y = -10
        root.visible = false

        expect([container.x, container.y, container.visible]).toEqual([30, -10, false])
        expect([root.x, root.y, root.visible]).toEqual([30, -10, false])
        container.x = 5
        expect(root.x).toBe(5)
    })

    test('x, y and visible of an emitter node', async () => {
        const world = await bootWorld()
        const child = childOf(mountRoot(world))

        child.node.x = 4
        child.node.y = 5
        child.node.visible = false

        expect([child.container.x, child.container.y, child.container.visible]).toEqual([4, 5, false])
        expect([child.node.x, child.node.y, child.node.visible]).toEqual([4, 5, false])
    })

    test('a hidden node keeps its groups and their particles', async () => {
        const world = await bootWorld()
        const child = childOf(mountRoot(world))
        const group = groupOf(child)

        child.node.visible = false

        expect(child.container.list.length).toBe(1)
        expect(group.group.visible).toBe(true)
    })

    test('a node starts visible, at the origin', async () => {
        const world = await bootWorld()
        const { root } = mountRoot(world)

        expect([root.x, root.y, root.visible]).toEqual([0, 0, true])
    })
})

describe('emitter nodes and their groups', () => {
    test('an emitter node is a container of the root', async () => {
        const world = await bootWorld()
        const mounted = mountRoot(world)

        const first = childOf(mounted)
        const second = childOf(mounted)

        expect(mounted.container.list.length).toBe(2)
        expect(mounted.container.list[0] === first.container).toBe(true)
        expect(mounted.container.list[1] === second.container).toBe(true)
        expect(first.container.parentContainer === mounted.container).toBe(true)
    })

    test('groups are drawn in the order they were created, and setGroupIndex re-sequences them in place', async () => {
        const world = await bootWorld()
        const child = childOf(mountRoot(world))
        const [a, b, c] = [groupOf(child), groupOf(child), groupOf(child)]
        const order = (): Container[] => child.container.list as Container[]

        expect(same(order(), [a.container, b.container, c.container])).toBe(true)

        child.node.setGroupIndex(a.group, 2)
        expect(same(order(), [b.container, c.container, a.container])).toBe(true)

        child.node.setGroupIndex(c.group, 0)
        expect(same(order(), [c.container, b.container, a.container])).toBe(true)
    })

    test('setGroupIndex does not recreate the containers or lose their particles', async () => {
        const world = await bootWorld()
        const child = childOf(mountRoot(world))
        const [a, b] = [groupOf(child), groupOf(child)]
        a.group.addParticle(
            {
                x: 1,
                y: 1,
                scaleX: 1,
                scaleY: 1,
                rotation: 0,
                alpha: 1,
                tint: 0xffffff,
                anchorX: 0.5,
                anchorY: 0.5,
                texture: world.renderer.resolveTexture(''),
            },
            0,
        )

        child.node.setGroupIndex(a.group, 1)

        expect(a.group.size).toBe(1)
        expect(a.images().length).toBe(1)
        expect(b.container.scene === undefined).toBe(false)
    })

    test('setGroupIndex outside the list throws, as Phaser does for a move out of bounds', async () => {
        const world = await bootWorld()
        const child = childOf(mountRoot(world))
        const only = groupOf(child)

        expect(() => child.node.setGroupIndex(only.group, 5)).toThrow()
    })

    test('setGroupIndex with a group of another node is ignored', async () => {
        const world = await bootWorld()
        const mounted = mountRoot(world)
        const first = childOf(mounted)
        const second = childOf(mounted)
        const mine = groupOf(first)
        const mineToo = groupOf(first)
        const theirs = groupOf(second)

        first.node.setGroupIndex(theirs.group, 0)

        expect(first.container.list[0] === mine.container && first.container.list[1] === mineToo.container).toBe(true)
        expect(second.container.list[0] === theirs.container).toBe(true)
    })

    test('destroyParticleGroup destroys the group and the ones above it come down a place', async () => {
        const world = await bootWorld()
        const child = childOf(mountRoot(world))
        const [a, b, c] = [groupOf(child), groupOf(child), groupOf(child)]

        child.node.destroyParticleGroup(b.group)

        expect(b.container.scene === undefined).toBe(true)
        expect(child.container.list.length).toBe(2)
        expect(child.container.list[0] === a.container && child.container.list[1] === c.container).toBe(true)
        // The indices setGroupIndex addresses are the ones of the list that is left.
        child.node.setGroupIndex(a.group, 1)
        expect(child.container.list[1] === a.container).toBe(true)
    })

    test('destroyParticleGroup with a group of another node, or twice, destroys nothing more', async () => {
        const world = await bootWorld()
        const mounted = mountRoot(world)
        const first = childOf(mounted)
        const second = childOf(mounted)
        const mine = groupOf(first)
        const theirs = groupOf(second)

        first.node.destroyParticleGroup(theirs.group)
        expect(theirs.container.scene === undefined).toBe(false)

        first.node.destroyParticleGroup(mine.group)
        expect(() => first.node.destroyParticleGroup(mine.group)).not.toThrow()
        expect(theirs.container.scene === undefined).toBe(false)
    })

    test('a layer is a group with the properties it was created with', async () => {
        const world = await bootWorld()
        const child = childOf(mountRoot(world))

        const { container } = groupOf(child, { dynamicProperties: ALL_DYNAMIC, blendMode: 'screen' })

        expect(container.visible).toBe(true)
        expect(container.blendMode).toBeGreaterThanOrEqual(0)
    })
})

describe('destroying nodes', () => {
    test('destroying a root destroys its emitter nodes, their groups and their images, and leaves the host', async () => {
        const world = await bootWorld()
        const mounted = mountRoot(world)
        const child = childOf(mounted)
        const group = groupOf(child)

        mounted.root.destroy()

        for (const object of [mounted.container, child.container, group.container]) {
            expect(object.scene === undefined).toBe(true)
        }
        expect(world.host.list.length).toBe(0)
        expect(mounted.root.hostDestroyed).toBe(true)
    })

    test('destroying an emitter node destroys its groups only, and the root keeps working', async () => {
        const world = await bootWorld()
        const mounted = mountRoot(world)
        const doomed = childOf(mounted)
        const kept = childOf(mounted)
        const group = groupOf(doomed)

        doomed.node.destroy()

        expect(doomed.container.scene === undefined).toBe(true)
        expect(group.container.scene === undefined).toBe(true)
        expect(mounted.container.list.length).toBe(1)
        expect(kept.container.scene === undefined).toBe(false)
        expect(mounted.root.hostDestroyed).toBe(false)
    })

    test('destroy is idempotent', async () => {
        const world = await bootWorld()
        const { root } = mountRoot(world)

        root.destroy()

        expect(() => root.destroy()).not.toThrow()
    })

    test('a destroyed root is released from the renderer: the renderer does not destroy it again', async () => {
        const world = await bootWorld()
        const { root } = mountRoot(world)
        root.destroy()

        expect(() => world.renderer.destroy()).not.toThrow()
    })

    test('a destroyed child is released from its root: destroying the root does not destroy it again', async () => {
        const world = await bootWorld()
        const mounted = mountRoot(world)
        const child = childOf(mounted)
        child.node.destroy()

        expect(() => mounted.root.destroy()).not.toThrow()
    })
})

describe('hostDestroyed says the host took the root away', () => {
    test('is false while the root is alive, mounted or not', async () => {
        const world = await bootWorld()
        const { root } = mountRoot(world)
        const loose = world.renderer.createRootNode()

        expect(root.hostDestroyed).toBe(false)
        expect(loose.hostDestroyed).toBe(false)
    })

    test('is true once the container the root is mounted in is destroyed, and with it the root', async () => {
        const world = await bootWorld()
        const { root } = mountRoot(world)

        world.host.destroy()

        expect(root.hostDestroyed).toBe(true)
    })

    test('is true once the scene was shut down with the root mounted in it', async () => {
        const world = await bootWorld()
        const root = world.renderer.createRootNode()
        root.mount(world.scene)

        world.destroy()

        expect(root.hostDestroyed).toBe(true)
    })

    test('is true once the root was destroyed through its node', async () => {
        const world = await bootWorld()
        const { root } = mountRoot(world)

        root.destroy()

        expect(root.hostDestroyed).toBe(true)
    })
})
