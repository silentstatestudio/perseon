import { describe, expect, test, vi } from 'vitest'
import { AnimationFrameTicker } from './index'
import { useWebGL } from './webglFixtures'

/**
 * The clock of the adapter, on `requestAnimationFrame`: it asks for frames only while something listens (a page
 * with nothing playing costs nothing), and hands each listener the milliseconds since the previous frame. It has
 * no code for a hidden tab: the browser stops giving frames, and the engine clips the long delta of the first one
 * after.
 */
const env = useWebGL()

describe('AnimationFrameTicker', () => {
    test('asks for no frame until something listens', () => {
        new AnimationFrameTicker()

        expect(env.rafRequests).toBe(0)
    })

    test('asks for one frame, however many functions listen', () => {
        const ticker = new AnimationFrameTicker()

        ticker.add(() => undefined)
        ticker.add(() => undefined)
        ticker.add(() => undefined)

        expect(env.rafRequests).toBe(1)
        expect(env.pendingFrames).toBe(1)
    })

    test('calls a function each frame with the milliseconds since the frame before, and asks for the next frame', () => {
        const ticker = new AnimationFrameTicker()
        const deltas: number[] = []
        ticker.add((deltaMS) => deltas.push(deltaMS))

        env.frame(1000)
        env.frame(1016.5)
        env.frame(1050)

        expect(deltas).toHaveLength(3)
        expect(deltas[1]).toBeCloseTo(16.5, 9)
        expect(deltas[2]).toBeCloseTo(33.5, 9)
        expect(env.pendingFrames).toBe(1)
    })

    test('the first delta is a real number of milliseconds, not negative', () => {
        const ticker = new AnimationFrameTicker()
        const deltas: number[] = []
        ticker.add((deltaMS) => deltas.push(deltaMS))

        env.frame(5000)

        expect(Number.isFinite(deltas[0])).toBe(true)
        expect(deltas[0]).toBeGreaterThanOrEqual(0)
    })

    test('a function added twice is called once a frame, and one remove takes it out', () => {
        const ticker = new AnimationFrameTicker()
        const fn = vi.fn()
        ticker.add(fn)
        ticker.add(fn)

        env.frame(10)
        expect(fn).toHaveBeenCalledTimes(1)

        ticker.remove(fn)
        env.frame(20)
        expect(fn).toHaveBeenCalledTimes(1)
        expect(env.pendingFrames).toBe(0)
    })

    test('a function that throws does not stop the clock for the others', () => {
        const ticker = new AnimationFrameTicker()
        const kept = vi.fn()
        ticker.add(() => {
            throw new Error('a listener failed')
        })
        ticker.add(kept)

        expect(() => env.frame(10)).toThrow('a listener failed')

        expect(env.pendingFrames).toBe(1)
    })

    test('gives every function the same delta, in the order they were added', () => {
        const ticker = new AnimationFrameTicker()
        const calls: Array<[string, number]> = []
        ticker.add((deltaMS) => calls.push(['first', deltaMS]))
        ticker.add((deltaMS) => calls.push(['second', deltaMS]))
        env.frame(100)
        calls.length = 0

        env.frame(120)

        expect(calls).toEqual([
            ['first', 20],
            ['second', 20],
        ])
    })

    test('a function that was removed is not called again', () => {
        const ticker = new AnimationFrameTicker()
        const kept = vi.fn()
        const removed = vi.fn()
        ticker.add(kept)
        ticker.add(removed)
        env.frame(10)

        ticker.remove(removed)
        env.frame(20)

        expect(kept).toHaveBeenCalledTimes(2)
        expect(removed).toHaveBeenCalledTimes(1)
    })

    test('leaves no frame asked for when the last function is removed, and calls nobody if one comes anyway', () => {
        const ticker = new AnimationFrameTicker()
        const fn = vi.fn()
        ticker.add(fn)
        env.frame(10)

        ticker.remove(fn)
        env.frame(20)

        expect(fn).toHaveBeenCalledTimes(1)
        expect(env.pendingFrames).toBe(0)
    })

    test('asks for frames again when a function is added after it went quiet', () => {
        const ticker = new AnimationFrameTicker()
        const fn = vi.fn()
        ticker.add(fn)
        env.frame(10)
        ticker.remove(fn)
        env.frame(20)
        const asked = env.rafRequests

        ticker.add(fn)

        expect(env.rafRequests).toBe(asked + 1)
        expect(env.pendingFrames).toBe(1)
        env.frame(30)
        expect(fn).toHaveBeenCalledTimes(2)
    })

    test('removing a function it does not have changes nothing', () => {
        const ticker = new AnimationFrameTicker()
        const fn = vi.fn()
        ticker.add(fn)

        expect(() => ticker.remove(() => undefined)).not.toThrow()

        env.frame(10)
        expect(fn).toHaveBeenCalledTimes(1)
        expect(env.pendingFrames).toBe(1)
    })

    test('a function that removes another during a frame does not break the frame, and the other is not called after', () => {
        const ticker = new AnimationFrameTicker()
        const second = vi.fn()
        const first = vi.fn(() => ticker.remove(second))
        ticker.add(first)
        ticker.add(second)

        expect(() => env.frame(10)).not.toThrow()
        env.frame(20)

        expect(first).toHaveBeenCalledTimes(2)
        expect(second.mock.calls.length).toBeLessThanOrEqual(1)
    })

    test('a function that removes itself during a frame ends the clock, with no frame left asked for', () => {
        const ticker = new AnimationFrameTicker()
        const fn = vi.fn(() => ticker.remove(fn))
        ticker.add(fn)

        env.frame(10)
        env.frame(20)

        expect(fn).toHaveBeenCalledTimes(1)
        expect(env.pendingFrames).toBe(0)
    })
})
