import { afterEach, describe, expect, test, vi } from 'vitest'
import { FakeTicker } from '../core/testing'
import type { ParticleAnimationOptions } from '../core/types'
import type { PlaybackFinishedResult } from '../core/simulation/PlaybackInstance'
import { Perseon, WebGLParticleRenderer, WebGLStage } from './index'
import { loadAtlas, useWebGL } from './webglFixtures'

/**
 * The integration on a page without PixiJS: `new Perseon()`, a stage for each canvas the page gives it, and
 * `animation.play({ parent: stage, x, y })`. What the shared engine does (compiling, pooling, events) is tested
 * where it lives; this is that it reaches the canvas, on one subscription to the clock of animation frames.
 *
 * A one-shot of two particles that live 0.2 s, and an endless one, as the integration tests of the other
 * adapters use.
 */
const env = useWebGL()

const oneShot = (): ParticleAnimationOptions => ({
    formatVersion: 3,
    emitters: [{ id: 'a', emission: { count: 2 }, particles: { texture: 'spark', lifetime: 0.2 } }],
})

const endless = (): ParticleAnimationOptions => ({
    formatVersion: 3,
    emitters: [{ id: 'a', emission: { rate: 10 }, particles: { texture: 'spark', lifetime: 100 } }],
})

async function setup(options: ConstructorParameters<typeof Perseon>[0] = {}) {
    await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
    const perseon = new Perseon(options)
    const canvas = env.createCanvas({ cssWidth: 400, cssHeight: 300 })
    const stage = perseon.createStage(canvas.asElement())
    return { perseon, canvas, stage, gl: canvas.gl! }
}

describe('Perseon on a page', () => {
    test('is made with no arguments and no browser: a renderer, no frame asked for, nothing on the GPU', () => {
        const perseon = new Perseon()

        expect(perseon.renderer).toBeInstanceOf(WebGLParticleRenderer)
        expect(perseon.isDestroyed).toBe(false)
        expect(env.rafRequests).toBe(0)
    })

    test('compiles animations without a canvas, as it does in Node', () => {
        const perseon = new Perseon()

        const animation = perseon.createAnimation(oneShot())

        expect(perseon.animations).toEqual([animation])
    })

    test('makes a stage over a canvas, on its own renderer, and passes the options on', async () => {
        env.devicePixelRatio = 3
        const perseon = new Perseon()
        const canvas = env.createCanvas({ cssWidth: 100, cssHeight: 50 })

        const stage = perseon.createStage(canvas.asElement(), { pixelRatio: 1 })
        stage.invalidate()
        await env.settle()

        expect(stage).toBeInstanceOf(WebGLStage)
        expect(stage.canvas).toBe(canvas)
        expect([canvas.width, canvas.height]).toEqual([100, 50])
        expect(() => perseon.renderer.createRootNode().mount(stage)).not.toThrow()
    })

    test('says so where there is no WebGL', () => {
        const canvas = env.createCanvas()
        canvas.webglAvailable = false

        expect(() => new Perseon().createStage(canvas.asElement(), { backend: 'webgl' })).toThrow(
            /WebGL is not available/,
        )
    })

    test('plays on a stage, and draws it with each frame of the clock', async () => {
        const { perseon, stage, gl } = await setup()
        const playback = perseon.createAnimation(oneShot()).play({ parent: stage, x: 100, y: 50 })

        env.frame(1000)
        env.frame(1050)
        await env.settle()

        expect(playback.numberOfParticles).toBe(2)
        expect(gl.lastFlushQuads()).toHaveLength(2)
        expect(gl.lastFlushDraws()[0].offsetUniform).toEqual([100, 50])
        expect(gl.problems).toEqual([])
    })

    test('one subscription to the clock for everything that plays, however many', async () => {
        const { perseon, stage } = await setup()
        const animation = perseon.createAnimation(endless())

        animation.play({ parent: stage })
        animation.play({ parent: stage })
        perseon.createAnimation(endless()).play({ parent: stage })

        expect(env.pendingFrames).toBe(1)
        env.frame(1000)
        expect(env.pendingFrames).toBe(1)
    })

    test('a page with nothing playing asks for no frames, and goes quiet again when the last effect ends', async () => {
        const { perseon, stage } = await setup()
        expect(env.rafRequests).toBe(0)

        perseon.createAnimation(oneShot()).play({ parent: stage })
        expect(env.pendingFrames).toBe(1)
        for (let frame = 0; frame < 12; frame += 1) env.frame(1000 + frame * 100)

        expect(env.pendingFrames).toBe(0)
    })

    test('draws an effect played from a click, outside the clock, without waiting for the next frame to be asked for', async () => {
        const { perseon, stage, gl } = await setup()
        const animation = perseon.createAnimation(oneShot())
        env.frame(10)

        animation.play({ parent: stage, x: 5, y: 6 })
        env.frame(20)
        env.frame(70)
        await env.settle()

        expect(gl.lastFlushQuads().length).toBeGreaterThan(0)
    })

    test('stopping a playback takes it off the canvas', async () => {
        const { perseon, stage, gl } = await setup()
        const playback = perseon.createAnimation(endless()).play({ parent: stage })
        env.frame(1000)
        env.frame(1500)
        await env.settle()
        expect(gl.lastFlushQuads().length).toBeGreaterThan(0)
        const clears = gl.clears

        playback.stop()
        await env.settle()

        expect(gl.clears).toBeGreaterThan(clears)
    })

    test('a stage destroyed under a playback ends it, with hostDestroyed, on its next step', async () => {
        const { perseon, stage } = await setup()
        const playback = perseon.createAnimation(endless()).play({ parent: stage })
        const results: PlaybackFinishedResult[] = []
        playback.onFinished((result) => results.push(result))
        env.frame(1000)

        stage.destroy()
        env.frame(1100)

        expect(results.map((result) => result.reason)).toEqual(['hostDestroyed'])
    })
})

