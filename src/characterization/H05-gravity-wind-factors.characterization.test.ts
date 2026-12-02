// H05-gravity-wind-factors.characterization.test.ts — H05 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'

export const status: Status = 'changed'

// 50 frames × 20 ms = 1 s.
const SECOND = { frames: 50 }

describe('[H05] gravityFactor and windFactor other than 1 scale the force', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H05] gravityFactor 2 doubles the gravity: gravity 10 for 1 s gives vy = 20', () => {
        const trace = runTrace(
            singleLayer({ externalForces: { gravityFactor: 2 } }, {}, { externalForces: { gravity: 10 } }),
            SECOND,
        )
        expect(trace.last.particles[0].vy).toBeCloseTo(20, 6)
        expect(trace.last.particles[0].vx).toBeCloseTo(0, 6)
        // formerly: y = 0 (without a velocity the position was not integrated), then y = 10.2 (the velocity at the end of the step).
        // Mean of the velocities of the step, a = 20, dt = 0.02 s, k = 1..50: vy_k = a · k · dt, y = a · dt² · (50² / 2)
        // = 20 · 0.0004 · 1250 = 10 (= ½ · 20 · 1²).
        expect(trace.last.particles[0].y).toBeCloseTo(10, 6)
    })

    test('[H05] gravityFactor 0.5 halves the gravity: vy = 5', () => {
        const trace = runTrace(
            singleLayer({ externalForces: { gravityFactor: 0.5 } }, {}, { externalForces: { gravity: 10 } }),
            SECOND,
        )
        expect(trace.last.particles[0].vy).toBeCloseTo(5, 6)
        // formerly: y = 0, then 2.55. a = 5: y = 5 · 0.0004 · 1250 = 2.5 (= ½ · 5 · 1²).
        expect(trace.last.particles[0].y).toBeCloseTo(2.5, 6)
    })

    test('[H05] windFactor 3 triples the wind: wind 10 along +x for 1 s gives vx = 30', () => {
        const trace = runTrace(
            singleLayer(
                { externalForces: { windFactor: 3 } },
                {},
                { externalForces: { wind: { angle: 0, magnitude: 10 } } },
            ),
            SECOND,
        )
        expect(trace.last.particles[0].vx).toBeCloseTo(30, 6)
        expect(trace.last.particles[0].vy).toBeCloseTo(0, 6)
        // formerly: x = 0, then 15.3. a = 30: x = 30 · 0.0004 · 1250 = 15 (= ½ · 30 · 1²).
        expect(trace.last.particles[0].x).toBeCloseTo(15, 6)
    })

    test('[H05] windFactor 0.5 halves the wind: vx = 5', () => {
        const trace = runTrace(
            singleLayer(
                { externalForces: { windFactor: 0.5 } },
                {},
                { externalForces: { wind: { angle: 0, magnitude: 10 } } },
            ),
            SECOND,
        )
        expect(trace.last.particles[0].vx).toBeCloseTo(5, 6)
        // formerly: x = 0, then 2.55. a = 5: x = 5 · 0.0004 · 1250 = 2.5 (= ½ · 5 · 1²).
        expect(trace.last.particles[0].x).toBeCloseTo(2.5, 6)
    })

    test('[H05] the scaled forces end at the same position with steps of 1/30, 1/48, 1/60 and 1/144 s', () => {
        // Constant forces are integrated exactly, so after 1 s: gravity 10 · 2 gives y = ½ · 20 · 1² = 10
        // and wind 10 · 3 gives x = ½ · 30 · 1² = 15, whatever the step.
        for (const hz of [30, 48, 60, 144]) {
            const trace = runTrace(
                singleLayer(
                    { externalForces: { gravityFactor: 2, windFactor: 3 } },
                    {},
                    { externalForces: { gravity: 10, wind: { angle: 0, magnitude: 10 } } },
                ),
                { deltaMS: 1000 / hz, frames: hz },
            )
            expect(trace.last.particles[0].y).toBeCloseTo(10, 6)
            expect(trace.last.particles[0].x).toBeCloseTo(15, 6)
        }
    })
})
