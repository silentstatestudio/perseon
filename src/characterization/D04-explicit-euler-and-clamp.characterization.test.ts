import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'

export const status: Status = 'changed'

describe('[D04] integration by the mean of the velocities, with the clamp after the forces', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D04] control case: fixed magnitude 100 with gravity 500 at 0.5 s gives y = 62.5', () => {
        const trace = runTrace(
            singleLayer(
                { kinetics: { velocity: { angle: 0, magnitude: 100 } }, externalForces: { gravityFactor: 1 } },
                {},
                { externalForces: { gravity: 500 } },
            ),
            { deltaMS: 1000 / 60, frames: 30 },
        )
        const particle = trace.last.particles[0]
        expect(particle.x).toBeCloseTo(50, 4)
        // formerly: y = 60.42 (explicit Euler), then 64.58 (semi-implicit: the velocity at the end of the step).
        // The position advances by the mean of the velocities at the start and at the end of the step,
        // vy_k = 500 · k · dt with dt = 1/60 s, k = 1..30: y = Σ 500 · dt² · (k - 1/2) = 500 · dt² · 30² / 2
        // = ½ · 500 · 0.5² = 62.5.
        expect(particle.y).toBeCloseTo(62.5, 4)
        expect(particle.vx).toBeCloseTo(100, 6)
        expect(particle.vy).toBeCloseTo(250, 4)
    })

    test('[D04] the control case ends at the same position with steps of 1/30, 1/48, 1/60 and 1/144 s', () => {
        // Constant gravity is integrated exactly: y = ½ · 500 · 0.5² = 62.5 and x = 100 · 0.5 = 50 after 0.5 s.
        for (const hz of [30, 48, 60, 144]) {
            const trace = runTrace(
                singleLayer(
                    { kinetics: { velocity: { angle: 0, magnitude: 100 } }, externalForces: { gravityFactor: 1 } },
                    {},
                    { externalForces: { gravity: 500 } },
                ),
                { deltaMS: 1000 / hz, frames: hz / 2 },
            )
            expect(trace.last.particles[0].x).toBeCloseTo(50, 4)
            expect(trace.last.particles[0].y).toBeCloseTo(62.5, 4)
            expect(trace.last.particles[0].vy).toBeCloseTo(250, 4)
        }
    })

    test('[D04] maxVelocity 100 against gravity 500: the clamp comes last, so vy stays at 100', () => {
        const trace = runTrace(
            singleLayer(
                {
                    kinetics: { velocity: { angle: 0, magnitude: 0 }, maxVelocity: 100 },
                    externalForces: { gravityFactor: 1 },
                },
                {},
                { externalForces: { gravity: 500 } },
            ),
            { frames: 25 },
        )
        const particle = trace.last.particles[0]
        // formerly: vy = 110, y = 41.8 (clamp before the forces: 100, then +10 on top), then y = 41.
        // dt = 0.02 s, so gravity adds 10 per step: vy_k = min(10 · k, 100), capped from k = 10.
        // The step moves the particle by the mean of its start and end velocities, u_k and v_k:
        // k = 1..10: u = 10 · (k - 1), v = 10 · k, mean 10 · k - 5; k = 11..25: u = v = 100.
        // y = 0.02 · (Σ_{k=1..10} (10 · k - 5) + 15 · 100) = 0.02 · (500 + 1500) = 40.
        expect(particle.vy).toBeCloseTo(100, 6)
        expect(particle.y).toBeCloseTo(40, 4)
        expect(trace.frames[20].particles[0].vy).toBeCloseTo(100, 6)
        for (const frame of trace.frames) {
            for (const p of frame.particles) expect(p.vy).toBeLessThanOrEqual(100 + 1e-9)
        }
    })
})
