// H13-undeclared-force-factors.characterization.test.ts — H13 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'
import type { PointForceConfig } from '../core/types'

export const status: Status = 'changed'

// A layer that does not declare `gravityFactor`, `dampingFactor` or `windFactor` is not touched by
// that force of the project, neither in its velocity nor in how its motion is compiled. formerly: factor 1.

// 25 frames × 20 ms = 0.5 s.
const HALF_SECOND = { frames: 25 }

/** A Linked value that is `from` at the start of the life and `to` at the end (a `lifeProgress` ramp). */
const ramp = (from: number, to: number) => ({
    sourceParameterId: 'lifeProgress',
    transferFunction: {
        points: [
            { x: 0, y: from },
            { x: 1, y: to },
        ],
        segmentBends: [0],
    },
})

/** The particle on the last frame, as the project forces `forces` leave it. */
const lastWith = (
    layerOverrides: Parameters<typeof singleLayer>[0],
    forces: NonNullable<Parameters<typeof singleLayer>[2]>['externalForces'],
) => runTrace(singleLayer(layerOverrides, {}, forces ? { externalForces: forces } : {}), HALF_SECOND).last.particles[0]

describe('[H13] a layer without a force factor is not moved by that force of the project', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H13] gravity 500 does not move a layer with no factor and no kinetics: it equals the control with gravity 0', () => {
        const control = lastWith({}, { gravity: 0 })
        const particle = lastWith({}, { gravity: 500 })
        expect([particle.x, particle.y, particle.vx, particle.vy]).toEqual([0, 0, 0, 0])
        expect(particle).toEqual(control)
    })

    test('[H13] wind 300 does not move a layer with no factor and no kinetics: it equals the control with no wind', () => {
        const control = lastWith({}, { wind: { angle: 0, magnitude: 0 } })
        const particle = lastWith({}, { wind: { angle: 0, magnitude: 300 } })
        expect([particle.x, particle.y, particle.vx, particle.vy]).toEqual([0, 0, 0, 0])
        expect(particle).toEqual(control)
    })

    test('[H13] damping 1 does not brake a layer with no factor: its velocity is the one of the control with damping 0', () => {
        const kinetics = { velocity: { angle: 0, magnitude: 100 } }
        const control = lastWith({ kinetics }, { damping: 0 })
        const particle = lastWith({ kinetics }, { damping: 1 })
        expect(particle.vx).toBeCloseTo(100, 9)
        expect(particle.vx).toBe(control.vx)
        expect(particle.x).toBe(control.x)
    })

    test('[H13] a Linked velocity with maxVelocity does not change its path with the project gravity (it equals the control with 0)', () => {
        // The compilation of a layer depends on its own factors, not on the forces of the project: with the old
        // flag the Linked velocity composed over an accumulator and the clamp corrected it.
        const layerOverrides = {
            lifetime: 10,
            kinetics: { velocity: { angle: 0, magnitude: ramp(200, 0) }, maxVelocity: 100 },
        }
        const control = lastWith(layerOverrides, { gravity: 0 })
        const particle = lastWith(layerOverrides, { gravity: 500 })
        expect(particle.x).toBe(control.x)
        expect(particle.vx).toBe(control.vx)
        expect(particle.y).toBe(control.y)
        expect(particle.vy).toBe(control.vy)
        expect(particle.vy).toBe(0)
    })

    test('[H13] contrast: the same layer with gravityFactor 1 does fall under gravity 500', () => {
        const particle = lastWith({ externalForces: { gravityFactor: 1 } }, { gravity: 500 })
        expect(particle.vy).toBeCloseTo(250, 6)
        expect(particle.y).toBeGreaterThan(1)
    })

    test('[H13] contrast: the same layer with windFactor 1 and dampingFactor 1 feels the wind and the damping', () => {
        const wind = lastWith({ externalForces: { windFactor: 1 } }, { wind: { angle: 0, magnitude: 300 } })
        expect(wind.vx).toBeCloseTo(150, 6)
        const kinetics = { velocity: { angle: 0, magnitude: 100 } }
        const damped = lastWith({ kinetics, externalForces: { dampingFactor: 1 } }, { damping: 1 })
        expect(damped.vx).toBeLessThan(100)
        expect(damped.vx).toBeGreaterThan(0)
    })
})

const PULL: PointForceConfig = {
    id: 'pull',
    name: 'Pull',
    position: { x: 300, y: 0 },
    mode: 'attract',
    strength: 500,
    radius: 1000,
    falloff: 'none',
    enabled: true,
}

describe('[H13] a layer with only a point-force factor integrates as before and still ignores the uniform forces', () => {
    beforeEach(() => expect.hasAssertions())

    const withPull = (gravity: number) =>
        runTrace(
            singleLayer(
                { externalForces: { pointForceFactors: { pull: 1 } } },
                {},
                { externalForces: { gravity }, pointForces: [PULL] },
            ),
            HALF_SECOND,
        ).last.particles[0]

    test('[H13] with gravity 500 in the project it is pulled by the point force and not by the gravity', () => {
        const control = withPull(0)
        const particle = withPull(500)
        // The force pulls toward +x: it moves, and it is the same movement whatever the gravity.
        expect(control.x).toBeGreaterThan(1)
        expect(particle.x).toBe(control.x)
        expect(particle.vx).toBe(control.vx)
        expect(particle.y).toBe(0)
        expect(particle.vy).toBe(0)
    })
})
