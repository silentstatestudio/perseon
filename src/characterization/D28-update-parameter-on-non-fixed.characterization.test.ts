import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { animation, emitter, type ParameterSpec } from './fixtures'
import { readEmitterParameter, readParameter, setEmitterParameter, setParameter } from './surface'

export const status: Status = 'changed'

const parameter = (id: string, value: ParameterSpec['value']): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 500 },
    value,
})

/**
 * An emitter node that reads `id` and changes nothing: the repeat interval,
 * written every tick as 0, which is its default.
 */
const emitterReader = (id: string) => ({
    playback: {
        interval: {
            sourceParameterId: id,
            transferFunction: {
                points: [
                    { x: 0, y: 0 },
                    { x: 500, y: 0 },
                ],
                segmentBends: [0],
            },
        },
    },
})

const identity = {
    points: [
        { x: 0, y: 0 },
        { x: 500, y: 500 },
    ],
    segmentBends: [0],
}

describe('[D28] setting a parameter from outside whatever its strategy', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D28] control: a Fixed parameter takes the value, and a Linked one reading it follows', () => {
        const trace = runTrace(
            animation({
                globalParameters: [
                    parameter('fixed', 5),
                    parameter('follower', { sourceParameterId: 'fixed', transferFunction: identity }),
                ],
            }),
            { frames: 1 },
        )
        expect(readParameter(trace.playback, 'fixed')).toBe(5)

        setParameter(trace.playback, 'fixed', 321)
        expect(readParameter(trace.playback, 'fixed')).toBe(321)
        trace.stage.pump()
        expect(readParameter(trace.playback, 'follower')).toBeCloseTo(321, 10)
    })

    test('[D28] a Range takes the value set and keeps it: the set is no longer ignored', () => {
        const trace = runTrace(animation({ globalParameters: [parameter('range', { min: 100, max: 200 })] }), {
            frames: 1,
        })
        const sampled = readParameter(trace.playback, 'range') as number
        expect(sampled).toBeGreaterThanOrEqual(100)
        expect(sampled).toBeLessThanOrEqual(200)

        expect(() => setParameter(trace.playback, 'range', 321)).not.toThrow()
        trace.stage.pump(20, 3)
        // formerly: `sampled` (the set was silently ignored).
        expect(readParameter(trace.playback, 'range')).toBe(321)
    })

    test('[D28] a list and a Linked parameter take it too', () => {
        const trace = runTrace(
            animation({
                globalParameters: [
                    parameter('list', { values: [{ value: 50 }], selectionMode: 'ordered' }),
                    parameter('base', 5),
                    parameter('linked', { sourceParameterId: 'base', transferFunction: identity }),
                ],
            }),
            { frames: 1 },
        )

        setParameter(trace.playback, 'list', 321)
        setParameter(trace.playback, 'linked', 321)
        trace.stage.pump(20, 3)
        // formerly: 50 and 5 (both ignored the set).
        expect(readParameter(trace.playback, 'list')).toBe(321)
        expect(readParameter(trace.playback, 'linked')).toBeCloseTo(321, 10)
    })

    test('[D28] the same through the emitter: an emitter Range takes the set', () => {
        const trace = runTrace(
            animation({
                emitters: [
                    // The reader makes the local register (format 2, D16); it does not change what is measured
                    emitter({
                        ...emitterReader('range'),
                        localParameters: [parameter('range', { min: 100, max: 200 })],
                    }),
                ],
            }),
            { frames: 1 },
        )
        const sampled = readEmitterParameter(trace.playback, 0, 'range') as number
        expect(sampled).toBeGreaterThanOrEqual(100)
        expect(sampled).toBeLessThanOrEqual(200)

        setEmitterParameter(trace.playback, 0, 'range', 321)
        trace.stage.pump(20, 3)
        // formerly: `sampled` (the set was silently ignored).
        expect(readEmitterParameter(trace.playback, 0, 'range')).toBe(321)
    })
})
