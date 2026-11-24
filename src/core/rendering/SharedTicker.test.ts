import { describe, expect, test } from 'vitest'
import { SharedTicker } from './SharedTicker'
import { FakeTicker } from '../testing'
import type { ITicker } from './interfaces'

/**
 * A host ticker that reaches a listener appended while it is already iterating,
 * calling it within the same frame. Pixi v8 does not behave this way; the point
 * is that `SharedTicker` takes any `ITicker`, and one that does must not make it
 * step everyone twice.
 */
class ReentrantTicker implements ITicker {
    public callbacks: Array<(deltaMS: number) => void> = []
    protected _currentDelta: number | undefined

    add(callback: (deltaMS: number) => void): void {
        this.callbacks.push(callback)
        if (this._currentDelta !== undefined) callback(this._currentDelta)
    }

    remove(callback: (deltaMS: number) => void): void {
        this.callbacks = this.callbacks.filter((registered) => registered !== callback)
    }

    pump(deltaMS: number): void {
        this._currentDelta = deltaMS
        ;[...this.callbacks].forEach((callback) => callback(deltaMS))
        this._currentDelta = undefined
    }
}

describe('SharedTicker costs the host one callback', () => {
    test('many subscribers, one upstream registration', () => {
        const upstream = new FakeTicker()
        const shared = new SharedTicker(upstream)

        const seen: string[] = []
        shared.add(() => seen.push('a'))
        shared.add(() => seen.push('b'))
        shared.add(() => seen.push('c'))

        expect(upstream.callbacks).toHaveLength(1)
        expect(shared.size).toBe(3)

        upstream.pump(16)

        // Subscription order, which the host ticker does not promise.
        expect(seen).toEqual(['a', 'b', 'c'])
    })

    test('it only listens upstream while it has subscribers', () => {
        const upstream = new FakeTicker()
        const shared = new SharedTicker(upstream)
        const step = () => undefined

        expect(upstream.callbacks).toHaveLength(0)

        shared.add(step)
        expect(shared.isConnected).toBe(true)

        shared.remove(step)
        expect(shared.isConnected).toBe(false)
        expect(upstream.callbacks).toHaveLength(0)
    })

    test('the same subscriber added twice is stepped once', () => {
        const upstream = new FakeTicker()
        const shared = new SharedTicker(upstream)

        let calls = 0
        const step = () => {
            calls += 1
        }
        shared.add(step)
        shared.add(step)

        upstream.pump(16)

        expect(shared.size).toBe(1)
        expect(calls).toBe(1)
    })

    test('destroy drops every subscriber and lets go upstream', () => {
        const upstream = new FakeTicker()
        const shared = new SharedTicker(upstream)

        let calls = 0
        shared.add(() => {
            calls += 1
        })
        shared.destroy()

        upstream.pump(16)

        expect(calls).toBe(0)
        expect(shared.size).toBe(0)
        expect(upstream.callbacks).toHaveLength(0)
    })

    // Nothing is left to unsubscribe a destroyed ticker again, so re-subscribing
    // upstream here would leave the host stepping it for good.
    test('a destroyed ticker does not take new subscribers', () => {
        const upstream = new FakeTicker()
        const shared = new SharedTicker(upstream)

        shared.destroy()

        let calls = 0
        shared.add(() => {
            calls += 1
        })
        upstream.pump(16)

        expect(shared.isDestroyed).toBe(true)
        expect(shared.size).toBe(0)
        expect(calls).toBe(0)
        expect(upstream.callbacks).toHaveLength(0)
    })
})

describe('a ticker with no upstream', () => {
    test('is stepped by the host instead, and fans out the same way', () => {
        const shared = new SharedTicker()

        const seen: string[] = []
        shared.add(() => seen.push('a'))
        shared.add(() => seen.push('b'))

        shared.update(16)

        expect(seen).toEqual(['a', 'b'])
    })

    test('a manual step is ignored once there IS an upstream', () => {
        const upstream = new FakeTicker()
        const shared = new SharedTicker(upstream)

        let calls = 0
        shared.add(() => {
            calls += 1
        })

        // The upstream is already delivering frames; stepping by hand as well
        // would run the world twice in one frame.
        shared.update(16)
        expect(calls).toBe(0)

        upstream.pump(16)
        expect(calls).toBe(1)
    })
})

