import { describe, expect, test } from 'vitest'
import { WebGLParticleRenderer } from './index'
import { DYNAMIC, cornersOf, drawnOrder, loadAtlas, makeWorld, particle, useWebGL } from './webglFixtures'

/**
 * `WebGLRenderNode`: the root of one playback and one child per emitter. Neither holds anything on the GPU: a
 * node is a position, a visibility and an ordered list of what it draws (child nodes and particle groups share
 * the list, as the children of a `Container` do). The stage walks the mounted roots in the order they were
 * mounted, flattens the tree and draws it; a node's position is a uniform, so moving an effect rewrites nothing.
 *
 * Each group here holds one particle whose x says which it is: `drawnOrder` reads those back in draw order.
 */
const env = useWebGL()

async function setup() {
    await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
    const world = makeWorld(env)
    const spark = world.renderer.resolveTexture('spark')
    /** A group of `node` with one particle at `x`. */
    const groupAt = (node: { createParticleGroup: typeof world.root.createParticleGroup }, x: number) => {
        const group = node.createParticleGroup(DYNAMIC)
        group.addParticle(particle(spark, { x }), 0)
        group.syncFrame()
        return group
    }
    return { ...world, spark, groupAt }
}

describe('the nodes of a playback', () => {
    test('a root is made apart: visible, at the origin, mounted nowhere and not destroyed by its host', () => {
        const root = new WebGLParticleRenderer().createRootNode()

        expect([root.visible, root.x, root.y, root.hostDestroyed]).toEqual([true, 0, 0, false])
    })

    test('a child node has the same shape', async () => {
        const { root } = await setup()

        const child = root.createChildNode()

        expect([child.visible, child.x, child.y]).toEqual([true, 0, 0])
        expect(child).not.toBe(root)
    })

    test('a node makes groups, one per layer', async () => {
        const { root } = await setup()

        const group = root.createParticleGroup(DYNAMIC)

        expect(group.size).toBe(0)
        expect(root.createParticleGroup(DYNAMIC)).not.toBe(group)
    })
})

describe('where a node puts what it draws', () => {
    test('the position of a node is the sum of those above it, set once per group as a uniform', async () => {
        const { root, gl, groupAt } = await setup()
        root.x = 100
        root.y = 50
        groupAt(root, 1)
        const child = root.createChildNode()
        child.x = 7
        child.y = -3
        groupAt(child, 2)
        await env.settle()

        const draws = gl.lastFlushDraws()
        expect(draws.map((draw) => draw.offsetUniform)).toEqual([
            [100, 50],
            [107, 47],
        ])
    })

    test('moving a node moves what it draws and rewrites no vertex', async () => {
        const { root, gl, groupAt } = await setup()
        const child = root.createChildNode()
        groupAt(child, 10)
        await env.settle()
        const before = cornersOf(gl.lastFlushQuads()[0])

        root.x = 30
        child.y = 5
        await env.settle()

        expect(cornersOf(gl.lastFlushQuads()[0])).toEqual(before)
        expect(gl.lastFlushDraws()[0].offsetUniform).toEqual([30, 5])
    })

    test('the position is in CSS pixels from the top left corner of the canvas, at any pixel ratio', async () => {
        env.devicePixelRatio = 2
        const { root, gl, groupAt } = await setup()
        root.x = 40
        groupAt(root, 0)
        await env.settle()

        expect(gl.lastFlushDraws()[0].offsetUniform).toEqual([40, 0])
        expect(gl.lastFlushDraws()[0].size).toEqual([200, 100])
        expect(gl.viewportRect).toEqual([0, 0, 400, 200])
    })
})

describe('visibility', () => {
    test('a hidden root hides everything under it, keeps it, and shows it again', async () => {
        const { root, gl, groupAt } = await setup()
        groupAt(root, 1)
        groupAt(root.createChildNode(), 2)
        await env.settle()

        root.visible = false
        await env.settle()
        expect(gl.lastFlushQuads()).toEqual([])

        root.visible = true
        await env.settle()
        expect(drawnOrder(gl)).toEqual([1, 2])
    })

    test('a hidden child hides its own groups and not its siblings', async () => {
        const { root, gl, groupAt } = await setup()
        const hidden = root.createChildNode()
        const shown = root.createChildNode()
        groupAt(hidden, 1)
        groupAt(shown, 2)
        groupAt(root, 3)

        hidden.visible = false
        await env.settle()

        expect(drawnOrder(gl)).toEqual([2, 3])
    })

    test('a hidden group hides itself and not its neighbors', async () => {
        const { root, gl, groupAt } = await setup()
        groupAt(root, 1).visible = false
        groupAt(root, 2)

        await env.settle()

        expect(drawnOrder(gl)).toEqual([2])
    })

    test('a root that is hidden is skipped, but the others are drawn', async () => {
        const { renderer, stage, root, gl, groupAt } = await setup()
        const other = renderer.createRootNode()
        other.mount(stage)
        groupAt(root, 1)
        groupAt(other, 2)

        root.visible = false
        await env.settle()

        expect(drawnOrder(gl)).toEqual([2])
    })
})

