import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'
import type { ModulatorOptions, ParameterModifier } from '../core/types'

export const status: Status = 'changed'

/** A modulator that is constant in time unless `frequency` says otherwise: `amplitude · sin(2π · phase)`. */
const modifier = (
    blend: ParameterModifier['blend'],
    strength: number,
    modulator: Partial<ModulatorOptions> = {},
): ParameterModifier => ({
    source: {
        type: 'modulator',
        modulator: { shape: 'sine', frequency: 0, amplitude: 1, offset: 0, phase: 0.25, ...modulator },
    },
    blend,
    strength,
})

describe('[H04] modulated velocity', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H04] a modulated kinetics.velocity composes kinetics.acceleration: vx = 301, x = 100.49', () => {
        const velocity = { angle: 0, magnitude: { base: 100, modifiers: [modifier('add', 1)] } }
        const plain = runTrace(singleLayer({ kinetics: { velocity } }), { frames: 25 })
        const accelerated = runTrace(
            singleLayer({ kinetics: { velocity, acceleration: { angle: 0, magnitude: 400 } } }),
            { frames: 25 },
        )
        expect(plain.last.particles[0].vx).toBeCloseTo(101, 6)
        // formerly: vx = 101 and x = 50.5 also with acceleration (it was discarded), then x = 102.5.
        // Without acceleration nothing integrates into the velocity: it is the stack alone, constant at 101,
        // and u = v, so it is unchanged: x = 25 · 101 · 0.02 = 50.5.
        expect(plain.last.particles[0].x).toBeCloseTo(50.5, 6)
        // With acceleration the velocity composes over its base and the step moves the particle by the mean of
        // its start and end velocities, u_k and v_k. In the first step of a composed, modulated velocity the
        // start is the base velocity without the modifiers (see `composeVelocity`): 100, not 101.
        // v_k = 101 + 8 · k (base 100, accumulator 8 · k, +1 from the add), k = 1..25, so vx = 301;
        // u_1 = 100 and u_k = v_(k-1) for k >= 2. Σ v_k = 25 · 101 + 8 · 325 = 5125 and
        // Σ u_k = 5125 - v_25 + 100 = 5125 - 301 + 100 = 4924: x = 0.02 · ½ · (5125 + 4924) = 100.49.
        // The closed form, 100 · 0.5 + ½ · 400 · 0.5² + 1 · 0.5 = 100.5, is ½ · 1 · dt = 0.01 above it.
        expect(accelerated.last.particles[0].vx).toBeCloseTo(301, 6)
        expect(accelerated.last.particles[0].x).toBeCloseTo(100.49, 6)
    })

    test('[H04] maxVelocity clamps the velocity of a modulated vector and the position integrates the clamped one', () => {
        const trace = runTrace(
            singleLayer({
                kinetics: {
                    velocity: { angle: 0, magnitude: { base: 100, modifiers: [modifier('add', 1)] } },
                    maxVelocity: 50,
                },
            }),
            { frames: 25 },
        )
        expect(trace.last.particles[0].vx).toBeCloseTo(50, 6)
        // formerly: x = 50.5 (it integrated 101 unclamped). Clamped to 50 from the first step: x = 25 · 50 · 0.02 = 25.
        expect(trace.last.particles[0].x).toBeCloseTo(25, 6)
    })

    test('[H04] a modulated rotation.velocity composes rotation.acceleration: 3.25', () => {
        const trace = runTrace(
            singleLayer({
                rotation: { value: 1, velocity: { base: 2, modifiers: [modifier('add', 1)] }, acceleration: 6 },
            }),
            { frames: 25 },
        )
        // formerly: 2.5 (the modulated velocity, 2 + 1, discarded the acceleration).
        // formerly: 3.28 (semi-implicit: 1 + Σ (3 + 6 · k · dt) · dt for k = 1..25 = 1 + 1.5 + 6 · dt² · 325, dt = 0.02 s).
        // velocity = stack(base + accumulator) = 2 + accumulator + 1 = 3 + 6 · t (3 at the start of the first step).
        // Now the value advances by the mean of the velocities at the start and at the end of each step, exact under a constant acceleration:
        // 1 + 3 · t + ½ · 6 · t² = 1 + 1.5 + 0.75 = 3.25 at t = 0.5 s.
        expect(trace.last.particles[0].rotation).toBeCloseTo(3.25, 6)
    })

    test('[H04] a modulated position is evaluated every tick: x = 15 from the first frame', () => {
        const trace = runTrace(
            singleLayer({ kinetics: { position: { x: { base: 10, modifiers: [modifier('add', 5)] }, y: 0 } } }),
            { frames: 25 },
        )
        expect(trace.frames[1].particles[0].x).toBeCloseTo(15, 6)
        expect(trace.last.particles[0].x).toBeCloseTo(15, 6)
    })
})
