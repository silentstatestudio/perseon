import { createAnimationData, type AnimationData } from './AnimationData'
import { GlobalParameterTable, type GlobalParameterRegistry } from './GlobalParameterRegistry'
import { LocalDefaultHandle, type LocalDefault } from './LocalDefaultHandle'
import { localValueOf } from './LocalParameterHandle'
import { PerseonPlayback, unknownEventError } from './PerseonPlayback'
import { PlaybackInstance, playSeedOf, validTimeScale, type EventLevels, type PlaybackPool } from './PlaybackInstance'
import { finiteOffset } from './TransformFacade'
import { describeAnimation, type AnimationDescription } from './describeAnimation'
import { EventListeners } from '../events/EventBus'
import { customValueBoundsOf } from '../parameters/customValues'
import { localDeclarationOf } from '../parameters/setValidation'
import type { IRenderer, ITicker } from '../rendering'
import { createDiagnostics, type Diagnostics } from '../utils/diagnostics'
import type { ParticleAnimationOptions, PerseonEvent, Unsubscribe } from '../types'

/** The half of `AnimationPlayOptions` every host shares. */
interface AnimationPlacementOptions {
    /** Position within `parent`. Both default to 0. */
    x?: number
    y?: number
    /**
     * Whether every emitter opens its emission immediately. Default `true`: an
     * animation played and then sitting still just looks broken. The editor is
     * the case that wants `false`, gating emission from its own panel. Only
     * `play` reads it: after `prepare`, `start(emit)` decides.
     */
    emit?: boolean
    /**
     * The seed of this playback: the same seed with the
     * same customization gives the same sequence, whether the instance is new
     * or recycled. By default, the animation's `randomness.seed`, so every play
     * of a seeded animation is the same; without one either, each play varies.
     *
     * A seed is a whole number from 0 to 4294967295, the same range as
     * `randomness.seed`. Anything else (a string, a number with
     * decimals, `NaN`, an infinity, a negative number or one above that range)
     * is ignored, and the playback runs as if no seed had been passed. It is
     * told by the diagnostics policy, naming the value and the valid range:
     * under `'warn'`, the default, it prints once per animation and does not
     * throw; under `'throw'` it is a `PerseonConfigError`, before any instance
     * is taken.
     */
    seed?: number
    /**
     * The values of its locals for this playback, by id: each
     * one pins its local, as `playback.param(id).set(value)` does, on top of
     * the template's defaults. A `'continuous'` local takes a number, clipped
     * to its domain; a `'discrete'` one a number, rounded to the nearest whole
     * number and then clipped; a `'label'` one the name of one of its labels.
     * A number for a `'label'` local, a label for a number one, or a label the
     * local does not declare is told once, and that local is not pinned.
     */
    params?: Record<string, number | string>
    /**
     * The emission transform of this playback, as
     * `playback.transform` takes it: added to where every particle is born,
     * without moving the node (that is `x`/`y`). An axis left out is 0.
     */
    transform?: { x?: number; y?: number }
    /**
     * The factor of the simulated step of this playback, as
     * `playback.timeScale` takes it. Default 1.
     */
    timeScale?: number
    /**
     * Whether the instance goes back to the pool at its natural end, as
     * `playback.autoRelease` takes it. Default `true` in `play`
     * (fire and forget) and `false` in `prepare` (the playback is the game's:
     * left stopped at its end, `start()` plays it again, `release()` gives it
     * back).
     */
    autoRelease?: boolean
}

/** An animation's data always carries its channel; the type also covers data built outside one. */
const NO_ANIMATION_DIAGNOSTICS = createDiagnostics()

/**
 * Whether this host's containers may be `undefined` — which is how a backend
 * with no scene graph at all (a Canvas 2D one, say) declares itself:
 * `IRenderer<undefined>`. There is nothing to mount under, so writing
 * `parent: undefined` at every call site would be ceremony, and the key is
 * optional instead.
 *
 * `unknown` is excluded deliberately: it means "nobody typed this host", not
 * "this host has no parent", and dropping the requirement there would turn a
 * forgotten `parent` from a compile error into a crash on `mount`.
 */
type HostMountsWithoutParent<TParent> = unknown extends TParent ? false : undefined extends TParent ? true : false

/**
 * Where and how one playback of an animation appears.
 *
 * `TParent` is the host's container type, carried over from the renderer the
 * animation was built with — a `Container` for the Pixi adapters. It defaults to
 * `unknown`, so a reference that does not care about the host stays valid
 * without an argument (same rule as `IRenderer`).
 */
