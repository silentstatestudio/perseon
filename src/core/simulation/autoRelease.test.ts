import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, WORLD, type Stage, type TraceFrame } from '../../characterization/harness'
import { animation, emitter, layer, type ParameterSpec } from '../../characterization/fixtures'
import type { ParticleAnimationOptions, PointForceConfig } from '../types'
import type { PlaybackFinishedReason } from './PlaybackInstance'
import { PerseonPlayback } from './PerseonPlayback'
import { FakeRenderer, FakeTicker } from '../testing'

/**
 * `autoRelease`. What these tests SUPPOSE is the following declaration:
 *
 *  - `autoRelease` is an option of `play()` and `prepare()` and a property of the playback.
 *    `play()` brings it at `true` (fire and forget: at its natural end the instance goes back to
 *    the pool, as it always did); `prepare()` at `false` (the playback is the game's).
 *  - At a natural end with `autoRelease` at `false` the instance does not go back: the handle
 *    stays alive, stopped (`isRunning` false, `isFinished` true, off the ticker), `start()`
 *    plays it again as a new session, and it goes back with `release()` or by setting
 *    `autoRelease = true`, which gives it back in the act when it is already stopped at its end.
 *  - An instance with no pool (`new PerseonPlayback`) has nowhere to go back to: at its natural end
 *    it is left stopped the same way, and `start()` plays it again.
 *  - What the host did to it is taken away when it finally goes back, and `autoRelease`
 *    itself goes back to its default. On a dead handle it does nothing and warns; asked in the
 *    instance's own tick, it is honoured at the end of that tick.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

const RANGE_1_3 = { min: 1, max: 3 }

const local = (id: string, value: ParameterSpec['value']): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 6 },
    value,
    sampleScope: 'playback',
})

const POINT_FORCE: PointForceConfig = {
    id: 'pull',
    name: 'Pull',
    position: { x: 0, y: 100 },
    mode: 'attract',
    strength: 100,
    radius: 500,
    falloff: 'none',
    enabled: true,
}

/**
 * One particle with a random velocity that lives 0.1 s: the session ends by itself after ~6
 * frames of 20 ms. `gone` fires when it dies, in the tick that ends the session.
 */
const oneShot = (): ParticleAnimationOptions =>
    animation({
        externalForces: { gravity: 0 },
        events: ['gone'],
        globalParameters: [local('k', RANGE_1_3)],
        emitters: [
            emitter({
                id: 'a',
                emission: { count: 1 },
                particles: layer({
                    id: 'main',
                    lifetime: 0.1,
                    kinetics: { velocity: { angle: { min: 0, max: 6 }, magnitude: { min: 10, max: 200 } } },
                    events: { gone: { particleTrigger: 'onDeath' } },
                }),
            }),
        ],
    })

/** Enough frames for `oneShot` to end by itself. */
const TO_THE_END = 30

