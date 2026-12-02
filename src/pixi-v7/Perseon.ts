import type { Container } from 'pixi.js'
import { PerseonIntegration } from '../core/simulation'
import { PixiV7Renderer } from './PixiV7Renderer'
import { isPixiTicker } from './perseonOptions'
import type { PerseonOptions } from './perseonOptions'

export type { PerseonOptions } from './perseonOptions'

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
