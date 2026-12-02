import { describe, expect, test, vi } from 'vitest'
import { WebGLParticleRenderer } from './index'
import { context2dOf, makeStageWorld, useCanvas2D } from './test2d/fixtures'
import { DYNAMIC, loadAtlas, particle } from './webglFixtures'
import { FakeResizeObserver } from './webglTestSupport'

/**
 * A stage that draws with Canvas 2D across the end of its life and across the loss of its context. Destroying it
 * has nothing to give back to the browser (a 2D context is the canvas's own), so what matters is that it leaves
 * nothing behind: no listener, no draw waiting in a microtask, no sheet of tinted frames, and a canvas that
 * serves the next stage. A 2D context is lost differently from a WebGL one, and the stage has to know it: the loss
 * is not cancelled, because cancelling it would keep the context from coming back.
 */
const env = useCanvas2D()

async function drawn() {
    await loadAtlas({ spark: [8, 16, 16, 8] }, [64, 64])
    const world = makeStageWorld(env, 'canvas2d')
    const group = world.root.createParticleGroup(DYNAMIC)
    const spark = world.renderer.resolveTexture('spark')
    group.addParticle(particle(spark, { x: 40, y: 30 }), 0)
    group.syncFrame()
    await env.settle()
    return { ...world, ctx: context2dOf(world.canvas), group, spark }
}

describe('destroying a Canvas 2D stage', () => {
    test('takes its listeners off the canvas, all of them: there is no context to give back, so nothing waits for an announcement', async () => {
        env.withResizeObserver()
        const { canvas, stage } = await drawn()
        expect(canvas.listenerCount()).toBeGreaterThan(0)

        stage.destroy()

        expect(canvas.listenerCount()).toBe(0)
        await env.settle()
        expect(canvas.listenerCount()).toBe(0)
        expect(FakeResizeObserver.instances.every((observer) => observer.disconnected)).toBe(true)
    })

    test('clears the canvas one last time, so no effect is left on it', async () => {
        const { ctx, canvas, stage } = await drawn()
        const clears = ctx.clears

        stage.destroy()

        expect(ctx.clears).toBe(clears + 1)
        expect(ctx.clearRects.at(-1)).toEqual({
            rect: { x: 0, y: 0, w: canvas.width, h: canvas.height },
            transform: [1, 0, 0, 1, 0, 0],
        })
    })

    test('a draw that was waiting is not made, and a change after it draws nothing', async () => {
        const { ctx, group, root, stage } = await drawn()
        group.syncFrame()
        stage.destroy()
        const calls = ctx.calls.length

        await env.settle()
        root.x = 5
        stage.invalidate()
        await env.settle()

        expect(ctx.calls).toHaveLength(calls)
        expect(ctx.callsWhileLost).toEqual([])
    })

    test('is idempotent: the second call does not clear again', async () => {
        const { ctx, stage } = await drawn()
        stage.destroy()
        const clears = ctx.clears

        expect(() => stage.destroy()).not.toThrow()

        expect(ctx.clears).toBe(clears)
    })

    test('marks the roots mounted on it as destroyed by their host', async () => {
        const { root, stage } = await drawn()

        stage.destroy()

        expect(root.hostDestroyed).toBe(true)
        expect(stage.isDestroyed).toBe(true)
    })

    test('the canvas serves the next stage, which gets the very same context and draws on it at once', async () => {
        const { canvas, ctx, renderer, spark, stage } = await drawn()
        stage.destroy()
        await env.settle()

        const next = renderer.createStage(canvas.asElement(), { backend: 'canvas2d' })
        const root = renderer.createRootNode()
        root.mount(next)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(spark, { x: 10, y: 10 }), 0)
        group.syncFrame()
        await env.settle()

        expect(next.backend).toBe('canvas2d')
        expect(canvas.ctx2d).toBe(ctx)
        expect(ctx.lastFlushDraws()).toHaveLength(1)
        expect(ctx.problems).toEqual([])
    })

    test('the renderer destroys its stages, and none draws after it', async () => {
        const { canvas, ctx, renderer } = await drawn()

        renderer.destroy()
        await env.settle()

        expect(ctx.lastFlushDraws()).toEqual([])
        expect(canvas.listenerCount()).toBe(0)
    })
})

