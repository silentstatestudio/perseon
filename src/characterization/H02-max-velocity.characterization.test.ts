import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'

export const status: Status = 'changed'

describe('[H02] maxVelocity', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H02] kinetics.maxVelocity 100 over a velocity of 300: born already clamped', () => {
        const trace = runTrace(
            singleLayer({ kinetics: { velocity: { angle: 0, magnitude: 300 }, maxVelocity: 100 } }),
            {
                frames: 25,
            },
        )
        // formerly: x = 6 on frame 1 (300 · 0.02, born unclamped) and 54 on frame 25 (6 + 24 · 2).
        // Born clamped: 100 from the first step, x = k · 100 · 0.02 = 2 · k.
        expect(trace.frames[1].particles[0].x).toBeCloseTo(2, 6)
        expect(trace.frames[1].particles[0].vx).toBeCloseTo(100, 6)
        expect(trace.last.particles[0].x).toBeCloseTo(50, 6)
        expect(trace.last.particles[0].vx).toBeCloseTo(100, 6)
    })

    test('[H02] maxVelocity caps an acceleration: vx = 100 and x = 38.48 at 0.5 s', () => {
        const trace = runTrace(
            singleLayer({
                kinetics: {
                    velocity: { angle: 0, magnitude: 0 },
                    acceleration: { angle: 0, magnitude: 400 },
                    maxVelocity: 100,
                },
            }),
            { frames: 25 },
        )
        expect(trace.last.particles[0].vx).toBeCloseTo(100, 6)
        // formerly: x = 36.48. Semi-implicit, dt = 0.02 s: vx_k = min(8 · k, 100), capped from k = 13 (104):
        // x = 0.02 · (Σ_{k=1..12} 8 · k + 13 · 100) = 0.02 · (624 + 1300) = 38.48.
        expect(trace.last.particles[0].x).toBeCloseTo(38.48, 4)
    })

    test('[H02] rotation.maxVelocity 3 and scale.maxVelocity 2 cap their integrators: 2.4264, 1.76 and 2', () => {
        const trace = runTrace(
            singleLayer({
                rotation: { value: 1, velocity: 2, acceleration: 6, maxVelocity: 3 },
                scale: {
                    value: { x: 1, y: 1 },
                    velocity: { x: 1, y: 2 },
                    acceleration: { x: 2, y: 2 },
                    maxVelocity: 2,
                },
            }),
            { frames: 25 },
        )
        const particle = trace.last.particles[0]
        // formerly: 2.4064, 1.74 and 2 (explicit Euler: x integrated the previous tick's v).
        // Semi-implicit (a → v, clamp, v → x), dt = 0.02 s, k = 1..25:
        // rotation: v_k = min(2 + 0.12 · k, 3), clamped from k = 9:
        //   1 + 0.02 · Σ_{k=1..8} (2 + 0.12 · k) + 17 · 3 · 0.02 = 1 + 0.4064 + 1.02 = 2.4264.
        // scaleX: v_k = 1 + 0.04 · k (reaches 2 exactly at k = 25): 1 + 0.5 + 0.0008 · 325 = 1.76.
        // scaleY: v_k = min(2 + 0.04 · k, 2) = 2: 1 + 25 · 2 · 0.02 = 2.
        expect(particle.rotation).toBeCloseTo(2.4264, 4)
        expect(particle.scaleX).toBeCloseTo(1.76, 4)
        expect(particle.scaleY).toBeCloseTo(2, 4)
    })
})
