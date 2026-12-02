import { GlobalParameterRegistry } from './GlobalParameterRegistry'
import { PerseonAnimation } from './PerseonAnimation'
import { EventListeners } from '../events/EventBus'
import { SharedTicker } from '../rendering'
import type { IRenderer, ITicker } from '../rendering'
import type { ParticleAnimationOptions, PerseonEvent, Unsubscribe } from '../types'
import { createDiagnostics, type DiagnosticsPolicy } from '../utils/diagnostics'

/**
 * What every integration is, minus the host.
 *
 * `@silentstatestudio/perseon/pixi-v8` and `@silentstatestudio/perseon/pixi-v7` each export a `Perseon` — same name, one
 * import path apart — and both are this class plus a constructor that turns
 * their host's objects into a renderer. That split is the whole argument for a
 * class per integration: what a host needs cannot be unified without lying
 * (Pixi hands over a ticker, Three has none and steps the world itself, Canvas
 * 2D has a context and no scene graph at all), while what happens above the
 * renderer is identical everywhere and belongs here, once.
 *
 * So a backend is an `IRenderer` plus a constructor. Everything below — pooling,
 * seeding, the single frame callback, teardown — comes for free, and none of it
 * can drift between backends.
 *
 * The ticker is optional for the same reason. Given one, every playback shares a
 * single subscription to it; given none, they share the renderer's. A host that
 * does not run on a Pixi ticker, and steps the world from its own loop, passes an
 * `ITicker` of its own and calls its listeners with each frame's delta.
 */
export class PerseonIntegration<TParent = unknown> {
    /**
     * The renderer every animation is built with. Public because a host that
     * needs the layer below — resolving a texture by hand, dropping the texture
     * cache after republishing an atlas, or driving a `PerseonPlayback` of its
     * own, as the editor does — should not have to build a second one.
     */
    public readonly renderer: IRenderer<TParent>

    /** @internal */
    protected _ticker: SharedTicker
    /** @internal What a recoverable misuse does in every animation created here. */
    protected _diagnostics: DiagnosticsPolicy
    /** @internal */
    protected _animations: PerseonAnimation<TParent>[] = []
    /**
     * The game's globals (`setGlobalParameter`) and the tables of the
     * animations that read them.
     * @internal
     */
    protected readonly _globals: GlobalParameterRegistry
    /** @internal The listeners of `on`, which every animation created here dispatches to. */
    protected readonly _listeners: EventListeners = new EventListeners()
    /** @internal */
    protected _destroyed: boolean = false

    /**
     * Build an integration over a renderer. Backends call this from their own constructor; a host rarely does.
     *
     * @param renderer the backend, built by the integration from its host's own
     * objects.
     * @param ticker the host's frame source. Optional because the renderer
     * usually carries it already; pass one only to override that.
     *
     * Whether an integration is manual is therefore decided by the **renderer**,
     * which is where the answer actually lives — a Pixi adapter has a ticker, a
     * Three one does not. Deciding it by whether this argument was passed would
     * make a backend author who simply forgot it end up with animations that
     * mount, never advance and report nothing wrong.
     * @param diagnostics what a recoverable misuse (an unresolved source, a
     * clip, a stale handle) does: `'warn'` prints it once per animation,
     * `'throw'` turns it into an error, `'silent'` drops it. `'warn'` by default.
     */
    constructor(renderer: IRenderer<TParent>, ticker?: ITicker, diagnostics: DiagnosticsPolicy = 'warn') {
        this.renderer = renderer
        this._ticker = new SharedTicker(ticker ?? renderer.ticker)
        this._diagnostics = diagnostics
        this._globals = new GlobalParameterRegistry()
    }

    /** Every animation created here and not destroyed. */
    public get animations(): readonly PerseonAnimation<TParent>[] {
        return this._animations
    }

    /**
     * The ticker handed to every playback: one subscription to the host's frame
     * source, fanned out in order. It only listens while something is playing.
     */
    public get ticker(): ITicker {
        return this._ticker
    }

