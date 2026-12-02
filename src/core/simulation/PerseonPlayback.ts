import type { AnimationData } from './AnimationData'
import { EmitterView } from './EmitterView'
import type { LocalParameterHandle } from './LocalParameterHandle'
import type { ParameterHandle } from './ParameterHandle'
import { PlaybackInstance, playSeedOf, type PlaybackFinishedResult } from './PlaybackInstance'
import type { PerseonIntegration } from './PerseonIntegration'
import type { GlobalParameterRegistry } from './GlobalParameterRegistry'
import { TransformFacade, type EmissionTransform } from './TransformFacade'
import type { InstanceOverlay, UnitRef } from '../parameters/unitProgram'
import type { IRenderer, ITicker } from '../rendering'
import type { PlaybackOptionPath, PlaybackOptionType } from '../types/optionPaths'
import type {
    ParticleAnimationOptions,
    PerseonEvent,
    PointForceConfig,
    PointValue,
    RegionOptions,
    Unsubscribe,
    VectorValue,
} from '../types'

/**
 * What a host passes to a playback it builds without a pool: the `Perseon` whose globals it reads. Without it, every global holds
 * the `value` its config declares.
 */
export interface PlaybackHost {
    /**
     * A `Perseon` (or `PerseonIntegration`) of any parent type: the playback
     * reads only its globals, the values `setGlobalParameter` sets on it. Any
     * other object has none to read: the playback says so through the
     * diagnostics, and every global holds the `value` its config declares.
     */
    globals?: Pick<PerseonIntegration, 'setGlobalParameter' | 'getGlobalParameter'>
}

/**
 * The registry behind `PlaybackHost.globals`: an integration's, or nothing for
 * any other object. Read off the object as it always was, not by its class.
 */
const globalRegistryOf = (globals: PlaybackHost['globals']): GlobalParameterRegistry | undefined =>
    (globals as Partial<Pick<PerseonIntegration, 'globalRegistry'>> | undefined)?.globalRegistry

/** What a call on a playback that is over gets back for its `Unsubscribe`: there is nothing to take out. */
const NOTHING_TO_UNSUBSCRIBE = () => undefined

/** How a generation that went with no end of its own told ended: a host let it go. */
const RELEASED: PlaybackFinishedResult = Object.freeze({ reason: 'released' })

/**
 * What `on` throws for a name its level does not register: the name
 * asked for and the ones there are.
 */
export const unknownEventError = (level: string, eventName: string, names: readonly string[]): Error =>
    new Error(
        `Perseon - on('${eventName}'): ${level} has no event of that name. ` +
            (names.length > 0 ? `Its events: ${names.join(', ')}.` : 'It declares no event.'),
    )

/**
 * One playback of an animation, as the host holds it: the handle of one
 * generation of an instance the animation pools, with the surface a playback
 * has always had.
 *
 * `animation.play()` and `prepare()` hand out a new one each time. When its
 * instance goes back to the pool (the natural end with `autoRelease`, or
 * `release()`) or is destroyed, the
 * generation of the instance goes up and this handle is over: `alive` is
 * `false`, and whatever is asked of it — or of what it handed out: its
 * `param` and `option` handles, its emitter and layer views, its
 * `Unsubscribe`s — does nothing and says so by the animation's diagnostics
 * policy (`'warn'` once, `'throw'`, `'silent'`). So a late `stop()` cannot
 * stop whoever plays the instance next. What it reads of the session answers
 * for its own generation, which ended: not running, not paused, not
 * emitting, finished, no particles, and `finished` resolved with how it
 * ended. What it reads of its shape and config (`emitters`, `seed`, the
 * forces…) is silent and is the instance's as it is now.
 *
 * A host with no pool builds one directly, as it always could:
 *
 * ```ts
 * const playback = new PerseonPlayback(options, renderer)
 * ```
 *
 * That instance has no pool, so nothing takes it back: its generation is
 * fixed, it is `alive` until `destroy()`, and what it was set survives
 * `reset()`, `stop()` and the natural end, which leaves it stopped for
 * `start()` to play it again. Given `{ globals: perseon }`, it
 * reads the globals the game sets on that `Perseon`, live:
 *
 * ```ts
 * const playback = new PerseonPlayback(options, renderer, ticker, { globals: perseon })
 * ```
 *
 * The tick runs on the instance, never through the handle: the handle only
 * stands between the host and the instance.
 */
