import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'

export const status: Status = 'changed'

describe('[D05] integrators without velocity', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D05] gravity without kinetics moves the particle: vy = 250, y = 62.5', () => {
        const trace = runTrace(
            singleLayer({ externalForces: { gravityFactor: 1 } }, {}, { externalForces: { gravity: 500 } }),
            { frames: 25 },
        )
        const particle = trace.last.particles[0]
        // formerly: y = 0 (the position integrator did not exist without a velocity). It exists now because the layer declares its factor.
        // Then y = 65 (the position advanced by the velocity at the end of the step). Now the mean of
        // the velocities of the step, vy_k = 500 · k · dt, dt = 0.02 s, k = 1..25:
        // y = 500 · dt² · (25² / 2) = ½ · 500 · 0.5² = 62.5.
        expect(particle.vy).toBeCloseTo(250, 6)
        expect(particle.x).toBe(0)
        expect(particle.y).toBeCloseTo(62.5, 6)
    })

    test('[D05] gravity and wind without kinetics land in the same place with steps of 1/30, 1/48, 1/60 and 1/144 s', () => {
        // Constant forces are integrated exactly, whatever the step, after 0.5 s:
        // y = ½ · 500 · 0.5² = 62.5 and x = ½ · 100 · 0.5² = 12.5.
        for (const hz of [30, 48, 60, 144]) {
            const trace = runTrace(
                singleLayer(
                    { externalForces: { gravityFactor: 1, windFactor: 1 } },
                    {},
                    { externalForces: { gravity: 500, wind: { angle: 0, magnitude: 100 } } },
                ),
                { deltaMS: 1000 / hz, frames: hz / 2 },
            )
            expect(trace.last.particles[0].y).toBeCloseTo(62.5, 6)
            expect(trace.last.particles[0].x).toBeCloseTo(12.5, 6)
        }
    })

    test('[D05] wind without kinetics: vx = 50 after 0.5 s and x = 12.5', () => {
        const trace = runTrace(
            singleLayer(
                { externalForces: { windFactor: 1 } },
                {},
                { externalForces: { wind: { angle: 0, magnitude: 100 } } },
            ),
            { frames: 25 },
        )
        const particle = trace.last.particles[0]
        // formerly: x = 0, then x = 13. Wind 100 along +x, mean of the velocities of the step:
        // x = ½ · 100 · 0.5² = 12.5.
        expect(particle.vx).toBeCloseTo(50, 6)
        expect(particle.x).toBeCloseTo(12.5, 6)
    })

    test('[D05] a kinetics with only a position moves under gravity too', () => {
        const trace = runTrace(
            singleLayer(
                { kinetics: { position: { x: 10, y: 20 } }, externalForces: { gravityFactor: 1 } },
                {},
                { externalForces: { gravity: 500 } },
            ),
            { frames: 25 },
        )
        // formerly: y = 20, then y = 85. y = 20 + ½ · 500 · 0.5² = 20 + 62.5 = 82.5.
        expect(trace.last.particles[0].x).toBe(10)
        expect(trace.last.particles[0].y).toBeCloseTo(82.5, 6)
        expect(trace.last.particles[0].vy).toBeCloseTo(250, 6)
    })

    test('[D05] rotation, scale and alpha with acceleration only integrate it', () => {
        const trace = runTrace(
            singleLayer(
                {
                    rotation: { value: 1, acceleration: 6 },
                    scale: { value: { x: 1, y: 1 }, acceleration: { x: 2, y: 2 } },
                    alpha: { value: 1, acceleration: -1 },
                },
                {},
                { externalForces: { gravity: 500 } },
            ),
            { frames: 25 },
        )
        const particle = trace.last.particles[0]
        // formerly: rotation, scaleX, scaleY and alpha stayed at 1.
        // formerly: 1.78, 1.26, 1.26 and 0.87 (semi-implicit: 1 + Σ a · k · dt² for k = 1..25 = 1 + 0.13 · a, dt = 0.02 s).
        // Same integrator as H03: the value advances by the mean of the velocities at the start and at the end of each step, exact under a
        // constant acceleration: value = 1 + ½ · a · t² = 1 + 0.125 · a at t = 0.5 s, with alpha clamped to [0, 1].
        expect(particle.rotation).toBeCloseTo(1.75, 9)
        expect(particle.scaleX).toBeCloseTo(1.25, 9)
        expect(particle.scaleY).toBeCloseTo(1.25, 9)
        expect(particle.alpha).toBeCloseTo(0.875, 9)
    })
})
