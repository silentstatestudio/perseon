import { afterEach, describe, expect, test, vi } from 'vitest'
import { WebGLParticleRenderer } from './index'
import type { WebGLStage } from './index'
import { DYNAMIC, loadAtlas, makeWorld, particle, useWebGL } from './webglFixtures'
import { FakeResizeObserver, GLC } from './webglTestSupport'
import type { FakeCanvas } from './webglTestSupport'

/**
 * A stage across the loss of its WebGL context, which a browser can do at any time (a GPU reset, too many
 * contexts on the page) and which comes back by itself when the page allows it. All the state of the particles is
 * in memory, so what the stage rebuilds on its own is the GPU side: the program, the buffers and, on first use,
 * the textures. Nothing is drawn while the context is lost, and the simulation goes on.
 */
const env = useWebGL()

/** A world with one particle mounted and drawn once. */
async function drawn() {
    await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
    const world = makeWorld(env)
    const group = world.root.createParticleGroup(DYNAMIC)
    const spark = world.renderer.resolveTexture('spark')
    group.addParticle(particle(spark, { x: 40, y: 30 }), 0)
    group.syncFrame()
    await env.settle()
    return { ...world, group, spark }
}

const drawing = (call: { name: string }): boolean => /^(clear|drawElements|bufferSubData|texImage2D)$/.test(call.name)

describe('a stage that loses its context', () => {
    test('cancels the loss, so the context can come back, and reports it lost', async () => {
        const { gl, stage } = await drawn()

        gl.lose()

        expect(gl.lossWasPrevented).toBe(true)
        expect(stage.isContextLost).toBe(true)
        expect(stage.isDestroyed).toBe(false)
    })

    test('draws nothing and makes no GPU call while it is lost, and the effect keeps simulating', async () => {
        const { gl, group, spark, stage } = await drawn()
        gl.lose()

        group.addParticle(particle(spark, { x: 60 }), 1)
        group.syncFrame()
        stage.invalidate()
        await env.settle()

        expect(group.size).toBe(2)
        expect(gl.callsWhileLost.filter(drawing)).toEqual([])
        expect(gl.draws).toHaveLength(1)
    })

    test('when the context comes back it rebuilds its program and buffers, and draws everything at once with no new change', async () => {
        const { gl, group, spark, stage } = await drawn()
        gl.lose()
        group.addParticle(particle(spark, { x: 60 }), 1)
        group.syncFrame()
        gl.reset()

        gl.restore()
        await env.settle()

        expect(stage.isContextLost).toBe(false)
        expect(gl.live()).toMatchObject({ programs: 1, buffers: 2 })
        expect(gl.lastFlushQuads()).toHaveLength(2)
        expect(gl.problems).toEqual([])
        expect(gl.invalidUses).toEqual([])
        expect(gl.enabled.has(GLC.BLEND)).toBe(true)
    })

    test('puts the textures up again, from the image of the atlas, the first time they are drawn', async () => {
        const { gl } = await drawn()
        const image = gl.texturesMade()[0].source
        gl.lose()

        gl.restore()
        await env.settle()

        const textures = gl.texturesMade().filter((texture) => texture.generation === gl.generation)
        expect(textures).toHaveLength(1)
        expect(textures[0].source).toBe(image)
        expect(gl.live().textures).toBe(1)
    })

    test('after it comes back it keeps working: it draws what changes next', async () => {
        const { gl, group, spark } = await drawn()
        gl.lose()
        gl.restore()
        await env.settle()
        group.addParticle(particle(spark, { x: 90 }), 1)

        group.syncFrame()
        await env.settle()

        expect(gl.lastFlushQuads()).toHaveLength(2)
        expect(gl.invalidUses).toEqual([])
    })

    test('a loss before anything was drawn is the same: it draws the first frame once the context is back', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, root, gl } = makeWorld(env)
        gl.lose()
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark')), 0)
        group.syncFrame()
        await env.settle()
        expect(gl.draws).toEqual([])

        gl.restore()
        await env.settle()

        expect(gl.lastFlushQuads()).toHaveLength(1)
    })

    test('another stage is not touched by the loss of this one', async () => {
        const { renderer, gl } = await drawn()
        const otherCanvas = env.createCanvas({ cssWidth: 50, cssHeight: 50 })
        const other = renderer.createStage(otherCanvas.asElement())

        gl.lose()

        expect(other.isContextLost).toBe(false)
    })

    test('destroying a stage that is lost does not throw, and takes its listeners off', async () => {
        const { gl, canvas, stage } = await drawn()
        gl.lose()

        expect(() => stage.destroy()).not.toThrow()

        expect(canvas.listenerCount()).toBe(0)
        expect(stage.isDestroyed).toBe(true)
    })
})

