import { beforeEach, describe, expect, test } from 'vitest'
import { lifeOf, runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'
import type { ModulatorOptions, ParameterModifier } from '../core/types'

export const status: Status = 'changed'

// The cases below were taken at 1000 / 60 ms.
const STEP = 1000 / 60

/** A modulator that is constant in time unless `frequency` says otherwise: `amplitude · sin(2π · phase)`. */
const modifier = (
    blend: ParameterModifier['blend'],
    strength: number,
    modulator: Partial<ModulatorOptions> = {},
): ParameterModifier => ({
    source: {
        type: 'modulator',
        modulator: { shape: 'sine', frequency: 0, amplitude: 1, offset: 0, phase: 0.25, ...modulator },
    },
    blend,
    strength,
})

describe('[D02] modifiers apply to the base and the rest is discarded', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D02] alpha 1 with a multiply pulse and velocity -1: the pulse fades with the velocity', () => {
        const trace = runTrace(
            singleLayer({
                lifetime: 1,
                alpha: {
                    value: { base: 1, modifiers: [modifier('multiply', 0.5, { frequency: 3, phase: 0 })] },
                    velocity: -1,
                },
            }),
            { deltaMS: STEP, frames: 50 },
        )
        const alpha = (frame: number) => trace.frames[frame].particles[0].alpha
        // alpha = stack(base + accumulator) = (1 - t) · (0.5 + 0.5 · sin(2π · 3 · t)), with t = frame / 60 s.
        // formerly: 0.9755, 0.2061, 0.9755, 0.5, 0.5, 0.5 (the pulse over base 1, without fading).
        expect(alpha(6)).toBeCloseTo(0.9 * 0.97553, 4) // 0.8780
        expect(alpha(12)).toBeCloseTo(0.8 * 0.20609, 4) // 0.1649
        expect(alpha(24)).toBeCloseTo(0.6 * 0.97553, 4) // 0.5853
        // The pulse crosses 0 (multiplier 0.5), so all that shows is the fade: 0.5 · (1 - t).
        expect(alpha(30)).toBeCloseTo(0.25, 6)
        expect(alpha(40)).toBeCloseTo(1 / 6, 6)
        expect(alpha(50)).toBeCloseTo(1 / 12, 6)
    })

    test('[D02] rotation with an add wobble and velocity 6 spins and wobbles', () => {
        const trace = runTrace(
            singleLayer({
                lifetime: 1,
                rotation: {
                    value: { base: 0, modifiers: [modifier('add', 1, { frequency: 2, phase: 0 })] },
                    velocity: 6,
                },
            }),
            { deltaMS: STEP, frames: 60 },
        )
        const rotation = (frame: number) => trace.frames[frame].particles[0].rotation
        // rotation = stack(base + accumulator) = 6 · t + sin(2π · 2 · t), with t = frame / 60 s.
        // formerly: 0.5878, 0 and 0 (the wobble without the spin).
        // The particle is alive from frame 1 to frame 59: at frame 60 its age reaches its life and it is
        // gone, so the end of the spin is read at frame 59 (it used to be read at 60):
        // 6 · 59 / 60 + sin(2π · 2 · 59 / 60) = 5.9 - 0.2079 = 5.6921.
        expect(rotation(12)).toBeCloseTo(1.2 + 0.5878, 4)
        expect(rotation(30)).toBeCloseTo(3, 6)
        expect(rotation(59)).toBeCloseTo(5.9 + Math.sin(2 * Math.PI * 2 * (59 / 60)), 6)
        expect(trace.frames[60].particles).toHaveLength(0)
    })

    test('[D02] magnitude 200 upwards times (1 - lifeProgress) with gravity 500 rises to y = -34.68 and stops', () => {
        const lifeFade = modifier('multiply', 1, {
            shape: 'sawtooth',
            timeSource: 'lifeProgress',
            frequency: 1,
            amplitude: -0.5,
            offset: 0.5,
            phase: 0,
        })
        const trace = runTrace(
            singleLayer(
                {
                    lifetime: 1,
                    kinetics: {
                        velocity: { angle: -Math.PI / 2, magnitude: { base: 200, modifiers: [lifeFade] } },
                    },
                    externalForces: { gravityFactor: 1 },
                },
                {},
                { externalForces: { gravity: 500 } },
            ),
            { deltaMS: STEP, frames: 60 },
        )
        // formerly: y = -98.33 at 1 s, vy = -91.67 at half life, never falling (gravity did not accumulate).
        // With stack(base + accumulator), t = frame / 60 s, p = t (life 1 s):
        //   accumulator_k = 500 · k · dt;  v_k = (1 - p_k) · (-200 + accumulator_k);  y_k = y_{k-1} + v_k · dt.
        // The position advances by the mean of the velocities at the start and at the end of the step
        // (previously by the end velocity, which gave the peak y = -33.0 and y = -15.02 at frame 59).
        // Recurrence, k = 1..59, dt = 1/60 s, y_0 = 0, with the start velocity of the first step the base
        // one (-200, without the modifiers) and u_k = v_(k-1) afterwards:
        //   v_k = (1 - k / 60) · (-200 + 500 · k · dt);  y_k = y_(k-1) + ½ · (u_k + v_k) · dt.
        // It gives the peak y_24 = -34.676, y_59 = -16.730 and vy_59 = 4.861. The last frame is 59: at 60
        // the particle has lived its whole life and is no longer there (before, frame 60 was still drawn).
        const life = lifeOf(trace, 0)
        const ys = life.map((particle) => particle.y)
        const last = life[life.length - 1]
        expect(life).toHaveLength(59)
        expect(Math.min(...ys)).toBeCloseTo(-34.676, 3)
        expect(ys.indexOf(Math.min(...ys))).toBe(23)
        expect(ys[58]).toBeCloseTo(-16.73, 2)
        expect(last.y).toBeCloseTo(-16.73, 2)
        expect(last.vy).toBeCloseTo(4.861, 3)
        // It rises and barely comes down: after the peak the particle never climbs back above it nor goes past y = -10.
        expect(Math.max(...ys.slice(ys.indexOf(Math.min(...ys))))).toBeLessThan(-10)
        // It stops: the vertical velocity dies out towards the end (formerly -91.67 at half life).
        expect(Math.abs(trace.frames[30].particles[0].vy - 25)).toBeLessThan(1) // (1 - 0.5) · (-200 + 250)
    })
})
