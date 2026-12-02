import type { Ticker as PixiTicker } from 'pixi.js'
import type { ITicker } from '../core/rendering'

/**
 * Whether a ticker is a Pixi `Ticker`, told by its shape rather than with
 * `instanceof`: a bundle holding two copies of pixi.js hands over an
 * `app.ticker` that is not an instance of the class imported here, and it still
 * needs the adapter. The shape asks for the members every supported Pixi
 * `Ticker` has and a ticker written by a game does not have together — a
 * `deltaMS` alone is not enough, since a game ticker may keep one too.
 */
export const isPixiTicker = (ticker: PixiTicker | ITicker): ticker is PixiTicker => {
    const candidate = ticker as Partial<Record<keyof PixiTicker, unknown>>
    return (
        typeof candidate.deltaMS === 'number' &&
        typeof candidate.deltaTime === 'number' &&
        typeof candidate.elapsedMS === 'number' &&
        typeof candidate.speed === 'number' &&
        typeof candidate.add === 'function' &&
        typeof candidate.remove === 'function' &&
        typeof candidate.addOnce === 'function' &&
        typeof candidate.start === 'function' &&
        typeof candidate.stop === 'function'
    )
}

/** Options for the `Perseon` constructor. Both are optional, so `new Perseon()` works with Pixi's shared ticker. */
export interface PerseonOptions {
    /**
     * What every animation runs off: the PixiJS 6 or 7 `Ticker` — `app.ticker`,
     * normally; defaults to `Ticker.shared` — or any `ITicker`, such as the
     * `FakeTicker` of `@silentstatestudio/perseon/testing`, whose frames a test pumps by hand.
     */
    ticker?: PixiTicker | ITicker
    /**
     * What a recoverable misuse does — a Linked source that resolves to nothing,
     * a number a `set` clips to its domain, a stale handle, a value of
     * `setGlobalParameter` an animation that declares the global cannot take:
     * `'warn'` prints it once per animation with the `Perseon - ` prefix,
     * `'throw'` turns it into an error, `'silent'` drops it. Defaults to
     * `'warn'`.
     */
    diagnostics?: 'warn' | 'throw' | 'silent'
}
