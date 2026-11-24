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

    test('[H01] kinetics.acceleration alone moves the particle: x = 52, vx = 200 at 0.5 s', () => {
        const trace = runTrace(singleLayer({ kinetics: { acceleration: { angle: 0, magnitude: 400 } } }), {
            frames: 25,
        })
        const particle = trace.last.particles[0]
        // formerly: x = 48 (explicit Euler). Semi-implicit, dt = 0.02 s, k = 1..25:
        // vx_k = 400 · k · dt = 8 · k; x = Σ 8 · k · 0.02 = 400 · dt² · 325 = 52.
        expect(particle.x).toBeCloseTo(52, 6)
        expect(particle.vx).toBeCloseTo(200, 6)
        // The same as declaring a velocity of 0 next to it.
        const withZero = runTrace(
            singleLayer({
                kinetics: { velocity: { angle: 0, magnitude: 0 }, acceleration: { angle: 0, magnitude: 400 } },
            }),
            { frames: 25 },
        )
        expect(withZero.last.particles[0].x).toBeCloseTo(52, 6)
    })

    test('[H01] rotation, scale and alpha acceleration alone integrate: 1.78, 1.26, 1.26 and 0.87', () => {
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
        // Semi-implicit: v_k = a · k · dt and value = 1 + Σ v_k · dt for k = 1..25 = 1 + a · dt² · 325
        // = 1 + 0.13 · a (dt = 0.02 s): rotation a = 6, scale a = 2, alpha a = -1.
        expect(particle.rotation).toBeCloseTo(1.78, 9)
        expect(particle.scaleX).toBeCloseTo(1.26, 9)
        expect(particle.scaleY).toBeCloseTo(1.26, 9)
        expect(particle.alpha).toBeCloseTo(0.87, 9)
    })

    test('[H01] a Linked velocity composes the acceleration: vx = 300 and x = 102', () => {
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
        // formerly: vx = 100 and x = 50 (the acceleration was discarded). Base 100 + accumulator 8 · k, k = 1..25:
        // vx = 100 + 200 = 300; x = 0.02 · Σ (100 + 8 · k) = 0.02 · (2500 + 8 · 325) = 102.
        expect(trace.last.particles[0].vx).toBeCloseTo(300, 6)
        expect(trace.last.particles[0].x).toBeCloseTo(102, 6)
    })
})