describe('a Canvas 2D stage that loses its context', () => {
    test('does not cancel the loss: a 2D context that is cancelled never comes back, the opposite of WebGL', async () => {
        const { ctx, stage } = await drawn()

        ctx.lose()

        expect(ctx.lossWasPrevented).toBe(false)
        expect(stage.isContextLost).toBe(true)
        expect(stage.isDestroyed).toBe(false)
        expect(stage.backend).toBe('canvas2d')
    })

    test('draws nothing and calls nothing of the context while it is lost, and the effect keeps simulating', async () => {
        const { ctx, group, spark, stage } = await drawn()
        ctx.lose()

        group.addParticle(particle(spark, { x: 60 }), 1)
        group.syncFrame()
        stage.invalidate()
        await env.settle()

        expect(group.size).toBe(2)
        expect(ctx.callsWhileLost).toEqual([])
        expect(ctx.draws).toHaveLength(1)
    })

    test('when the context comes back it draws everything at once, with no new change, and a clean state', async () => {
        const { ctx, group, spark, stage } = await drawn()
        ctx.lose()
        group.addParticle(particle(spark, { x: 60, anchorX: 0, anchorY: 0 }), 1)
        group.syncFrame()
        await env.settle()
        ctx.reset()

        ctx.restoreContext()
        await env.settle()

        expect(stage.isContextLost).toBe(false)
        expect(ctx.lastFlushDraws()).toHaveLength(2)
        expect(ctx.lastFlushDraws()[1].transform).toEqual([16, 0, 0, 8, 60, 0])
        expect(ctx.problems).toEqual([])
    })

    test('after it comes back it keeps working: it draws what changes next', async () => {
        const { ctx, group, spark } = await drawn()
        ctx.lose()
        ctx.restoreContext()
        await env.settle()
        group.addParticle(particle(spark, { x: 90 }), 1)

        group.syncFrame()
        await env.settle()

        expect(ctx.lastFlushDraws()).toHaveLength(2)
        expect(ctx.problems).toEqual([])
    })

    test('a loss before anything was drawn is the same: the first frame is drawn once the context is back', async () => {
        await loadAtlas({ spark: [8, 16, 16, 8] }, [64, 64])
        const world = makeStageWorld(env, 'canvas2d')
        const ctx = context2dOf(world.canvas)
        ctx.lose()
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.renderer.resolveTexture('spark')), 0)
        group.syncFrame()
        await env.settle()
        expect(ctx.draws).toEqual([])

        ctx.restoreContext()
        await env.settle()

        expect(ctx.lastFlushDraws()).toHaveLength(1)
    })

    test('a context already lost when the stage is made: nothing is drawn, nothing is said, and it draws once the context is back', async () => {
        await loadAtlas({ spark: [8, 16, 16, 8] }, [64, 64])
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const canvas = env.createCanvas({ cssWidth: 200, cssHeight: 100 })
        canvas.context2dAvailable = true
        const ctx = canvas.getContext('2d')!
        ctx.lose()
        const renderer = new WebGLParticleRenderer()
        const stage = renderer.createStage(canvas.asElement(), { backend: 'canvas2d' })
        const root = renderer.createRootNode()
        root.mount(stage)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark')), 0)
        group.syncFrame()
        await env.settle()

        expect(stage.isContextLost).toBe(true)
        expect(ctx.callsWhileLost).toEqual([])

        ctx.restoreContext()
        await env.settle()

        expect(stage.isContextLost).toBe(false)
        expect(ctx.lastFlushDraws()).toHaveLength(1)
        // A 2D context comes back by itself: there is nothing for the page to do, so nothing is said.
        expect(warn).not.toHaveBeenCalled()
        renderer.destroy()
        vi.restoreAllMocks()
    })

    test('destroying the stage while the context is lost does not call the context, and listeners still come off', async () => {
        const { canvas, ctx, stage } = await drawn()
        ctx.lose()

        stage.destroy()

        expect(canvas.listenerCount()).toBe(0)
        expect(ctx.callsWhileLost.filter((call) => call.name !== 'clearRect')).toEqual([])
    })

    test('another stage is not touched by the loss of this one', async () => {
        const { ctx, renderer, spark } = await drawn()
        const otherCanvas = env.createCanvas({ cssWidth: 50, cssHeight: 50 })
        otherCanvas.context2dAvailable = true
        const other = renderer.createStage(otherCanvas.asElement(), { backend: 'canvas2d' })
        const root = renderer.createRootNode()
        root.mount(other)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(spark), 0)
        group.syncFrame()

        ctx.lose()
        await env.settle()

        expect(other.isContextLost).toBe(false)
        expect(context2dOf(otherCanvas).lastFlushDraws()).toHaveLength(1)
    })
})

describe('a WebGL stage that loses its context', () => {
    test('stays a WebGL stage: a canvas with a WebGL context cannot give another kind, so it never falls to Canvas 2D', async () => {
        await loadAtlas({ spark: [8, 16, 16, 8] }, [64, 64])
        const canvas = env.createCanvas({ cssWidth: 200, cssHeight: 100 })
        canvas.context2dAvailable = true
        const renderer = new WebGLParticleRenderer()
        const stage = renderer.createStage(canvas.asElement())
        const root = renderer.createRootNode()
        root.mount(stage)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark')), 0)
        group.syncFrame()
        await env.settle()
        const asked = canvas.contextRequests.length

        canvas.gl!.lose()
        group.syncFrame()
        stage.invalidate()
        await env.settle()

        expect(stage.backend).toBe('webgl')
        expect(stage.isContextLost).toBe(true)
        expect(canvas.contextRequests).toHaveLength(asked)
        expect(canvas.ctx2d).toBeUndefined()
        expect(canvas.gl!.callsWhileLost.filter((call) => call.name === 'drawElements')).toEqual([])
        renderer.destroy()
    })
})
