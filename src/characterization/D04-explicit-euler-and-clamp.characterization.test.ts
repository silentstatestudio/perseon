import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'

export const status: Status = 'changed'

describe('[D04] semi-implicit integration with the clamp after the forces', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D04] control case: fixed magnitude 100 with gravity 500 at 0.5 s gives y = 64.58', () => {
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
        // formerly: y = 60.42 (explicit Euler). Semi-implicit, dt = 1/60 s, k = 1..30:
        // y = Σ 500 · k · dt · dt = 500 / 3600 · 465 = 64.583.
        expect(particle.y).toBeCloseTo(64.58, 2)
        expect(particle.vx).toBeCloseTo(100, 6)
        expect(particle.vy).toBeCloseTo(250, 4)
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
        // formerly: vy = 110, y = 41.8 (clamp before the forces: 100, then +10 on top).
        // Semi-implicit, dt = 0.02 s: vy_k = min(10 · k, 100) (10 per tick), capped from k = 10:
        // y = 0.02 · (Σ_{k=1..10} 10 · k + 15 · 100) = 0.02 · (550 + 1500) = 41.
        expect(particle.vy).toBeCloseTo(100, 6)
        expect(particle.y).toBeCloseTo(41, 4)
        expect(trace.frames[20].particles[0].vy).toBeCloseTo(100, 6)
        for (const frame of trace.frames) {
            for (const p of frame.particles) expect(p.vy).toBeLessThanOrEqual(100 + 1e-9)
        }
    })
})