export class PerseonPlayback {
    /**
     * The instance this handle answers for.
     *
     * @internal Not part of the public surface.
     */
    public readonly instance: PlaybackInstance
    /**
     * The generation of the instance this handle was given.
     *
     * @internal Not part of the public surface.
     */
    public readonly generation: number

    /** @internal One view per emitter, built the first time they are asked for. */
    protected _emitters: readonly EmitterView[] | null = null
    /** @internal Its `transform`, built the first time it is asked for. */
    protected _transform: TransformFacade | null = null
    /** @internal How its generation ended, once it is over. */
    protected _endedWith: PlaybackFinishedResult | undefined = undefined
    /** @internal `finished` once it is over: its generation's end, built the first time it is asked for. */
    protected _endedPromise: Promise<PlaybackFinishedResult> | undefined = undefined

    /**
     * Build a playback of its own, with no pool: it is `alive` until it is destroyed, by `destroy()` or by `release()`.
     *
     * @param config the animation — pure configuration, straight from a scene
     * file. Holds no live object.
     * @param renderer the host's renderer, which the animation cannot carry
     * because it is host infrastructure rather than configuration.
     * @param ticker optional override. When omitted the renderer's own ticker
     * drives the playback, which is what a host wants unless it runs the
     * simulation from its own game loop.
     * @param host the `Perseon` whose globals it reads (`{ globals }`); without
     * it, every global holds the `value` its config declares.
     */
    constructor(config: ParticleAnimationOptions, renderer: IRenderer, ticker?: ITicker, host?: PlaybackHost)
    /**
     * The handle of the generation in force of an instance of the pool.
     *
     * @internal For `PerseonAnimation.prepare`.
     */
    constructor(instance: PlaybackInstance)
    constructor(
        config: ParticleAnimationOptions | PlaybackInstance,
        renderer?: IRenderer,
        ticker?: ITicker,
        host?: PlaybackHost,
    ) {
        const globalRegistry = globalRegistryOf(host?.globals)
        const instance =
            config instanceof PlaybackInstance
                ? config
                : new PlaybackInstance(
                      config,
                      renderer as IRenderer,
                      ticker,
                      globalRegistry === undefined ? undefined : { globalRegistry },
                  )
        this.instance = instance
        this.generation = instance.generation
        instance.handle = this
        // Told after the handle binds, through the instance's channel: the config is valid, the host's object is not.
        if (host?.globals !== undefined && globalRegistry === undefined) instance.reportUnreadableGlobals()
    }

    /**
     * `false` once its instance went back to the pool or was destroyed: from
     * then on whatever is asked of this playback does nothing.
     */
    public get alive(): boolean {
        return this.instance.generation === this.generation
    }

    /**
     * Whether this handle still answers for its instance; on one that is
     * over, `what` is reported by the diagnostics policy and the caller does
     * nothing. One integer compared: every call of the host goes through it.
     *
     * @internal For this handle and its views.
     */
    public checkAlive(what: string): boolean {
        const instance = this.instance
        if (instance.generation === this.generation) return true
        instance.reportStale(what)
        return false
    }

    /**
     * Tell this handle how its generation ended: `finished` answers with it
     * from now on.
     *
     * @internal For the instance (`PlaybackInstance.retire`).
     */
    public retireWith(result: PlaybackFinishedResult) {
        this._endedWith = result
    }

    /** The renderer this playback draws with: its `Perseon`'s, or the one passed to `new PerseonPlayback`. */
    public get renderer(): IRenderer {
        return this.instance.renderer
    }

    /**
     * The immutable half of the animation this playback reads.
     *
     * @internal Not part of the public surface: it exists so
     * the tests can check that instances share it and never write into it.
     */
    public get data(): AnimationData {
        return this.instance.data
    }

    /**
     * What the instance substitutes of its data (`PlaybackInstance.overlay`).
     *
     * @internal `option()` and `param()` build it.
     */
    public get overlay(): InstanceOverlay | null {
        return this.instance.overlay
    }
    /** @internal As the getter. */
    public set overlay(overlay: InstanceOverlay | null) {
        if (this.checkAlive('overlay')) this.instance.overlay = overlay
    }

    /**
     * The program in force for one unit of the instance.
     *
     * @internal For the tests of the overlay.
     */
    public programOf(unit: UnitRef): object {
        return this.instance.programOf(unit)
    }

