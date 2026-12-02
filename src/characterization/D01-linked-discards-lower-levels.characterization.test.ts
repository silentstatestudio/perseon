import { beforeEach, describe, expect, test } from 'vitest'
import { lifeOf, runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'
import type { CurveDefinition, ModulatorOptions, ParameterModifier } from '../core/types'

export const status: Status = 'changed'

const identityTo100: CurveDefinition = {
    points: [
        { x: 0, y: 0 },
        { x: 1, y: 100 },
    ],
    segmentBends: [0],
}

const identityTo2: CurveDefinition = {
    points: [
        { x: 0, y: 0 },
        { x: 1, y: 2 },
    ],
    segmentBends: [0],
}

const knob = { id: 'knob', type: 'continuous' as const, label: 'Knob', domain: { min: 0, max: 1 }, value: 1 }

// The reference numbers were taken at 1000 / 60 ms × 30 frames.
const ANNEX = { deltaMS: 1000 / 60, frames: 30 }

const linked = { sourceParameterId: 'knob', transferFunction: identityTo100 }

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

describe('[D01] a Linked or modulated level discards the levels below it', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D01] Linked velocity with gravity 500 accumulates the gravity: vy = 250, y = 62.5', () => {
        const trace = runTrace(
            singleLayer(
                { kinetics: { velocity: { angle: 0, magnitude: linked } }, externalForces: { gravityFactor: 1 } },
                {},
                { globalParameters: [knob], externalForces: { gravity: 500 } },
            ),
            ANNEX,
        )
        const particle = trace.last.particles[0]
        // formerly: y = 0 and vy = 8.33 (gravity only lasted one tick and did not displace);
        // then y = 64.58 (the position advanced by the velocity at the end of the step).
        // Accumulator = gravity. The position advances by the mean of the velocities at the start
        // and at the end of the step, so a constant acceleration is integrated exactly: with
        // dt = 1/60 s, k = 1..30, vy_k = 500 · k · dt and the step moves 500 · dt² · (k - 1/2);
        // y = 500 · dt² · (30² / 2) = ½ · 500 · 0.5² = 62.5. Same as a Fixed velocity.
        expect(particle.x).toBeCloseTo(50, 4)
        expect(particle.y).toBeCloseTo(62.5, 4)
        expect(particle.vx).toBeCloseTo(100, 6)
        expect(particle.vy).toBeCloseTo(250, 4)
    })

    test('[D01] the same velocity Fixed does accumulate gravity (vy = 250, y = 62.5)', () => {
        const trace = runTrace(
            singleLayer(
                { kinetics: { velocity: { angle: 0, magnitude: 100 } }, externalForces: { gravityFactor: 1 } },
                {},
                { externalForces: { gravity: 500 } },
            ),
            ANNEX,
        )
        // formerly: y = 60.42 (explicit Euler), then 64.58 (semi-implicit). Mean of the velocities
        // of the step: y = ½ · 500 · 0.5² = 62.5.
        expect(trace.last.particles[0].vy).toBeCloseTo(250, 4)
        expect(trace.last.particles[0].y).toBeCloseTo(62.5, 4)
    })

    test('[D01] the same position at the end whatever the step: 1/30, 1/48, 1/60 and 1/144 s', () => {
        // A constant acceleration is integrated exactly, so after 0.5 s the position does not depend
        // on how the time was cut: y = ½ · 500 · 0.5² = 62.5 and x = 100 · 0.5 = 50 for every step.
        for (const hz of [30, 48, 60, 144]) {
            const trace = runTrace(
                singleLayer(
                    { kinetics: { velocity: { angle: 0, magnitude: linked } }, externalForces: { gravityFactor: 1 } },
                    {},
                    { globalParameters: [knob], externalForces: { gravity: 500 } },
                ),
                { deltaMS: 1000 / hz, frames: hz / 2 },
            )
            const particle = trace.last.particles[0]
            expect(particle.x).toBeCloseTo(50, 4)
            expect(particle.y).toBeCloseTo(62.5, 4)
            expect(particle.vy).toBeCloseTo(250, 4)
        }
    })

    test('[D01] a modulated alpha composes its alpha.velocity: the pulse fades', () => {
        const alpha = (velocity: number | undefined) =>
            singleLayer({
                lifetime: 1,
                alpha: {
                    value: { base: 1, modifiers: [modifier('multiply', 0.5, { frequency: 3, phase: 0 })] },
                    ...(velocity === undefined ? {} : { velocity }),
                },
            })
        const options = { deltaMS: 1000 / 60, frames: 50 }
        const withVelocity = lifeOf(runTrace(alpha(-1), options), 0).map((particle) => particle.alpha)
        const without = lifeOf(runTrace(alpha(undefined), options), 0).map((particle) => particle.alpha)

        expect(withVelocity).toHaveLength(50)
        // formerly: withVelocity was identical to without (0.5 at 0.5 s and at 0.833 s).
        // With composition alpha = (1 - t) · (0.5 + 0.5 · sin(2π · 3 · t)): 0.25 at 0.5 s and 1/12 at 0.833 s.
        expect(without[29]).toBeCloseTo(0.5, 6)
        expect(withVelocity[29]).toBeCloseTo(0.25, 6)
        expect(withVelocity[49]).toBeCloseTo(1 / 12, 6)
    })

    test('[D01] a Linked rotation keeps integrating its velocity and acceleration', () => {
        const trace = runTrace(
            singleLayer(
                {
                    rotation: {
                        value: { sourceParameterId: 'knob', transferFunction: identityTo2 },
                        velocity: 2,
                        acceleration: 6,
                    },
                },
                {},
                { globalParameters: [knob] },
            ),
            { frames: 25 },
        )
        // formerly: 2 (the Linked value discarded the velocity and the acceleration).
        // formerly: 3.78 (semi-implicit: accumulator = Σ v_k · dt for k = 1..25 = 2 · 0.5 + 6 · dt² · 325, dt = 0.02 s).
        // Now the value advances by the mean of the velocities at the start and at the end of each step, which is exact under a constant
        // acceleration: base 2 (knob = 1) + accumulator, accumulator = 2 · t + ½ · 6 · t² = 1 + 0.75 at t = 0.5 s.
        expect(trace.last.particles[0].rotation).toBeCloseTo(3.75, 6)
    })
})
