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

    test('[H02] maxVelocity caps an acceleration: vx = 100 and x = 37.48 at 0.5 s', () => {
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
        // formerly: x = 36.48 (explicit Euler), then x = 38.48. dt = 0.02 s, so the acceleration adds 8 per
        // step: vx_k = min(8 · k, 100), capped from k = 13 (104). The step moves the particle by the mean
        // of its start and end velocities, u_k and v_k:
        // k = 1..12: u = 8 · (k - 1), v = 8 · k, mean 8 · k - 4 (sum 624 - 48 = 576);
        // k = 13: u = 96, v = 100, mean 98; k = 14..25: u = v = 100 (12 steps, 1200).
        // x = 0.02 · (576 + 98 + 1200) = 0.02 · 1874 = 37.48.
        expect(trace.last.particles[0].x).toBeCloseTo(37.48, 4)
    })

    test('[H02] rotation.maxVelocity 3 and scale.maxVelocity 2 cap their integrators: 2.4164, 1.75 and 2', () => {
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
        // formerly: 2.4264, 1.76 and 2 (semi-implicit: a → v, clamp, v → x).
        // Now the step starts under the cap, a → v, clamp, and the value advances by ½ · (u + v) · dt, with u and v
        // the velocities at the start and at the end of the step; dt = 0.02 s, k = 1..25:
        // rotation: v = min(2 + 6 · t, 3) reaches the cap at t = 1/6 s, inside step 9. Exact up to t = 0.16:
        //   2 · 0.16 + 3 · 0.16² = 0.3968; step 9: ½ · (2.96 + 3) · 0.02 = 0.0596; steps 10..25: 16 · 3 · 0.02 = 0.96:
        //   1 + 0.3968 + 0.0596 + 0.96 = 2.4164.
        // scaleX: v = 1 + 2 · t reaches 2 exactly at t = 0.5 s, so exact: 1 + 0.5 + ½ · 2 · 0.5² = 1.75.
        // scaleY: starts at its cap, u = v = 2: 1 + 2 · 0.5 = 2.
        expect(particle.rotation).toBeCloseTo(2.4164, 4)
        expect(particle.scaleX).toBeCloseTo(1.75, 4)
        expect(particle.scaleY).toBeCloseTo(2, 4)
    })
})