    /**
     * The handle of one of this playback's nodes, by
     * its path from the playback: `'externalForces.gravity'`,
     * `'pointForces.toCounter.position'`, `'regions.water.area'`. Throws a
     * `PerseonConfigError` for a path a playback does not have. It answers for
     * this playback: once it is over, it changes nothing.
     */
    public option<P extends PlaybackOptionPath>(path: P): ParameterHandle<PlaybackOptionType<P>> {
        return this.instance.option(path, this.generation)
    }

    /**
     * The handle of one of the animation's locals in this playback:
     * `set(number | label)` pins its value, `set(config)`
     * substitutes its strategy, `reset()` goes back to the template's default
     * or to the data. Throws a `PerseonConfigError` for an id that is not a
     * local. It answers for this playback: once it is over, it changes nothing.
     */
    public param(id: string): LocalParameterHandle {
        return this.instance.param(id, this.generation)
    }

    // ── Emitters ────────────────────────────────────────────────────────────

    /**
     * Every emitter of the animation, in declaration order: views of this
     * playback, the same objects every time it is asked.
     */
    public get emitters(): readonly EmitterView[] {
        return (this._emitters ??= this.instance.emitters.map((emitter) => EmitterView.create(this, emitter)))
    }

    /** An emitter by its host-supplied id, or `undefined` when unknown. */
    public getEmitter(id: string): EmitterView | undefined {
        // The last one with the id, as the instance answers.
        const emitters = this.emitters
        for (let i = emitters.length - 1; i >= 0; i--) if (emitters[i].id === id) return emitters[i]
        return undefined
    }

    /** Live particles across every emitter; 0 once the playback is over. */
    public get numberOfParticles(): number {
        return this.alive ? this.instance.numberOfParticles : 0
    }

    /** Live particles spawned from the given particle-type id, across every emitter; 0 once it is over. */
    public getParticlesAliveById(particleId: string): number {
        return this.alive ? this.instance.getParticlesAliveById(particleId) : 0
    }

    // ── Clock ───────────────────────────────────────────────────────────────

    /**
     * The playback's declared seed: its `play({ seed })`, or else the
     * animation's `randomness.seed`. With one, every session of the playback
     * is the same, except for emitters in `'auto'` seed mode, which vary every
     * session anyway. `undefined` when neither was given: then each session
     * varies, on a seed of its own that this does not show.
     */
    public get seed(): number | undefined {
        return this.instance.seed
    }

    /** Total simulated time in seconds. */
    public get elapsedTotal(): number {
        return this.instance.elapsedTotal
    }

    /** Simulation rate of the whole animation, and the ceiling of every emitter's. */
    public get maxUpdateRate(): number {
        return this.instance.maxUpdateRate
    }
    /** Set the animation's simulation rate, in steps per second. A value that is not a positive whole number (or `Infinity`) is not applied and is reported by the diagnostics policy; use `Infinity` for no limit. Positive values are clipped to 1–1,000,000, so `Infinity` reads back as 1,000,000. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set maxUpdateRate(value: number) {
        if (this.checkAlive('maxUpdateRate')) this.instance.maxUpdateRate = value
    }

    /**
     * The factor of this playback's simulated step, 1 by
     * default: 0.2 is bullet time, 0 freezes it without pausing. It scales how
     * long each step is, not how many there are: the gates of `maxUpdateRate`
     * (the animation's and an emitter's own) count real time, and what they let
     * through is multiplied by it. The warm-up before the first frame is not
     * scaled. Throws a `PerseonConfigError` for a
     * negative or non-finite value, also in `play`/`prepare`.
     */
    public get timeScale(): number {
        return this.instance.timeScale
    }
    /** Set the factor of the simulated step: 1 is real time, 0 freezes the simulation without pausing it. Throws a `PerseonConfigError` for a negative or non-finite value. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set timeScale(value: number) {
        if (this.checkAlive('timeScale')) this.instance.timeScale = value
    }

    /** Warm-up tick budget of the animation: the default and the ceiling of every emitter's. */
    public get warmUpMaxTicks(): number {
        return this.instance.warmUpMaxTicks
    }
    /** Set the animation's warm-up tick budget. A value that is not a positive whole number is not applied and is reported by the diagnostics policy. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set warmUpMaxTicks(value: number) {
        if (this.checkAlive('warmUpMaxTicks')) this.instance.warmUpMaxTicks = value
    }

    /**
     * Whether its instance goes back to the pool at its natural end. `play()` brings it at `true`: fire and forget. `prepare()` at
     * `false`: the playback is the game's, and at its natural end it is left
     * stopped (`isRunning` false, `isFinished` true), still alive, and
     * `start()` plays it again as a new session; it goes back with
     * `release()`, or by setting this to `true`, which gives it back in the
     * act if it is already stopped at its end. A `stop()` is the host's and
     * never gives it back. One built with `new PerseonPlayback` has no pool:
     * it is `false`, and its natural end always leaves it stopped.
     */
    public get autoRelease(): boolean {
        return this.instance.autoRelease
    }
    /** Choose whether the instance goes back to the pool at its natural end. Setting `true` on a playback already stopped at its natural end gives it back immediately. A playback with no pool (built with `new PerseonPlayback`) has nowhere to go back to. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set autoRelease(value: boolean) {
        if (this.checkAlive('autoRelease')) this.instance.autoRelease = value
    }

    /** Whether its session is running; `false` once the playback is over. */
    public get isRunning(): boolean {
        return this.alive && this.instance.isRunning
    }
    /** Whether its session is paused; `false` once the playback is over. */
    public get isPaused(): boolean {
        return this.alive && this.instance.isPaused
    }

