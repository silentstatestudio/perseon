import { afterEach, describe, expect, test, vi } from 'vitest'
import { createStage, WORLD, type Stage } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { Emitter } from './Emitter'
import { WARM_UP_MIN_STEP_SECONDS } from './warmUpStep'

/**
 * The warm-up steps the animation's clock in slices of its shortest interval. At a rate with no limit that
 * interval is a microsecond, so the slices are floored (`WARM_UP_MIN_STEP_SECONDS`): the same simulated time
 * is covered in a bounded number of ticks. Ticks are counted on the emitters, not timed.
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

const sum = (particles: { x: number; y: number }[]) => particles.reduce((total, p) => total + p.x + p.y, 0)

let stage: Stage | undefined
afterEach(() => {
    stage?.destroy()
    stage = undefined
    vi.restoreAllMocks()
})

/** The warm-up ticks `start()` ran and the particles it left. */
const warmUp = (maxUpdateRate: number, simulateTime = 1) => {
    const spy = vi.spyOn(Emitter.prototype, 'warmUpStep')
    stage = createStage(falling(maxUpdateRate, simulateTime))
    stage.play()
    const ticks = spy.mock.calls.length
    spy.mockRestore()
    // One real frame on top, so that where the warm-up left the particles shows in the renderer.
    const particles = stage.pump(20).particles.map(({ id, x, y, vx, vy }) => ({ id, x, y, vx, vy }))
    return { ticks, particles }
}

describe('the warm-up tick count at the rates up to the floor stays as it was', () => {
    test.each([
        [60, 59, 2182],
        [240, 240, 2132],
        [1000, 999, 2136],
    ])(
        '%i Hz with 1 s of simulateTime runs %i ticks and leaves the particles where they were',
        (rate, ticks, spread) => {
            const { ticks: ran, particles } = warmUp(rate)

            expect(ran).toBe(ticks)
            expect(particles).toHaveLength(41)
            // The sum of every coordinate: where the warm-up leaves them, to the unit.
            expect(sum(particles)).toBeCloseTo(spread, 0)
        },
    )
})

describe('a rate with no limit', () => {
    test('runs at most ceil(simulateTime / WARM_UP_MIN_STEP_SECONDS) warm-up ticks', () => {
        const { ticks, particles } = warmUp(1_000_000)

        expect(ticks).toBeLessThanOrEqual(Math.ceil(1 / WARM_UP_MIN_STEP_SECONDS))
        expect(particles).toHaveLength(41)
    })

    test('covers the same simulated time as 1000 Hz: the particles end where they do', () => {
        const unlimited = warmUp(1_000_000)
        const floor = warmUp(1000)

        expect(unlimited.particles).toHaveLength(floor.particles.length)
        // One tick more or less at 1000 Hz moves each particle by a hundredth of a unit.
        expect(Math.abs(sum(unlimited.particles) - sum(floor.particles))).toBeLessThan(10)
    })
})

describe('a rate with no limit set on the playback or on the emitter after prepare()', () => {
    const prepared = () => {
        stage = createStage(falling(60))
        return stage.animation.prepare({ parent: WORLD })
    }

    test('pb.maxUpdateRate = Infinity is applied and bounds the warm-up ticks', () => {
        const spy = vi.spyOn(Emitter.prototype, 'warmUpStep')
        const pb = prepared()

        pb.maxUpdateRate = Infinity
        expect(pb.maxUpdateRate).toBeGreaterThan(60)
        pb.start()

        expect(spy.mock.calls.length).toBeGreaterThan(0)
        expect(spy.mock.calls.length).toBeLessThanOrEqual(Math.ceil(1 / WARM_UP_MIN_STEP_SECONDS))
    })

    test('emitter.maxUpdateRate = Infinity is applied and bounds the warm-up ticks', () => {
        const spy = vi.spyOn(Emitter.prototype, 'warmUpStep')
        const pb = prepared()

        pb.maxUpdateRate = Infinity
        pb.getEmitter('a')!.maxUpdateRate = Infinity
        pb.start()

        expect(spy.mock.calls.length).toBeGreaterThan(0)
        expect(spy.mock.calls.length).toBeLessThanOrEqual(Math.ceil(1 / WARM_UP_MIN_STEP_SECONDS))
    })
})
