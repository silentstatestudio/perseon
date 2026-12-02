import type { Ticker as PixiTicker } from 'pixi.js'
import type { ITicker } from '../core/rendering'

/**
 * Adapts a PixiJS 6 or 7 `Ticker` to the engine-facing `ITicker` interface.
 * In 6 and 7 the ticker callback receives `dt` (delta time in frames at 60fps),
 * not milliseconds. We read `ticker.deltaMS` from the closure to feed the
 * engine its expected ms-based delta.
 */
export class PixiV7TickerAdapter implements ITicker {
    /** The Pixi ticker being wrapped. */
    protected _ticker: PixiTicker
    /**
     * Pairs each function given to `add` with the wrapper registered on the Pixi ticker, so `remove` can unregister that same wrapper.
     */
    protected _wrapped: Map<(deltaMS: number) => void, () => void> = new Map()

    /**
     * Wraps a Pixi ticker. The constructor neither starts nor stops it, but Pixi starts a ticker whose
     * `autoStart` is set (such as `Ticker.shared`) when `add` registers the first function.
     *
     * @param ticker - The Pixi `Ticker` whose frames drive the functions added to this adapter.
     */
    constructor(ticker: PixiTicker) {
        this._ticker = ticker
    }

    add(fn: (deltaMS: number) => void): void {
        if (this._wrapped.has(fn)) return
        const ticker = this._ticker
        const wrapper = () => fn(ticker.deltaMS)
        this._wrapped.set(fn, wrapper)
        this._ticker.add(wrapper)
    }

    remove(fn: (deltaMS: number) => void): void {
        const wrapper = this._wrapped.get(fn)
        if (!wrapper) return
        this._ticker.remove(wrapper)
        this._wrapped.delete(fn)
    }
}
