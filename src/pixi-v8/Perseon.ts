import type { Ticker as PixiTicker, Container } from 'pixi.js'
import type { ITicker } from '../core/rendering'
import { PerseonIntegration } from '../core/simulation'
import { PixiV8Renderer } from './PixiV8Renderer'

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
     * What every animation runs off: the Pixi v8 `Ticker` — `app.ticker`,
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
 * Perseon on PixiJS v8: the one object an app builds to use particle animations,
 * and the only place the host's renderer and ticker are named.
 *
 * ```ts
 * import { Perseon } from '@silentstatestudio/perseon/pixi-v8'
 *
 * const perseon = new Perseon({ ticker: app.ticker })      // once, in the app
 * const explosion = perseon.createAnimation(explosionConfig)   // once per effect
 *
 * explosion.play({ parent: world, x: hit.x, y: hit.y })  // as often as you like
 * ```
 *
 * The three levels each cost something different, which is why they are three
 * objects: this one is the integration (one per app, free), a `PerseonAnimation`
 * is a compiled config (one per kind of effect, expensive, built at load time),
 * and a playback is one showing of it (many, pooled, cheap).
 *
 * Every playback of every animation shares **one** callback on the host's
 * ticker, so a scene with two hundred effects still registers a single frame
 * subscriber, stepped in a defined order.
 *
 * Everything above the renderer lives in `PerseonIntegration`; what this class
 * adds is the one thing that cannot be shared — what PixiJS v8 in particular
 * has to hand over. `@silentstatestudio/perseon/pixi-v7` exports its own `Perseon` under the same
 * name, so swapping backends is swapping the import.
 */
export class Perseon extends PerseonIntegration<Container> {
    /**
     * Re-typed, not re-assigned: the base declares the renderer as an
     * `IRenderer`, and a host reaching for this one wants the v8 adapter it
     * actually is — its atlas-facing methods included.
     */
    declare public readonly renderer: PixiV8Renderer

    /**
     * Creates the integration for PixiJS v8. A Pixi `Ticker` is wrapped by the renderer this builds; any other
     * `ITicker` is used as the frame source as it is.
     *
     * @param options - Optional settings; see `PerseonOptions`.
     */
    constructor(options: PerseonOptions = {}) {
        // A Pixi ticker is wrapped by the renderer; an `ITicker` already speaks
        // the engine's dialect, so it goes straight to the integration.
        const { ticker } = options
        if (ticker === undefined || isPixiTicker(ticker)) {
            super(new PixiV8Renderer({ ticker }), undefined, options.diagnostics)
        } else {
            super(new PixiV8Renderer(), ticker, options.diagnostics)
        }
    }
}
