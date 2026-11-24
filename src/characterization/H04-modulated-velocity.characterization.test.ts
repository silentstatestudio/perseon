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

    test('[H04] a modulated kinetics.velocity composes kinetics.acceleration: vx = 301, x = 102.5', () => {
        const velocity = { angle: 0, magnitude: { base: 100, modifiers: [modifier('add', 1)] } }
        const plain = runTrace(singleLayer({ kinetics: { velocity } }), { frames: 25 })
        const accelerated = runTrace(
            singleLayer({ kinetics: { velocity, acceleration: { angle: 0, magnitude: 400 } } }),
            { frames: 25 },
        )
        expect(plain.last.particles[0].vx).toBeCloseTo(101, 6)
        // formerly: vx = 101 and x = 50.5 also with acceleration (it was discarded).
        // Without acceleration, unchanged: 101 and 50.5. With it: base 100 + accumulator 8 · k + 1 from the add, k = 1..25:
        // vx = 301; x = 0.02 · (25 · 101 + 8 · 325) = 0.02 · 5125 = 102.5.
        expect(accelerated.last.particles[0].vx).toBeCloseTo(301, 6)
        expect(accelerated.last.particles[0].x).toBeCloseTo(102.5, 6)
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

    test('[H04] a modulated rotation.velocity composes rotation.acceleration: 3.28', () => {
        const trace = runTrace(
            singleLayer({
                rotation: { value: 1, velocity: { base: 2, modifiers: [modifier('add', 1)] }, acceleration: 6 },
            }),
            { frames: 25 },
        )
        // formerly: 2.5 (the modulated velocity, 2 + 1, discarded the acceleration).
        // velocity = stack(base + accumulator) = 2 + accumulator + 1, with accumulator_k = 6 · k · dt; semi-implicit:
        // 1 + Σ (3 + 6 · k · dt) · dt for k = 1..25 = 1 + 1.5 + 6 · dt² · 325 = 3.28 (dt = 0.02 s).
        expect(trace.last.particles[0].rotation).toBeCloseTo(3.28, 6)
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