/** Lets the browser double run what it queued in later tasks: an announced loss, an asked-for restore and the draw after it. */
async function settleFully(): Promise<void> {
    for (let round = 0; round < 6; round += 1) await env.settle()
}

/** A stage over `canvas` with one particle mounted, to see whether it draws. */
function stageWithAParticle(renderer: WebGLParticleRenderer, canvas: FakeCanvas): WebGLStage {
    const stage = renderer.createStage(canvas.asElement())
    const root = renderer.createRootNode()
    root.mount(stage)
    const group = root.createParticleGroup(DYNAMIC)
    group.addParticle(particle(renderer.resolveTexture('spark')), 0)
    group.syncFrame()
    return stage
}

describe('a stage made over a canvas whose context is already lost', () => {
    /** What a framework does that mounts, destroys and mounts again on the same canvas: the canvas gives back the context it had, which the first stage lost on its way out. */
    test('is born lost, asks for the context back once the loss is announced, and draws once it returns', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const first = makeWorld(env)
        const { renderer, canvas, gl } = first
        first.stage.destroy()
        // Lost at once; the browser announces it in a later task.
        expect(gl.isContextLost()).toBe(true)
        expect(gl.lossAnnounced).toBe(false)

        const stage = stageWithAParticle(renderer, canvas)

        expect(stage.isContextLost).toBe(true)
        expect(gl.loseExtension.restoreContext).not.toHaveBeenCalled()
        await settleFully()

        expect(gl.lossWasPrevented).toBe(true)
        expect(gl.loseExtension.restoreContext).toHaveBeenCalledTimes(1)
        expect(gl.extensionErrors).toEqual([])
        expect(stage.isContextLost).toBe(false)
        expect(gl.lastFlushQuads()).toHaveLength(1)
        expect(gl.problems).toEqual([])
        expect(gl.invalidUses).toEqual([])
    })

    test('when the loss was announced before the new stage was made, it asks at once', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const first = makeWorld(env)
        const { renderer, canvas, gl } = first
        first.stage.destroy()
        await settleFully()
        expect(gl.lossAnnounced).toBe(true)

        const stage = stageWithAParticle(renderer, canvas)
        expect(gl.loseExtension.restoreContext).toHaveBeenCalledTimes(1)
        await settleFully()

        expect(gl.extensionErrors).toEqual([])
        expect(stage.isContextLost).toBe(false)
        expect(gl.lastFlushQuads()).toHaveLength(1)
    })

    test.each([2, 3])(
        '%i cycles of destroying and making the stage again in one task end with a stage that draws',
        async (cycles) => {
            await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
            const { renderer, canvas, gl, stage: first } = makeWorld(env)
            let stage = first
            for (let cycle = 0; cycle < cycles; cycle += 1) {
                stage.destroy()
                stage = stageWithAParticle(renderer, canvas)
            }
            await settleFully()

            expect(stage.isContextLost).toBe(false)
            expect(gl.lastFlushQuads()).toHaveLength(1)
            expect(gl.live()).toMatchObject({ programs: 1, buffers: 2 })
            expect(gl.invalidUses).toEqual([])
        },
    )

    test.each([2, 3])(
        '%i cycles with tasks in between, each stage back before the next goes, end with a stage that draws',
        async (cycles) => {
            await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
            const { renderer, canvas, gl, stage: first } = makeWorld(env)
            let stage = first
            for (let cycle = 0; cycle < cycles; cycle += 1) {
                stage.destroy()
                stage = stageWithAParticle(renderer, canvas)
                await settleFully()
                expect(stage.isContextLost, `cycle ${cycle}`).toBe(false)
            }

            expect(gl.extensionErrors).toEqual([])
            expect(gl.lastFlushQuads()).toHaveLength(1)
            expect(gl.live()).toMatchObject({ programs: 1, buffers: 2 })
        },
    )

    test('a new stage destroyed before its context came back, and made again, still ends drawing', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, canvas, gl, stage: first } = makeWorld(env)
        first.destroy()
        await settleFully()
        const second = stageWithAParticle(renderer, canvas)
        second.destroy()
        const third = stageWithAParticle(renderer, canvas)
        await settleFully()

        expect(third.isContextLost).toBe(false)
        expect(gl.lastFlushQuads()).toHaveLength(1)
    })

    test('when the loss is announced after the new stage was made, it asks for the context once the announcement is over', async () => {
        const first = makeWorld(env)
        const { renderer, canvas, gl } = first
        // Lost, but not announced yet: a browser fires the event in a later task.
        gl.lost = true

        const stage = renderer.createStage(canvas.asElement())
        expect(gl.loseExtension.restoreContext).not.toHaveBeenCalled()
        gl.announceLoss()
        expect(gl.loseExtension.restoreContext).not.toHaveBeenCalled()
        await settleFully()

        expect(gl.lossWasPrevented).toBe(true)
        expect(gl.loseExtension.restoreContext).toHaveBeenCalledTimes(1)
        expect(stage.isContextLost).toBe(false)
    })

    test('the stage that was destroyed leaves no listener behind to answer for the new one', async () => {
        const first = makeWorld(env)
        const { renderer, canvas, gl } = first
        first.stage.destroy()
        await settleFully()
        expect(canvas.listenerCount()).toBe(0)

        renderer.createStage(canvas.asElement())

        // The new stage listens for the loss and the return of the context, once each.
        expect(canvas.listenerCount('webglcontextlost')).toBe(1)
        expect(canvas.listenerCount('webglcontextrestored')).toBe(1)
        expect(gl.live()).toMatchObject({ programs: 0, buffers: 0 })
    })
})

