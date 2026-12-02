import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, type Stage } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import type { ParticleAnimationOptions } from '../types'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * The cadence of the simulation. What these tests SUPPOSE is the following declaration:
 *
 *  - `maxUpdateRate` is a strict cap on how many steps the animation runs per second. Real time accumulates;
 *    when enough has gathered (a little under one interval, so that a frame that arrives a fraction early is
 *    not skipped) the animation runs one step as long as everything accumulated.
 *  - Every step therefore groups the same number of frames of a steady display, with or without the jitter a
 *    browser puts on its frame timestamps.
 *  - The time the host hands over is not lost: what has been simulated plus what still waits in the gate is
 *    what was delivered.
 *  - A host's ticker never hands over more than a tenth of a second in one frame (or one interval, if that is
 *    longer); `update()` called by hand takes the delta as it is.
 */

const simple = (maxUpdateRate: number): ParticleAnimationOptions =>
    animation({
        performance: { maxUpdateRate },
        emitters: [emitter({ id: 'a', emission: { rate: 30 }, particles: layer({ id: 'main', lifetime: 100 }) })],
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

/** A seeded generator in [0, 1): the jitter of every run is the same on every machine. */
const seeded = (seed: number): (() => number) => {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

/**
 * The deltas a display of `hz` hands over for `seconds`. The jitter is on the frame TIMESTAMPS (at most
 * `jitterMs` either way) and the delta is the difference of two of them, as a browser measures it: a late
 * frame is followed by an early one, and the errors do not pile up when frames are added.
 */
const deltasOf = (hz: number, seconds: number, jitterMs: number, seed = 7): number[] => {
    const random = seeded(seed)
    const frames = Math.round(seconds * hz)
    const deltas: number[] = []
    let previous = 0
    for (let i = 1; i <= frames; i++) {
        const stamp = (i * 1000) / hz + (random() * 2 - 1) * jitterMs
        deltas.push(stamp - previous)
        previous = stamp
    }
    return deltas
}

interface Run {
    /** How many frames each step grouped, in order. The frames after the last step are not counted. */
    framesPerStep: number[]
    /** The simulated time of each step, in seconds. */
    stepSeconds: number[]
    steps: number
    delivered: number
    simulated: number
}

/** Pumps every delta through the ticker and records, frame by frame, whether the clock moved. */
const run = (stage: Stage, pb: PerseonPlayback, deltas: number[]): Run => {
    const framesPerStep: number[] = []
    const stepSeconds: number[] = []
    let framesSince = 0
    let last = pb.elapsedTotal
    for (const delta of deltas) {
        stage.ticker.pump(delta)
        framesSince += 1
        if (pb.elapsedTotal !== last) {
            framesPerStep.push(framesSince)
            stepSeconds.push(pb.elapsedTotal - last)
            framesSince = 0
            last = pb.elapsedTotal
        }
    }
    return {
        framesPerStep,
        stepSeconds,
        steps: framesPerStep.length,
        delivered: deltas.reduce((sum, delta) => sum + delta, 0) / 1000,
        simulated: pb.elapsedTotal,
    }
}

const SECONDS = 20

/** What a display of `hz` gives at a rate of 60: the first value is the display, the second the steps per second. */
const TABLE_AT_60: [number, number][] = [
    [50, 50],
    [60, 60],
    [72, 36],
    [75, 37.5],
    [90, 45],
    [100, 50],
    [120, 60],
    [144, 48],
    [165, 55],
    [240, 60],
]

/** The share of steps that group the most common number of frames. */
const regularity = (framesPerStep: number[]): number => {
    const counts = new Map<number, number>()
    framesPerStep.forEach((frames) => counts.set(frames, (counts.get(frames) ?? 0) + 1))
    return Math.max(...counts.values()) / framesPerStep.length
}

describe('maxUpdateRate 60 on the usual displays', () => {
    describe.each([0, 0.5])('with %s ms of jitter on the frame timestamps', (jitter) => {
        test.each(TABLE_AT_60)(
            'a %i Hz display runs %f steps per second, every step the same number of frames',
            (hz, perSecond) => {
                const stage = stageOf(simple(60))
                const pb = stage.play()

                const result = run(stage, pb, deltasOf(hz, SECONDS, jitter))

                // One step of tolerance for where the last frame lands; any more and the cadence is not the right one.
                expect(Math.abs(result.steps - perSecond * SECONDS)).toBeLessThanOrEqual(1)
                expect(new Set(result.framesPerStep).size).toBe(1)
                // The cap is strict.
                expect(result.steps / SECONDS).toBeLessThanOrEqual(60)
            },
        )
    })

    // With 1 ms of jitter either way on the timestamps a delta is off by up to 2 ms. That is more than the slack
    // between neighbouring cadences on some displays: a 72 Hz frame can reach 15.9 ms and three 240 Hz frames
    // only 14.5 ms, against a gate near 15 ms, so no single margin makes every row perfectly regular. What has
    // to hold is that the intended cadence is the one almost every step has.
    describe('with 1 ms of jitter on the frame timestamps', () => {
        test.each(TABLE_AT_60)(
            'a %i Hz display runs about %f steps per second, almost every step the same number of frames',
            (hz, perSecond) => {
                const stage = stageOf(simple(60))
                const pb = stage.play()

                const result = run(stage, pb, deltasOf(hz, SECONDS, 1))

                expect(Math.abs(result.steps - perSecond * SECONDS)).toBeLessThanOrEqual(perSecond * SECONDS * 0.05)
                expect(regularity(result.framesPerStep)).toBeGreaterThanOrEqual(0.9)
                expect(result.steps / SECONDS).toBeLessThanOrEqual(60)
            },
        )
    })

    test('the cap holds in every second of the run, not only on average', () => {
        for (const [hz] of TABLE_AT_60) {
            const stage = stageOf(simple(60))
            const pb = stage.play()
            const deltas = deltasOf(hz, SECONDS, 1)
            let clock = 0
            const stepsInSecond = new Map<number, number>()
            let last = pb.elapsedTotal
            for (const delta of deltas) {
                stage.ticker.pump(delta)
                clock += delta
                if (pb.elapsedTotal !== last) {
                    last = pb.elapsedTotal
                    const second = Math.floor(clock / 1000)
                    stepsInSecond.set(second, (stepsInSecond.get(second) ?? 0) + 1)
                }
            }
            // A second's worth of frames can start and end a step early or late: one more than the rate at the edges.
            for (const count of stepsInSecond.values()) expect(count).toBeLessThanOrEqual(61)
        }
    })
})

describe('maxUpdateRate 30', () => {
    test.each([
        [60, 30],
        [120, 30],
        [144, 144 / 5],
    ])('a %i Hz display runs %f steps per second, never more than 30', (hz, perSecond) => {
        for (const jitter of [0, 0.5, 1]) {
            const stage = stageOf(simple(30))
            const pb = stage.play()

            const result = run(stage, pb, deltasOf(hz, SECONDS, jitter))

            expect(Math.abs(result.steps - perSecond * SECONDS)).toBeLessThanOrEqual(1)
            expect(new Set(result.framesPerStep).size).toBe(1)
            expect(result.steps / SECONDS).toBeLessThanOrEqual(30)
        }
    })
})

describe('a host that calls with exactly one interval', () => {
    test('1000 / rate ms is one step per call, for every whole rate from 1 to 1000', () => {
        const failures: string[] = []
        for (let rate = 1; rate <= 1000; rate++) {
            const stage = stageOf(simple(rate))
            const pb = stage.play()
            const interval = 1000 / rate
            let last = pb.elapsedTotal
            for (let call = 0; call < 6; call++) {
                stage.ticker.pump(interval)
                const advanced = pb.elapsedTotal - last
                last = pb.elapsedTotal
                if (Math.abs(advanced - 1 / rate) > 1e-9) failures.push(`${rate} Hz, call ${call}: ${advanced}`)
            }
            stage.destroy()
            stages.pop()
        }

        expect(failures).toEqual([])
    })

    test('a fixed 20 ms is one step per call at a rate of 60', () => {
        const stage = stageOf(simple(60))
        const pb = stage.play()

        const result = run(stage, pb, new Array<number>(500).fill(20))

        expect(result.framesPerStep).toEqual(new Array<number>(500).fill(1))
    })
})

describe('time is not lost', () => {
    test.each(TABLE_AT_60)('at %i Hz what was delivered is what was simulated plus what still waits', (hz) => {
        const stage = stageOf(simple(60))
        const pb = stage.play()

        const result = run(stage, pb, deltasOf(hz, SECONDS, 1))
        const sum = result.stepSeconds.reduce((total, step) => total + step, 0)

        expect(sum).toBeCloseTo(result.simulated, 9)
        const waiting = result.delivered - result.simulated
        expect(waiting).toBeGreaterThanOrEqual(-1e-9)
        // What waits is less than one interval: a step would have been taken otherwise.
        expect(waiting).toBeLessThan(1 / 60)
    })
})

describe('a huge delta', () => {
    test('update(1000) called by hand simulates one second in one step', () => {
        const stage = stageOf(simple(60))
        const pb = stage.play()

        pb.instance.update(1000)

        expect(pb.elapsedTotal).toBeCloseTo(1, 9)
    })

    test('the same second handed over by the ticker counts as a tenth at a rate of 60', () => {
        const stage = stageOf(simple(60))
        const pb = stage.play()

        stage.ticker.pump(1000)

        expect(pb.elapsedTotal).toBeCloseTo(0.1, 9)
    })

    test('and as one interval, 0.2 s, at a rate of 5', () => {
        const stage = stageOf(simple(5))
        const pb = stage.play()

        stage.ticker.pump(1000)

        expect(pb.elapsedTotal).toBeCloseTo(0.2, 9)
    })

    test('a delta below the cap passes as it is', () => {
        const stage = stageOf(simple(60))
        const pb = stage.play()

        stage.ticker.pump(80)

        expect(pb.elapsedTotal).toBeCloseTo(0.08, 9)
    })

    test.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY])(
        'a delta of %s is ignored, by hand and by the ticker',
        (bad) => {
            const stage = stageOf(simple(60))
            const pb = stage.play()
            stage.ticker.pump(1000 / 60)
            const before = pb.elapsedTotal

            pb.instance.update(bad)
            stage.ticker.pump(bad)

            expect(pb.elapsedTotal).toBe(before)
            // The next good delta finds the clock where it was.
            stage.ticker.pump(1000 / 60)
            expect(pb.elapsedTotal).toBeCloseTo(before + 1 / 60, 9)
        },
    )
})

describe('a rate changed while it runs', () => {
    test('a slower one applies from the next frame', () => {
        const stage = stageOf(simple(60))
        const pb = stage.play()
        stage.ticker.pump(1000 / 60)
        const afterFirst = pb.elapsedTotal
        expect(afterFirst).toBeGreaterThan(0)

        pb.maxUpdateRate = 30
        stage.ticker.pump(1000 / 60)
        expect(pb.elapsedTotal).toBe(afterFirst)
        stage.ticker.pump(1000 / 60)

        expect(pb.elapsedTotal).toBeCloseTo(afterFirst + 2 / 60, 9)
        expect(pb.maxUpdateRate).toBe(30)
    })

    test('a faster one applies from the next frame, and takes what had gathered', () => {
        const stage = stageOf(simple(30))
        const pb = stage.play()
        stage.ticker.pump(1000 / 60)
        expect(pb.elapsedTotal).toBe(0)

        pb.maxUpdateRate = 60
        stage.ticker.pump(1000 / 60)

        expect(pb.elapsedTotal).toBeCloseTo(2 / 60, 9)
        stage.ticker.pump(1000 / 60)
        expect(pb.elapsedTotal).toBeCloseTo(3 / 60, 9)
    })
})
