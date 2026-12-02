import type { ITicker } from '../core/rendering'
import { PerseonIntegration } from '../core/simulation'
import { PhaserRenderer } from './PhaserRenderer'
import type { PhaserParent, PhaserSceneLike } from './phaserTypes'

/** Options for the `Perseon` constructor of the Phaser entry. */
export interface PerseonOptions {
    /** The scene the effects play in. The integration runs on its clock and is destroyed with it. */
    scene: PhaserSceneLike
    /**
     * A clock to run on instead of the scene's, such as the `FakeTicker` of `@silentstatestudio/perseon/testing`,
     * whose frames a test pumps by hand.
     */
    ticker?: ITicker
    /**
     * What a recoverable misuse does (a Linked source that resolves to nothing, a number a `set` clips to its
     * domain, a stale handle, a value of `setGlobalParameter` an animation that declares the global cannot take):
     * `'warn'` prints it once per animation with the `Perseon - ` prefix, `'throw'` turns it into an error,
     * `'silent'` drops it. Defaults to `'warn'`.
     */
    diagnostics?: 'warn' | 'throw' | 'silent'
}

/**
 * Perseon on Phaser 3 and 4, with the same API as on PixiJS. `Perseon` and `PhaserParticleAtlas` come from the
 * `@silentstatestudio/perseon/phaser` entry; in a scene:
 *
 * ```ts
 * create() {
 *     new PhaserParticleAtlas(this).load('fx', this.cache.json.get('fx-data'))
 *     const perseon = new Perseon({ scene: this })
 *     perseon.createAnimation(explosionConfig).play({ parent: this, x: 400, y: 300 })
 * }
 * ```
 *
 * An integration lives as long as its scene: when the scene shuts down or is destroyed, so is the integration,
 * with its animations and what they drew. A scene that starts again creates a new one in its `create`.
 */
export class Perseon extends PerseonIntegration<PhaserParent> {
    /** Re-typed, not re-assigned: the renderer this integration built over the scene. */
    declare public readonly renderer: PhaserRenderer
    /** The scene the integration lives in. */
    protected readonly _scene: PhaserSceneLike
    /** Destroys the integration when its scene shuts down or is destroyed. */
    protected readonly _onSceneEnd = (): void => this.destroy()

    /**
     * Creates the integration over a scene, with a renderer that draws in it.
     *
     * @param options - The scene, and optionally a clock and a diagnostics policy; see `PerseonOptions`.
     */
    constructor(options: PerseonOptions) {
        super(new PhaserRenderer({ scene: options.scene }), options.ticker, options.diagnostics)
        this._scene = options.scene
        this._scene.sys.events.on('shutdown', this._onSceneEnd)
        this._scene.sys.events.on('destroy', this._onSceneEnd)
    }

    /** Tears the integration down, as `PerseonIntegration.destroy` does, and stops listening to the scene. */
    destroy(): void {
        if (this.isDestroyed) return
        this._scene.sys.events.off('shutdown', this._onSceneEnd)
        this._scene.sys.events.off('destroy', this._onSceneEnd)
        super.destroy()
    }
}