describe('the draw order', () => {
    test('groups and child nodes share one list, in the order they were made', async () => {
        const { root, gl, groupAt } = await setup()
        groupAt(root, 1)
        groupAt(root.createChildNode(), 2)
        groupAt(root, 3)

        await env.settle()

        expect(drawnOrder(gl)).toEqual([1, 2, 3])
    })

    test('the groups of a child are drawn together, where the child is in the list', async () => {
        const { root, gl, groupAt } = await setup()
        const child = root.createChildNode()
        groupAt(child, 1)
        groupAt(root, 2)
        groupAt(child, 3)

        await env.settle()

        expect(drawnOrder(gl)).toEqual([1, 3, 2])
    })

    test('setGroupIndex moves a group among its siblings', async () => {
        const { root, gl, groupAt } = await setup()
        const a = groupAt(root, 1)
        const b = groupAt(root, 2)
        const c = groupAt(root, 3)

        root.setGroupIndex(c, 0)
        await env.settle()
        expect(drawnOrder(gl)).toEqual([3, 1, 2])

        root.setGroupIndex(a, 2)
        await env.settle()
        expect(drawnOrder(gl)).toEqual([3, 2, 1])

        root.setGroupIndex(b, 1)
        await env.settle()
        expect(drawnOrder(gl)).toEqual([3, 2, 1])
    })

    test('the index counts the child nodes too, since they are in the same list', async () => {
        const { root, gl, groupAt } = await setup()
        groupAt(root.createChildNode(), 1)
        const group = groupAt(root, 2)

        root.setGroupIndex(group, 0)
        await env.settle()

        expect(drawnOrder(gl)).toEqual([2, 1])
    })

    test('an index outside the list is a RangeError, and nothing moves', async () => {
        const { root, gl, groupAt } = await setup()
        const a = groupAt(root, 1)
        groupAt(root, 2)
        await env.settle()

        expect(() => root.setGroupIndex(a, 2)).toThrow(RangeError)
        expect(() => root.setGroupIndex(a, -1)).toThrow(RangeError)

        await env.settle()
        expect(drawnOrder(gl)).toEqual([1, 2])
    })

    test('a group of another node is ignored by setGroupIndex', async () => {
        const { root, gl, groupAt } = await setup()
        groupAt(root, 1)
        groupAt(root, 2)
        const foreign = groupAt(root.createChildNode(), 3)
        await env.settle()

        expect(() => root.setGroupIndex(foreign, 0)).not.toThrow()

        await env.settle()
        expect(drawnOrder(gl)).toEqual([1, 2, 3])
    })

    test('the roots of a stage are drawn in the order they were mounted, and mounting again puts a root on top', async () => {
        const { renderer, stage, root, gl, groupAt } = await setup()
        const second = renderer.createRootNode()
        const third = renderer.createRootNode()
        second.mount(stage)
        third.mount(stage)
        groupAt(root, 1)
        groupAt(second, 2)
        groupAt(third, 3)
        await env.settle()
        expect(drawnOrder(gl)).toEqual([1, 2, 3])

        root.mount(stage)
        await env.settle()

        expect(drawnOrder(gl)).toEqual([2, 3, 1])
        expect(gl.lastFlushQuads()).toHaveLength(3)
    })
})

