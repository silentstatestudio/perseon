import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'

export const status: Status = 'changed' // the value advances by the mean of the velocities of each step

describe('[H03] rotation, scale and alpha integrators', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H03] rotation: value 1 + velocity 2 gives 2 at 0.5 s; with acceleration 6, 2.75', () => {
        const only = runTrace(singleLayer({ rotation: { value: 1, velocity: 2 } }), { frames: 25 })
        expect(only.last.particles[0].rotation).toBeCloseTo(2, 6)
        const both = runTrace(singleLayer({ rotation: { value: 1, velocity: 2, acceleration: 6 } }), { frames: 25 })
        // formerly: 2.72 (explicit Euler: Σ of v_k · dt for k = 0..24).
        // formerly: 2.78 (semi-implicit, a → v, v → x: 1 + Σ (2 + 6 · k · dt) · dt for k = 1..25, dt = 0.02 s).
        // Now the value advances by the mean of the velocities at the start and at the end of each step, exact under a constant acceleration:
        // 1 + 2 · t + ½ · 6 · t² = 1 + 1 + 0.75 at t = 0.5 s.
        expect(both.last.particles[0].rotation).toBeCloseTo(2.75, 6)
    })

    test('[H03] scale: velocity { x: 1, y: 2 } gives (1.5, 2) at 0.5 s', () => {
        const trace = runTrace(singleLayer({ scale: { value: { x: 1, y: 1 }, velocity: { x: 1, y: 2 } } }), {
            frames: 25,
        })
        expect(trace.last.particles[0].scaleX).toBeCloseTo(1.5, 6)
        expect(trace.last.particles[0].scaleY).toBeCloseTo(2, 6)
    })

    test('[H03] alpha: velocity -1 gives 0.8 at 0.2 s; velocity -0.5 with acceleration -1, 0.88', () => {
        const only = runTrace(singleLayer({ alpha: { value: 1, velocity: -1 } }), { frames: 10 })
        expect(only.last.particles[0].alpha).toBeCloseTo(0.8, 6)
        const both = runTrace(singleLayer({ alpha: { value: 1, velocity: -0.5, acceleration: -1 } }), { frames: 10 })
        // formerly: 0.882 (explicit Euler: 1 - 0.1 - dt² · 45).
        // formerly: 0.878 (semi-implicit: 1 + Σ (-0.5 - k · dt) · dt for k = 1..10 = 1 - 0.1 - dt² · 55, dt = 0.02 s).
        // Now exact under a constant acceleration: 1 - 0.5 · t - ½ · t² = 1 - 0.1 - 0.02 at t = 0.2 s.
        expect(both.last.particles[0].alpha).toBeCloseTo(0.88, 6)
    })

    test('[H03] alpha stays inside [0, 1] when its velocity keeps pushing', () => {
        const down = runTrace(singleLayer({ alpha: { value: 1, velocity: -1 } }), { frames: 100 })
        expect(down.last.particles[0].alpha).toBe(0)
        const up = runTrace(singleLayer({ alpha: { value: 0.5, velocity: 1 } }), { frames: 100 })
        expect(up.last.particles[0].alpha).toBe(1)
    })
})