describe('a stage over a context lost for another reason', () => {
    afterEach(() => {
        vi.useRealTimers()
        vi.restoreAllMocks()
    })

    test('says so once, with the name of the library, when the context does not come back', () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const canvas = env.createCanvas({ cssWidth: 50, cssHeight: 50 })
        const gl = canvas.getContext('webgl')!
        // Lost long ago by the browser (too many contexts on the page), with nobody to cancel the loss.
        gl.lost = true
        gl.lossAnnounced = true

        const stage = new WebGLParticleRenderer().createStage(canvas.asElement())
        vi.advanceTimersByTime(10_000)

        expect(stage.isContextLost).toBe(true)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - .*lost/)
        stage.destroy()
    })

    test('does not count the time the page is hidden, when timers are slowed, and says it once the page is seen', () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const page = { visibilityState: 'hidden' }
        vi.stubGlobal('document', page)
        const canvas = env.createCanvas()
        canvas.getContext('webgl')!.lost = true

        const stage = new WebGLParticleRenderer().createStage(canvas.asElement())
        vi.advanceTimersByTime(60_000)
        expect(warn).not.toHaveBeenCalled()

        page.visibilityState = 'visible'
        vi.advanceTimersByTime(10_000)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - .*lost and has not come back yet/)
        stage.destroy()
    })

    test('says nothing when the context comes back, or when the stage is destroyed first', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const first = makeWorld(env)
        first.stage.destroy()
        const back = first.renderer.createStage(first.canvas.asElement())
        vi.advanceTimersByTime(10)
        expect(back.isContextLost).toBe(false)

        const canvas = env.createCanvas()
        canvas.getContext('webgl')!.lost = true
        const gone = new WebGLParticleRenderer().createStage(canvas.asElement())
        gone.destroy()
        vi.advanceTimersByTime(10_000)

        expect(warn).not.toHaveBeenCalled()
    })
})

describe('a stage whose context is taken away later, by the browser', () => {
    afterEach(() => {
        vi.useRealTimers()
        vi.restoreAllMocks()
    })

    test('cancels the loss and says once, with the name of the library, when the context does not come back', () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const { gl, stage } = makeWorld(env)

        // Too many contexts on the page: the browser takes this one away.
        gl.lose()
        vi.advanceTimersByTime(60_000)

        expect(gl.lossWasPrevented).toBe(true)
        expect(stage.isContextLost).toBe(true)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - .*lost and has not come back yet.*share one canvas/)
    })

    test('says nothing when the context comes back in time, and draws again', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const { gl, root, renderer, stage } = makeWorld(env)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark')), 0)
        group.syncFrame()

        gl.lose()
        vi.advanceTimersByTime(500)
        gl.restore()
        vi.advanceTimersByTime(60_000)
        vi.useRealTimers()
        await env.settle()

        expect(warn).not.toHaveBeenCalled()
        expect(stage.isContextLost).toBe(false)
        expect(gl.lastFlushQuads()).toHaveLength(1)
    })

    test('does not count the time the page is hidden', () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const page = { visibilityState: 'hidden' }
        vi.stubGlobal('document', page)
        const { gl } = makeWorld(env)

        gl.lose()
        vi.advanceTimersByTime(60_000)
        expect(warn).not.toHaveBeenCalled()

        page.visibilityState = 'visible'
        vi.advanceTimersByTime(10_000)
        expect(warn).toHaveBeenCalledTimes(1)
    })

    test('a loss of its own, from destroy, is never told', () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const { stage } = makeWorld(env)

        stage.destroy()
        vi.advanceTimersByTime(60_000)

        expect(warn).not.toHaveBeenCalled()
    })
})

describe('a stage whose shaders do not compile', () => {
    test('throws and leaves nothing on the canvas: no listener and no observer', () => {
        env.withResizeObserver()
        const canvas = env.createCanvas({ gl: { failCompile: true } })

        expect(() => new WebGLParticleRenderer().createStage(canvas.asElement())).toThrow(/^Perseon - .*shader/)

        expect(canvas.listenerCount()).toBe(0)
        expect(FakeResizeObserver.instances).toHaveLength(0)
    })
})