describe('what a subscriber may do from inside a frame', () => {
    // A playback that runs out mid-frame removes itself. Splicing there would
    // shift the one behind it out of the frame — the bug this holes-and-compact
    // scheme exists for.
    test('removing itself does not skip the next subscriber', () => {
        const upstream = new FakeTicker()
        const shared = new SharedTicker(upstream)

        const seen: string[] = []
        const first = () => {
            seen.push('first')
            shared.remove(first)
        }
        shared.add(first)
        shared.add(() => seen.push('second'))
        shared.add(() => seen.push('third'))

        upstream.pump(16)

        expect(seen).toEqual(['first', 'second', 'third'])

        // …and it really is gone, with the holes compacted away.
        seen.length = 0
        upstream.pump(16)
        expect(seen).toEqual(['second', 'third'])
        expect(shared.size).toBe(2)
    })

    test('removing another subscriber that has not run yet skips it', () => {
        const upstream = new FakeTicker()
        const shared = new SharedTicker(upstream)

        const seen: string[] = []
        const second = () => seen.push('second')
        shared.add(() => {
            seen.push('first')
            shared.remove(second)
        })
        shared.add(second)
        shared.add(() => seen.push('third'))

        upstream.pump(16)

        // Stopped before it was stepped: it must not be stepped.
        expect(seen).toEqual(['first', 'third'])
        expect(shared.size).toBe(2)
    })

    test('a subscriber added mid-frame runs on the next frame, not this one', () => {
        const upstream = new FakeTicker()
        const shared = new SharedTicker(upstream)

        const seen: string[] = []
        shared.add(() => {
            seen.push('first')
            shared.add(() => seen.push('late'))
        })

        upstream.pump(16)
        expect(seen).toEqual(['first'])

        upstream.pump(16)
        expect(seen).toEqual(['first', 'first', 'late'])
    })

    // A throwing subscriber is the host's own bug: it propagates, as it does
    // everywhere else in the engine, rather than being swallowed here where
    // nobody would ever see it. What this ticker owes is to come out of the
    // frame usable — the `finally` is what makes that true by construction.
    test('a subscriber that throws propagates, and later frames still dispatch', () => {
        const upstream = new FakeTicker()
        const shared = new SharedTicker(upstream)

        const seen: string[] = []
        const angry = () => {
            throw new Error('host bug')
        }
        shared.add(angry)
        shared.add(() => seen.push('after'))

        expect(() => upstream.pump(16)).toThrow('host bug')

        shared.remove(angry)
        upstream.pump(16)

        expect(seen).toEqual(['after'])
        expect(shared.size).toBe(1)
    })

    // The reachable path: the last subscriber leaves mid-frame, which
    // disconnects upstream, and the host's listener starts a new one, which
    // connects again — all inside one frame.
    test('an upstream ticker that re-enters mid-frame does not step anyone twice', () => {
        const upstream = new ReentrantTicker()
        const shared = new SharedTicker(upstream)

        const seen: string[] = []
        const only = () => {
            seen.push('only')
            shared.remove(only)
            shared.add(() => seen.push('chained'))
        }
        shared.add(only)

        upstream.pump(16)

        // The chained subscriber belongs to the next frame, and `only` ran once.
        expect(seen).toEqual(['only'])

        upstream.pump(16)
        expect(seen).toEqual(['only', 'chained'])
    })

    test('the last subscriber removing itself mid-frame disconnects upstream', () => {
        const upstream = new FakeTicker()
        const shared = new SharedTicker(upstream)

        const only = () => shared.remove(only)
        shared.add(only)

        upstream.pump(16)

        expect(shared.size).toBe(0)
        expect(shared.isConnected).toBe(false)
        expect(upstream.callbacks).toHaveLength(0)
    })
})
