import { afterEach, describe, expect, test, vi } from 'vitest'
import { createStage, WORLD, type Stage } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { Emitter } from './Emitter'
import { WARM_UP_MIN_STEP_SECONDS } from './warmUpStep'

/**
 * The warm-up runs the animation's own step, `ceil(simulateTime × maxUpdateRate)` times, each one
 * `1 / maxUpdateRate` long but the last, which is only as long as what is left. At a rate with no limit
 * the steps are floored (`WARM_UP_MIN_STEP_SECONDS`): the same simulated time is covered in a bounded
 * number of steps. Steps are counted on the emitters (`Emitter.tick`), not timed.
 */

const falling = (maxUpdateRate: number, simulateTime = 1) =>
    animation({
        performance: { maxUpdateRate },
        externalForces: { gravity: 200 },
        emitters: [
            emitter({
                id: 'a',
                emission: { rate: 40 },
                initialState: { simulateTime },
                particles: layer({ id: 'main', lifetime: 100, kinetics: { velocity: { angle: 0, magnitude: 100 } } }),
            }),
        ],
    })

let stages: Stage[] = []
const stageOf = (config: ReturnType<typeof falling>) => {
    const stage = createStage(config)
    stages.push(stage)
    return stage
}
afterEach(() => {
    stages.forEach((stage) => stage.destroy())
    stages = []
    vi.restoreAllMocks()
})

/** The simulated step of every warm-up step `start()` ran, and the particles it left. */
const warmUp = (maxUpdateRate: number, simulateTime = 1) => {
    const spy = vi.spyOn(Emitter.prototype, 'tick')
    const stage = stageOf(falling(maxUpdateRate, simulateTime))
    const pb = stage.play()
    const steps = spy.mock.calls.map(([, stepSec]) => stepSec)
    spy.mockRestore()
    return { steps, particles: stage.snapshot().particles, elapsed: pb.elapsedTotal }
}

const total = (steps: number[]) => steps.reduce((sum, step) => sum + step, 0)

describe('the warm-up covers exactly the time it is asked for', () => {
    // At 40 a second, 1 s of warm-up holds the births at 0, 1/40… 39/40: 40, whatever the rate of the steps. The
    // one at 1 s is the end of the warm-up, and the start of the first frame.
    test.each([
        [60, 60, 40],
        [240, 240, 40],
        [1000, 1000, 40],
    ])('%i Hz with 1 s of simulateTime runs %i steps of one interval each', (rate, count, born) => {
        const { steps, particles, elapsed } = warmUp(rate)

        expect(steps).toHaveLength(count)
        steps.forEach((step) => expect(step).toBeCloseTo(1 / rate, 12))
        expect(total(steps)).toBeCloseTo(1, 12)
        expect(elapsed).toBeCloseTo(1, 12)
        expect(particles).toHaveLength(born)
    })

    test('a time that is not a whole number of steps ends with a short step for what is left', () => {
        // 0.505 s at 60 Hz: 30 steps of 1/60 make 0.5 s, and a 31st of 5 ms.
        const { steps, elapsed } = warmUp(60, 0.505)

        expect(steps).toHaveLength(31)
        steps.slice(0, 30).forEach((step) => expect(step).toBeCloseTo(1 / 60, 12))
        expect(steps[30]).toBeCloseTo(0.005, 12)
        expect(total(steps)).toBeCloseTo(0.505, 12)
        expect(elapsed).toBeCloseTo(0.505, 12)
    })

    test('it leaves the particles where as many frames of one interval leave them', () => {
        const warmed = warmUp(60).particles
        const stage = stageOf(falling(60, 0))
        stage.play()
        const played = stage.pump(1000 / 60, 60).particles

        expect(warmed).toHaveLength(played.length)
        warmed.forEach((particle, i) => {
            expect(particle.x).toBeCloseTo(played[i].x, 6)
            expect(particle.y).toBeCloseTo(played[i].y, 6)
        })
    })

    test('warmUpMaxTicks caps the steps', () => {
        const spy = vi.spyOn(Emitter.prototype, 'tick')
        const stage = stageOf(falling(60))
        const pb = stage.animation.prepare({ parent: WORLD })
        pb.warmUpMaxTicks = 10

        pb.start()

        expect(spy.mock.calls).toHaveLength(10)
    })

    test('an emitter with a shorter simulateTime stops at its own, exactly', () => {
        // Thirty steps of 1/60 add up to a hair under 0.5 s in floating point: no 31st.
        const step = vi.spyOn(Emitter.prototype as unknown as { _step: (sec: number) => void }, '_step')
        const config = falling(60)
        const short = { ...config.emitters[0], id: 'b', initialState: { simulateTime: 0.5 } }
        stageOf({ ...config, emitters: [config.emitters[0], short] }).play()

        const stepsOf = (id: string) => step.mock.contexts.filter((emitter) => (emitter as Emitter).id === id).length
        expect(stepsOf('a')).toBe(60)
        expect(stepsOf('b')).toBe(30)
    })
})

describe('a rate with no limit', () => {
    test('runs ceil(simulateTime / WARM_UP_MIN_STEP_SECONDS) warm-up steps', () => {
        const { steps, particles, elapsed } = warmUp(1_000_000)

        expect(steps).toHaveLength(Math.ceil(1 / WARM_UP_MIN_STEP_SECONDS))
        expect(elapsed).toBeCloseTo(1, 9)
        // 40 a second over [0, 1 s).
        expect(particles).toHaveLength(40)
    })

    test('covers the same simulated time as 1000 Hz: the particles end where they do', () => {
        const unlimited = warmUp(1_000_000)
        const floor = warmUp(1000)

        expect(unlimited.particles).toEqual(floor.particles)
    })
})

describe('a rate with no limit set on the playback or on the emitter after prepare()', () => {
    const prepared = () => stageOf(falling(60)).animation.prepare({ parent: WORLD })

    test('pb.maxUpdateRate = Infinity is applied and bounds the warm-up steps', () => {
        const spy = vi.spyOn(Emitter.prototype, 'tick')
        const pb = prepared()

        pb.maxUpdateRate = Infinity
        expect(pb.maxUpdateRate).toBeGreaterThan(60)
        pb.start()

        expect(spy.mock.calls.length).toBe(Math.ceil(1 / WARM_UP_MIN_STEP_SECONDS))
    })

    test('emitter.maxUpdateRate = Infinity is applied and bounds the warm-up steps', () => {
        const spy = vi.spyOn(Emitter.prototype, 'tick')
        const pb = prepared()

        pb.maxUpdateRate = Infinity
        pb.getEmitter('a')!.maxUpdateRate = Infinity
        pb.start()

        expect(spy.mock.calls.length).toBe(Math.ceil(1 / WARM_UP_MIN_STEP_SECONDS))
    })
})