    // ── Placement in the host's scene ───────────────────────────────────────

    /**
     * Put this animation under a container of the host's own graph, or move it
     * to another one. Nothing is drawn until it is mounted somewhere.
     */
    public mount(parent: unknown) {
        if (this.checkAlive('mount()')) this.instance.mount(parent)
    }

    /** Detach without destroying. */
    public unmount() {
        if (this.checkAlive('unmount()')) this.instance.unmount()
    }

    /**
     * Declare the seed this playback runs on (`PlaybackInstance.reseed`): `seed`, or else the animation's.
     * A `seed` that is not one is told and ignored, as in `play({ seed })`.
     *
     * @internal What the pool does before handing an instance out again.
     */
    public reseed(seed: number | undefined) {
        if (!this.checkAlive('reseed()')) return
        this.instance.reseed(playSeedOf(seed, 'reseed()', this.instance.data.sources.diagnostics))
    }

    /** Position of the whole animation within its parent. */
    public get x(): number {
        return this.instance.x
    }
    /** Move the whole animation horizontally within its parent. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set x(value: number) {
        if (this.checkAlive('x')) this.instance.x = value
    }
    /** Vertical position of the whole animation within its parent, like `x`. */
    public get y(): number {
        return this.instance.y
    }
    /** Move the whole animation vertically within its parent. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set y(value: number) {
        if (this.checkAlive('y')) this.instance.y = value
    }

    /**
     * The playback's emission transform: added to where every
     * particle of the animation is born, without moving any node or any live
     * particle. `x`/`y` place the node; this moves only the origin of what is
     * born afterwards, which is what a trail writes every frame. The
     * same object every time it is asked.
     */
    public get transform(): EmissionTransform {
        return (this._transform ??= new TransformFacade(this, this.instance, 'transform'))
    }

    /** Hide or show the whole animation. Hiding does not pause the simulation. */
    public get visible(): boolean {
        return this.instance.visible
    }
    /** Hide or show the whole animation; hiding does not pause the simulation. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set visible(value: boolean) {
        if (this.checkAlive('visible')) this.instance.visible = value
    }

    /** Whether `destroy()` has run on its instance. */
    public get isDestroyed(): boolean {
        return this.instance.isDestroyed
    }

    /** Whether any emitter is currently emitting; `false` once the playback is over. */
    public get isEmitting(): boolean {
        return this.alive && this.instance.isEmitting
    }

    /**
     * Whether the animation has run its course: no emitter can emit again and
     * nothing spawned is still alive. `true`
     * once the playback is over: its generation ended.
     */
    public get isFinished(): boolean {
        return !this.alive || this.instance.isFinished
    }

    /**
     * Subscribe to the end of a play session of this playback, told with its
     * `reason`: `'completed'`, `'stopped'`, `'released'`, `'destroyed'` or
     * `'hostDestroyed'`. Only the ends of this playback's generation reach it.
     *
     * @returns an unsubscribe function, which takes out this registration and
     * no other — never the same function registered by a later owner of the
     * instance. Calling it once the playback is over is harmless.
     */
    public onFinished(listener: (result: PlaybackFinishedResult) => void): () => void {
        if (!this.checkAlive('onFinished()')) return NOTHING_TO_UNSUBSCRIBE
        return this.instance.onFinished(listener, this.generation)
    }

