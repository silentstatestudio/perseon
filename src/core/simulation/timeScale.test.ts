import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, WORLD, type Stage } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { describeAllocation, rounds, settledGrowth } from '../../testSupport/allocation'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { PerseonPlayback } from './PerseonPlayback'
import type { ParticleAnimationOptions } from '../types'

/**
 * `timeScale`. What these tests SUPPOSE is the following declaration:
 *
 *  - `pb.timeScale` (read/write, 1 by default), `play({ timeScale })` and `prepare({ timeScale })`
 *    multiply the simulated step of that instance. The gate of `maxUpdateRate` counts REAL time
 *    and what it lets through is scaled afterwards. `elapsedTotal` is simulated time, so it is scaled too.
 *  - `pause()` stays as it is today: no simulation at all, and it does not touch `timeScale`.
 *  - `reset()` / `stop()` keep it; the return to the pool takes it back to 1.
 *  - On a dead handle the write does nothing and warns once (as every other write).
 *
 * Values of 0, negative or non-finite are handled as follows, in line with the
 * shortcuts (a NaN throws `PerseonConfigError` and leaves the value as it was): not finite throws;
 * a negative one throws too (there is no running time backwards); 0 is valid and freezes the
 * simulation without pausing it.
 */

/** A continuous emitter whose particles accelerate, so that the step size shows in where they are. */
const falling = (maxUpdateRate = 1000): ParticleAnimationOptions =>
    animation({
        performance: { maxUpdateRate },
        externalForces: { gravity: 200 },
        emitters: [emitter({ id: 'a', emission: { rate: 40 }, particles: layer({ id: 'main', lifetime: 100 }) })],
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

/** The particles as the renderer sees them, to compare two runs. */
const seen = (stage: Stage) => stage.snapshot().particles

describe('timeScale multiplies the simulated step', () => {
    test('it is 1 by default', () => {
        const pb = stageOf(falling()).play()

        expect(pb.timeScale).toBe(1)
    })

    test('0.5 at 20 ms a frame simulates what 1 simulates at 10 ms a frame, particle by particle', () => {
        const scaled = stageOf(falling())
        const scaledPb = scaled.play()
        scaledPb.timeScale = 0.5
        const control = stageOf(falling())
        const controlPb = control.play()

        scaled.pump(20, 30)
        control.pump(10, 30)

        expect(scaledPb.timeScale).toBe(0.5)
        expect(seen(scaled).length).toBeGreaterThan(0)
        expect(seen(scaled)).toEqual(seen(control))
        expect(scaledPb.elapsedTotal).toBeCloseTo(controlPb.elapsedTotal, 9)
        expect(scaledPb.elapsedTotal).toBeCloseTo(0.3, 9)
    })

    test('at 60 fps it simulates half of what 1 does', () => {
        const half = stageOf(falling())
        const halfPb = half.play()
        halfPb.timeScale = 0.5
        const full = stageOf(falling())
        const fullPb = full.play()

        half.pump(1000 / 60, 60)
        full.pump(1000 / 60, 60)

        expect(fullPb.elapsedTotal).toBeCloseTo(1, 6)
        expect(halfPb.elapsedTotal).toBeCloseTo(0.5, 6)
    })

    test('2 simulates twice the time', () => {
        const stage = stageOf(falling())
        const pb = stage.play()
        pb.timeScale = 2

        stage.pump(20, 10)

        expect(pb.elapsedTotal).toBeCloseTo(0.4, 9)
    })

    test('a change in mid-session takes effect on the next frame and leaves the past alone', () => {
        const stage = stageOf(falling())
        const pb = stage.play()
        stage.pump(20, 5)
        pb.timeScale = 0.25
        stage.pump(20, 4)
        pb.timeScale = 1
        stage.pump(20, 5)

        expect(pb.elapsedTotal).toBeCloseTo(0.1 + 0.02 + 0.1, 9)
    })

    test('play({ timeScale }) and prepare({ timeScale }) start the instance with it', () => {
        const stage = stageOf(falling())
        const played = stage.animation.play({ parent: WORLD, timeScale: 0.5 })
        const prepared = stage.animation.prepare({ parent: WORLD, timeScale: 0.5 })
        prepared.start(true)

        stage.pump(20, 10)

        expect(played.timeScale).toBe(0.5)
        expect(prepared.timeScale).toBe(0.5)
        expect(played.elapsedTotal).toBeCloseTo(0.1, 9)
        expect(prepared.elapsedTotal).toBeCloseTo(0.1, 9)
    })

    test('it is per instance: another playback of the same animation keeps its own', () => {
        const stage = stageOf(falling())
        const slow = stage.play()
        const normal = stage.play()
        slow.timeScale = 0.5

        stage.pump(20, 10)

        expect(normal.timeScale).toBe(1)
        expect(slow.elapsedTotal).toBeCloseTo(0.1, 9)
        expect(normal.elapsedTotal).toBeCloseTo(0.2, 9)
    })

    test('0 freezes the simulation without pausing it, and 1 again resumes it', () => {
        const stage = stageOf(falling())
        const pb = stage.play()
        stage.pump(20, 5)
        const frozen = seen(stage)
        pb.timeScale = 0

        stage.pump(20, 5)

        expect(pb.isPaused).toBe(false)
        expect(pb.isRunning).toBe(true)
        expect(pb.elapsedTotal).toBeCloseTo(0.1, 9)
        expect(seen(stage)).toEqual(frozen)
        pb.timeScale = 1
        stage.pump(20, 5)
        expect(pb.elapsedTotal).toBeCloseTo(0.2, 9)
    })

    test('reset() and stop() keep it', () => {
        const stage = stageOf(falling())
        const pb = stage.play()
        pb.timeScale = 0.5

        pb.reset()
        expect(pb.timeScale).toBe(0.5)
        pb.stop()

        expect(pb.timeScale).toBe(0.5)
    })
})

describe('the gate of maxUpdateRate counts real time; what passes is scaled', () => {
    test('at 30 Hz, 0.5 and frames of 20 ms: the gate opens on the second frame, with 40 ms real scaled to 20', () => {
        // If the gate counted scaled time it would open on the third frame (3 × 10 ms reaches its 30 ms threshold).
        const stage = stageOf(falling(30))
        const pb = stage.play()
        pb.timeScale = 0.5

        stage.pump(20, 1)
        expect(pb.elapsedTotal).toBe(0)
        stage.pump(20, 1)

        expect(pb.elapsedTotal).toBeCloseTo(0.02, 9)
    })

    test('at 30 Hz, 2 and frames of 20 ms: the gate still waits for the second frame, and then lets 80 ms through', () => {
        // If the gate counted scaled time it would open on the first frame (40 ms ≥ 30 ms).
        const stage = stageOf(falling(30))
        const pb = stage.play()
        pb.timeScale = 2

        stage.pump(20, 1)
        expect(pb.elapsedTotal).toBe(0)
        stage.pump(20, 1)

        expect(pb.elapsedTotal).toBeCloseTo(0.08, 9)
    })

    test('over a second, the same frames pass the gate whatever timeScale is: only the step differs', () => {
        const slow = stageOf(falling(30))
        const slowPb = slow.play()
        slowPb.timeScale = 0.5
        const normal = stageOf(falling(30))
        const normalPb = normal.play()
        const steps = (pb: PerseonPlayback, stage: Stage) => {
            const seenSteps: number[] = []
            let last = 0
            for (let i = 0; i < 50; i++) {
                stage.pump(20, 1)
                if (pb.elapsedTotal > last) seenSteps.push(pb.elapsedTotal - last)
                last = pb.elapsedTotal
            }
            return seenSteps
        }

        const slowSteps = steps(slowPb, slow)
        const normalSteps = steps(normalPb, normal)

        expect(slowSteps).toHaveLength(normalSteps.length)
        expect(slowPb.elapsedTotal).toBeCloseTo(normalPb.elapsedTotal / 2, 9)
    })
})

describe('pause() stays as it is today', () => {
    test('a paused playback does not advance whatever timeScale it has, and keeps it across the start() that goes on', () => {
        const stage = stageOf(falling())
        const pb = stage.play()
        pb.timeScale = 0.5
        stage.pump(20, 5)
        const before = pb.elapsedTotal

        pb.pause()
        stage.pump(20, 5)

        expect(pb.isPaused).toBe(true)
        expect(pb.timeScale).toBe(0.5)
        expect(pb.elapsedTotal).toBe(before)
        // Before, `resume()`: start() on a paused playback goes on where it was.
        pb.start()
        stage.pump(20, 5)
        expect(pb.isPaused).toBe(false)
        expect(pb.timeScale).toBe(0.5)
        expect(pb.elapsedTotal).toBeCloseTo(before + 0.05, 9)
    })

    test('timeScale does not pause: it leaves isPaused and isRunning as they were', () => {
        const pb = stageOf(falling()).play()

        pb.timeScale = 0.1

        expect(pb.isPaused).toBe(false)
        expect(pb.isRunning).toBe(true)
    })
})

describe('a dead handle', () => {
    test('writing timeScale does nothing and warns once; the next owner of the instance is not touched', () => {
        const stage = stageOf(falling())
        const stale = stage.play()
        stale.release()
        const owner = stage.play()
        expect(owner.instance).toBe(stale.instance)
        warn.mockClear()

        stale.timeScale = 0.2
        stage.pump(20, 5)

        expect(warn).toHaveBeenCalledTimes(1)
        expect(owner.timeScale).toBe(1)
        expect(owner.elapsedTotal).toBeCloseTo(0.1, 9)
    })
})

describe('values that are not a scale', () => {
    test.each([NaN, Infinity, -Infinity])('%s throws PerseonConfigError and leaves the value as it was', (value) => {
        const pb = stageOf(falling()).play()
        pb.timeScale = 0.5

        expect(() => (pb.timeScale = value)).toThrow(PerseonConfigError)

        expect(pb.timeScale).toBe(0.5)
    })

    test('a negative one throws PerseonConfigError and leaves the value as it was', () => {
        const pb = stageOf(falling()).play()
        pb.timeScale = 0.5

        expect(() => (pb.timeScale = -1)).toThrow(PerseonConfigError)

        expect(pb.timeScale).toBe(0.5)
    })

    test.each([NaN, Infinity, -1])('play({ timeScale: %s }) throws PerseonConfigError', (value) => {
        const stage = stageOf(falling())

        expect(() => stage.animation.play({ parent: WORLD, timeScale: value })).toThrow(PerseonConfigError)
        expect(() => stage.animation.prepare({ parent: WORLD, timeScale: value })).toThrow(PerseonConfigError)
    })
})

describeAllocation('writing timeScale every frame allocates nothing', () => {
    const CALLS = 10_000
    const BOUND = 32

    test(`${CALLS} writes with fractions box their numbers and nothing more`, () => {
        const pb = stageOf(falling()).play()
        const write = () => {
            for (let i = 0; i < CALLS; i++) pb.timeScale = 0.2 + (i % 60) * 0.013
        }
        // The control: one small object per call. It is what makes the number below mean something.
        const sink: object[] = []
        const allocate = () => {
            sink.length = 0
            for (let i = 0; i < CALLS; i++) sink.push({ a: i, b: i, c: i })
        }

        const growth = settledGrowth(write, BOUND * CALLS)
        const control = Math.max(...rounds(allocate))

        expect(control).toBeGreaterThan(200_000)
        expect(growth / CALLS).toBeLessThan(BOUND)
    })
})