export type AnimationPlayOptions<TParent = unknown> = AnimationPlacementOptions &
    (HostMountsWithoutParent<TParent> extends true
        ? {
              /** The host container this playback mounts under, if it has one. */
              parent?: TParent
          }
        : {
              /** The host container this playback mounts under. */
              parent: TParent
          })

/**
 * One particle animation, compiled once and playable many times.
 *
 * This is the expensive object and the reusable one. Building it walks the whole
 * option tree and compiles every parameter into closures; playing it does not.
 * A game loads its animations when it loads its assets and then plays them for
 * free — one per thruster, one per impact — which is the whole reason the
 * compilation was separated from the playback.
 *
 * Playbacks are pooled. A one-shot needs no bookkeeping from the host:
 *
 * ```ts
 * explosion.play({ parent: world, x: hit.x, y: hit.y })
 * ```
 *
 * When it runs out it detaches, resets and goes back in the pool, so the next
 * impact reuses it. A long-lived one is held and stopped by the host instead:
 *
 * ```ts
 * const left = thruster.play({ parent: ship, x: -12, y: 8 })
 * left.stop()
 * ```
 *
 * A playback the host stopped is NOT reclaimed: `stop()` is the host taking
 * control of that object, and recycling it out from under the reference it
 * still holds is the classic pooling surprise. It stays parked and unmounted,
 * to be destroyed or kept by whoever stopped it. The same goes for
 * `play({ emit: false })` — an animation that never opened its emission never
 * runs out, so it is the host's to manage.
 *
 * The corollary for a one-shot: **the returned playback is yours only until it
 * finishes.** After that its instance belongs to the pool and may already be
 * playing somewhere else under another playback, so the one the host kept is
 * over (`alive` is `false`) and does nothing it is asked.
 *
 * A host that wants to keep one past its end, to play it again, takes it with
 * `prepare()` (or `play({ autoRelease: false })`) instead: at
 * its natural end it is left stopped and still the host's, `start()` plays it
 * again, and `release()` — or `autoRelease = true` — gives it back:
 *
 * ```ts
 * const shot = muzzle.prepare({ parent: gun })
 * shot.start() // and again at every shot
 * shot.release() // when the gun goes away
 * ```
 */
export class PerseonAnimation<TParent = unknown> {
    /** @internal Built once. Every playback reads it; none writes to it. */
    protected _data: AnimationData
    /** @internal */
    protected _renderer: IRenderer<TParent>
    /** @internal */
    protected _ticker: ITicker | undefined
    /** @internal Told when the host destroys this animation, so an integration lets go. */
    protected _onDestroyed: ((animation: PerseonAnimation<TParent>) => void) | undefined

    /** @internal Instances that ran out and were reset, ready to be played again. */
    protected _idle: PlaybackInstance[] = []
    /** @internal Every instance this animation built, idle or in flight. */
    protected _instances: PlaybackInstance[] = []
    /** @internal Where its instances go back, one for all of them. */
    protected readonly _pool: PlaybackPool = {
        reclaim: (instance) => this._reclaim(instance),
        forget: (instance) => this._forget(instance),
    }
    /**
     * The defaults of its locals, by id: what each instance copies when it is prepared. `null`
     * without any, so a `play()` pays nothing for them.
     * @internal
     */
    protected _localDefaults: Map<string, LocalDefault> | null = null
    /** @internal The listeners of this animation (`on`), and of its `Perseon`'s: what every instance of it dispatches to. */
    protected readonly _events: EventLevels

    /** @internal The effective values of its globals, shared by every instance of it. */
    protected readonly _globals: GlobalParameterTable
    /** @internal The registry its table reads the game's globals from; `null` outside a `Perseon`. */
    protected _globalRegistry: GlobalParameterRegistry | null

    /** @internal */
    protected _destroyed: boolean = false

