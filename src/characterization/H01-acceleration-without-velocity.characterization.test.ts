import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'
import type { CurveDefinition } from '../core/types'

export const status: Status = 'changed'

const identityTo100: CurveDefinition = {
    points: [
        { x: 0, y: 0 },
        { x: 1, y: 100 },
    ],
    segmentBends: [0],
}

const knob = { id: 'knob', type: 'continuous' as const, label: 'Knob', domain: { min: 0, max: 1 }, value: 1 }

describe('[H01] acceleration without velocity', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H01] kinetics.acceleration alone moves the particle: x = 50, vx = 200 at 0.5 s', () => {
        const trace = runTrace(singleLayer({ kinetics: { acceleration: { angle: 0, magnitude: 400 } } }), {
            frames: 25,
        })
        const particle = trace.last.particles[0]
        // formerly: x = 48 (explicit Euler), then x = 52 (the velocity at the end of the step).
        // The step moves the particle by the mean of its start and end velocities; dt = 0.02 s, k = 1..25:
        // vx_k = 400 · k · dt = 8 · k, mean 8 · k - 4; x = 0.02 · Σ (8 · k - 4) = 0.02 · (2600 - 100) = 50
        // = ½ · 400 · 0.5².
        expect(particle.x).toBeCloseTo(50, 6)
        expect(particle.vx).toBeCloseTo(200, 6)
        // The same as declaring a velocity of 0 next to it.
        const withZero = runTrace(
            singleLayer({
                kinetics: { velocity: { angle: 0, magnitude: 0 }, acceleration: { angle: 0, magnitude: 400 } },
            }),
            { frames: 25 },
        )
        expect(withZero.last.particles[0].x).toBeCloseTo(50, 6)
    })

    test('[H01] kinetics.acceleration alone ends at x = 50 whatever the step: 1/30, 1/48, 1/60 and 1/144 s', () => {
        // Constant acceleration is integrated exactly: x = ½ · 400 · 0.5² = 50 and vx = 200 after 0.5 s.
        for (const hz of [30, 48, 60, 144]) {
            const trace = runTrace(singleLayer({ kinetics: { acceleration: { angle: 0, magnitude: 400 } } }), {
                deltaMS: 1000 / hz,
                frames: hz / 2,
            })
            expect(trace.last.particles[0].x).toBeCloseTo(50, 6)
            expect(trace.last.particles[0].vx).toBeCloseTo(200, 6)
        }
    })

    test('[H01] rotation, scale and alpha acceleration alone integrate: 1.75, 1.25, 1.25 and 0.875', () => {
        const trace = runTrace(
            singleLayer({
                rotation: { value: 1, acceleration: 6 },
                scale: { value: { x: 1, y: 1 }, acceleration: { x: 2, y: 2 } },
                alpha: { value: 1, acceleration: -1 },
            }),
            { frames: 25 },
        )
        const particle = trace.last.particles[0]
        // formerly: [1, 1, 1, 1] (acceleration alone did not create an integrator).
        // formerly: [1.78, 1.26, 1.26, 0.87] (semi-implicit: 1 + Σ a · k · dt² for k = 1..25 = 1 + 0.13 · a, dt = 0.02 s).
        // Now the value advances by the mean of the velocities at the start and at the end of each step, exact under a constant acceleration:
        // value = 1 + ½ · a · t² = 1 + 0.125 · a at t = 0.5 s: rotation a = 6, scale a = 2, alpha a = -1.
        expect(particle.rotation).toBeCloseTo(1.75, 9)
        expect(particle.scaleX).toBeCloseTo(1.25, 9)
        expect(particle.scaleY).toBeCloseTo(1.25, 9)
        expect(particle.alpha).toBeCloseTo(0.875, 9)
    })

    test('[H01] a Linked velocity composes the acceleration: vx = 300 and x = 100', () => {
        const trace = runTrace(
            singleLayer(
                {
                    kinetics: {
                        velocity: {
                            angle: 0,
                            magnitude: { sourceParameterId: 'knob', transferFunction: identityTo100 },
                        },
                        acceleration: { angle: 0, magnitude: 400 },
                    },
                },
                {},
                { globalParameters: [knob] },
            ),
            { frames: 25 },
        )
        // formerly: vx = 100 and x = 50 (the acceleration was discarded), then x = 102. Base 100 plus
        // accumulator 8 · k, k = 1..25: vx = 100 + 200 = 300. The step moves the particle by the mean
        // of its start and end velocities, 100 + 8 · k - 4 (the Linked base has no modifiers, so the
        // first step starts at 100 as well): x = 0.02 · (25 · 100 + 8 · 325 - 100) = 0.02 · 5000 = 100
        // = 100 · 0.5 + ½ · 400 · 0.5².
        expect(trace.last.particles[0].vx).toBeCloseTo(300, 6)
        expect(trace.last.particles[0].x).toBeCloseTo(100, 6)
    })
})