    /**
     * The end of this play session, as something a host can `await`. It
     * resolves and never rejects, with the `{ reason }` the `onFinished`
     * listeners are told. Once the playback is
     * over it stays resolved with how its generation ended, whoever plays the
     * instance afterwards.
     */
    public get finished(): Promise<PlaybackFinishedResult> {
        const instance = this.instance
        if (instance.generation === this.generation) return instance.finished
        return (this._endedPromise ??= Promise.resolve(this._endedWith ?? RELEASED))
    }

    // ── External forces ─────────────────────────────────────────────────────
    //
    // Shortcuts of `option('externalForces.…').set`, written
    // straight into the instance once the generation is checked.

    /** Gravitational acceleration applied to the particles whose layer declares a gravity factor. */
    public get gravity(): number {
        return this.instance.gravity
    }
    /** Set the gravitational acceleration; a shortcut of `option('externalForces.gravity').set`. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set gravity(value: number) {
        if (this.checkAlive('gravity')) this.instance.gravity = value
    }
    /** Movement damping that opposes the particles' velocity, for the layers that declare a damping factor. */
    public get damping(): number {
        return this.instance.damping
    }
    /** Set the movement damping; a shortcut of `option('externalForces.damping').set`. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set damping(value: number) {
        if (this.checkAlive('damping')) this.instance.damping = value
    }
    /** `damping` scaled to the constant the physics step integrates with; read-only. */
    public get dampingCoefficient(): number {
        return this.instance.dampingCoefficient
    }
    /** A copy: writing to it does not change the wind. */
    public get wind(): PointValue {
        return this.instance.wind
    }
    /** Set the wind from a point; a shortcut of `option('externalForces.wind').set`. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set wind(value: PointValue) {
        if (this.checkAlive('wind')) this.instance.wind = value
    }
    /** A copy, like `wind`. */
    public get windVector(): VectorValue {
        return this.instance.windVector
    }
    /** Set the wind from a vector (angle and magnitude); a shortcut of `option('externalForces.wind').set`. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set windVector(value: VectorValue) {
        if (this.checkAlive('windVector')) this.instance.windVector = value
    }
    /** Strength of the wind, the `magnitude` of `windVector`; read-only, set it through `windVector`. */
    public get windMagnitude(): number {
        return this.instance.windMagnitude
    }
    /** Direction of the wind in radians, the `angle` of `windVector`; read-only, set it through `windVector`. */
    public get windAngle(): number {
        return this.instance.windAngle
    }

    // ── Point forces ────────────────────────────────────────────────────────

    /** Register a point force, or put it over the one with its id: a shortcut of `set` on `pointForces.<id>`. */
    public addPointForce(config: PointForceConfig) {
        if (this.checkAlive('addPointForce()')) this.instance.addPointForce(config)
    }

    /** Patch a point force by id: the patch is merged with the force and the whole of it is `set`. */
    public updatePointForce(id: string, patch: Partial<Omit<PointForceConfig, 'id'>>) {
        if (this.checkAlive('updatePointForce()')) this.instance.updatePointForce(id, patch)
    }

    /** Remove a point force from this instance. No-op for unknown ids. */
    public removePointForce(id: string) {
        if (this.checkAlive('removePointForce()')) this.instance.removePointForce(id)
    }

    /** Snapshot of all registered point forces (enabled and disabled). */
    public getPointForces(): PointForceConfig[] {
        return this.instance.getPointForces()
    }

    /** A single point force config by id, or `undefined` when unknown. */
    public getPointForce(id: string): PointForceConfig | undefined {
        return this.instance.getPointForce(id)
    }

    // ── Regions ─────────────────────────────────────────────────────────────

    /** Register a region, or put it over the one with its id: a shortcut of `set` on `regions.<id>`. */
    public addRegion(region: RegionOptions) {
        if (this.checkAlive('addRegion()')) this.instance.addRegion(region)
    }

    /** Ids of every declared region. */
    public get regionIds(): Set<string> {
        return this.instance.regionIds
    }

    // ── Events ──────────────────────────────────────────────────────────────

