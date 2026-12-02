import type { Container } from 'pixi.js'
import { PerseonIntegration } from '../core/simulation'
import { isPixiTicker } from '../pixi-v7/perseonOptions'
import type { PerseonOptions } from '../pixi-v7/perseonOptions'
import { PixiV6Renderer } from './PixiV6Renderer'

export type { PerseonOptions } from '../pixi-v7/perseonOptions'

/**
 * Perseon on PixiJS v6 — the same class, the same name and the same API as the v7 and v8
 * ones, an import path apart:
 *
 * ```ts
 * import { Perseon } from '@silentstatestudio/perseon/pixi-v6'
 *
 * const perseon = new Perseon({ ticker: app.ticker })
 * const explosion = perseon.createAnimation(explosionConfig)
 * explosion.play({ parent: world, x: hit.x, y: hit.y })
 * ```
 *
 * Everything above the renderer is `PerseonIntegration`, so the backends cannot drift, and
 * moving an app between Pixi majors is one line.
 */
export class Perseon extends PerseonIntegration<Container> {
    /** Re-typed, not re-assigned — see the v8 integration. */
    declare public readonly renderer: PixiV6Renderer

    /**
     * Creates the integration for PixiJS v6. A Pixi `Ticker` is wrapped by the renderer this builds; any other
     * `ITicker` is used as the frame source as it is.
     *
     * @param options - Optional settings; see `PerseonOptions`.
     */
    constructor(options: PerseonOptions = {}) {
        // A Pixi ticker is wrapped by the renderer; an `ITicker` already speaks
        // the engine's dialect, so it goes straight to the integration.
        const { ticker } = options
        if (ticker === undefined || isPixiTicker(ticker)) {
            super(new PixiV6Renderer({ ticker }), undefined, options.diagnostics)
        } else {
            super(new PixiV6Renderer(), ticker, options.diagnostics)
        }
    }
}
