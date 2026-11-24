import type { Ticker as PixiTicker, Container } from 'pixi.js'
import type { ITicker } from '../core/rendering'
import { PerseonIntegration } from '../core/simulation'
import { PixiV7Renderer } from './PixiV7Renderer'

/**
 * Whether a ticker is a Pixi `Ticker`, told by its shape rather than with
 * `instanceof`: a bundle holding two copies of pixi.js hands over an
 * `app.ticker` that is not an instance of the class imported here, and it still
 * needs the adapter. The shape asks for the members every supported Pixi
 * `Ticker` has and a ticker written by a game does not have together — a
 * `deltaMS` alone is not enough, since a game ticker may keep one too.
 */
const isPixiTicker = (ticker: PixiTicker | ITicker): ticker is PixiTicker => {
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
     * What every animation runs off: the Pixi v7 `Ticker` — `app.ticker`,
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

/**
 * Perseon on PixiJS v7 — the same class, the same name and the same API as the
 * v8 one, an import path apart:
 *
 * ```ts
 * import { Perseon } from '@silentstatestudio/perseon/pixi-v7'
 *
 * const perseon = new Perseon({ ticker: app.ticker })
 * const explosion = perseon.createAnimation(explosionConfig)
 * explosion.play({ parent: world, x: hit.x, y: hit.y })
 * ```
 *
 * That is the point of the shape rather than a coincidence of it: everything
 * above the renderer is `PerseonIntegration`, so the two backends cannot drift,
 * and moving an app between Pixi majors is one line. What differs is only what
 * this host hands over, which here happens to match v8 — a ticker — and will not
 * for the next backend along.
 */
export class Perseon extends PerseonIntegration<Container> {
    /** Re-typed, not re-assigned — see the v8 integration. */
    declare public readonly renderer: PixiV7Renderer

    /**
     * Creates the integration for PixiJS v7. A Pixi `Ticker` is wrapped by the renderer this builds; any other
     * `ITicker` is used as the frame source as it is.
     *
     * @param options - Optional settings; see `PerseonOptions`.
     */
    constructor(options: PerseonOptions = {}) {
        // A Pixi ticker is wrapped by the renderer; an `ITicker` already speaks
        // the engine's dialect, so it goes straight to the integration.
        const { ticker } = options
        if (ticker === undefined || isPixiTicker(ticker)) {
            super(new PixiV7Renderer({ ticker }), undefined, options.diagnostics)
        } else {
            super(new PixiV7Renderer(), ticker, options.diagnostics)
        }
    }
}
