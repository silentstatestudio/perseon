import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { PerseonIntegration } from './PerseonIntegration'
import type { PerseonPlayback } from './PerseonPlayback'
import { FakeRenderer } from '../testing/FakeRenderer'
import { FakeTicker } from '../testing/FakeTicker'
import { ANIMATION_FORMAT_VERSION } from '../types'
import type { ParticleAnimationOptions, ParticleHookEmitter, ParticleHookPlayback } from '../types'

/*
 * What a particle hook is handed as `emitter` answers for the playback the particle was born in. Kept
 * past that playback's end, it is a handle that is over: once the instance went back to the pool and
 * another `play()` took it, what was kept changes nothing of the new owner's session, as a
 * `PerseonPlayback` kept that long does not.
 */

const WORLD = {}

let warn: MockInstance
beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

interface Kept {
    emitter?: ParticleHookEmitter
    playback?: ParticleHookPlayback
}

/** One particle that lives 50 ms, whose first `onInit` keeps what it was handed; and a local to pin. */
const keeping = (kept: Kept): ParticleAnimationOptions => ({
    formatVersion: ANIMATION_FORMAT_VERSION,
    localParameters: [{ id: 'power', label: 'power', type: 'continuous', domain: { min: 0, max: 10 }, value: 1 }],
    emitters: [
        {
            id: 'a',
            emission: { count: 1 },
            particles: {
                texture: '__test_texture__',
                lifetime: 0.05,
                onInit: ({ emitter }) => {
                    kept.emitter ??= emitter
                    kept.playback ??= emitter.playback
                },
            },
        },
    ],
})

/** A one-shot that ran its course, and the `play()` that took its instance back from the pool. */
const recycled = (kept: Kept) => {
    const ticker = new FakeTicker()
    const perseon = new PerseonIntegration(new FakeRenderer(), ticker)
    const animation = perseon.createAnimation(keeping(kept))
    const first = animation.play({ parent: WORLD })
    for (let i = 0; i < 10 && first.alive; i++) ticker.pump(20)
    expect(first.alive).toBe(false)
    const next: PerseonPlayback = animation.play({ parent: WORLD })
    expect(next.instance).toBe(first.instance)
    expect(next.isRunning).toBe(true)
    return { perseon, next }
}

describe('what a particle hook keeps past its playback', () => {
    test('stop() on the playback a hook kept leaves the session of the next owner running', () => {
        const kept: Kept = {}
        const { perseon, next } = recycled(kept)

        kept.playback?.stop()
        kept.emitter?.playback.stop()

        expect(next.isRunning).toBe(true)
        expect(warn).toHaveBeenCalled()
        perseon.destroy()
    })

    test('start() on the playback a hook kept does not restart the session of the next owner', () => {
        const kept: Kept = {}
        const { perseon, next } = recycled(kept)
        next.stop()

        kept.playback?.start(true)

        expect(next.isRunning).toBe(false)
        perseon.destroy()
    })

    test('a local pinned through the playback a hook kept is not pinned for the next owner', () => {
        const kept: Kept = {}
        const { perseon, next } = recycled(kept)

        kept.playback?.param('power').set(5)
        kept.emitter?.playback.param('power').set(6)

        expect(next.param('power').current).toBe(1)
        perseon.destroy()
    })

    test('the emitter a hook kept reads the id it had', () => {
        const kept: Kept = {}
        const { perseon } = recycled(kept)
        expect(kept.emitter?.id).toBe('a')
        perseon.destroy()
    })
})
