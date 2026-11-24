import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, WORLD, type Stage, type TraceFrame } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import type { ParticleAnimationOptions } from '../types'
import type { PlaybackFinishedResult } from './PlaybackInstance'
import { PerseonPlayback } from './PerseonPlayback'
import { FakeRenderer, FakeTicker } from '../testing'

/**
 * The end and the control of a playback. What these tests SUPPOSE is the following declaration:
 *
 *  - The end carries a `reason`: `'completed'`, `'stopped'`, `'released'`, `'destroyed'` or
 *    `'hostDestroyed'`, and no `stopped`. `finished` and the `onFinished` listeners are told the
 *    same, whatever the way it ended (`release()` included).
 *  - `reset()` starts over without ending: it tells no end, `finished` keeps waiting for the real
 *    one, and the state stays. Running, it begins the session again (back to the seed, drawn)
 *    with no particle and keeps running, each emitter open or closed as its `start()` or the host
 *    left it (its `spawn`); paused, it leaves the
 *    session clean and stays paused; stopped, it only clears.
 *  - `stop()` no longer goes through `reset()`: it stops updating, is left stopped, clears and
 *    tells `'stopped'`, also from a pause.
 *  - `start()` on a paused playback resumes it where it was, with no new session; on one that is
 *    already running it does nothing and says so through `diagnostics`.
 *  - `resume()` is gone.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

/** Random velocity: a session that does not go back to the seed draws other particles. */
const RANDOM_VELOCITY = { velocity: { angle: { min: 0, max: 6 }, magnitude: { min: 10, max: 200 } } }

const oneShot = (): ParticleAnimationOptions =>
    animation({ emitters: [emitter({ emission: { count: 1 }, particles: layer({ lifetime: 0.1 }) })] })

/** One particle per 20 ms frame, none dies: it never ends by itself. */
const endless = (): ParticleAnimationOptions =>
    animation({
        emitters: [
            emitter({
                id: 'a',
                emission: { rate: 50 },
                particles: layer({ lifetime: 100, kinetics: RANDOM_VELOCITY }),
            }),
        ],
    })

const twoEndless = (): ParticleAnimationOptions =>
    animation({
        emitters: ['a', 'b'].map((id) =>
            emitter({ id, emission: { rate: 50 }, particles: layer({ lifetime: 100, kinetics: RANDOM_VELOCITY }) }),
        ),
    })

let stages: Stage[] = []
const stageOf = (config: ParticleAnimationOptions): Stage => {
    const stage = createStage(config)
    stages.push(stage)
    return stage
}

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    warn.mockRestore()
    stages.forEach((stage) => stage.destroy())
    stages = []
})

const settledOrPending = <T>(promise: Promise<T>) => Promise.race([promise, Promise.resolve('pending' as const)])

/** Where the particles are, without their ids: a new session births new ids. */
const positions = (frame: TraceFrame) => frame.particles.map(({ x, y, vx, vy }) => ({ x, y, vx, vy }))

// ── The reason of the end ───────────────────────────────────────────────────

describe('the end carries a reason, the same for finished and onFinished', () => {
    test("the natural end is 'completed'", async () => {
        const stage = stageOf(oneShot())
        const playback = stage.play()
        const heard: PlaybackFinishedResult[] = []
        playback.onFinished((result) => heard.push(result))

        stage.pump(20, 10)

        expect(heard).toEqual([{ reason: 'completed' }])
        await expect(playback.finished).resolves.toEqual({ reason: 'completed' })
    })

    test("stop() is 'stopped'", async () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        const heard: PlaybackFinishedResult[] = []
        playback.onFinished((result) => heard.push(result))
        stage.pump(20, 2)

        playback.stop()

        expect(heard).toEqual([{ reason: 'stopped' }])
        await expect(playback.finished).resolves.toEqual({ reason: 'stopped' })
    })

    test("release() calls the onFinished listeners with 'released', and finished answers the same", async () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        const heard: PlaybackFinishedResult[] = []
        playback.onFinished((result) => heard.push(result))
        stage.pump(20, 2)

        playback.release()

        expect(heard).toEqual([{ reason: 'released' }])
        expect(playback.alive).toBe(false)
        await expect(playback.finished).resolves.toEqual({ reason: 'released' })
    })

    test("destroy() calls the onFinished listeners with 'destroyed', and finished answers the same", async () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        const heard: PlaybackFinishedResult[] = []
        playback.onFinished((result) => heard.push(result))
        stage.pump(20, 2)

        playback.destroy()

        expect(heard).toEqual([{ reason: 'destroyed' }])
        await expect(playback.finished).resolves.toEqual({ reason: 'destroyed' })
    })

    test("a container the host destroyed is 'hostDestroyed'", async () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        const heard: PlaybackFinishedResult[] = []
        playback.onFinished((result) => heard.push(result))
        stage.pump(20, 2)

        stage.renderer.nodes[0].destroy()
        stage.pump(20, 1)

        expect(heard).toEqual([{ reason: 'hostDestroyed' }])
        await expect(playback.finished).resolves.toEqual({ reason: 'hostDestroyed' })
    })

    test('the result has no stopped field', async () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        let heard: PlaybackFinishedResult | undefined
        playback.onFinished((result) => (heard = result))

        playback.stop()

        expect(heard).not.toHaveProperty('stopped')
        expect(await playback.finished).not.toHaveProperty('stopped')
    })

    test('an end is told once: release() after stop() tells nothing more', async () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        const heard: PlaybackFinishedResult[] = []
        playback.onFinished((result) => heard.push(result))

        playback.stop()
        playback.release()

        expect(heard).toEqual([{ reason: 'stopped' }])
        await expect(playback.finished).resolves.toEqual({ reason: 'stopped' })
    })
})

