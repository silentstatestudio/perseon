import { describe, expect, test } from 'vitest'
import { Ticker } from 'pixi.js'
import { PixiV7TickerAdapter } from './PixiV7TickerAdapter'

/**
 * The one number the whole simulation is driven by, and the one place the two
 * Pixi majors disagree about it: a v7 ticker hands its listeners `dt` — a
 * multiplier in 60fps frames — where v8 hands the `Ticker` itself. The engine
 * wants milliseconds either way, so this adapter ignores the argument and reads
 * `deltaMS` off the ticker.
 *
 * Running against a real v7 `Ticker` is the point: an adapter that forwarded the
 * callback argument straight through would type-check, and would run every
 * animation about sixteen times too slow.
 */
const stepBy = (ticker: Ticker, ms: number) => ticker.update(ticker.lastTime + ms)

describe('PixiV7TickerAdapter speaks milliseconds to the engine', () => {
    test('a subscriber gets the elapsed ms, not the v7 frame delta', () => {
        const ticker = new Ticker()
        const adapter = new PixiV7TickerAdapter(ticker)
        const deltas: number[] = []

        adapter.add((deltaMS) => deltas.push(deltaMS))
        stepBy(ticker, 100)
        stepBy(ticker, 50)

        expect(deltas).toEqual([100, 50])
        // What the v7 ticker would have passed the listener instead.
        expect(ticker.deltaTime).toBeCloseTo(50 / (1000 / 60), 5)
    })

    // The engine subscribes on start and unsubscribes on stop; a replayed
    // animation must not end up stepped twice per frame.
    test('subscribing the same function twice registers one v7 callback', () => {
        const ticker = new Ticker()
        const adapter = new PixiV7TickerAdapter(ticker)
        let calls = 0
        const step = () => {
            calls += 1
        }

        adapter.add(step)
        adapter.add(step)

        expect(ticker.count).toBe(1)

        stepBy(ticker, 16)
        expect(calls).toBe(1)
    })

    test('remove takes the wrapper off the v7 ticker', () => {
        const ticker = new Ticker()
        const adapter = new PixiV7TickerAdapter(ticker)
        let calls = 0
        const step = () => {
            calls += 1
        }

        adapter.add(step)
        adapter.remove(step)

        expect(ticker.count).toBe(0)

        stepBy(ticker, 16)
        expect(calls).toBe(0)
    })

    test('removing a function that was never added changes nothing', () => {
        const ticker = new Ticker()
        const adapter = new PixiV7TickerAdapter(ticker)
        adapter.add(() => {})

        adapter.remove(() => {})

        expect(ticker.count).toBe(1)
    })
})