describe('Perseon with a clock of the host', () => {
    test('uses the ticker it is given and asks for no animation frames', async () => {
        const ticker = new FakeTicker()
        const { perseon, stage, gl } = await setup({ ticker })
        const playback = perseon.createAnimation(oneShot()).play({ parent: stage })

        ticker.pump(100)
        await env.settle()

        expect(env.rafRequests).toBe(0)
        expect(playback.numberOfParticles).toBe(2)
        expect(gl.lastFlushQuads()).toHaveLength(2)
    })
})

describe('destroying Perseon', () => {
    test('destroys its stages, takes everything off the GPU and leaves no frame asked for', async () => {
        const { perseon, stage, gl } = await setup()
        const animation = perseon.createAnimation(oneShot())
        animation.play({ parent: stage })
        env.frame(1000)
        env.frame(1050)
        await env.settle()
        expect(gl.live().textures).toBe(1)

        perseon.destroy()

        expect(perseon.isDestroyed).toBe(true)
        expect(stage.isDestroyed).toBe(true)
        expect(gl.live()).toMatchObject({ programs: 0, buffers: 0, textures: 0 })
        expect(perseon.animations).toHaveLength(0)
        env.frame(1100)
        expect(env.pendingFrames).toBe(0)
    })

    test('in the order its documentation gives, nothing is warned: Perseon.destroy, or stopping before stage.destroy', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const { perseon, stage } = await setup()
        const playback = perseon.createAnimation(endless()).play({ parent: stage })
        env.frame(1000)
        env.frame(1050)

        playback.stop()
        stage.destroy()
        env.frame(1100)
        const other = perseon.createStage(env.createCanvas().asElement())
        perseon.createAnimation(endless()).play({ parent: other })
        env.frame(1150)
        perseon.destroy()

        expect(warn).not.toHaveBeenCalled()
        warn.mockRestore()
    })

    test('is idempotent, and a destroyed instance makes no more animations', async () => {
        const { perseon } = await setup()

        perseon.destroy()

        expect(() => perseon.destroy()).not.toThrow()
        expect(() => perseon.createAnimation(oneShot())).toThrow(/destroyed instance/)
    })

    test('does not destroy the atlases, which are the page’s', async () => {
        const atlas = await loadAtlas({ ember: [0, 0, 4, 4] }, [8, 8])
        const perseon = new Perseon()

        perseon.destroy()

        expect(atlas.hasFrame('ember')).toBe(true)
    })

    test('a stage of another Perseon is not touched', async () => {
        const first = await setup()
        const second = new Perseon()
        const other = second.createStage(env.createCanvas().asElement())

        first.perseon.destroy()

        expect(other.isDestroyed).toBe(false)
    })
})

describe('PerseonOptions.diagnostics', () => {
    afterEach(() => vi.restoreAllMocks())
    const unresolved = (): ParticleAnimationOptions => ({
        formatVersion: 3,
        emitters: [
            {
                id: 'a',
                emission: {
                    rate: {
                        sourceParameterId: 'does-not-exist',
                        transferFunction: {
                            points: [
                                { x: 0, y: 0 },
                                { x: 1, y: 1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
                particles: { texture: 'spark', lifetime: 1 },
            },
        ],
    })

    test("is 'warn' by default: one warning with the Perseon - prefix, and the animation is created", () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        expect(() => new Perseon().createAnimation(unresolved())).not.toThrow()

        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - .*does-not-exist/)
    })

    test("'silent' says nothing and 'throw' turns the misuse into an error", () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        expect(() => new Perseon({ diagnostics: 'silent' }).createAnimation(unresolved())).not.toThrow()
        expect(() => new Perseon({ diagnostics: 'throw' }).createAnimation(unresolved())).toThrow(
            /^Perseon - .*does-not-exist/,
        )
        expect(warn).not.toHaveBeenCalled()
    })
})
