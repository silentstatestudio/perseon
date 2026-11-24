import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { animation, type ParameterSpec } from './fixtures'
import { readParameter } from './surface'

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

/**
 * `echo` is linked to `wind.x`, which is both a path on the playback and the id of a parameter.
 * `wind.x` is not a catalog field, so format 2 still lets a parameter carry that name.
 */
const config = (withWind: boolean) =>
    animation({
        ...(withWind ? { externalForces: { wind: { angle: 0, magnitude: 50 } } } : {}),
        globalParameters: [
            parameter('wind.x', 77),
            parameter('echo', { sourceParameterId: 'wind.x', transferFunction: identity }),
        ],
    })

describe('[D20] sourceParameterId that is both a path and a parameter name', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D20] the exact parameter name wins: wind.x reads the parameter (77), not the playback wind (50)', () => {
        // formerly: 50 (the field path won)
        const trace = runTrace(config(true), { frames: 2 })
        expect(readParameter(trace.playback, 'echo')).toBeCloseTo(77, 10)
        expect(readParameter(trace.playback, 'wind.x')).toBe(77)
    })

    test('[D20] with no wind the link still reads the parameter: 77', () => {
        // formerly: 0 (the path won even with no wind)
        const trace = runTrace(config(false), { frames: 2 })
        expect(readParameter(trace.playback, 'echo')).toBeCloseTo(77, 10)
    })

    test('[D20] a dotted source that is no declared parameter is still read as a path (wind.x = 50)', () => {
        const trace = runTrace(
            animation({
                externalForces: { wind: { angle: 0, magnitude: 50 } },
                globalParameters: [parameter('echo', { sourceParameterId: 'wind.x', transferFunction: identity })],
            }),
            { frames: 2 },
        )
        expect(readParameter(trace.playback, 'echo')).toBeCloseTo(50, 10)
    })
})
