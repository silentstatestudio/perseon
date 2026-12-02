import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, WORLD, type Stage } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import type { ParticleAnimationOptions } from '../types'
import { Emitter } from './Emitter'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * The playback speed and the steps. What these tests SUPPOSE is the following declaration:
 *
 *  - The gates count real time and `timeScale` multiplies the length of the step, not how many there are:
 *    a slowed-down animation steps as often as one at full speed.
 *  - At a `timeScale` of 0 there is no step, and the time spent frozen is not owed afterwards.
 *  - An emitter with no rate of its own steps whenever the animation does. An emitter that declares a rate
 *    below the animation's steps at that rate, in real time, and simulates all the time it let go by.
 *  - The warm-up is `ceil(simulateTime × rate)` steps of one interval each, the last one as short as what is
 *    left, at real time (the playback speed does not touch it), and each emitter spends only its own budget.
 *
 * The steps of an emitter are counted on the emitter, where they happen.
 */

const FRAME_MS = 1000 / 60

interface Layout {
    rate: number
    /** Declared by the first emitter, if any. */
    first?: number
    /** Declared by the second emitter, if any. */
    second?: number
    simulateTime?: number
    secondSimulateTime?: number
    warmUpMaxTicks?: number
}

const config = ({ rate, first, second, simulateTime, secondSimulateTime, warmUpMaxTicks }: Layout) => {
    const emitterOf = (id: string, own: number | undefined, warm: number | undefined) =>
        emitter({
            id,
            emission: { rate: 30 },
            ...(own === undefined ? {} : { performance: { maxUpdateRate: own } }),
            ...(warm === undefined ? {} : { initialState: { simulateTime: warm } }),
            particles: layer({ id: 'main', lifetime: 100 }),
        })
    const emitters = [emitterOf('a', first, simulateTime)]
    if (second !== undefined || secondSimulateTime !== undefined) {
        emitters.push(emitterOf('b', second, secondSimulateTime))
    }
    const performance: ParticleAnimationOptions['performance'] = {
        maxUpdateRate: rate,
        ...(warmUpMaxTicks === undefined ? {} : { warmUpMaxTicks }),
    }
    return animation({ performance, emitters })
}

type StepFn = (this: Emitter, seconds: number, warmUp: boolean) => void

/** One step an emitter actually ran. */
interface Step {
    emitter: Emitter
    seconds: number
    warmUp: boolean
}

let stages: Stage[] = []
let spy: MockInstance<StepFn>
let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    spy = vi.spyOn(Emitter.prototype as unknown as { _step: StepFn }, '_step')
})
afterEach(() => {
    spy.mockRestore()
    warn.mockRestore()
    stages.forEach((stage) => stage.destroy())
    stages = []
})

const stageOf = (layout: Layout): Stage => {
    const stage = createStage(config(layout))
    stages.push(stage)
    return stage
}

const stepsSoFar = (): Step[] =>
    spy.mock.calls.map(([seconds, warmUp], index) => ({
        emitter: spy.mock.contexts[index] as Emitter,
        seconds,
        warmUp,
    }))

/** The steps an emitter ran since `from` calls of the spy, warm-up or not. */
const stepsOf = (pb: PerseonPlayback, index: number, from = 0): Step[] =>
    stepsSoFar()
        .slice(from)
        .filter((step) => step.emitter === pb.instance.emitters[index])

const sum = (steps: Step[]) => steps.reduce((total, step) => total + step.seconds, 0)

/** Whole frames of a 60 Hz display, one second of them by default. Returns how many frames moved the clock. */
const frames = (stage: Stage, pb: PerseonPlayback, count = 60): number => {
    let moved = 0
    let last = pb.elapsedTotal
    for (let i = 0; i < count; i++) {
        stage.ticker.pump(FRAME_MS)
        if (pb.elapsedTotal !== last) moved += 1
        last = pb.elapsedTotal
    }
    return moved
}

