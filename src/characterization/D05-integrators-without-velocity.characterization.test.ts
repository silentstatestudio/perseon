import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'

export const status: Status = 'changed'

describe('[D05] integrators without velocity', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D05] gravity without kinetics moves the particle: vy = 250, y = 65', () => {
        const trace = runTrace(
            singleLayer({ externalForces: { gravityFactor: 1 } }, {}, { externalForces: { gravity: 500 } }),
            { frames: 25 },
        )
        const particle = trace.last.particles[0]
        // formerly: y = 0 (the position integrator did not exist without a velocity). It exists now because the layer declares its factor.
        // Semi-implicit, dt = 0.02 s, k = 1..25: y = Σ 10 · k · dt = 500 · dt² · 325 = 65.
        expect(particle.vy).toBeCloseTo(250, 6)
        expect(particle.x).toBe(0)
        expect(particle.y).toBeCloseTo(65, 6)
    })

    test('[D05] wind without kinetics: vx = 50 after 0.5 s and x = 13', () => {
        const trace = runTrace(
            singleLayer(
                { externalForces: { windFactor: 1 } },
                {},
                { externalForces: { wind: { angle: 0, magnitude: 100 } } },
            ),
            { frames: 25 },
        )
        const particle = trace.last.particles[0]
        // formerly: x = 0. Wind 100 along +x: x = Σ 100 · k · dt · dt = 100 · 0.0004 · 325 = 13.
        expect(particle.vx).toBeCloseTo(50, 6)
        expect(particle.x).toBeCloseTo(13, 6)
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
        // formerly: y = 20. y = 20 + Σ 10 · k · 0.02 = 20 + 65 = 85.
        expect(trace.last.particles[0].x).toBe(10)
        expect(trace.last.particles[0].y).toBeCloseTo(85, 6)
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
        // Same integrator as H03, semi-implicit: v_k = a · k · dt and value = 1 + Σ v_k · dt for
        // k = 1..25 = 1 + a · dt² · 325 = 1 + 0.13 · a (dt = 0.02 s), with alpha clamped to [0, 1].
        expect(particle.rotation).toBeCloseTo(1.78, 9)
        expect(particle.scaleX).toBeCloseTo(1.26, 9)
        expect(particle.scaleY).toBeCloseTo(1.26, 9)
        expect(particle.alpha).toBeCloseTo(0.87, 9)
    })
})