let stages: Stage[] = []
const stageOf = (config: ParticleAnimationOptions = oneShot()): Stage => {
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

/** Where the particles are, without their ids: a new session births new ids. */
const positions = (frame: TraceFrame) => frame.particles.map(({ x, y, vx, vy }) => ({ x, y, vx, vy }))

/** The reasons `playback` tells its ends with, in order. */
const reasonsOf = (playback: PerseonPlayback): PlaybackFinishedReason[] => {
    const reasons: PlaybackFinishedReason[] = []
    playback.onFinished(({ reason }) => reasons.push(reason))
    return reasons
}

/** Stopped at its end and still the host's. */
const expectParked = (stage: Stage, playback: PerseonPlayback) => {
    expect(playback.alive).toBe(true)
    expect(playback.isRunning).toBe(false)
    expect(playback.isPaused).toBe(false)
    expect(playback.isFinished).toBe(true)
    expect(stage.ticker.callbacks).toHaveLength(0)
    expect(stage.animation.idleCount).toBe(0)
    expect(stage.animation.playbacks).toEqual([playback])
}

// ── The defaults ────────────────────────────────────────────────────────────

describe('the defaults of autoRelease', () => {
    test('play() brings it at true and prepare() at false', () => {
        const stage = stageOf()

        expect(stage.animation.play({ parent: WORLD }).autoRelease).toBe(true)
        expect(stage.animation.prepare({ parent: WORLD }).autoRelease).toBe(false)
    })

    test('play() gives the instance back at its natural end, as it always did', () => {
        const stage = stageOf()
        const playback = stage.animation.play({ parent: WORLD })

        stage.pump(20, TO_THE_END)

        expect(playback.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
    })

    test('the options say otherwise: play({ autoRelease: false }) and prepare({ autoRelease: true })', () => {
        const stage = stageOf()

        expect(stage.animation.play({ parent: WORLD, autoRelease: false }).autoRelease).toBe(false)
        expect(stage.animation.prepare({ parent: WORLD, autoRelease: true }).autoRelease).toBe(true)
    })
})

// ── prepare(): the playback is the game's ───────────────────────────────────

describe('prepare(): at its natural end it is left stopped, and start() plays it again', () => {
    test('prepare() → start() → end → start() again, with the same handle alive', async () => {
        const stage = stageOf()
        const playback = stage.animation.prepare({ parent: WORLD })
        const reasons = reasonsOf(playback)
        playback.start()
        const firstFrames = positions(stage.pump(20, 2))

        stage.pump(20, TO_THE_END)

        expectParked(stage, playback)
        expect(reasons).toEqual(['completed'])
        await expect(playback.finished).resolves.toEqual({ reason: 'completed' })

        warn.mockClear()
        playback.start()

        expect(warn).not.toHaveBeenCalled()
        expect(playback.isRunning).toBe(true)
        expect(playback.isFinished).toBe(false)
        expect(stage.ticker.callbacks.length).toBeGreaterThan(0)
        // A new session: back to the seed, the same particle again.
        expect(positions(stage.pump(20, 2))).toEqual(firstFrames)

        stage.pump(20, TO_THE_END)

        expectParked(stage, playback)
        expect(reasons).toEqual(['completed', 'completed'])
    })

    test('the next start() has a finished of its own, which waits for its end', async () => {
        const stage = stageOf()
        const playback = stage.animation.prepare({ parent: WORLD })
        playback.start()
        stage.pump(20, TO_THE_END)
        const ended = playback.finished

        playback.start()
        const next = playback.finished

        expect(next).not.toBe(ended)
        expect(await Promise.race([next, Promise.resolve('pending' as const)])).toBe('pending')
        stage.pump(20, TO_THE_END)
        await expect(next).resolves.toEqual({ reason: 'completed' })
    })

    test('the ticker does not simulate it while it waits: pumping births nothing', () => {
        const stage = stageOf()
        const playback = stage.animation.prepare({ parent: WORLD })
        playback.start()
        stage.pump(20, TO_THE_END)
        const elapsed = playback.elapsedTotal

        stage.pump(20, 10)

        expect(playback.elapsedTotal).toBe(elapsed)
        expect(stage.snapshot().particles).toHaveLength(0)
    })

    test('release() then gives it back, telling no second end', async () => {
        const stage = stageOf()
        const playback = stage.animation.prepare({ parent: WORLD })
        const reasons = reasonsOf(playback)
        playback.start()
        stage.pump(20, TO_THE_END)

        playback.release()

        expect(playback.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
        expect(stage.renderer.nodes[0].parent).toBeUndefined()
        expect(reasons).toEqual(['completed'])
        await expect(playback.finished).resolves.toEqual({ reason: 'completed' })
        expect(stage.animation.prepare({ parent: WORLD }).instance).toBe(playback.instance)
    })

    test('prepare({ autoRelease: true }) gives the instance back at its natural end', () => {
        const stage = stageOf()
        const playback = stage.animation.prepare({ parent: WORLD, autoRelease: true })
        playback.start()

        stage.pump(20, TO_THE_END)

        expect(playback.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
    })
})

describe('play({ autoRelease: false })', () => {
    test('is left stopped at its natural end, start() plays it again and release() gives it back', () => {
        const stage = stageOf()
        const playback = stage.animation.play({ parent: WORLD, autoRelease: false })
        const reasons = reasonsOf(playback)

        stage.pump(20, TO_THE_END)
        expectParked(stage, playback)

        playback.start()
        expect(playback.isRunning).toBe(true)
        stage.pump(20, TO_THE_END)
        expectParked(stage, playback)
        expect(reasons).toEqual(['completed', 'completed'])

        playback.release()
        expect(playback.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
        expect(stage.animation.play({ parent: WORLD }).instance).toBe(playback.instance)
    })
})

// ── autoRelease as a property ───────────────────────────────────────────────

describe('setting autoRelease', () => {
    test('true once it is stopped at its end gives the instance back in the act', () => {
        const stage = stageOf()
        const playback = stage.animation.prepare({ parent: WORLD })
        const reasons = reasonsOf(playback)
        playback.start()
        stage.pump(20, TO_THE_END)

        playback.autoRelease = true

        expect(playback.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
        expect(stage.renderer.nodes[0].parent).toBeUndefined()
        expect(reasons).toEqual(['completed'])
    })

    test('true while it runs gives it back at its natural end, not before', () => {
        const stage = stageOf()
        const playback = stage.animation.prepare({ parent: WORLD })
        playback.start()
        stage.pump(20, 2)

        playback.autoRelease = true

        expect(playback.alive).toBe(true)
        expect(playback.isRunning).toBe(true)
        stage.pump(20, TO_THE_END)
        expect(playback.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
    })

    test('true on a playback prepared and not started yet gives nothing back: it has not run', () => {
        const stage = stageOf()
        const playback = stage.animation.prepare({ parent: WORLD })

        playback.autoRelease = true

        expect(playback.alive).toBe(true)
        playback.start()
        stage.pump(20, TO_THE_END)
        expect(playback.alive).toBe(false)
    })

    test("true after a stop() gives nothing back: stop() is the host's, as with play()", () => {
        const stage = stageOf()
        const playback = stage.animation.prepare({ parent: WORLD })
        playback.start()
        stage.pump(20, 2)
        playback.stop()

        playback.autoRelease = true

        expect(playback.alive).toBe(true)
        expect(stage.animation.idleCount).toBe(0)
    })

    test('false on a play() keeps it at its natural end', () => {
        const stage = stageOf()
        const playback = stage.animation.play({ parent: WORLD })

        playback.autoRelease = false
        stage.pump(20, TO_THE_END)

        expectParked(stage, playback)
    })

    test('it goes back to its default when the instance goes back to the pool', () => {
        const stage = stageOf()
        const first = stage.animation.play({ parent: WORLD })
        expect(first.autoRelease).toBe(true)
        first.release()

        expect(first.instance.autoRelease).toBe(false)
        const second = stage.animation.play({ parent: WORLD })
        expect(second.instance).toBe(first.instance)
        expect(second.autoRelease).toBe(true)
        stage.pump(20, TO_THE_END)
        expect(second.alive).toBe(false)

        const third = stage.animation.prepare({ parent: WORLD, autoRelease: true })
        third.release()
        expect(stage.animation.prepare({ parent: WORLD }).autoRelease).toBe(false)
    })

    test('on a dead handle it does nothing and warns, and the next owner keeps its own', () => {
        const stage = stageOf()
        const stale = stage.animation.prepare({ parent: WORLD })
        stale.release()
        const owner = stage.animation.play({ parent: WORLD })
        warn.mockClear()

        stale.autoRelease = false

        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toContain('autoRelease')
        expect(owner.autoRelease).toBe(true)
        stage.pump(20, TO_THE_END)
        expect(owner.alive).toBe(false)
    })

    test('true from a listener of the tick that ends the session: it goes back at the end of that tick', () => {
        const stage = stageOf()
        const playback = stage.animation.prepare({ parent: WORLD })
        const inside: boolean[] = []
        playback.on('gone', ({ target }) => {
            target.autoRelease = true
            inside.push(target.alive)
        })
        playback.start()

        stage.pump(20, TO_THE_END)

        expect(inside).toEqual([true])
        expect(playback.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
    })

    test('false from a listener of the tick that ends a play(): it is kept', () => {
        const stage = stageOf()
        const playback = stage.animation.play({ parent: WORLD })
        playback.on('gone', ({ target }) => {
            target.autoRelease = false
        })

        stage.pump(20, TO_THE_END)

        expectParked(stage, playback)
    })

    test('true from an onFinished listener of the natural end gives it back in the act', () => {
        const stage = stageOf()
        const playback = stage.animation.prepare({ parent: WORLD })
        const inside: boolean[] = []
        playback.onFinished(() => {
            playback.autoRelease = true
            inside.push(playback.alive)
        })
        playback.start()

        stage.pump(20, TO_THE_END)

        expect(inside).toEqual([false])
        expect(stage.animation.idleCount).toBe(1)
    })
})

// ── No pool ─────────────────────────────────────────────────────────────────

describe('an instance with no pool (new PerseonPlayback)', () => {
    test('is left stopped at its natural end, and start() plays it again', () => {
        const ticker = new FakeTicker()
        const playback = new PerseonPlayback(oneShot(), new FakeRenderer(), ticker)
        const reasons = reasonsOf(playback)
        expect(playback.autoRelease).toBe(false)
        playback.start()
        for (let i = 0; i < TO_THE_END; i++) ticker.pump(20)

        expect(playback.alive).toBe(true)
        expect(playback.isRunning).toBe(false)
        expect(playback.isFinished).toBe(true)
        expect(ticker.callbacks).toHaveLength(0)
        expect(reasons).toEqual(['completed'])

        warn.mockClear()
        playback.start()

        expect(warn).not.toHaveBeenCalled()
        expect(playback.isRunning).toBe(true)
        expect(ticker.callbacks).toHaveLength(1)
        ticker.pump(20)
        expect(playback.numberOfParticles).toBe(1)
        for (let i = 0; i < TO_THE_END; i++) ticker.pump(20)
        expect(reasons).toEqual(['completed', 'completed'])
        expect(playback.isRunning).toBe(false)
        playback.destroy()
    })

    test('autoRelease = true has no pool to give it back to: it stays, stopped', () => {
        const ticker = new FakeTicker()
        const playback = new PerseonPlayback(oneShot(), new FakeRenderer(), ticker)
        playback.start()
        for (let i = 0; i < TO_THE_END; i++) ticker.pump(20)

        playback.autoRelease = true

        expect(playback.alive).toBe(true)
        expect(playback.isDestroyed).toBe(false)
        playback.start()
        expect(playback.isRunning).toBe(true)
        playback.destroy()
    })
})

// ── No leak between owners ──────────────────────────────────────────────────

describe('what a prepare() playback was set lasts through its repeats and goes with its release()', () => {
    test('the overlay, the pinned locals and the listeners stay across start(), and none reaches the next owner', () => {
        const stage = stageOf()
        const first = stage.animation.prepare({ parent: WORLD, params: { k: 2 } })
        first.option('externalForces.gravity').set(500)
        first.addPointForce(POINT_FORCE)
        first.param('k').set(5)
        const heard: number[] = []
        first.on('gone', () => heard.push(1))
        first.start()
        stage.pump(20, TO_THE_END)

        first.start()
        expect(first.gravity).toBe(500)
        expect(first.getPointForces()).toHaveLength(1)
        expect(first.param('k').pinned).toBe(true)
        expect(first.param('k').current).toBe(5)
        stage.pump(20, TO_THE_END)
        expect(heard).toEqual([1, 1])

        first.release()
        const second = stage.animation.prepare({ parent: WORLD })

        expect(second.instance).toBe(first.instance)
        expect(second.overlay).toBeNull()
        expect(second.gravity).toBe(0)
        expect(second.option('externalForces.gravity').overridden).toBe(false)
        expect(second.getPointForces()).toHaveLength(0)
        expect(second.param('k').pinned).toBe(false)
        second.start()
        stage.pump(20, TO_THE_END)
        expect(heard).toEqual([1, 1])
    })

    test('the same when it goes back by autoRelease = true', () => {
        const stage = stageOf()
        const first = stage.animation.prepare({ parent: WORLD })
        first.option('externalForces.gravity').set(500)
        first.param('k').set(5)
        first.start()
        stage.pump(20, TO_THE_END)

        first.autoRelease = true
        const second = stage.animation.prepare({ parent: WORLD })

        expect(second.instance).toBe(first.instance)
        expect(second.overlay).toBeNull()
        expect(second.gravity).toBe(0)
        expect(second.param('k').pinned).toBe(false)
    })
})