// ── reset() ─────────────────────────────────────────────────────────────────

describe('reset() starts over without ending, and keeps the state', () => {
    test('running: back to the seed, drawn again, no particle, and it keeps running; no end is told', async () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        const first = positions(stage.pump(20, 3))
        stage.pump(20, 5)
        const heard: PlaybackFinishedResult[] = []
        playback.onFinished((result) => heard.push(result))
        const awaited = playback.finished

        playback.reset()

        expect(playback.isRunning).toBe(true)
        expect(playback.isPaused).toBe(false)
        expect(playback.numberOfParticles).toBe(0)
        // The same session as the first, from the same seed, without a start() in between.
        expect(positions(stage.pump(20, 3))).toEqual(first)
        expect(heard).toEqual([])
        expect(await settledOrPending(awaited)).toBe('pending')

        playback.stop()

        expect(await awaited).toEqual({ reason: 'stopped' })
    })

    test('running: it keeps the emit predicate of its start()', () => {
        const stage = stageOf(twoEndless())
        const playback = stage.animation.prepare({ parent: WORLD })
        playback.start((view) => view.id === 'a')
        stage.pump(20, 3)

        playback.reset()
        stage.pump(20, 3)

        expect(playback.getEmitter('a')?.numberOfParticles).toBeGreaterThan(0)
        expect(playback.getEmitter('b')?.numberOfParticles).toBe(0)
    })

    test('running: an emitter the host closed with spawn = false stays closed, the others open', () => {
        const stage = stageOf(twoEndless())
        const playback = stage.play()
        stage.pump(20, 3)
        playback.getEmitter('a')!.spawn = false

        playback.reset()
        stage.pump(20, 3)

        expect(playback.getEmitter('a')?.spawn).toBe(false)
        expect(playback.getEmitter('a')?.numberOfParticles).toBe(0)
        expect(playback.getEmitter('b')?.spawn).toBe(true)
        expect(playback.getEmitter('b')?.numberOfParticles).toBeGreaterThan(0)
    })

    test('running: an emitter whose burst ran out emits again', () => {
        const stage = stageOf(
            animation({
                emitters: [
                    emitter({ id: 'burst', emission: { count: 2 }, particles: layer({ lifetime: 100 }) }),
                    emitter({ id: 'stream', emission: { rate: 50 }, particles: layer({ lifetime: 100 }) }),
                ],
            }),
        )
        const playback = stage.play()
        stage.pump(20, 3)
        expect(playback.getEmitter('burst')?.spawn).toBe(false)

        playback.reset()
        stage.pump(20, 1)

        expect(playback.getEmitter('burst')?.numberOfParticles).toBe(2)
    })

    test('paused: the session is left clean and it stays paused; start() goes on from there', async () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        const first = positions(stage.pump(20, 3))
        stage.pump(20, 5)
        playback.pause()
        const heard: PlaybackFinishedResult[] = []
        playback.onFinished((result) => heard.push(result))
        const awaited = playback.finished

        playback.reset()

        expect(playback.isRunning).toBe(true)
        expect(playback.isPaused).toBe(true)
        expect(playback.numberOfParticles).toBe(0)
        stage.pump(20, 3)
        expect(playback.numberOfParticles).toBe(0)
        expect(heard).toEqual([])
        expect(await settledOrPending(awaited)).toBe('pending')

        playback.start()

        expect(playback.isPaused).toBe(false)
        expect(positions(stage.pump(20, 3))).toEqual(first)
        expect(heard).toEqual([])
    })

    test('stopped: it only clears, and tells nothing', () => {
        const stage = stageOf(endless())
        const playback = stage.animation.prepare({ parent: WORLD })
        const heard: PlaybackFinishedResult[] = []
        playback.onFinished((result) => heard.push(result))

        playback.reset()
        stage.pump(20, 3)

        expect(playback.isRunning).toBe(false)
        expect(playback.isPaused).toBe(false)
        expect(playback.numberOfParticles).toBe(0)
        expect(heard).toEqual([])
    })

    test('asked from its own tick, it waits for the end of the tick and the session then goes on', () => {
        const stage = stageOf(
            animation({
                events: ['born'],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        particles: layer({
                            lifetime: 100,
                            events: { born: { particleTrigger: 'onSpawn' } },
                        }),
                    }),
                ],
            }),
        )
        const playback = stage.play()
        stage.pump(20, 3)
        let inside = -1
        let asked = false
        playback.on('born', ({ target }) => {
            if (asked) return
            asked = true
            target.reset()
            inside = target.numberOfParticles
        })

        stage.pump(20, 1)

        expect(inside).toBeGreaterThan(0)
        expect(playback.numberOfParticles).toBe(0)
        expect(playback.isRunning).toBe(true)
        stage.pump(20, 2)
        expect(playback.numberOfParticles).toBeGreaterThan(0)
    })
})

