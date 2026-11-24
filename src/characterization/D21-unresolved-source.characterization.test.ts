import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { runTrace, type Status } from './harness'
import { animation, emitter, singleLayer, type ParameterSpec } from './fixtures'
import { readEmitterParameter, readParameter, setNode } from './surface'

export const status: Status = 'changed'

/** From (0, 100) to (500, 500): a source read as 0 gives 100, which no real value would. */
const offset = {
    points: [
        { x: 0, y: 100 },
        { x: 500, y: 500 },
    ],
    segmentBends: [0],
}
const relation = { sourceParameterId: 'does-not-exist', transferFunction: offset }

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

const parameter = (id: string): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 500 },
    value: relation,
})

describe('[D21] a Linked source that resolves to nothing', () => {
    beforeEach(() => expect.hasAssertions())
    afterEach(() => vi.restoreAllMocks())

    test('[D21] an animation parameter reads the source as 0 (curve value 100)', () => {
        const trace = runTrace(animation({ globalParameters: [parameter('lk')] }), { frames: 2 })
        expect(readParameter(trace.playback, 'lk')).toBe(100)
    })

    test('[D21] an emitter parameter reads the source as 0 (curve value 100)', () => {
        // The reader makes the local register (format 2, D16); it does not change what is measured
        const reader = emitterReader('lk')
        const trace = runTrace(animation({ emitters: [emitter({ ...reader, localParameters: [parameter('lk')] })] }), {
            frames: 2,
        })
        expect(readEmitterParameter(trace.playback, 0, 'lk')).toBe(100)
    })

    test('[D21] a particle field reads the source as 0 (speed 100)', () => {
        const trace = runTrace(singleLayer({ kinetics: { velocity: { angle: 0, magnitude: relation } } }), {
            frames: 2,
        })
        expect(trace.last.particles[0].vx).toBeCloseTo(100, 10)
    })

    // The old "nothing is reported" (not even a warning) is deliberately replaced by the next two.
    test('[D21] load warns once per unresolved source, with the Perseon - prefix and the path, and does not throw', () => {
        // formerly: nothing was reported
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        runTrace(animation({ globalParameters: [parameter('lk')] }), { frames: 1 })
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - /)
        expect(String(warn.mock.calls[0][0])).toContain('does-not-exist')
        expect(error).not.toHaveBeenCalled()
    })

    test('[D21] the warning is not repeated while playing', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        runTrace(singleLayer({ kinetics: { velocity: { angle: 0, magnitude: relation } } }), { frames: 10 })
        expect(warn).toHaveBeenCalledTimes(1)
    })

    // `set` rejects what the load only warns about. Formerly there was no `set` of a whole node: an unresolved source could only come in through the load, with a warning.
    test('[D21] set of an emitter node with an unresolved source throws, with the node path and the source', async () => {
        const config = animation({ emitters: [emitter({ id: 'em' })] })
        const error = await setNode(config, { scope: 'emitter', path: 'emission.rate' }, relation).catch((e) => e)
        expect(error).toBeInstanceOf(Error)
        expect(error.name).toBe('PerseonConfigError')
        expect(error.path).toBe('emission.rate')
        expect(error.message).toContain('does-not-exist')
    })

    test('[D21] set of a layer node with an unresolved source throws, and the config is untouched', async () => {
        const config = animation()
        const before = structuredClone(config)
        const error = await setNode(config, { scope: 'layer', path: 'alpha.value' }, relation).catch((e) => e)
        expect(error.name).toBe('PerseonConfigError')
        expect(error.path).toBe('alpha.value')
        expect(config).toEqual(before)
    })

    test('[D21] set of a local with an unresolved source throws', async () => {
        const config = animation({ globalParameters: [parameter('lk')] })
        const error = await setNode(config, { scope: 'local', path: 'lk' }, relation).catch((e) => e)
        expect(error.name).toBe('PerseonConfigError')
        expect(error.message).toContain('does-not-exist')
    })
})
