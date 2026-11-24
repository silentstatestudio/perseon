import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer, type ParameterSpec } from './fixtures'
import { readParameter } from './surface'

// formerly 'as-is' (a parameter named like a field loaded and was shadowed)
export const status: Status = 'changed'

const parameter = (id: string, value: ParameterSpec['value']): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 500 },
    value,
})

const identity = {
    points: [
        { x: 0, y: 0 },
        { x: 500, y: 500 },
    ],
    segmentBends: [0],
}

/** The speed along +x is linked to the source called `source`. */
const speedLinkedTo = (source: string, globalParameters: ParameterSpec[]) =>
    singleLayer(
        {
            kinetics: {
                velocity: { angle: 0, magnitude: { sourceParameterId: source, transferFunction: identity } },
            },
        },
        {},
        { globalParameters },
    )

describe('[D19] a parameter with the name of a built-in field', () => {
    beforeEach(() => expect.hasAssertions())

    // formerly: the config was accepted silently and the parameter existed with its value (400).
    test('[D19] a parameter named like a field is rejected at load, naming it', () => {
        expect(() => runTrace(speedLinkedTo('alpha', [parameter('alpha', 400)]), { frames: 2 })).toThrow(/alpha/)
    })

    // formerly: a link to that name read the particle's field (alpha = 1, vx = 1), not the parameter (400).
    test('[D19] every path of the source catalog is a forbidden name, whatever the scope that declares it', () => {
        for (const name of ['gravity', 'spawnRate', 'lifeProgress', 'velocityX']) {
            expect(() => runTrace(speedLinkedTo(name, [parameter(name, 3)]), { frames: 1 })).toThrow(new RegExp(name))
        }
        // declared where a layer reads it (hoisted to the root by the format-2 fixtures)
        expect(() => runTrace(singleLayer({ localParameters: [parameter('alpha', 3)] }), { frames: 1 })).toThrow(
            /alpha/,
        )
    })

    test('[D19] control: the same value under a name that is not a field is read (400)', () => {
        const trace = runTrace(speedLinkedTo('boost', [parameter('boost', 400)]), { frames: 2 })
        expect(trace.last.particles[0].vx).toBeCloseTo(400, 10)
        expect(readParameter(trace.playback, 'boost')).toBe(400)
    })

    test('[D19] a name must have 1 to 50 characters', () => {
        expect(() => runTrace(singleLayer({}, {}, { globalParameters: [parameter('', 1)] }), { frames: 1 })).toThrow()
        expect(() =>
            runTrace(singleLayer({}, {}, { globalParameters: [parameter('x'.repeat(51), 1)] }), { frames: 1 }),
        ).toThrow()
        expect(
            runTrace(singleLayer({}, {}, { globalParameters: [parameter('x'.repeat(50), 1)] }), { frames: 1 }).last
                .particles,
        ).toHaveLength(1)
    })

    test('[D19] a name is unique among globals and locals', () => {
        expect(() =>
            runTrace(singleLayer({}, {}, { globalParameters: [parameter('dup', 1), parameter('dup', 2)] }), {
                frames: 1,
            }),
        ).toThrow(/dup/)
        // name repeated across scopes on purpose
        expect(() =>
            runTrace(
                singleLayer(
                    { localParameters: [parameter('dup', 2)] },
                    {},
                    { globalParameters: [parameter('dup', 1)] },
                ),
                {
                    frames: 1,
                },
            ),
        ).toThrow(/dup/)
    })
})
