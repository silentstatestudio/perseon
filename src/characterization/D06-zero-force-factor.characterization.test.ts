// D06-zero-force-factor.characterization.test.ts — D06 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'

export const status: Status = 'changed'

// 50 frames × 20 ms = 1 s.
const SECOND = { frames: 50 }

describe('[D06] a force factor of 0 switches the force off', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D06] factors 1 give the reference velocity: gravity 10 and wind 10 for 1 s make vx = vy = 10', () => {
        const trace = runTrace(
            singleLayer(
                { externalForces: { gravityFactor: 1, windFactor: 1, dampingFactor: 1 } },
                {},
                { externalForces: { gravity: 10, wind: { angle: 0, magnitude: 10 } } },
            ),
            SECOND,
        )
        expect(trace.last.particles[0].vx).toBeCloseTo(10, 6)
        expect(trace.last.particles[0].vy).toBeCloseTo(10, 6)
    })

    test('[D06] gravityFactor 0 switches gravity off: vy = 0', () => {
        const trace = runTrace(
            singleLayer({ externalForces: { gravityFactor: 0 } }, {}, { externalForces: { gravity: 10 } }),
            SECOND,
        )
        expect(trace.last.particles[0].vy).toBeCloseTo(0, 6) // formerly: vy = 10
    })

    test('[D06] windFactor 0 switches the wind off: vx = 0', () => {
        const trace = runTrace(
            singleLayer(
                { externalForces: { windFactor: 0 } },
                {},
                { externalForces: { wind: { angle: 0, magnitude: 10 } } },
            ),
            SECOND,
        )
        expect(trace.last.particles[0].vx).toBeCloseTo(0, 6) // formerly: vx = 10
    })

    test('[D06] dampingFactor 0 switches damping off: the particle keeps vx = 100', () => {
        const trace = runTrace(
            singleLayer(
                { kinetics: { velocity: { angle: 0, magnitude: 100 } }, externalForces: { dampingFactor: 0 } },
                {},
                { externalForces: { damping: 0.01 } },
            ),
            SECOND,
        )
        // formerly: 0 < vx < 100 (a factor of 0 fell back to 1)
        expect(trace.last.particles[0].vx).toBeCloseTo(100, 6)
    })
})
