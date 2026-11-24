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
        expect(rotation(12)).toBeCloseTo(1.2 + 0.5878, 4)
        expect(rotation(30)).toBeCloseTo(3, 6)
        expect(rotation(60)).toBeCloseTo(6, 6)
    })

    test('[D02] magnitude 200 upwards times (1 - lifeProgress) with gravity 500 rises to y = -33 and stops', () => {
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
        // Independent probe: peak y = -33.0, y = -15.02 at frame 59 and vy -> 0 at the end.
        // Explicit tolerances: ±1 px on positions, |vy| < 6 px/s on the last frame (at 59 it is 4.86).
        // The last frame is 59: at 60 the life reaches p = 1, where the sawtooth wraps back to its start
        // (fract(1) = 0, multiplier 1 rather than 1 - p = 0): v_60 = -200 + 500 = 300, y_60 = -15.02 + 300 / 60 = -10.02.
        const life = lifeOf(trace, 0).slice(0, 59)
        const ys = life.map((particle) => particle.y)
        const last = life[life.length - 1]
        expect(life.length).toBeGreaterThanOrEqual(59)
        expect(Math.abs(Math.min(...ys) - -33)).toBeLessThan(1)
        expect(Math.abs(ys[58] - -15)).toBeLessThan(1)
        expect(Math.abs(last.y - -15)).toBeLessThan(1)
        expect(Math.abs(last.vy)).toBeLessThan(6)
        // It rises and barely comes down: after the peak the particle never climbs back above it nor goes past y = -10.
        expect(Math.max(...ys.slice(ys.indexOf(Math.min(...ys))))).toBeLessThan(-10)
        // It stops: the vertical velocity dies out towards the end (formerly -91.67 at half life).
        expect(Math.abs(trace.frames[30].particles[0].vy - 25)).toBeLessThan(1) // (1 - 0.5) · (-200 + 250)
    })
})
