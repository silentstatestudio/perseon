import { describe, expect, test } from 'vitest'
import { Container } from 'pixi.js'
import { PixiV7RenderNode } from './PixiV7RenderNode'
import type { IParticleGroup } from '../core/rendering'
import { PixiV7ParticleGroup } from './PixiV7ParticleGroup'

/**
 * The scene-graph half of the v7 adapter, against a real v7 `Container` — see
 * `vitest.workspace.ts` for the remap that makes that possible.
 *
 * What is v7-specific here is small but load-bearing: detaching goes through
 * `removeChild` because `removeFromParent()` only arrived in 7.1 while the peer
 * range is `^7`, and re-sequencing goes through `setChildIndex`. Both are calls
 * a v8-only workspace could not run.
 */
const DYNAMIC = { vertex: true, rotation: true, color: true, uvs: true }

/** A node with its release callback recorded, the way the renderer builds one. */
const nodeWithRelease = () => {
    const released: PixiV7RenderNode[] = []
    const node = new PixiV7RenderNode((it) => released.push(it))
    return { node, released }
}

const containerOf = (group: IParticleGroup): Container => (group as PixiV7ParticleGroup).container as Container

describe('PixiV7RenderNode is one playback in the host scene graph', () => {
    test('a node is born detached and mounts where the host asks', () => {
        const world = new Container()
        const { node } = nodeWithRelease()

        expect(node.container.parent).toBeNull()

        node.mount(world)

        expect(world.children).toEqual([node.container])
    })

    // A pooled playback is replayed under whatever container the caller names,
    // so mounting an already-mounted node has to move it, not duplicate it.
    test('mounting again moves the node instead of copying it', () => {
        const world = new Container()
        const ship = new Container()
        const { node } = nodeWithRelease()

        node.mount(world)
        node.mount(ship)

        expect(world.children).toHaveLength(0)
        expect(ship.children).toEqual([node.container])
    })

    test('unmount detaches without destroying, and parks a node the pool can reuse', () => {
        const world = new Container()
        const { node } = nodeWithRelease()
        node.mount(world)

        node.unmount()

        expect(world.children).toHaveLength(0)
        expect(node.container.destroyed).toBe(false)

        node.mount(world)
        expect(world.children).toEqual([node.container])
    })

    test('unmounting a node that was never mounted is a no-op', () => {
        const { node } = nodeWithRelease()
        expect(() => node.unmount()).not.toThrow()
    })

    test('visibility and position are the node container', () => {
        const { node } = nodeWithRelease()

        node.visible = false
        node.x = 12
        node.y = -4

        expect(node.container.visible).toBe(false)
        expect([node.container.x, node.container.y]).toEqual([12, -4])
        expect([node.visible, node.x, node.y]).toEqual([false, 12, -4])
    })
})

describe('PixiV7RenderNode nests emitters and orders their layers', () => {
    test('each emitter gets its own child node under the playback root', () => {
        const { node: root } = nodeWithRelease()

        const first = root.createChildNode() as PixiV7RenderNode
        const second = root.createChildNode() as PixiV7RenderNode

        expect(root.container.children).toEqual([first.container, second.container])
    })

    test('groups are children of their node, in creation order — that is the z-order', () => {
        const { node } = nodeWithRelease()

        const back = node.createParticleGroup({ dynamicProperties: DYNAMIC })
        const front = node.createParticleGroup({ dynamicProperties: DYNAMIC })

        expect(node.container.children).toEqual([containerOf(back), containerOf(front)])
    })

    test('setGroupIndex re-sequences layers in place', () => {
        const { node } = nodeWithRelease()
        const back = node.createParticleGroup({ dynamicProperties: DYNAMIC })
        const front = node.createParticleGroup({ dynamicProperties: DYNAMIC })

        node.setGroupIndex(back, 1)

        expect(node.container.children).toEqual([containerOf(front), containerOf(back)])
    })

    // Removing one Particle Layer from a live node rests on this: the groups
    // above the removed one compact down by themselves, so the sibling index
    // the engine renumbers to is the child index Pixi actually has.
    test('destroying one group compacts the ones above it', () => {
        const { node } = nodeWithRelease()
        const back = node.createParticleGroup({ dynamicProperties: DYNAMIC })
        const middle = node.createParticleGroup({ dynamicProperties: DYNAMIC })
        const front = node.createParticleGroup({ dynamicProperties: DYNAMIC })

        node.destroyParticleGroup(middle)

        expect(node.container.children).toEqual([containerOf(back), containerOf(front)])
        // And re-sequencing still addresses them by their new positions.
        node.setGroupIndex(front, 0)
        expect(node.container.children).toEqual([containerOf(front), containerOf(back)])
    })

    // A node that kept a destroyed group in its list would leak one per layer a
    // host removes at runtime, and destroy it a second time when the node goes.
    test('a destroyed group is dropped by its node, not merely destroyed', () => {
        const world = new Container()
        const { node } = nodeWithRelease()
        node.mount(world)
        const group = node.createParticleGroup({ dynamicProperties: DYNAMIC })

        node.destroyParticleGroup(group)
        expect(node.container.children).toEqual([])

        expect(() => node.destroy()).not.toThrow()
    })

    // Emitters have their own nodes, so a group always belongs to exactly one.
    // Re-indexing someone else's would throw inside Pixi rather than fail here.
    test('a group belonging to another node is ignored', () => {
        const { node } = nodeWithRelease()
        const { node: other } = nodeWithRelease()
        const mine = node.createParticleGroup({ dynamicProperties: DYNAMIC })
        const theirs = other.createParticleGroup({ dynamicProperties: DYNAMIC })

        expect(() => node.setGroupIndex(theirs, 0)).not.toThrow()
        expect(node.container.children).toEqual([containerOf(mine)])
    })

    // Destroying it here is worse than a no-op: the owner keeps a destroyed
    // group in its list and destroys it again in its own teardown — the dead
    // reference `destroyParticleGroup` was added to prevent, from the other side.
    test('destroying a group belonging to another node leaves it alone', () => {
        const { node } = nodeWithRelease()
        const { node: other } = nodeWithRelease()
        const theirs = other.createParticleGroup({ dynamicProperties: DYNAMIC })

        node.destroyParticleGroup(theirs)

        expect(other.container.children).toEqual([containerOf(theirs)])
        expect(() => other.destroy()).not.toThrow()
    })
})

describe('PixiV7RenderNode leaves nothing behind', () => {
    test('destroy takes the child nodes and every group with it', () => {
        const world = new Container()
        const { node: root, released } = nodeWithRelease()
        root.mount(world)
        const emitter = root.createChildNode() as PixiV7RenderNode
        const group = emitter.createParticleGroup({ dynamicProperties: DYNAMIC })

        root.destroy()

        expect(world.children).toHaveLength(0)
        expect(root.container.destroyed).toBe(true)
        expect(emitter.container.destroyed).toBe(true)
        expect(containerOf(group).destroyed).toBe(true)
        // Only the root is the renderer's to track; the child released itself
        // into the root's own list.
        expect(released).toEqual([root])
    })

    // The engine tears its nodes down, and so does a renderer being destroyed
    // after it: the second pass has to be free.
    test('destroy is idempotent and releases the node only once', () => {
        const { node, released } = nodeWithRelease()

        node.destroy()
        node.destroy()

        expect(released).toEqual([node])
    })
})
