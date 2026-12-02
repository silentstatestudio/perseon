import { describe, expect, test } from 'vitest'
import { EMPTY_TEXTURE_REF } from '../core/rendering'
import { BACKENDS, context2dOf, makeStageWorld, sameDrawn, useCanvas2D } from './test2d/fixtures'
import type { Backend } from './test2d/fixtures'
import { DYNAMIC, loadAtlas, particle } from './webglFixtures'
import { FakeResizeObserver } from './webglTestSupport'

/**
 * What a stage draws, whichever way it draws. The two drawers (WebGL and the Canvas 2D fallback) read the same
 * groups in the same order, so the behavior of the stage around them has to be the same: which effects are drawn
 * and in what order, what a hidden node or an empty texture does, how many draws a task makes, what `destroy`
 * leaves behind. Each case runs once per drawer, over the same world, and compares what was put on the canvas in
 * the one shape both can be read in (see `Drawn`). The cases of the WebGL drawer that are only about the GPU are in
 * `WebGLStage.test.ts`; those only of Canvas 2D, in `Canvas2DDrawer.test.ts`.
 */
const env = useCanvas2D()

describe.each(BACKENDS)('a stage drawing with %s', (backend: Backend) => {
    /** A world with the atlas loaded and a function that adds a group of particles at the given x positions. */
    async function setup(options: { cssWidth?: number; cssHeight?: number; pixelRatio?: number } = {}) {
        await loadAtlas({ spark: [0, 0, 16, 8], ember: [16, 0, 8, 8] }, [32, 16])
        const world = makeStageWorld(env, backend, options)
        const spark = world.renderer.resolveTexture('spark')
        const ember = world.renderer.resolveTexture('ember')
        const addGroup = (node: typeof world.root, xs: number[], texture = spark) => {
            const group = node.createParticleGroup(DYNAMIC)
            xs.forEach((x, index) => group.addParticle(particle(texture, { x, y: 10 }), index))
            group.syncFrame()
            return group
        }
        return { ...world, spark, ember, addGroup }
    }

    test('draws the particles of a group in the order the group holds them, at their position', async () => {
        const { addGroup, root, drawn } = await setup()
        addGroup(root, [10, 20, 30])

        await env.settle()

        expect(sameDrawn(drawn(), [{ x: 10 }, { x: 20 }, { x: 30 }])).toBeNull()
    })

    test('draws the groups of a node in the order of its list, and the child nodes among them', async () => {
        const { addGroup, root, spark, drawn } = await setup()
        addGroup(root, [1])
        const child = root.createChildNode()
        const inChild = child.createParticleGroup(DYNAMIC)
        inChild.addParticle(particle(spark, { x: 2, y: 10 }), 0)
        inChild.syncFrame()
        addGroup(root, [3])

        await env.settle()

        expect(drawn().map((entry) => entry.x)).toEqual([1, 2, 3])
    })

    test('draws the effects in the order they were mounted, and mounting one again puts it on top', async () => {
        const { addGroup, root, renderer, stage, drawn } = await setup()
        const second = renderer.createRootNode()
        second.mount(stage)
        addGroup(root, [1])
        addGroup(second, [2])
        await env.settle()
        expect(drawn().map((entry) => entry.x)).toEqual([1, 2])

        root.mount(stage)
        await env.settle()

        expect(drawn().map((entry) => entry.x)).toEqual([2, 1])
    })

    test('a particle added in the middle and one removed are drawn where the group now holds them', async () => {
        const { addGroup, root, spark, drawn } = await setup()
        const group = addGroup(root, [10, 20, 30])
        await env.settle()
        const middle = particle(spark, { x: 15, y: 10 })

        group.addParticle(middle, 1)
        group.syncFrame()
        await env.settle()
        expect(drawn().map((entry) => entry.x)).toEqual([10, 15, 20, 30])

        group.removeParticle(middle)
        group.syncFrame()
        await env.settle()
        expect(drawn().map((entry) => entry.x)).toEqual([10, 20, 30])
    })

    test('a hidden node and a hidden group are skipped, and come back with their particles', async () => {
        const { addGroup, root, drawn } = await setup()
        const hiddenGroup = addGroup(root, [1])
        const shown = addGroup(root, [2])
        await env.settle()

        hiddenGroup.visible = false
        await env.settle()
        expect(drawn().map((entry) => entry.x)).toEqual([2])

        root.visible = false
        await env.settle()
        expect(drawn()).toEqual([])

        root.visible = true
        hiddenGroup.visible = true
        await env.settle()
        expect(drawn().map((entry) => entry.x)).toEqual([1, 2])
        expect(shown.size).toBe(1)
    })

    test('the position of the root and of a child node move what is under them, and nothing is rewritten', async () => {
        const { renderer, stage, spark, drawn } = await setup()
        const root = renderer.createRootNode()
        root.mount(stage)
        const child = root.createChildNode()
        const group = child.createParticleGroup(DYNAMIC)
        group.addParticle(particle(spark, { x: 5, y: 6 }), 0)
        group.syncFrame()
        root.x = 100
        root.y = 20
        child.x = 7
        child.y = 3
        await env.settle()

        expect(sameDrawn(drawn(), [{ x: 112, y: 29 }])).toBeNull()

        root.x = 150
        await env.settle()
        expect(sameDrawn(drawn(), [{ x: 162, y: 29 }])).toBeNull()
    })

    test('the size of a frame and where it is on its image come from the atlas', async () => {
        const { addGroup, ember, root, drawn } = await setup()
        addGroup(root, [40], ember)

        await env.settle()

        expect(sameDrawn(drawn(), [{ width: 8, height: 8, u0: 0.5, v0: 0 }])).toBeNull()
    })

    test('the alpha of a particle is drawn, kept as a byte', async () => {
        const { root, spark, drawn } = await setup()
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(spark, { alpha: 0.5 }), 0)
        group.addParticle(particle(spark, { alpha: 1 }), 1)
        group.syncFrame()

        await env.settle()

        expect(sameDrawn(drawn(), [{ alpha: 127 / 255 }, { alpha: 1 }])).toBeNull()
    })

    test('a task that changes many things is one draw, and a draw is made in the microtask, before the next task', async () => {
        const { addGroup, root, flushes } = await setup()
        const first = addGroup(root, [1])
        const second = addGroup(root, [2])
        await env.settle()
        const before = flushes()

        first.syncFrame()
        second.syncFrame()
        root.x += 1
        second.visible = false
        second.visible = true
        expect(flushes()).toBe(before)
        await Promise.resolve()

        expect(flushes()).toBe(before + 1)
        await env.settle()
        expect(flushes()).toBe(before + 1)
    })

    test('a hundred calls of invalidate are one draw, and two tasks that change things are two', async () => {
        const { addGroup, root, stage, flushes } = await setup()
        const group = addGroup(root, [1])
        await env.settle()
        const before = flushes()

        for (let call = 0; call < 100; call += 1) stage.invalidate()
        await env.settle()
        group.syncFrame()
        await env.settle()

        expect(flushes()).toBe(before + 2)
    })

    test('when nothing changed, nothing is drawn, and a change of an effect that is not mounted draws nothing', async () => {
        const { addGroup, root, renderer, spark, flushes } = await setup()
        addGroup(root, [1])
        await env.settle()
        const before = flushes()
        const parked = renderer.createRootNode()
        const group = parked.createParticleGroup(DYNAMIC)

        await env.settle()
        group.addParticle(particle(spark), 0)
        group.syncFrame()
        parked.x = 4
        await env.settle()

        expect(flushes()).toBe(before)
    })

    test('two stages draw on their own: a change in one does not draw the other', async () => {
        const { addGroup, root, renderer, flushes } = await setup()
        const group = addGroup(root, [1])
        const other = renderer.createStage(
            (() => {
                const canvas = env.createCanvas({ cssWidth: 50, cssHeight: 50 })
                canvas.context2dAvailable = true
                return canvas.asElement()
            })(),
            { backend },
        )
        await env.settle()
        const before = flushes()

        group.syncFrame()
        await env.settle()

        expect(flushes()).toBe(before + 1)
        expect(other.isDestroyed).toBe(false)
    })

    test('unmounting clears the canvas and draws no more of it', async () => {
        const { addGroup, root, flushes, drawn } = await setup()
        addGroup(root, [1])
        await env.settle()
        expect(drawn()).toHaveLength(1)
        const before = flushes()

        root.unmount()
        await env.settle()

        expect(flushes()).toBe(before + 1)
        expect(drawn()).toEqual([])
    })

    test('mounting an effect that has particles draws it, with no clock running', async () => {
        const { addGroup, renderer, stage, drawn } = await setup()
        const root = renderer.createRootNode()
        addGroup(root, [1])

        root.mount(stage)
        await env.settle()

        expect(drawn()).toHaveLength(1)
        expect(env.rafRequests).toBe(0)
    })

    test('a particle with the empty texture, or one whose atlas was destroyed, is not drawn; the rest are', async () => {
        const { root, spark, drawn } = await setup()
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(spark, { x: 1 }), 0)
        group.addParticle(particle(EMPTY_TEXTURE_REF, { x: 2 }), 1)
        group.addParticle(particle(spark, { x: 3 }), 2)
        group.syncFrame()

        await env.settle()

        expect(drawn().map((entry) => entry.x)).toEqual([1, 3])
    })

    test('an atlas that is destroyed stops drawing its particles, and a stage with nothing to draw still clears', async () => {
        const atlas = await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const world = makeStageWorld(env, backend)
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.renderer.resolveTexture('spark')), 0)
        group.syncFrame()
        await env.settle()
        expect(world.drawn()).toHaveLength(1)
        const before = world.flushes()

        atlas.destroy()
        await env.settle()

        expect(world.drawn()).toEqual([])
        expect(world.flushes()).toBe(before + 1)
    })

    test('the buffer is the layout size of the canvas times the pixel ratio, and the effects stay in CSS pixels', async () => {
        env.devicePixelRatio = 2
        const { addGroup, root, canvas, drawn } = await setup({ cssWidth: 200, cssHeight: 100 })
        addGroup(root, [40])

        await env.settle()

        expect([canvas.width, canvas.height]).toEqual([400, 200])
        expect(sameDrawn(drawn(), [{ x: 40, y: 10, width: 16, height: 8 }])).toBeNull()
    })

    test('the pixelRatio option wins over the ratio of the screen', async () => {
        env.devicePixelRatio = 3
        const { addGroup, root, canvas, drawn } = await setup({ pixelRatio: 1 })
        addGroup(root, [40])

        await env.settle()

        expect([canvas.width, canvas.height]).toEqual([200, 100])
        expect(sameDrawn(drawn(), [{ x: 40, width: 16 }])).toBeNull()
    })

    test('a canvas that is not laid out keeps its buffer as it is, and draws at that size', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const world = makeStageWorld(env, backend, { cssWidth: 0, cssHeight: 0 })
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.renderer.resolveTexture('spark'), { x: 40, y: 10 }), 0)
        group.syncFrame()

        await env.settle()

        expect([world.canvas.width, world.canvas.height]).toEqual([300, 150])
        expect(sameDrawn(world.drawn(), [{ x: 40, y: 10 }])).toBeNull()
    })

    test('a new size from the ResizeObserver is drawn at once, with nothing animating', async () => {
        env.withResizeObserver()
        env.devicePixelRatio = 2
        const { addGroup, root, canvas, flushes, drawn } = await setup({ cssWidth: 200, cssHeight: 100 })
        addGroup(root, [40])
        await env.settle()
        const before = flushes()

        env.resize(canvas, 300, 150)
        await env.settle()

        expect([canvas.width, canvas.height]).toEqual([600, 300])
        expect(flushes()).toBe(before + 1)
        expect(sameDrawn(drawn(), [{ x: 40, y: 10, width: 16 }])).toBeNull()
    })

    test('destroy marks the roots mounted on it as destroyed by their host, and is idempotent', async () => {
        const { renderer, root, stage } = await setup()
        const parked = renderer.createRootNode()

        stage.destroy()
        expect(() => stage.destroy()).not.toThrow()

        expect(stage.isDestroyed).toBe(true)
        expect(root.hostDestroyed).toBe(true)
        expect(parked.hostDestroyed).toBe(false)
        expect(() => renderer.createRootNode().mount(stage)).toThrow(Error)
    })

    test('destroy stops watching the canvas and takes its listeners off, and a draw that was waiting is not made', async () => {
        env.withResizeObserver()
        const { addGroup, root, canvas, stage, flushes } = await setup()
        const group = addGroup(root, [1])
        await env.settle()
        group.syncFrame()
        const before = flushes()

        stage.destroy()
        await env.settle()

        // WebGL keeps one listener until the browser announces the loss it started; 2D keeps none.
        expect(canvas.listenerCount()).toBeLessThanOrEqual(backend === 'webgl' ? 1 : 0)
        expect(FakeResizeObserver.instances.every((observer) => observer.disconnected)).toBe(true)
        // The 2D drawer clears the canvas once more when it goes; nothing else is drawn.
        expect(flushes() - before).toBeLessThanOrEqual(backend === 'webgl' ? 0 : 1)
    })

    test('destroying the stage of one canvas leaves another stage drawing', async () => {
        const { renderer, stage, spark } = await setup()
        const canvas = env.createCanvas({ cssWidth: 50, cssHeight: 50 })
        canvas.context2dAvailable = true
        const second = renderer.createStage(canvas.asElement(), { backend })
        const root = renderer.createRootNode()
        root.mount(second)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(spark), 0)
        group.syncFrame()

        stage.destroy()
        await env.settle()

        expect(second.isDestroyed).toBe(false)
        const drawnOnSecond = backend === 'webgl' ? canvas.gl!.lastFlushQuads() : context2dOf(canvas).lastFlushDraws()
        expect(drawnOnSecond).toHaveLength(1)
    })
})