    /**
     * An animation outside any integration, which a host plays and pools itself.
     * Usually it comes from `perseon.createAnimation(config)` instead, which
     * also gives it the integration's globals, listeners and diagnostics policy.
     *
     * @param config the animation — pure configuration, straight from a scene
     * file. Copied and frozen here; the host's object is not kept.
     * @param renderer the host's renderer, shared by every playback.
     * @param ticker optional override. When omitted the renderer's own ticker
     * drives every playback.
     */
    constructor(config: ParticleAnimationOptions, renderer: IRenderer<TParent>, ticker?: ITicker)
    /**
     * @param ticker an integration passes its shared one, so every playback of
     * every animation costs the host a single frame callback.
     * @param onDestroyed how an integration hears that a host destroyed this
     * animation, so it stops holding the compilation alive.
     * @param diagnostics the channel of this animation, with the integration's
     * policy (`PerseonOptions.diagnostics`).
     * @param perseonListeners the listeners of the integration (`perseon.on`),
     * which hear every animation of it.
     * @param globals the integration's globals, which this animation's table
     * reads while it lives.
     *
     * @internal For `PerseonIntegration.createAnimation`.
     */
    constructor(
        config: ParticleAnimationOptions,
        renderer: IRenderer<TParent>,
        ticker?: ITicker,
        onDestroyed?: (animation: PerseonAnimation<TParent>) => void,
        diagnostics?: Diagnostics,
        perseonListeners?: EventListeners,
        globals?: GlobalParameterRegistry,
    )
    constructor(
        config: ParticleAnimationOptions,
        renderer: IRenderer<TParent>,
        ticker?: ITicker,
        onDestroyed?: (animation: PerseonAnimation<TParent>) => void,
        diagnostics?: Diagnostics,
        perseonListeners?: EventListeners,
        globals?: GlobalParameterRegistry,
    ) {
        // The host keeps its object; the data keeps a frozen copy, validated
        // whole before anything is compiled. The emitters and their particles
        // are validated HERE, with the rest of the load-time work, and not on
        // the first `play()`: a config error belongs at the load screen rather
        // than in the middle of a fight, and the walk is paid once per animation
        // instead of once per playback the pool has to build.
        const data = createAnimationData(config, 'PerseonAnimation', diagnostics)

        if (!renderer) {
            throw new Error('PerseonAnimation - `renderer` is required')
        }

        this._renderer = renderer
        this._ticker = ticker
        this._onDestroyed = onDestroyed
        this._data = data
        this._globals = new GlobalParameterTable(data.options.globalParameters ?? [], data.sources.diagnostics)
        this._globalRegistry = globals ?? null
        this._globalRegistry?.attach(this._globals)
        this._events = {
            animation: this as PerseonAnimation,
            animationListeners: new EventListeners(),
            perseonListeners: perseonListeners ?? null,
        }
    }

    /**
     * The immutable half of this animation, shared by every playback of it.
     *
     * @internal Not part of the public surface: it exists so
     * the tests can check that instances share it and never write into it.
     */
    public get data(): AnimationData {
        return this._data
    }

    /** The animation as it was declared: a frozen copy of the config it was built from. */
    public get options(): ParticleAnimationOptions {
        return this._data.options
    }

    /** Playbacks currently parked in the pool. */
    public get idleCount(): number {
        return this._idle.length
    }

    /**
     * The playbacks in force of the instances that are not in the pool, in
     * the order the instances were built: the handles a host was given and
     * still owns. A new array at each read.
     */
    public get playbacks(): readonly PerseonPlayback[] {
        const playbacks: PerseonPlayback[] = []
        for (const instance of this._instances) if (instance.handle !== null) playbacks.push(instance.handle)
        return playbacks
    }

    /** Whether `destroy()` has run. Mirrors `PerseonPlayback.isDestroyed`. */
    public get isDestroyed(): boolean {
        return this._destroyed
    }

    /**
     * The default of one of its locals for the instances prepared after it:
     * `set(number | label)`, `get()` and `reset()`. Throws a
     * `PerseonConfigError` for an id that is not a local: a global is the
     * game's.
     */
    public param(id: string): LocalDefaultHandle {
        return LocalDefaultHandle.create(this, id)
    }

    /**
     * What this animation declares: globals, locals with
     * their `sampleScope`, events, emitters and layers, point forces and
     * regions. Copies of the data and of the template's defaults; nothing
     * of what an instance does.
     */
    public describe(): AnimationDescription {
        return describeAnimation(this._data, (id) => this._localDefaults?.get(id))
    }

    /**
     * The default of the local `id`, or `undefined`.
     *
     * @internal For `param(id)`.
     */
    public localDefaultOf(id: string): LocalDefault | undefined {
        return this._localDefaults?.get(id)
    }

    /**
     * Write the default of the local `id`, already validated, or erase it with
     * `undefined`. Only the instances prepared after it copy it.
     *
     * @internal For `param(id)`.
     */
    public setLocalDefault(id: string, entry: LocalDefault | undefined) {
        if (entry !== undefined) {
            ;(this._localDefaults ??= new Map()).set(id, entry)
            return
        }
        this._localDefaults?.delete(id)
        if (this._localDefaults?.size === 0) this._localDefaults = null
    }