// ── stop() ──────────────────────────────────────────────────────────────────

describe('a session that ended by itself, paused, reset and started', () => {
    test('with no pool: the new session tells its own end, and finished answers it', async () => {
        const ticker = new FakeTicker()
        const playback = new PerseonPlayback(oneShot(), new FakeRenderer(), ticker)
        const heard: PlaybackFinishedResult[] = []
        playback.onFinished((result) => heard.push(result))
        playback.start()
        for (let i = 0; i < 10; i++) ticker.pump(20)
        expect(heard).toEqual([{ reason: 'completed' }])
        const ended = playback.finished

        playback.pause()
        playback.reset()
        playback.start()
        const next = playback.finished

        expect(next).not.toBe(ended)
        expect(await settledOrPending(next)).toBe('pending')
        for (let i = 0; i < 10; i++) ticker.pump(20)
        expect(heard).toEqual([{ reason: 'completed' }, { reason: 'completed' }])
        await expect(next).resolves.toEqual({ reason: 'completed' })
        playback.destroy()
    })

    test('with a pool there is nothing to pause: the natural end gives the instance back', () => {
        const stage = stageOf(oneShot())
        const playback = stage.play()
        stage.pump(20, 10)

        playback.pause()
        playback.reset()
        playback.start()

        expect(playback.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
    })
})

describe('stop()', () => {
    test("from a pause it stops, clears and tells 'stopped'", async () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        stage.pump(20, 3)
        playback.pause()
        const heard: PlaybackFinishedResult[] = []
        playback.onFinished((result) => heard.push(result))

        playback.stop()

        expect(playback.isRunning).toBe(false)
        expect(playback.isPaused).toBe(false)
        expect(playback.numberOfParticles).toBe(0)
        expect(heard).toEqual([{ reason: 'stopped' }])
        await expect(playback.finished).resolves.toEqual({ reason: 'stopped' })
    })

    test('a start() from its onFinished begins a new session', () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        stage.pump(20, 3)
        playback.onFinished(() => playback.start())

        playback.stop()

        expect(playback.isRunning).toBe(true)
        stage.pump(20, 2)
        expect(playback.numberOfParticles).toBeGreaterThan(0)
    })
})

// ── start() and resume() ────────────────────────────────────────────────────

describe('start()', () => {
    test('on a paused playback it resumes where it was, with no new session', () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        const before = stage.pump(20, 4)
        playback.pause()
        stage.pump(20, 5)

        playback.start()

        expect(playback.isRunning).toBe(true)
        expect(playback.isPaused).toBe(false)
        // The same particles, not a new session: the ids are those of before the pause.
        expect(stage.snapshot().particles.map(({ id }) => id)).toEqual(before.particles.map(({ id }) => id))
        const after = stage.pump(20, 1)
        expect(after.particles.length).toBe(before.particles.length + 1)
    })

    test('on a playback that is already running it does nothing, and says so', () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        const before = stage.pump(20, 4)

        playback.start()

        expect(warn).toHaveBeenCalledWith(expect.stringContaining('start()'))
        expect(playback.isRunning).toBe(true)
        expect(stage.snapshot().particles.map(({ id }) => id)).toEqual(before.particles.map(({ id }) => id))
    })
})

test('resume() is gone from the playback', () => {
    const stage = stageOf(endless())
    const playback = stage.play()

    expect('resume' in playback).toBe(false)
    expect('resume' in playback.instance).toBe(false)
})