describe('the playback speed scales the step, not how many there are', () => {
    test.each([
        [0.2, 0.2],
        [1, 1],
        [2, 2],
    ])('at 60 Hz and a speed of %f: 60 steps a second and %f s simulated', (speed, simulated) => {
        const stage = stageOf({ rate: 60 })
        const pb = stage.play()
        pb.timeScale = speed

        const moved = frames(stage, pb)

        expect(moved).toBe(60)
        expect(pb.elapsedTotal).toBeCloseTo(simulated, 9)
    })

    test('at a speed of 0 nothing steps, and going back to 1 does not repay the frozen time', () => {
        const stage = stageOf({ rate: 60 })
        const pb = stage.play()
        pb.timeScale = 0
        const before = pb.elapsedTotal
        const stepsBefore = spy.mock.calls.length

        const moved = frames(stage, pb, 120)

        expect(moved).toBe(0)
        expect(pb.elapsedTotal).toBe(before)
        expect(spy.mock.calls.length).toBe(stepsBefore)

        pb.timeScale = 1
        stage.ticker.pump(FRAME_MS)

        expect(pb.elapsedTotal - before).toBeCloseTo(1 / 60, 9)
        expect(stepsOf(pb, 0, stepsBefore).map((step) => step.seconds)).toEqual([expect.closeTo(1 / 60, 9)])
    })

    test('a speed of 0 for a frame that does not open the gate loses nothing but the frame itself', () => {
        const stage = stageOf({ rate: 30 })
        const pb = stage.play()

        stage.ticker.pump(FRAME_MS)
        pb.timeScale = 0
        stage.ticker.pump(FRAME_MS)
        pb.timeScale = 1
        stage.ticker.pump(FRAME_MS)
        stage.ticker.pump(FRAME_MS)

        // Time of this kind is real time: no frame is a step of 0, and none is repaid later.
        expect(pb.elapsedTotal).toBeGreaterThan(0)
        expect(pb.elapsedTotal).toBeLessThanOrEqual(3 / 60 + 1e-9)
    })
})

describe('an emitter with no rate of its own', () => {
    test.each([0.2, 1, 2])('steps once for every step of the animation, at a speed of %f', (speed) => {
        const stage = stageOf({ rate: 60, first: undefined, second: undefined })
        const pb = stage.play()
        pb.timeScale = speed
        const from = spy.mock.calls.length

        const moved = frames(stage, pb)
        const steps = stepsOf(pb, 0, from)

        expect(steps).toHaveLength(moved)
        expect(moved).toBe(60)
        expect(sum(steps)).toBeCloseTo(speed, 9)
        expect(steps.every((step) => !step.warmUp)).toBe(true)
    })
})

describe('an emitter with a rate of its own below the animation’s', () => {
    test.each([0.2, 1, 2])('steps 20 times a second at a speed of %f and loses no time', (speed) => {
        const stage = stageOf({ rate: 60, first: 20, second: undefined, secondSimulateTime: 0 })
        const pb = stage.play()
        pb.timeScale = speed
        const from = spy.mock.calls.length

        frames(stage, pb)

        const own = stepsOf(pb, 0, from)
        const inherited = stepsOf(pb, 1, from)
        expect(own).toHaveLength(20)
        expect(inherited).toHaveLength(60)
        // Everything the animation simulated is in the emitter's steps, but for what waits behind its gate.
        expect(sum(own)).toBeLessThanOrEqual(pb.elapsedTotal + 1e-9)
        expect(pb.elapsedTotal - sum(own)).toBeLessThan((speed * 1.5) / 20)
        expect(sum(inherited)).toBeCloseTo(pb.elapsedTotal, 9)
    })

    test.each([
        [60, 'equal to'],
        [120, 'above'],
    ])('a rate of %i, %s the animation’s, goes at the animation’s', (own) => {
        const stage = stageOf({ rate: 60, first: own })
        const pb = stage.play()
        const from = spy.mock.calls.length

        const moved = frames(stage, pb)

        expect(moved).toBe(60)
        expect(stepsOf(pb, 0, from)).toHaveLength(60)
        expect(sum(stepsOf(pb, 0, from))).toBeCloseTo(pb.elapsedTotal, 9)
    })

    test('when the animation’s rate falls to the emitter’s, the emitter drops its gate and what it held', () => {
        const stage = stageOf({ rate: 60, first: 20 })
        const pb = stage.play()
        const from = spy.mock.calls.length
        stage.ticker.pump(FRAME_MS)
        stage.ticker.pump(FRAME_MS)

        pb.maxUpdateRate = 20
        stage.ticker.pump(50)

        const steps = stepsOf(pb, 0, from)
        expect(steps).toHaveLength(1)
        expect(steps[0].seconds).toBeCloseTo(0.05, 9)
    })
})

