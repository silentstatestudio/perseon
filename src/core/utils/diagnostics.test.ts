import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createDiagnostics } from './diagnostics'
import { PerseonConfigError } from './PerseonConfigError'

// Assumed API (only `warnOnce(key, message)` and the policy
// 'warn' | 'throw' | 'silent'): `createDiagnostics(policy = 'warn')` returns a channel.
describe('diagnostics channel', () => {
    let warn: ReturnType<typeof vi.spyOn>
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    })
    afterEach(() => vi.restoreAllMocks())

    test('the default policy is warn', () => {
        createDiagnostics().warnOnce('k', 'something')
        expect(warn).toHaveBeenCalledTimes(1)
    })

    test('warn prints the message with the Perseon - prefix', () => {
        createDiagnostics('warn').warnOnce('k', 'something odd')
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - .*something odd/)
    })

    test('warnOnce warns a single time per key', () => {
        const channel = createDiagnostics('warn')
        channel.warnOnce('k', 'first')
        channel.warnOnce('k', 'again')
        channel.warnOnce('k', 'and again')
        expect(warn).toHaveBeenCalledTimes(1)
    })

    test('different keys each warn', () => {
        const channel = createDiagnostics('warn')
        channel.warnOnce('a', 'one')
        channel.warnOnce('b', 'two')
        expect(warn).toHaveBeenCalledTimes(2)
    })

    test('channels do not share their keys', () => {
        createDiagnostics('warn').warnOnce('k', 'one')
        createDiagnostics('warn').warnOnce('k', 'one')
        expect(warn).toHaveBeenCalledTimes(2)
    })

    test('throw policy throws an Error carrying the message, every time the key comes up', () => {
        const channel = createDiagnostics('throw')
        expect(() => channel.warnOnce('k', 'bad source')).toThrow(/bad source/)
        expect(() => channel.warnOnce('k', 'bad source')).toThrow(/bad source/)
        expect(warn).not.toHaveBeenCalled()
    })

    test('silent policy neither prints nor throws', () => {
        const channel = createDiagnostics('silent')
        expect(() => channel.warnOnce('k', 'quiet')).not.toThrow()
        expect(warn).not.toHaveBeenCalled()
    })
})

describe('diagnostics channel, a report about a place in a config', () => {
    afterEach(() => vi.restoreAllMocks())

    const thrown = (run: () => void): unknown => {
        try {
            run()
        } catch (error) {
            return error
        }
        throw new Error('expected a throw, nothing was thrown')
    }

    test("under 'throw', a report with a path is a PerseonConfigError carrying it", () => {
        const error = thrown(() => createDiagnostics('throw').warnOnce('k', 'clipped', 'externalForces.damping'))
        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as PerseonConfigError).path).toBe('externalForces.damping')
        expect((error as Error).message).toBe('Perseon - clipped')
    })

    test("under 'throw', a report without one is a plain Error", () => {
        const error = thrown(() => createDiagnostics('throw').warnOnce('k', 'stale'))
        expect(error).toBeInstanceOf(Error)
        expect(error).not.toBeInstanceOf(PerseonConfigError)
    })

    test("under 'warn', the path changes nothing: one warning", () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const channel = createDiagnostics('warn')
        channel.warnOnce('k', 'clipped', 'a.b')
        channel.warnOnce('k', 'clipped', 'a.b')
        expect(warn).toHaveBeenCalledTimes(1)
    })
})