    /**
     * Play this animation: `prepare(options).start(options.emit ?? true)`,
     * with `autoRelease` at `true` unless `options` says
     * otherwise: at its natural end the instance goes back to the pool.
     */
    public play(options: AnimationPlayOptions<TParent>): PerseonPlayback {
        const playback = this._prepare(options, options.autoRelease ?? true, 'play')
        try {
            playback.start(options.emit ?? true)
        } catch (error) {
            // The host never got this handle, so nothing else would give the instance back. Unless
            // the session already did (a listener that released it): then it is not this handle's.
            if (playback.alive) this._reclaim(playback.instance)
            throw error
        }
        return playback
    }

    /**
     * The first step of `play`: take an instance from the
     * pool (or build one), give it its seed, the template's defaults and
     * `params`, and put it where the host asked — without drawing anything or
     * starting the session. What the host customizes then is already there
     * when `start()` draws the session nodes and runs the warm-up. It returns
     * a new playback: the handle of this generation of the instance,
     * with `autoRelease` at `false` unless `options` says otherwise: the
     * playback is the game's, and at its natural end it is left stopped.
     *
     * A local in `params` that the animation does not declare, or a number
     * in it that is not finite, or a `transform` that is not finite, or a `timeScale` that is negative or not finite, throws a
     * `PerseonConfigError` before any instance is taken. A value of `params`
     * its local cannot take (a number for a `'label'` local, a label for a
     * number one, a label it does not declare) is told once and pins nothing.
     * A `seed` that is not one is told once and ignored (see `seed`).
     */
    public prepare(options: AnimationPlayOptions<TParent>): PerseonPlayback {
        return this._prepare(options, options.autoRelease ?? false, 'prepare')
    }

    /** @internal `prepare`, with the `autoRelease` that `play` or `prepare` defaults to, and which of them it is. */
    protected _prepare(
        options: AnimationPlayOptions<TParent>,
        autoRelease: boolean,
        what: 'play' | 'prepare',
    ): PerseonPlayback {
        if (this._destroyed) {
            throw new Error('PerseonAnimation - cannot play a destroyed animation')
        }
        // Before the pool is touched: a rejected value leaves everything as it was.
        const seed = playSeedOf(options.seed, `${what}({ seed })`, this._data.sources.diagnostics)
        const paramValues = options.params !== undefined ? this._validateParams(options.params) : undefined
        const transformX = finiteOffset(options.transform?.x ?? 0, 'transform.x')
        const transformY = finiteOffset(options.transform?.y ?? 0, 'transform.y')
        const timeScale = options.timeScale === undefined ? undefined : validTimeScale(options.timeScale)

        // Idle entries are not trusted blindly: an instance destroyed in the pool is skipped.
        let instance = this._idle.pop()
        // Nor one whose root the host destroyed while it was idle: it could not draw.
        while (instance && (instance.isDestroyed || instance.hostDestroyed)) {
            if (!instance.isDestroyed) this._dropHostDestroyed(instance)
            this._forget(instance)
            instance = this._idle.pop()
        }
        if (instance) {
            // The seed of this play, not of the last one: `options.seed` when it is one, or else the animation's.
            instance.reseed(seed)
        } else {
            instance = this._buildInstance(seed)
        }

        // A step that throws (a host `mount`) gives the instance back: it has no handle yet, so nothing else would.
        try {
            // Read through the shared shape: `parent` sits behind a conditional
            // type, so it is only reachable once `TParent` is known — which it is
            // not from inside a generic class.
            instance.mount((options as AnimationPlacementOptions & { parent?: TParent }).parent)
            instance.x = options.x ?? 0
            instance.y = options.y ?? 0
            instance.visible = true
            instance.transformX = transformX
            instance.transformY = transformY
            // Only when asked: a recycled instance already went back to 1 (`backToTemplate`).
            if (timeScale !== undefined) instance.timeScale = timeScale
            instance.autoRelease = autoRelease
            // The defaults before the session draws: a pinned local is not drawn.
            // Also without any, if the instance copied some in an earlier play.
            if (this._localDefaults !== null || instance.localDefaults !== null) {
                instance.copyLocalDefaults(this._localDefaults)
            }
            // On top of the defaults: one write per local, already validated. As `param(id).set(n)` with no
            // handle: an instance being prepared has no overlay, so there is no substituted strategy to drop.
            if (options.params !== undefined && paramValues !== undefined) {
                let index = 0
                for (const id in options.params) {
                    const value = paramValues[index++]
                    if (!Number.isNaN(value)) instance.pinLocal(id, value, true)
                }
            }
        } catch (error) {
            this._reclaim(instance)
            throw error
        }

        return new PerseonPlayback(instance)
    }