describe('the warm-up', () => {
    const warmUpSteps = (rate: number, simulateTime: number, speed?: number) => {
        const stage = createStage(config({ rate, first: undefined, simulateTime }))
        stages.push(stage)
        const pb = stage.animation.play({ parent: WORLD, ...(speed === undefined ? {} : { timeScale: speed }) })
        return { stage, pb, steps: stepsOf(pb, 0) }
    }

    test.each([
        [60, 1, 60],
        [240, 1, 240],
        [60, 0.505, 31],
    ])('at %i Hz a simulateTime of %f runs %i steps', (rate, simulateTime, count) => {
        const { pb, steps } = warmUpSteps(rate, simulateTime)

        expect(steps).toHaveLength(count)
        expect(steps.every((step) => step.warmUp)).toBe(true)
        expect(sum(steps)).toBeCloseTo(simulateTime, 9)
        expect(pb.elapsedTotal).toBeCloseTo(simulateTime, 9)
    })

    test('the last step is only as long as what is left', () => {
        const { steps } = warmUpSteps(60, 0.505)

        steps.slice(0, -1).forEach((step) => expect(step.seconds).toBeCloseTo(1 / 60, 12))
        expect(steps[steps.length - 1].seconds).toBeCloseTo(0.005, 9)
    })

    test('the playback speed does not touch it', () => {
        const slow = warmUpSteps(60, 0.505, 0.2)
        const fast = warmUpSteps(60, 0.505, 2)

        for (const { pb, steps } of [slow, fast]) {
            expect(steps).toHaveLength(31)
            expect(sum(steps)).toBeCloseTo(0.505, 9)
            expect(pb.elapsedTotal).toBeCloseTo(0.505, 9)
        }
    })

    test('warmUpMaxTicks cuts it', () => {
        const stage = createStage(config({ rate: 60, simulateTime: 1, warmUpMaxTicks: 10 }))
        stages.push(stage)
        const pb = stage.play()

        const steps = stepsOf(pb, 0)

        expect(steps).toHaveLength(10)
        expect(sum(steps)).toBeCloseTo(10 / 60, 9)
    })

    test('with two emitters that warm up for different times each one gets its own', () => {
        const stage = createStage(config({ rate: 60, simulateTime: 1, secondSimulateTime: 0.5 }))
        stages.push(stage)
        const pb = stage.play()

        const first = stepsOf(pb, 0)
        const second = stepsOf(pb, 1)

        expect(first).toHaveLength(60)
        expect(second).toHaveLength(30)
        expect(sum(first)).toBeCloseTo(1, 9)
        expect(sum(second)).toBeCloseTo(0.5, 9)
        expect(pb.elapsedTotal).toBeCloseTo(1, 9)
    })

    test('the first real frame carries no time left over from it', () => {
        const stage = createStage(config({ rate: 60, simulateTime: 0.505 }))
        stages.push(stage)
        const pb = stage.play()
        const from = spy.mock.calls.length
        const elapsed = pb.elapsedTotal

        stage.ticker.pump(FRAME_MS)

        const real = stepsOf(pb, 0, from)
        expect(real).toHaveLength(1)
        expect(real[0].warmUp).toBe(false)
        expect(real[0].seconds).toBeCloseTo(1 / 60, 12)
        expect(pb.elapsedTotal - elapsed).toBeCloseTo(1 / 60, 12)
    })

    test('an emitter with a rate of its own carries no time left over from it either', () => {
        const stage = createStage(config({ rate: 60, first: 20, simulateTime: 0.505 }))
        stages.push(stage)
        const pb = stage.play()
        const from = spy.mock.calls.length

        // Three frames of 60 Hz make one step at 20: what it simulates is those three, nothing from the warm-up.
        stage.ticker.pump(FRAME_MS)
        stage.ticker.pump(FRAME_MS)
        stage.ticker.pump(FRAME_MS)

        const real = stepsOf(pb, 0, from)
        expect(real).toHaveLength(1)
        expect(real[0].seconds).toBeCloseTo(3 / 60, 9)
    })
})

describe('an emitter with a rate of its own and the warm-up', () => {
    test('the warm-up covers exactly the time asked, for the emitter with a gate of its own too', () => {
        const stage = createStage(config({ rate: 60, first: 20, simulateTime: 0.505 }))
        stages.push(stage)
        const pb = stage.play()

        const steps = stepsOf(pb, 0)

        // 30 steps of the animation make 0.5 s, ten openings of its gate; the last 5 ms are let go at the end.
        expect(steps.every((step) => step.warmUp)).toBe(true)
        expect(steps).toHaveLength(11)
        expect(sum(steps)).toBeCloseTo(0.505, 12)
        expect(steps[10].seconds).toBeCloseTo(0.005, 12)
    })
})

describe('an emitter that declares the same rate as its animation', () => {
    test.each([49, 98, 107])('at %i Hz it steps as one that inherits, in the warm-up and in frames', (rate) => {
        const stage = createStage(config({ rate, first: rate, simulateTime: 0.505, secondSimulateTime: 0.505 }))
        stages.push(stage)
        const pb = stage.play()

        frames(stage, pb)

        const declared = stepsOf(pb, 0)
        const inherited = stepsOf(pb, 1)
        expect(declared.length).toBeGreaterThan(0)
        expect(declared.map(({ seconds, warmUp }) => ({ seconds, warmUp }))).toEqual(
            inherited.map(({ seconds, warmUp }) => ({ seconds, warmUp })),
        )
    })
})
