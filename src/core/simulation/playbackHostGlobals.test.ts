import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { PerseonIntegration } from './PerseonIntegration'
import { PerseonPlayback } from './PerseonPlayback'
import { FakeRenderer } from '../testing/FakeRenderer'
import { FakeTicker } from '../testing/FakeTicker'
import { ANIMATION_FORMAT_VERSION } from '../types'
import type { ParticleAnimationOptions } from '../types'

/*
 * `new PerseonPlayback(…, { globals })` reads the globals of the `Perseon` it is given. An object that
 * is not one has no globals to read: the playback says so, by its diagnostics, instead of silently
 * holding every global at its declared value.
 */

const config: ParticleAnimationOptions = {
    formatVersion: ANIMATION_FORMAT_VERSION,
    emitters: [{ emission: { count: 1 }, particles: { texture: '__test_texture__' } }],
}

/** Has the two methods `PlaybackHost.globals` names, and nothing an integration keeps its globals in. */
const lookAlike = {
    setGlobalParameter: () => undefined,
    getGlobalParameter: () => undefined,
}

let warn: MockInstance
beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

describe('the globals a hand-built playback is given', () => {
    test('an object that is not an integration is reported once, and the playback is built', () => {
        const playback = new PerseonPlayback(config, new FakeRenderer(), new FakeTicker(), { globals: lookAlike })

        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/globals is not a Perseon or a PerseonIntegration/)
        expect(playback.alive).toBe(true)
        playback.destroy()
    })

    test('an integration is not reported', () => {
        const perseon = new PerseonIntegration(new FakeRenderer(), new FakeTicker())
        const playback = new PerseonPlayback(config, new FakeRenderer(), new FakeTicker(), { globals: perseon })

        expect(warn).not.toHaveBeenCalled()
        playback.destroy()
        perseon.destroy()
    })

    test('no globals at all is not reported', () => {
        const playback = new PerseonPlayback(config, new FakeRenderer(), new FakeTicker(), {})

        expect(warn).not.toHaveBeenCalled()
        playback.destroy()
    })
})