    /**
     * Listen to an event of this playback: `listener` is
     * handed one `PerseonEvent`, synchronously, at the point of the loop where
     * the trigger happens, before the listeners of its animation and of
     * `Perseon`. The listeners of a playback stay through `stop()` and
     * `reset()` and go when its instance goes back to the pool.
     *
     * Throws for a name the playback does not register (`getEventNames()`),
     * whatever the diagnostics policy: a typo would otherwise listen forever
     * to nothing.
     *
     * @returns an unsubscribe function, which takes out this registration and
     * no other: the same function registered twice is two registrations. Once
     * the playback is over it does nothing and says so by the diagnostics
     * policy.
     */
    public on(eventName: string, listener: (event: PerseonEvent) => void): Unsubscribe {
        if (!this.checkAlive('on()')) return NOTHING_TO_UNSUBSCRIBE
        const instance = this.instance
        if (!instance.hasEvent(eventName)) throw unknownEventError('the playback', eventName, instance.getEventNames())
        const registration = instance.listen(eventName, listener)
        return () => {
            if (this.checkAlive('the Unsubscribe of on()')) instance.unlisten(registration)
        }
    }

    /** Whether `eventName` is registered and can therefore fire. */
    public hasEvent(eventName: string): boolean {
        return this.instance.hasEvent(eventName)
    }

    /** Register an event name. Idempotent; blank names are ignored. */
    public addEventName(eventName: string) {
        if (this.checkAlive('addEventName()')) this.instance.addEventName(eventName)
    }

    /**
     * Unregister an event name and drop its listeners.
     * @returns whether the name was registered.
     */
    public removeEventName(eventName: string): boolean {
        if (!this.checkAlive('removeEventName()')) return false
        return this.instance.removeEventName(eventName)
    }

    /** Registered event names. */
    public getEventNames(): string[] {
        return this.instance.getEventNames()
    }

    // ── Globals and `'playback'` locals ─────────────────────────────────────

    /**
     * The value of a global or a `'playback'` local.
     *
     * @internal The host reads a local with `param(id).current`.
     */
    public readParameter(name: string): number | string | undefined {
        return this.instance.readParameter(name)
    }

    // ── Playback ────────────────────────────────────────────────────────────

    /**
     * Advance the simulation by `deltaMS` of real time, through the same frame rate cap as the ticker does.
     * Unlike the ticker's frames, a delta given by hand is not limited to 0.1 s per call.
     *
     * @internal For hosts and tests that drive the instance by hand.
     */
    public update(deltaMS: number) {
        if (this.checkAlive('update()')) this.instance.update(deltaMS)
    }

    /**
     * Start a play session: every emitter is armed, the declared warm-up is
     * simulated, and the ticker is connected. The second step of `play`, after
     * `animation.prepare()`. On a paused playback it resumes
     * it where it was; on one already running it does nothing, and says so.
     * @param emit whether emitters open their emission immediately; `true` by
     * default, as in `play`. Pass a predicate to decide per emitter. It only
     * counts when the session begins from stopped: on a paused playback,
     * also one a `reset()` left clean, each emitter keeps its `spawn` as it
     * is, as a `reset()` while running does.
     */
    public start(emit: boolean | ((emitter: EmitterView) => boolean) = true) {
        if (!this.checkAlive('start()')) return
        if (typeof emit !== 'function') {
            this.instance.start(emit)
            return
        }
        const views = this.emitters
        this.instance.start((_, index) => emit(views[index]))
    }

    /** Pause a running session: the simulation stops where it is and `start()` resumes it. */
    public pause() {
        if (this.checkAlive('pause()')) this.instance.pause()
    }

    /**
     * Stop the animation, clear its session and tell its end as `'stopped'`.
     * The playback stays the host's: the pool does not take it back.
     */
    public stop() {
        if (this.checkAlive('stop()')) this.instance.stop()
    }

    /**
     * Start the session over without ending it: running it goes on, paused it
     * stays paused, stopped it is only cleared. Keeps what was set on the
     * playback.
     */
    public reset() {
        if (this.checkAlive('reset()')) this.instance.reset()
    }

    /**
     * Hand the instance back to its pool in the act, telling its end as
     * `'released'`; asked from its own tick, at the end of it. One built with `new PerseonPlayback` has
     * no pool to go back to and its host is its only owner: it is destroyed,
     * with a diagnostic.
     */
    public release() {
        if (this.checkAlive('release()')) this.instance.release()
    }

    /**
     * Destroy the instance. Once it is destroyed, destroying it again does
     * nothing, as it always did.
     */
    public destroy() {
        if (this.instance.isDestroyed) return
        if (this.checkAlive('destroy()')) this.instance.destroy()
    }
}