    /**
     * The registry of its globals, which a playback built with `{ globals }`
     * reads from.
     *
     * @internal A host that builds its `PerseonPlayback` by hand passes the
     * integration itself as `{ globals }`, and the playback reads this.
     */
    public get globalRegistry(): GlobalParameterRegistry {
        return this._globals
    }

    /** Whether `destroy()` has run. */
    public get isDestroyed(): boolean {
        return this._destroyed
    }

    /**
     * Compile one animation config, ready to be played. This is the expensive
     * call — it walks and validates the whole option tree — so it belongs with
     * asset loading, not with the impact that needs the explosion.
     */
    public createAnimation(options: ParticleAnimationOptions): PerseonAnimation<TParent> {
        if (this._destroyed) {
            throw new Error('Perseon - cannot create an animation on a destroyed instance')
        }

        // A channel per animation: what one has told, another has not (`createDiagnostics`).
        const animation = new PerseonAnimation<TParent>(
            options,
            this.renderer,
            this._ticker,
            (destroyed) => this._forget(destroyed),
            createDiagnostics(this._diagnostics),
            this._listeners,
            this._globals,
        )
        this._animations.push(animation)
        return animation
    }

    /**
     * The game's value of the global `id` for every animation that declares
     * it, before or after this call. Each one reads it from its next tick on,
     * as the type IT declares takes it: a `'continuous'` global, a number
     * clipped to its domain; a `'discrete'` one, a number rounded to the
     * nearest whole number, then clipped; a `'label'` one, the name of one of
     * its labels, as its index there. A clip is told, a rounding is not. A
     * label an animation does not declare (the warning names it and the
     * labels there are), or a value of the other type (a label for a number
     * global, a number for a label one), sends that animation's global back
     * to the `value` it declares, as if the game had not set it (not to the
     * last value the game set), and that animation says so, once per global.
     *
     * Meant for every frame: nothing is allocated once `id` was set. An id no
     * live animation declares is kept for the animations that come, and not
     * told: who reads the game's state is not the game's business. A number that is not finite throws a `PerseonConfigError`.
     */
    public setGlobalParameter(id: string, value: number | string) {
        this._globals.set(id, value)
    }

    /**
     * What the game set for the global `id`, as it set it (not clipped: each
     * animation clips to its own domain), or `undefined` until it does.
     */
    public getGlobalParameter(id: string): number | string | undefined {
        return this._globals.get(id)
    }

    /**
     * Listen to an event of every playback of every animation created here,
     * before or after this call: `listener` is handed one
     * `PerseonEvent`, whose `target` and `animation` say who fired it, after
     * the listeners of the playback and of the animation.
     *
     * The name is not checked: an animation that declares it may come later,
     * and a name no animation fires never reaches the listener.
     *
     * @returns an unsubscribe function, which takes out this registration and
     * no other: the same function registered twice is two registrations.
     */
    public on(eventName: string, listener: (event: PerseonEvent) => void): Unsubscribe {
        const registration = this._listeners.add(eventName, listener)
        return () => {
            this._listeners.delete(registration)
        }
    }

    /**
     * Tear the integration down: every animation, every playback of each, the
     * frame subscription and the renderer's own resources. The host's ticker is
     * the host's and is left running.
     */
    public destroy() {
        if (this._destroyed) return
        this._destroyed = true
        // A copy: each destroy calls back into `_forget` and splices itself out.
        ;[...this._animations].forEach((animation) => animation.destroy())
        this._animations.length = 0
        this._listeners.clear()
        this._globals.clear()
        this._ticker.destroy()
        this.renderer.destroy()
    }

    /**
     * Step every playing animation. Only for a host with no ticker of its own,
     * which is why it is protected here: an integration built over a host ticker
     * exposes nothing to call, since calling it would step the world twice.
     * @internal
     */
    protected _update(deltaMS: number) {
        this._ticker.update(deltaMS)
    }

    /** @internal Drop an animation the host destroyed, so its compilation can be collected. */
    protected _forget(animation: PerseonAnimation<TParent>) {
        const index = this._animations.indexOf(animation)
        if (index >= 0) this._animations.splice(index, 1)
    }
}