describe('taking groups and nodes away', () => {
    test('destroyParticleGroup stops drawing the group, and frees its place in the list', async () => {
        const { root, gl, groupAt } = await setup()
        const a = groupAt(root, 1)
        groupAt(root, 2)
        const c = groupAt(root, 3)

        root.destroyParticleGroup(a)
        await env.settle()
        expect(drawnOrder(gl)).toEqual([2, 3])

        // Two groups are left, so index 2 is now out of range.
        expect(() => root.setGroupIndex(c, 2)).toThrow(RangeError)
        root.setGroupIndex(c, 0)
        await env.settle()
        expect(drawnOrder(gl)).toEqual([3, 2])
    })

    test('destroyParticleGroup leaves alone a group that belongs to another node', async () => {
        const { root, gl, groupAt } = await setup()
        const own = groupAt(root, 1)
        const foreign = groupAt(root.createChildNode(), 2)

        expect(() => root.destroyParticleGroup(foreign)).not.toThrow()
        await env.settle()

        expect(drawnOrder(gl)).toEqual([1, 2])
        expect(foreign.size).toBe(1)
        expect(own.size).toBe(1)
    })

    test('destroying a node destroys its child nodes and groups, and is idempotent', async () => {
        const { root, gl, groupAt } = await setup()
        const child = root.createChildNode()
        groupAt(child, 1)
        groupAt(root, 2)
        const survivor = root.createChildNode()
        groupAt(survivor, 3)
        await env.settle()

        child.destroy()
        await env.settle()
        expect(drawnOrder(gl)).toEqual([2, 3])

        expect(() => child.destroy()).not.toThrow()
        root.destroy()
        expect(() => root.destroy()).not.toThrow()
        await env.settle()
        expect(gl.lastFlushQuads()).toEqual([])
    })

    test('destroying a mounted root takes it off the stage and clears the canvas', async () => {
        const { root, gl, groupAt, stage } = await setup()
        groupAt(root, 1)
        await env.settle()
        const clears = gl.clears

        root.destroy()
        await env.settle()

        expect(gl.clears).toBe(clears + 1)
        expect(gl.lastFlushQuads()).toEqual([])
        expect(stage.isDestroyed).toBe(false)
    })
})

describe('mounting', () => {
    test('a root mounted on a stage is drawn there, and moves to another stage when mounted on it', async () => {
        const { renderer, root, gl, groupAt } = await setup()
        groupAt(root, 1)
        const secondCanvas = env.createCanvas({ cssWidth: 80, cssHeight: 80 })
        const second = renderer.createStage(secondCanvas.asElement())
        await env.settle()
        expect(drawnOrder(gl)).toEqual([1])

        root.mount(second)
        await env.settle()

        expect(gl.lastFlushQuads()).toEqual([])
        expect(drawnOrder(secondCanvas.gl!)).toEqual([1])
    })

    test('mounting on the stage it is on does not draw it twice', async () => {
        const { root, stage, gl, groupAt } = await setup()
        groupAt(root, 1)

        root.mount(stage)
        root.mount(stage)
        await env.settle()

        expect(drawnOrder(gl)).toEqual([1])
    })

    test('unmounting detaches without destroying: the root can be mounted again and draws what it had', async () => {
        const { root, stage, gl, groupAt } = await setup()
        groupAt(root, 1)
        await env.settle()

        root.unmount()
        await env.settle()
        expect(gl.lastFlushQuads()).toEqual([])
        expect(root.hostDestroyed).toBe(false)

        root.mount(stage)
        await env.settle()
        expect(drawnOrder(gl)).toEqual([1])
    })

    test('unmounting a root that is not mounted does nothing', async () => {
        const { renderer } = await setup()

        expect(() => renderer.createRootNode().unmount()).not.toThrow()
    })

    test('the stage of another renderer, a destroyed stage and anything that is not a stage are errors', async () => {
        const { renderer, root, stage } = await setup()
        const foreignCanvas = env.createCanvas()
        const foreign = new WebGLParticleRenderer().createStage(foreignCanvas.asElement())
        stage.destroy()
        const live = renderer.createStage(env.createCanvas().asElement())

        expect(() => root.mount(foreign)).toThrow(Error)
        expect(() => root.mount(stage)).toThrow(Error)
        expect(() => root.mount({} as never)).toThrow(Error)
        expect(() => root.mount(live)).not.toThrow()
    })

    test('a root whose stage was destroyed reports it, for good, and a root that was not on it does not', async () => {
        const { renderer, stage, root } = await setup()
        const unmounted = renderer.createRootNode()
        expect(root.hostDestroyed).toBe(false)

        stage.destroy()

        expect(root.hostDestroyed).toBe(true)
        expect(unmounted.hostDestroyed).toBe(false)
        root.unmount()
        expect(root.hostDestroyed).toBe(true)
    })
})
