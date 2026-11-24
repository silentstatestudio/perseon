import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'
import type { ModulatorOptions, ParameterModifier } from '../core/types'

export const status: Status = 'changed'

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

const GRAVITY = { externalForces: { gravity: 500 } }

describe('[D03] polar vectors with a modifier stack', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D03] an angle wobble turns the final vector, gravity included', () => {
        const trace = runTrace(
            singleLayer(
                {
                    kinetics: {
                        velocity: {
                            angle: { base: 0, modifiers: [modifier('add', 0.5, { frequency: 1, phase: 0 })] },
                            magnitude: 100,
                        },
                    },
                    externalForces: { gravityFactor: 1 },
                },
                {},
                GRAVITY,
            ),
            { frames: 25 },
        )
        const at = (frame: number) => trace.frames[frame].particles[0]
        // Tick k (dt = 0.02 s): V = B + A = (100, 10 · k) (gravity 500 accumulates in y),
        // m = hypot(100, 10 · k), θ = atan2(10 · k, 100) + 0.5 · sin(2π · 0.02 · k), v = m · (cos θ, sin θ).
        // formerly: vx = 95.712, 87.806, 100 and vy = 50, 120, 250 (the wobble only turned the base).
        // k = 5: m = 111.803, θ = 0.463648 + 0.293893 = 0.757540.
        expect(at(5).vx).toBeCloseTo(81.228, 2)
        expect(at(5).vy).toBeCloseTo(76.824, 2)
        // k = 12: m = 156.205, θ = 0.876058 + 0.499014 = 1.375071.
        expect(at(12).vx).toBeCloseTo(30.378, 2)
        expect(at(12).vy).toBeCloseTo(153.223, 2)
        // k = 25 (0.5 s): the wobble is back at 0 and V = (100, 250) untouched.
        expect(at(25).vx).toBeCloseTo(100, 6)
        expect(at(25).vy).toBeCloseTo(250, 6)
    })

    test('[D03] a magnitude stack scales the module', () => {
        const trace = runTrace(
            singleLayer(
                {
                    kinetics: {
                        velocity: {
                            angle: 0,
                            magnitude: {
                                base: 100,
                                modifiers: [modifier('multiply', 0.5, { frequency: 1, phase: 0 })],
                            },
                        },
                    },
                },
                {},
                GRAVITY,
            ),
            { frames: 25 },
        )
        const at = (frame: number) => trace.frames[frame].particles[0]
        // Unchanged: the magnitude stack scales the module of B + A, which keeps its direction (vx = 100 · factor).
        expect(at(5).vx).toBeCloseTo(79.389, 2)
        expect(at(12).vx).toBeCloseTo(99.901, 2)
        expect(at(25).vx).toBeCloseTo(50, 6) // 100 · (1 + 0.5 · (0 - 1))
    })
})
