import { beforeEach, describe, expect, test } from 'vitest'
import type { ParticleAnimationOptions } from '../core/types'
import { parseAnimationOptions } from '../core/serialization'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'

// formerly 'as-is' (without `formatVersion` it loaded, and any value was ignored)
export const status: Status = 'changed'

/** The same config carrying a `formatVersion` the engine does not know about. */
const withFormatVersion = (config: ParticleAnimationOptions, formatVersion: unknown): ParticleAnimationOptions =>
    ({ ...config, formatVersion }) as unknown as ParticleAnimationOptions

/** The same config as a file written before the field existed: no `formatVersion` at all. */
const withoutFormatVersion = (config: ParticleAnimationOptions): ParticleAnimationOptions => {
    const { formatVersion: _omitted, ...rest } = config as ParticleAnimationOptions & { formatVersion?: number }
    return rest as unknown as ParticleAnimationOptions
}

// `fixtures.ts` builds format 3, so `config()` already carries `formatVersion: 3`.
const config = () => singleLayer({ kinetics: { velocity: { angle: 0, magnitude: 100 } } })

describe('[D17] formatVersion is mandatory', () => {
    beforeEach(() => expect.hasAssertions())

    // formerly: without `formatVersion` it loaded and played.
    test('[D17] a config without formatVersion is rejected at load, saying the expected version and that there is none', () => {
        // formerly: expected 2
        expect(() => runTrace(withoutFormatVersion(config()), { frames: 3 })).toThrow(
            /formatVersion: expected 3, the file declares none/,
        )
    })

    // formerly: any value was ignored (2, 1, 99, 'two' and null gave the same trace).
    test('[D17] a different formatVersion is rejected at load, naming the one found', () => {
        // formerly: expected 2
        expect(() => runTrace(withFormatVersion(config(), 1), { frames: 5 })).toThrow(
            /formatVersion: expected 3, the file declares 1/,
        )
        // formerly: expected 2
        expect(() => runTrace(withFormatVersion(config(), 99), { frames: 5 })).toThrow(
            /formatVersion: expected 3, the file declares 99/,
        )
        // formerly: expected 2
        expect(() => runTrace(withFormatVersion(config(), 'two'), { frames: 5 })).toThrow(/formatVersion: expected 3/)
        // formerly: expected 2
        expect(() => runTrace(withFormatVersion(config(), null), { frames: 5 })).toThrow(/formatVersion: expected 3/)
        // formerly: 2 was the version the engine read, and loaded
        expect(() => runTrace(withFormatVersion(config(), 2), { frames: 5 })).toThrow(
            /formatVersion: expected 3, the file declares 2/,
        )
    })

    // formerly: 2 loaded and played
    test('[D17] formatVersion 3 loads and plays', () => {
        const trace = runTrace(withFormatVersion(config(), 3), { frames: 3 })

        expect(trace.last.particles).toHaveLength(1)
        expect(trace.last.particles[0].x).toBeCloseTo(6, 10)
    })

    // formerly: parse returned a file without a version, and one with 99, untouched.
    // formerly: accepts 2
    test('[D17] parseAnimationOptions rejects a file without formatVersion or with a wrong one, and accepts 3', () => {
        // formerly: expected 2
        expect(() => parseAnimationOptions(JSON.stringify(withoutFormatVersion(config())))).toThrow(
            /formatVersion: expected 3, the file declares none/,
        )
        // formerly: expected 2
        expect(() => parseAnimationOptions(JSON.stringify(withFormatVersion(config(), 99)))).toThrow(
            /formatVersion: expected 3, the file declares 99/,
        )
        // formerly: 2
        const parsed = parseAnimationOptions(JSON.stringify(withFormatVersion(config(), 3)))
        expect(runTrace(parsed, { frames: 1 }).last.particles).toHaveLength(1)
    })
})