    /**
     * Listen to an event of every playback of this animation:
     * `listener` is handed one `PerseonEvent`, whose `target` says
     * which playback fired it, after the listeners of that playback and
     * before those of `Perseon`. They stay while the animation lives: the pool
     * does not drop them.
     *
     * Throws for a name the animation does not declare
     * (`options.events`), whatever the diagnostics policy.
     *
     * @returns an unsubscribe function, which takes out this registration and
     * no other: the same function registered twice is two registrations.
     */
    public on(eventName: string, listener: (event: PerseonEvent) => void): Unsubscribe {
        const names = this._data.options.events ?? []
        if (!names.includes(eventName)) throw unknownEventError('the animation', eventName, names)
        const listeners = this._events.animationListeners
        const registration = listeners.add(eventName, listener)
        return () => {
            listeners.delete(registration)
        }
    }

    /**
     * Destroy every playback and forget the compilation. The renderer is the
     * host's and is left alone.
     */
    public destroy() {
        if (this._destroyed) return
        this._destroyed = true
        // A copy: each destroy calls back into `_forget` and splices itself out.
        ;[...this._instances].forEach((instance) => instance.destroy())
        this._instances.length = 0
        this._idle.length = 0
        // Host closures: a destroyed animation must not keep what they captured alive.
        this._events.animationListeners.clear()
        this._globalRegistry?.detach(this._globals)
        this._globalRegistry = null
        this._onDestroyed?.(this)
    }

    /** @internal Its pool takes it back at its natural end with `autoRelease` or at `release()` (`_reclaim`): see the class doc. */
    protected _buildInstance(seed: number | undefined): PlaybackInstance {
        const instance = new PlaybackInstance(this._data.options, this._renderer, this._ticker, {
            data: this._data,
            globals: this._globals,
            seed,
            pool: this._pool,
            events: this._events,
        })
        this._instances.push(instance)
        return instance
    }

    /**
     * Throw a `PerseonConfigError` for an id of `params` that is not a local, or a value that is not finite.
     * @returns the value each one pins its local at, in their order; `NaN` for one its local cannot take
     * (`localValueOf` told it), which pins nothing.
     * @internal
     */
    protected _validateParams(params: Record<string, number | string>): number[] {
        const diagnostics = this._data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS
        const values: number[] = []
        for (const id in params) {
            const declaration = localDeclarationOf(id, this._data.options)
            const value = localValueOf(declaration, customValueBoundsOf(declaration), params[id], diagnostics)
            values.push(value === undefined ? Number.NaN : value)
        }
        return values
    }

    /**
     * Take back an instance that ran its course with `autoRelease`, or was
     * released. Its playback
     * is over from here: what it did to the instance goes, and the generation
     * goes up.
     * @internal
     */
    protected _reclaim(instance: PlaybackInstance) {
        if (this._destroyed || instance.isDestroyed || this._idle.includes(instance)) return
        if (instance.hostDestroyed) {
            this._dropHostDestroyed(instance)
            return
        }
        instance.unmount()
        // Empties the session without drawing: the next `play()` begins one.
        instance.halt()
        // After the halt: with no particle alive, the overlay going migrates none.
        instance.backToTemplate()
        instance.retire()
        // After the retire, which gave the handle that goes its own end: the next generation starts pending.
        instance.reopenFinished()
        this._idle.push(instance)
    }

    /**
     * Report a destroyed container and destroy its instance, which takes it
     * out of both lists. Under `'throw'` the report throws to the caller, and
     * the instance is destroyed all the same.
     * @internal
     */
    protected _dropHostDestroyed(instance: PlaybackInstance) {
        try {
            instance.reportHostDestroyed()
        } finally {
            instance.destroy()
        }
    }

    /** @internal Drop an instance that was destroyed, so neither list keeps it alive. */
    protected _forget(instance: PlaybackInstance) {
        const built = this._instances.indexOf(instance)
        if (built >= 0) this._instances.splice(built, 1)
        const idle = this._idle.indexOf(instance)
        if (idle >= 0) this._idle.splice(idle, 1)
    }
}
