import { createAnimationData, type AnimationData, type EmitterData } from './AnimationData'
import { DeferredOperations } from './deferredOperations'
import type { EmissionPath } from './EmissionPath'
import { Emitter } from './Emitter'
import { GlobalParameterTable, type GlobalParameterRegistry } from './GlobalParameterRegistry'
import { LocalParameterHandle, type LocalPin } from './LocalParameterHandle'
import { ParameterHandle, UNGUARDED } from './ParameterHandle'
import type { PerseonAnimation } from './PerseonAnimation'
import type { PerseonPlayback } from './PerseonPlayback'
import { applyInstanceNodes, pointForceIdsOf } from './instanceNodes'
import type { ParticleItem } from './ParticleItem'
import { FrameGate } from './FrameGate'
import { EventBus, EventListeners, type EventRegistration } from '../events/EventBus'
import { ReadonlyParticleSnapshot } from '../events/ReadonlyParticleSnapshot'
import type { EmitterEventTrigger, ParticleEventTrigger } from '../events'
import { ExternalForces, PointForceRegistry } from '../forces'
import { RegionRegistry } from '../regions'
import { ParameterStore } from '../parameters/ParameterStore'
import {
    buildInstancePrograms,
    dataProgramsOf,
    followsLinksOutsideData,
    programOf,
    type InstanceOverlay,
    type InstancePrograms,
    type OverlayHolder,
    type UnitRef,
} from '../parameters/unitProgram'
import { ParameterSampler } from '../parameters/ParameterSampler'
import { describeNotSeed, isSeed, sanitizeEmitterParameter } from '../parameters/parameterValidation'
import { EMITTER_OPTION_DOMAINS, WHOLE_NUMBER_FIELDS } from '../parameters/parametersDefinitions'
import { ParameterTypeChecker } from '../parameters/ParameterTypeChecker'
import { SeededRNG } from '../utils/SeededRNG'
import { createDiagnostics, type Diagnostics } from '../utils/diagnostics'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { WARM_UP_MIN_STEP_SECONDS, WARM_UP_TIME_TOLERANCE_SECONDS } from './warmUpStep'
import type { IRenderer, IRenderRootNode, IShape, ITicker } from '../rendering'
import type { PlaybackOptionPath, PlaybackOptionType } from '../types/optionPaths'
import type {
    CompiledPointForce,
    ParticleAnimationOptions,
    ParticleEnvironment,
    ParticleSnapshot,
    PerseonEvent,
    PointForceConfig,
    PointValue,
    RegionOptions,
    VectorValue,
} from '../types'

/**
 * Where an instance goes back when it ends: its animation's pool. An
 * instance a host built with `new PerseonPlayback` has none.
 */
export interface PlaybackPool {
    /** Take back an instance whose session ran its course (the natural end). */
    reclaim(instance: PlaybackInstance): void
    /** Let go of an instance that was destroyed, so the pool stops holding it. */
    forget(instance: PlaybackInstance): void
}

/**
 * Wiring a `PerseonAnimation` passes when it builds one of its playbacks.
 * Internal: a host constructing a `PerseonPlayback` directly omits it and the
 * playback builds its own data.
 */
export interface PlaybackSource {
    /** The animation's data, shared by every playback of it; without it, the playback builds its own. */
    data?: AnimationData
    /**
     * The effective values of the animation's globals, shared by every
     * playback of it. Without it, the playback holds a table
     * of its own.
     */
    globals?: GlobalParameterTable
    /**
     * Where a playback with no animation reads the game's globals from while
     * it lives: the registry of the
     * `Perseon` a host passed as `{ globals }`. Without one, every global holds
     * the `value` its config declares.
     */
    globalRegistry?: GlobalParameterRegistry
    /** The seed of this playback (`play({ seed })`); without it, the animation's `randomness.seed`, if any. */
    seed?: number
    /** The pool the instance goes back to; without one, it is the host's for good. */
    pool?: PlaybackPool
    /**
     * The levels above the playback's that hear its events:
     * its animation's and its `Perseon`'s. Without them, only the playback's.
     */
    events?: EventLevels
}

/** The animation of a playback and the listeners of the two levels above its own. */
export interface EventLevels {
    readonly animation: PerseonAnimation
    readonly animationListeners: EventListeners
    /** `null` for an animation built outside a `Perseon`. */
    readonly perseonListeners: EventListeners | null
}

/**
 * The most real time, in seconds, one frame of the ticker can hand the
 * simulation, unless one step of `maxUpdateRate` is longer.
 */
export const MAX_FRAME_SECONDS = 0.1

/**
 * `value`, or a `PerseonConfigError` when it is not a finite number of 0 or
 * more: a NaN would poison the clock and there is no running time backwards.
 * 0 is valid and freezes the simulation.
 */
export const validTimeScale = (value: number): number => {
    if (Number.isFinite(value) && value >= 0) return value
    throw new PerseonConfigError(
        `timeScale: Value must be a finite number of 0 or more (got ${String(value)})`,
        'timeScale',
    )
}

/**
 * The seed a game passed to `what` (`play({ seed })`, `prepare({ seed })`):
 * `value` when it is one (`isSeed`), and `undefined` both when it was not
 * passed (`undefined` or `null`) and when it is not a seed. One that is not is ignored, never
 * clamped, and told by the animation's diagnostics policy (`diagnostics`;
 * without one, the default), once per animation and place: the playback runs
 * as if no seed had been passed.
 */
export const playSeedOf = (value: unknown, what: string, diagnostics: Diagnostics | undefined): number | undefined => {
    // `null` is the other way a game says "no seed": silent, like `undefined`.
    if (value === undefined || value === null) return undefined
    if (isSeed(value)) return value
    const domain = EMITTER_OPTION_DOMAINS.seed
    ;(diagnostics ?? NO_ANIMATION_DIAGNOSTICS).warnOnce(
        `seed:ignored:${what}`,
        `${what}: the seed ${describeNotSeed(value)} was ignored, because a seed is a whole number from ` +
            `${domain.min} to ${domain.max}. The playback runs as if no seed had been passed: on the ` +
            "animation's randomness.seed, or on a new one every session when it declares none.",
        'seed',
    )
    return undefined
}

/**
 * `id`, or a `PerseonConfigError` when it has a dot: the id of a
 * point force or a region is one segment of an `option()` path, so
 * `'a.position'` would be read as the field `position` of the force `a`.
 */
const idWithoutDot = (what: string, path: string, id: string): string => {
    if (!id.includes('.')) return id
    throw new PerseonConfigError(
        `${what}('${id}'): The id of a region or a point force takes no dot: it is one segment of an option() path.`,
        path,
    )
}

/** The level of a playback with no animation or no `Perseon` above it: nobody is ever registered on it. */
const NO_LISTENERS = new EventListeners()

/**
 * One `onFinished` listener, with the generation of the handle that
 * registered it: the end of another generation is not its own, and its
 * `Unsubscribe` takes out this registration and no other.
 */
interface FinishedRegistration {
    readonly listener: (result: PlaybackFinishedResult) => void
    readonly generation: number
}

/**
 * What an instance keeps of its `set`s, built at the first:
 * an instance never customized, the common case, carries none of it.
 */
interface InstanceSets {
    /** What the instance substitutes of its data: one holder per node. */
    overlay: InstanceOverlay | null
    /**
     * The overlay its programs were last built with. A `set` with no change
     * of shape puts its holder in the overlay and rebuilds nothing
     * (`putHolder`), so the two part until the next rebuild, which builds
     * from this one what changed since.
     */
    compiled: InstanceOverlay | null
    /** The handles of the shortcuts (`gravity`, `wind`…), built the first time each is used. */
    shortcuts: Record<string, ParameterHandle<unknown>>
}

/** The `'particle'` pins of an animation that has no `'particle'` locals: never read. */
const NO_PARTICLE_PINS: readonly number[] = Object.freeze([])

/**
 * What an instance keeps of its locals besides their stores.
 * Built with the instance when its animation has `'particle'` locals, whose
 * pins every emitter's particle context reads; otherwise at its first pin, so
 * an instance that pins nothing carries none of it.
 */
interface InstanceLocals {
    /** How each pinned local is pinned, by id. */
    pins: Map<string, LocalPin>
    /**
     * The template's defaults this instance copied when it was prepared
     * (`PerseonAnimation.param`), resolved to the value each pins: what
     * `param(id).reset()` goes back to. `null` without any.
     */
    defaults: ReadonlyMap<string, number> | null
    /**
     * The value each `'particle'` local is pinned to, by its slot in the scope;
     * `NaN` while it is not pinned. Every emitter's particle context points at it.
     */
    particlePins: number[]
}

/** An animation's data always carries its channel; the type also covers data built outside one. */
const NO_ANIMATION_DIAGNOSTICS = createDiagnostics()

/** What each end hands to `finished` and the `onFinished` listeners: one frozen result per reason. */
const FINISHED: Readonly<Record<PlaybackFinishedReason, PlaybackFinishedResult>> = Object.freeze({
    completed: Object.freeze({ reason: 'completed' }),
    stopped: Object.freeze({ reason: 'stopped' }),
    released: Object.freeze({ reason: 'released' }),
    destroyed: Object.freeze({ reason: 'destroyed' }),
    hostDestroyed: Object.freeze({ reason: 'hostDestroyed' }),
})

/**
 * The `emit` a `reset()` begins the session again with: each emitter as the
 * `start()` or the host left it open or closed.
 */
const KEEP_OPENED = (emitter: Emitter) => emitter.opened

/** The `onFinished` listeners of an end nobody listened to. */
const NO_REGISTRATIONS: readonly FinishedRegistration[] = Object.freeze([])

const createInstanceLocals = (particleLocals: number): InstanceLocals => ({
    pins: new Map(),
    defaults: null,
    particlePins:
        particleLocals > 0 ? Array.from({ length: particleLocals }, () => Number.NaN) : (NO_PARTICLE_PINS as number[]),
})

/**
 * Why a play session ended: it ran its course (`'completed'`), or
 * a host called `stop()`, `release()` or `destroy()`, or destroyed the
 * container it draws under (`'hostDestroyed'`).
 */
export type PlaybackFinishedReason = 'completed' | 'stopped' | 'released' | 'destroyed' | 'hostDestroyed'

/** How a play session ended, handed to `finished` and to the `onFinished` listeners alike. */
export interface PlaybackFinishedResult {
    /** Why it ended: `'completed'` (it ran its course), `'stopped'`, `'released'` or `'destroyed'` (the host's call), or `'hostDestroyed'` (its container was destroyed). */
    readonly reason: PlaybackFinishedReason
}

/**
 * Renderer-agnostic particle engine — the animation. The implementation of a
 * playback: the host holds a `PerseonPlayback`, the handle of
 * one generation of it, and the pool recycles the instance under new handles.
 *
 * It owns the renderer, the ticker and the master clock, everything the animation
 * shares (regions, the event-name registry, point forces, external forces, the
 * `'playback'` locals and the globals), and one `Emitter` per entry of
 * `options.emitters`.
 * Each emitter owns its emission cycle, its pool, its live particles and its
 * Particle Layers, and reads the shared state back through this engine.
 *
 * Playback is animation-wide: `start` / `pause` / `stop` / `reset` drive
 * every emitter at once, off a single ticker subscription. Whether an individual
 * emitter is emitting is its own `spawn` flag.
 */
export class PlaybackInstance {
    public readonly renderer: IRenderer

    /**
     * This playback's own node, the parent of every emitter's. It is what the
     * host mounts, moves and hides — the animation as one block, exactly as it
     * would treat a sprite.
     */
    protected _rootNode: IRenderRootNode

    protected _emitters: Emitter[] = []

    protected _ticker: ITicker
    protected _clockConnected: boolean = false
    protected _tickerCallback: (deltaMS: number) => void

    /** The frame gate of the whole animation (`performance.maxUpdateRate`), counting real time. */
    protected _gate: FrameGate = new FrameGate()
    /** Total simulated time of the session in seconds: see `elapsedTotal`. */
    protected _elapsedTotal: number = 0
    /** Gravity / damping / wind, shared by every emitter. */
    protected _externalForces: ExternalForces = new ExternalForces()
    /** Point forces (attractors / repellers), keyed by id. */
    protected _pointForces: PointForceRegistry = new PointForceRegistry()
    /** Named containment areas, keyed by region id. */
    protected _regions: RegionRegistry = new RegionRegistry()
    /** The `'playback'` locals, drawn once per play session. */
    protected _playbackLocals: ParameterStore
    /**
     * The effective values of the globals: its animation's
     * table, or its own for a playback a host built.
     */
    protected _globals: GlobalParameterTable
    /** The registry its own table is attached to while it lives; `null` when it reads none. */
    protected _globalRegistry: GlobalParameterRegistry | null
    /** Its overlay and the shortcuts' handles; `null` until the first `set`. */
    protected _sets: InstanceSets | null = null
    /** Its pins and the defaults it copied; `null` until the first. */
    protected _locals: InstanceLocals | null = null
    /** Event name registry + the listeners of the playback level. Only a registered name can fire. */
    protected _events: EventBus = new EventBus()
    /** The animation of the playback, for its events; `undefined` for one a host built. */
    protected _animation: PerseonAnimation | undefined
    /** The listeners of its animation (`animation.on`), or an empty level. */
    protected _animationListeners: EventListeners
    /** The listeners of its `Perseon` (`perseon.on`), or an empty level. */
    protected _perseonListeners: EventListeners
    /** Whether a host added or removed an event name since the data declared them. */
    protected _eventNamesChanged: boolean = false
    /**
     * The playback's own generator: it draws the `'playback'` locals, and only
     * them. Every session reseeds it with `sessionSeed`.
     */
    protected readonly _rng: SeededRNG = new SeededRNG(0)
    /**
     * The generator of the births, shared by every emitter of the playback:
     * each birth reseeds it with the seed of its particle, and every operation
     * of a particle draws from it (its birth values, its hooks, the migration
     * of the live ones). What one particle draws never moves another's birth.
     */
    protected readonly _birthRng: SeededRNG = new SeededRNG(0)
    /** The declared seed (`play({ seed })` or the animation's), sanitized; `undefined` when there is none. */
    protected _declaredSeed: number | undefined
    /** The variation seed of the session in force: `hostVariationSeed`, or one drawn when it began. */
    protected _variationSeed: number = 0
    /**
     * The variation seed every session of this playback begins with, fixed by
     * a host that wants an undeclared playback to repeat (a preview that keeps
     * its take while it is edited); `undefined`, the default, draws a new one
     * for each session. The return to the pool takes it back to `undefined`.
     *
     * @internal For a host that drives the playback (the engine's own tools).
     */
    public hostVariationSeed: number | undefined = undefined

    /** Animation-wide warm-up tick budget; each emitter inherits or lowers it. */
    protected _warmUpMaxTicks: number = Infinity
    /** Whether an `update()` with an invalid delta was already reported. */
    protected _invalidDeltaReported: boolean = false

    protected _isRunning: boolean = false
    protected _isPaused: boolean = false
    /**
     * A `reset()` asked in a pause left the session clean: the `start()` that
     * resumes it begins it.
     */
    protected _sessionPending: boolean = false
    /** Latch so the finished listeners fire once per play session. */
    protected _finishedNotified: boolean = false
    /**
     * How many of this instance's ticks are running: an `update()`, or the
     * `beginSession` of a `start()`. While it is not
     * 0, a lifecycle operation or a `set` asked of the instance waits in
     * `_deferred` for the end of the tick.
     */
    protected _tickDepth: number = 0
    /** What was asked of it in its tick; built the first time. */
    protected _deferred: DeferredOperations | null = null
    /** The name of the last event dispatched: what a runaway of deferred operations names as its trigger. */
    protected _lastEvent: string | undefined
    protected _destroyed: boolean = false
    /** Its animation's data, or, when a host built it by hand, the data it built for itself. */
    protected _data: AnimationData
    /** Built at the first listener with room for it alone: a one-shot nobody listens to carries none. */
    protected _finishedListeners: FinishedRegistration[] | null = null
    /**
     * The `finished` promise, built on demand: a one-shot nobody awaits must not
     * pay for one. Kept after it settles so awaiting a session that has already
     * ended answers instead of hanging; `start()` drops it, because that is a new
     * session and a settled promise cannot report its end.
     */
    protected _finishedPromise: Promise<PlaybackFinishedResult> | undefined
    protected _resolveFinished: ((result: PlaybackFinishedResult) => void) | undefined
    /** How the current session ended, or `undefined` while it is still running. */
    protected _finishedResult: PlaybackFinishedResult | undefined

    /**
     * Which owner the instance has now: a handle answers
     * while its own generation is this one. It goes up when the instance
     * goes back to its pool or is destroyed, and never otherwise, so an
     * instance with no pool keeps generation 0 until `destroy()`.
     *
     * @internal For the handles (`PerseonPlayback`) and what they hand out.
     */
    public generation: number = 0
    /** The pool the instance goes back to at its natural end; `null` for one a host built. */
    public readonly pool: PlaybackPool | null
    /**
     * The handle of the generation in force, `null` while the instance waits
     * in its pool: what `animation.playbacks` lists and an event names.
     *
     * @internal Set by the handle that binds to it (`PerseonPlayback`).
     */
    public handle: PerseonPlayback | null = null

    /**
     * The playback's emission transform: what it adds to
     * where every particle of the animation is born, written through the
     * handle's `transform` and by `prepare({ transform })`. It moves no node.
     */
    public transformX: number = 0
    public transformY: number = 0
    /**
     * The path `traceTo` draws on the playback's transform; `null` until its first call.
     *
     * @internal For the playback's `transform` and its emitters' births.
     */
    public transformPath: EmissionPath | null = null

    /**
     * Whether a `traceTo` has drawn a path at any level in this session. Until
     * it has, a birth reads the transforms alone (`Emitter._spawnParticle`).
     *
     * @internal For the `transform` of every level and the emitters' births.
     */
    public tracing: boolean = false
    /**
     * The simulated time at which the step in course began; `elapsedTotal` is
     * where it ends. What the paths of `traceTo` time their calls with.
     *
     * @internal For the paths of `traceTo`.
     */
    public stepStartTime: number = 0
    /**
     * The oldest instant any emitter may still ask the playback's path of
     * `traceTo` for: the slowest of their `pathHorizon`.
     *
     * @internal For the paths of `traceTo`.
     */
    public pathHorizon: number = 0
    /**
     * The paths with calls that wait for the next step to be timed: the first
     * `_pendingCount` of them. Counted rather than emptied with `length = 0`,
     * which would give the array's room back and take it again every frame.
     */
    protected _pendingPaths: EmissionPath[] = []
    protected _pendingCount: number = 0

    /**
     * The factor of the simulated step: 1 by default, 0
     * freezes the simulation without pausing it. The gates of `maxUpdateRate`
     * (the animation's and an emitter's own) count real time, and what they let
     * through is multiplied by this: it changes how long each step is, never
     * how many steps there are, so a slowed-down animation steps as often as
     * one at full speed. The real time of a frame at 0 is dropped, not kept
     * for later. The warm-up runs at 1. The return to the pool takes it back
     * to 1.
     */
    protected _timeScale: number = 1
    public get timeScale(): number {
        return this._timeScale
    }
    public set timeScale(value: number) {
        this._timeScale = validTimeScale(value)
    }

    /**
     * Whether the instance goes back to its pool at its natural end:
     * `play()` writes `true` and `prepare()` `false`, and the
     * return to the pool takes it back to `false`. Without it, the natural end
     * leaves the instance stopped, the host's, and `start()` plays it again.
     * Set to `true` once it is stopped at its natural end, it goes back in the
     * act. One with no pool has nowhere to go back to: it only reads it.
     */
    protected _autoRelease: boolean = false
    public get autoRelease(): boolean {
        return this._autoRelease
    }
    public set autoRelease(value: boolean) {
        this._autoRelease = value
        if (value && this._parkedAtItsEnd) this._releaseParked()
    }

    /**
     * @param config the animation — pure configuration, straight from a scene
     * file. Holds no live object.
     * @param renderer the host's renderer, which the animation cannot carry
     * because it is host infrastructure rather than configuration.
     * @param ticker optional override. When omitted the renderer's own ticker
     * drives the playback, which is what a host wants unless it runs the
     * simulation from its own game loop.
     * @param source internal — what `PerseonAnimation` passes so its playbacks
     * share one data and one table of globals instead of each building its
     * own, and go back to its pool; for a playback a host built, the registry
     * it reads the globals from.
     */
    constructor(config: ParticleAnimationOptions, renderer: IRenderer, ticker?: ITicker, source?: PlaybackSource) {
        // A `PerseonAnimation` built its data once, and that walk covers every
        // particle parameter, so paying it again per playback would put a full
        // option-tree walk on the `play()` path. A host building one directly
        // gets its own data: the same copy and validation `createAnimation`
        // runs, the whole of it before anything is built.
        const data = source?.data ?? createAnimationData(config, 'PerseonPlayback')
        this.pool = source?.pool ?? null
        const options = data.options

        if (!renderer) {
            throw new Error('PerseonPlayback - `renderer` is required')
        }
        // Before the root node: a constructor that throws here leaves no node, emitter or group behind.
        const resolvedTicker = ticker ?? renderer.ticker
        if (!resolvedTicker) {
            throw new Error('PerseonPlayback - no ticker was passed and the renderer does not expose one')
        }
        this._ticker = resolvedTicker

        this._data = data
        this._animation = source?.events?.animation
        this._animationListeners = source?.events?.animationListeners ?? NO_LISTENERS
        this._perseonListeners = source?.events?.perseonListeners ?? NO_LISTENERS
        this.renderer = renderer
        this._rootNode = renderer.createRootNode()

        // Event registry first: registered before anything can fire, so a name
        // bound by an emitter or particle trigger is live from the first tick.
        options.events?.forEach((eventName) => this._events.add(eventName))

        // Named regions (single or array). A layer uses one via its `kill`
        // config; see `Emitter.isKilledByRegion`.
        if (options.regions !== undefined) {
            const regions = Array.isArray(options.regions) ? options.regions : [options.regions]
            regions.forEach((region) => this._regions.add(region))
        }

        // Point forces. Particles opt in via `externalForces.pointForceFactors[id]`.
        // Each force sanitizes and compiles itself on registration.
        ;(options.pointForces ?? []).forEach((pointForce) => this._pointForces.add(pointForce))

        this._externalForces.applyOptions(options.externalForces)
        this._gate.maxUpdateRate = options.performance?.maxUpdateRate ?? this._gate.maxUpdateRate
        this.writeWarmUpMaxTicks(options.performance?.warmUpMaxTicks ?? this._warmUpMaxTicks)

        this.reseed(source?.seed)

        // The `'playback'` locals live here, compiled with the animation; the
        // emitters and layers take the locals they read. The globals are the
        // animation's, or this playback's own; before the emitters, which
        // keep the array of their values.
        this._playbackLocals = data.locals.createStore('playback')
        this._globalRegistry = source?.globals === undefined ? (source?.globalRegistry ?? null) : null
        this._globals =
            source?.globals ?? new GlobalParameterTable(options.globalParameters ?? [], data.sources.diagnostics)
        // Before the emitters: their particle contexts point at the table of `'particle'` pins.
        const particleLocals = data.locals.size('particle')
        if (particleLocals > 0) this._locals = createInstanceLocals(particleLocals)

        data.emitters.forEach((emitterData) => this._createEmitter(emitterData))
        // Pushed one by one, the array kept room for 17: a copy keeps room for what it holds.
        this._emitters = this._emitters.slice()

        // Bound callback — keep a single reference for add/remove pairing. The ticker's delta is capped
        // here, where the host's frames come in, and not in `update()`: a tab back from the background
        // hands over seconds at once, and simulated in one step they would throw every particle across
        // the screen. The cap is never below one step of the rate, so a rate under 10 still steps.
        this._tickerCallback = (deltaMS: number) =>
            this._frame(deltaMS, Math.max(MAX_FRAME_SECONDS, this._gate.minInterval))

        // Nothing is drawn here: the session draws when it begins, so a new
        // playback and a recycled one consume the RNG the same way.
        this.reset()

        // Last: a constructor that throws leaves no table in the registry it was given.
        this._globalRegistry?.attach(this._globals)
    }

    /**
     * The immutable half of the animation this playback reads.
     *
     * @internal Not part of the public surface: it exists so
     * the tests can check that instances share it and never write into it.
     */
    public get data(): AnimationData {
        return this._data
    }

    // ── Overlay ─────────────────────────────────────────────────────────────

    /**
     * What this instance substitutes of its data: one holder per node, or
     * `null`. Assigning it rebuilds, in this instance only,
     * each unit a holder reaches, with the holders and the data's for the
     * rest; every other unit keeps the program it ran. A node no unit
     * compiles (gravity, a point force, a region, an emitter's `maxAlive`…)
     * is written into the playback or the emitter. `null` puts every unit
     * back on the data's and every such node back to the data's value. The
     * data is never written.
     *
     * A unit runs its new program from then on: a drawn local takes its new
     * strategy at its next draw (its scope's: session, cycle or birth), and a
     * particle already alive keeps what it was born with and runs the new tick
     * operations, migrated to the layout of its layer's new program when the
     * shape changes. Never in the middle of the tick.
     *
     * @internal `option()` and `param()` build it.
     */
    public get overlay(): InstanceOverlay | null {
        return this._sets?.overlay ?? null
    }
    public set overlay(overlay: InstanceOverlay | null) {
        if (overlay === null && this.overlay === null) return
        const previous = this.overlay
        // Everything is built before anything switches: a holder that throws leaves the instance as it was.
        // What the overlay did not change keeps its program (a `set` rebuilds only its unit).
        // A new reader drawn in the act, or a migration of the live particles, never in the middle of the tick.
        if (this._tickDepth > 0) {
            this.defer('overlay', () => {
                this.overlay = overlay
            })
            return
        }
        // The forces it brings are registered after the build (`applyInstanceNodes`), and a layer
        // rebuilt with a factor toward one of them needs its index now.
        if (overlay !== null) pointForceIdsOf(overlay.holders).forEach((id) => this._pointForces.reserve(id))
        const programs =
            overlay === null
                ? dataProgramsOf(this.data)
                : buildInstancePrograms(
                      this.data,
                      overlay,
                      { overlay: this._sets?.compiled ?? null, programs: this._programs },
                      // A factor toward a force the instance added applies too.
                      (id) => this._pointForces.indexOf(id),
                  )
        const sets = this._setsOf()
        sets.overlay = overlay
        sets.compiled = overlay
        this._playbackLocals.useLayout(programs.localParameters)
        this._emitters.forEach((emitter, index) => {
            emitter.usePrograms(programs.emitters[index])
            // Built with every holder: what a `set` put in place of a Fixed value is compiled now.
            emitter.clearFixedValues()
        })
        // The nodes no unit compiles: the playback's forces, regions and clock, and the emitters' fields.
        applyInstanceNodes(this, previous, overlay)
    }

    /**
     * Put `holder` in the overlay in the place of `replaced` and rebuild
     * nothing: a `set` with no change of shape of a node whose value the
     * caller writes itself. The next rebuild compiles it.
     *
     * @internal For the instance's handles (`ParameterHandle`).
     */
    public putHolder(replaced: OverlayHolder | undefined, holder: OverlayHolder) {
        const holders = (this.overlay?.holders ?? []).filter((other) => other !== replaced)
        holders.push(holder)
        this._setsOf().overlay = { holders }
    }

    /**
     * Whether the programs this instance runs were built with `holder`: then
     * it is theirs, and a `set` that changes its value replaces it instead of
     * writing into it.
     *
     * @internal For the instance's handles (`ParameterHandle`).
     */
    public isCompiledHolder(holder: OverlayHolder): boolean {
        return this._sets?.compiled?.holders.includes(holder) ?? false
    }

    /**
     * The program in force for one unit of this instance: its own when its
     * overlay rebuilt it, and otherwise the data's, the very same object.
     *
     * @internal For the tests of the overlay.
     */
    public programOf(unit: UnitRef): object {
        return programOf(this._programs, unit)
    }

    /** The programs this instance runs, unit by unit. */
    protected get _programs(): InstancePrograms {
        return {
            localParameters: this._playbackLocals.layout,
            emitters: this._emitters.map((emitter) => emitter.programs),
        }
    }

    /**
     * The handle of one of this instance's nodes, by its
     * path from the playback: `'externalForces.gravity'`,
     * `'pointForces.toCounter.position'`, `'regions.water.area'`. Throws a
     * `PerseonConfigError` for a path a playback does not have; an id it does
     * not declare is found when the handle is used, since the instance can add
     * point forces and regions after taking it.
     * @param generation the generation of the handle that asks for it, which
     * the node handle answers for; without it, the instance's
     * own, which answers in every generation.
     */
    public option<P extends PlaybackOptionPath>(
        path: P,
        generation: number = UNGUARDED,
    ): ParameterHandle<PlaybackOptionType<P>> {
        return ParameterHandle.create(this, { scope: 'playback' }, path, generation)
    }

    /**
     * The handle of one of the animation's locals in this
     * instance: `set(number | label)` pins its value,
     * `set(config)` substitutes its strategy, the last call wins, and
     * `reset()` goes back to the template's default or to the data. Throws a
     * `PerseonConfigError` for an id that is not a local: a global is the
     * game's.
     * @param generation as in `option`.
     */
    public param(id: string, generation: number = UNGUARDED): LocalParameterHandle {
        return LocalParameterHandle.create(this, id, generation)
    }

    /**
     * The overlay a handle leaves with `holders`: `null`, the data's programs,
     * when there are none and no particle alive follows a Linked the data
     * does not have; if one does, an empty one, whose rebuild keeps that
     * Linked while the particle lives.
     *
     * @internal For the instance's handles.
     */
    public overlayOf(holders: OverlayHolder[]): InstanceOverlay | null {
        if (holders.length > 0 || followsLinksOutsideData(this.data, this._programs)) return { holders }
        return null
    }

    // ── Pinned locals ───────────────────────────────────────────────────────

    /**
     * The pins of the `'particle'` locals, by slot in the scope (`NaN` while
     * not pinned): what every emitter's particle context reads.
     *
     * @internal
     */
    public get particlePins(): readonly number[] {
        return this._locals?.particlePins ?? NO_PARTICLE_PINS
    }

    /**
     * How the local `id` is pinned in this instance, or `undefined`.
     *
     * @internal For `param(id)`.
     */
    public localPinOf(id: string): LocalPin | undefined {
        return this._locals?.pins.get(id)
    }

    /**
     * The template's defaults this instance copied (`copyLocalDefaults`).
     *
     * @internal For `param(id)`.
     */
    public get localDefaults(): ReadonlyMap<string, number> | null {
        return this._locals?.defaults ?? null
    }

    /**
     * Pin the local `id` to `value`, already clipped to its domain, in every
     * store of its scope: the playback's, each emitter's or the particles'
     * table. No draw or evaluation overwrites it, and what
     * reads it sees it in the act. A `'particle'` one is the particle's own,
     * drawn at its birth: it reaches those born after it, and those alive
     * keep theirs, a Linked one following its source. `bySet`
     * tells a pin of the instance's `set` from a default it copied.
     * Allocates nothing after the first pin of `id`: it runs in the game loop.
     *
     * @internal For `param(id)`.
     */
    public pinLocal(id: string, value: number, bySet: boolean) {
        const at = this.data.locals.slotOf(id)
        if (at === undefined) return
        const locals = this._localsOf()
        if (at.scope === 'playback') this._playbackLocals.pin(at.slot, value)
        else if (at.scope === 'particle') locals.particlePins[at.slot] = value
        else for (let i = 0; i < this._emitters.length; i++) this._emitters[i].pinLocal(at.slot, value)
        const pin = locals.pins.get(id)
        if (pin === undefined) locals.pins.set(id, { value, bySet })
        else {
            pin.value = value
            pin.bySet = bySet
        }
    }

    /**
     * Hand the local `id` back to its strategy in every store of its scope: a
     * Fixed one takes its value in the act, the others at their next draw or
     * evaluation. A `'particle'` one is drawn at each birth: the
     * particles born while it was pinned keep the value pinned until they
     * die, a Linked one too.
     *
     * @internal For `param(id)`.
     */
    public unpinLocal(id: string) {
        const locals = this._locals
        if (locals === null || !locals.pins.delete(id)) return
        const at = this.data.locals.slotOf(id)
        if (at === undefined) return
        if (at.scope === 'playback') this._playbackLocals.unpin(at.slot)
        else if (at.scope === 'particle') locals.particlePins[at.slot] = Number.NaN
        else for (const emitter of this._emitters) emitter.unpinLocal(at.slot)
    }

    /**
     * Copy the template's defaults:
     * each pins its local, as the value this instance starts from and
     * `param(id).reset()` goes back to. A default this instance copied before
     * and `defaults` no longer has stops pinning its local. Called when the
     * instance is prepared, before its session draws.
     *
     * @internal For `PerseonAnimation.play`.
     * @param defaults the template's, by id; `null` without any.
     */
    public copyLocalDefaults(defaults: ReadonlyMap<string, { readonly value: number }> | null) {
        const previous = this.localDefaults
        if (previous !== null) {
            for (const id of previous.keys()) {
                if (!defaults?.has(id) && this.localPinOf(id)?.bySet === false) this.unpinLocal(id)
            }
        }
        if (defaults === null) {
            if (this._locals !== null) this._locals.defaults = null
            return
        }
        const copied = new Map<string, number>()
        defaults.forEach(({ value }, id) => {
            copied.set(id, value)
            this.pinLocal(id, value, false)
        })
        this._localsOf().defaults = copied
    }

    /** The handle of a shortcut, built the first time and kept: a game writes one every frame. */
    protected _shortcut(path: PlaybackOptionPath): ParameterHandle<unknown> {
        // A record, not a Map: a Linked source reads a getter of a shortcut in the tick.
        const handles = this._setsOf().shortcuts
        return (handles[path] ??= this.option(path) as ParameterHandle<unknown>)
    }

    /** What this instance keeps of its `set`s; built the first time. */
    protected _setsOf(): InstanceSets {
        return (this._sets ??= { overlay: null, compiled: null, shortcuts: {} })
    }

    /** What this instance keeps of its locals; built the first time when it has no `'particle'` locals. */
    protected _localsOf(): InstanceLocals {
        return (this._locals ??= createInstanceLocals(0))
    }

    // ── Emitters ────────────────────────────────────────────────────────────

    /** Every emitter of the animation, in declaration order. */
    public get emitters(): readonly Emitter[] {
        return this._emitters
    }

    /** An emitter by its host-supplied id, or `undefined` when unknown. */
    public getEmitter(id: string): Emitter | undefined {
        // A few emitters: a scan, not a map per playback. The last one with the id, as a map would keep.
        const emitters = this._emitters
        for (let i = emitters.length - 1; i >= 0; i--) if (emitters[i].id === id) return emitters[i]
        return undefined
    }

    /** Live particles across every emitter. */
    public get numberOfParticles(): number {
        let total = 0
        for (const emitter of this._emitters) total += emitter.numberOfParticles
        return total
    }

    /** Live particles spawned from the given particle-type id, across every emitter. */
    public getParticlesAliveById(particleId: string): number {
        let total = 0
        for (const emitter of this._emitters) total += emitter.getParticlesAliveById(particleId)
        return total
    }

    // ── Clock ───────────────────────────────────────────────────────────────

    /**
     * The seed declared for this playback: its `play({ seed })`, or else the
     * animation's `randomness.seed`; `undefined` when neither was given. With
     * one, every session is the same: the playback's own sampling repeats and
     * every emitter that inherits derives the same seed from it (emitters in
     * `'auto'` seed mode still vary every session). Without one,
     * each session runs on a variation seed of its own, which this does not show.
     */
    public get seed(): number | undefined {
        return this._declaredSeed
    }

    /**
     * The seed the session in force runs on: the declared one, or else the
     * session's variation seed. What an inheriting emitter derives its own from.
     *
     * @internal For its emitters, when they begin a session.
     */
    public get sessionSeed(): number {
        return this._declaredSeed ?? this._variationSeed
    }

    /**
     * The variation seed of the session in force: what an emitter in `'auto'`
     * mode derives its own from, declared seed or not.
     *
     * @internal For its emitters, when they begin a session.
     */
    public get variationSeed(): number {
        return this._variationSeed
    }

    /**
     * The generator of the births, shared by the playback's emitters (`_birthRng`).
     *
     * @internal For its emitters, which hand it to their particles.
     */
    public get birthRng(): SeededRNG {
        return this._birthRng
    }

    /**
     * Total simulated time in seconds. The shared clock that time-driven
     * modulators (`timeSource: 'timeElapsed'`) sample against, so every emitter
     * of the animation reads the same phase.
     */
    public get elapsedTotal(): number {
        return this._elapsedTotal
    }

    /**
     * Simulation rate of the whole animation. It is also the ceiling for every
     * emitter: the engine gates a frame before any emitter sees it, so an
     * emitter can only ever run at this rate or slower. A shortcut of `set`
     * on `performance.maxUpdateRate`: it stays in the instance's overlay,
     * which the return to the pool takes away. A value that is not a positive
     * whole number is told through the diagnostics and not applied
     * (`refusesPerformance`); `Infinity` is no limit. The value is sanitized as
     * the clock does it.
     */
    public set maxUpdateRate(value: number) {
        if (this.refusesPerformance('maxUpdateRate', value)) return
        this._shortcut('performance.maxUpdateRate').set(sanitizeEmitterParameter('maxUpdateRate', value))
    }
    public get maxUpdateRate(): number {
        return this._gate.maxUpdateRate
    }

    /**
     * The shortest step of the animation in seconds, `1 / maxUpdateRate` as its gate holds it.
     *
     * @internal For its emitters, which compare their own interval with it.
     */
    public get minUpdateInterval(): number {
        return this._gate.minInterval
    }

    /**
     * Write the simulation rate, with no `set` in between.
     *
     * @internal For the instance's nodes (`instanceNodes`).
     */
    public writeMaxUpdateRate(value: number) {
        this._gate.maxUpdateRate = value
        // Emitters inherit or clamp against this, so their gates follow it.
        this._emitters.forEach((emitter) => emitter.refreshInheritedPerformance())
    }

    /**
     * Warm-up tick budget of the animation: the default for every emitter and the
     * most any single one may spend. A shortcut of `set` on
     * `performance.warmUpMaxTicks`, like `maxUpdateRate`.
     */
    public set warmUpMaxTicks(value: number) {
        if (this.refusesPerformance('warmUpMaxTicks', value)) return
        this._shortcut('performance.warmUpMaxTicks').set(sanitizeEmitterParameter('warmUpMaxTicks', value))
    }
    public get warmUpMaxTicks(): number {
        return this._warmUpMaxTicks
    }

    /**
     * Write the warm-up tick budget, with no `set` in between.
     *
     * @internal For the instance's nodes (`instanceNodes`).
     */
    public writeWarmUpMaxTicks(value: number) {
        if (value > 0) {
            this._warmUpMaxTicks = sanitizeEmitterParameter('warmUpMaxTicks', value)
        }
    }

    public get isRunning(): boolean {
        return this._isRunning
    }
    public get isPaused(): boolean {
        return this._isPaused
    }
    // ── Placement in the host's scene ───────────────────────────────────────

    /**
     * Put this animation under a container of the host's own graph, or move it
     * to another one. Nothing is drawn until it is mounted somewhere.
     *
     * The parameter's type is the host's (a `Container` for the Pixi adapters),
     * so it is typed through the renderer that created the root.
     */
    public mount(parent: unknown) {
        this._rootNode.mount(parent)
    }

    /** Detach without destroying — how a pool parks a playback between uses. */
    public unmount() {
        this._rootNode.unmount()
    }

    /**
     * Declare the seed of this playback: `seed`, or else the animation's
     * `randomness.seed`, or none. The constructor declares it, and a pool before
     * handing the playback out again, so a recycled playback and a new one run
     * the same. What the game passes is checked before (`playSeedOf`), so a
     * `seed` that is not one does not get here. Beyond that, the seed is only
     * clamped to the domain of the `seed` option,
     * silently and with no warning; `NaN` is not repaired, so it reaches
     * `SeededRNG`'s `>>> 0`, seeds 0, and `seed` reports `NaN`. It draws
     * nothing; the next session begins from it.
     */
    public reseed(seed: number | undefined) {
        const declared = seed ?? this._data.options.randomness?.seed
        this._declaredSeed = declared === undefined ? undefined : sanitizeEmitterParameter('seed', declared)
    }

    /** Position of the whole animation within its parent. */
    public get x(): number {
        return this._rootNode.x
    }
    public set x(value: number) {
        this._rootNode.x = value
    }
    public get y(): number {
        return this._rootNode.y
    }
    public set y(value: number) {
        this._rootNode.y = value
    }

    /** Hide or show the whole animation. Hiding does not pause the simulation. */
    public get visible(): boolean {
        return this._rootNode.visible
    }
    public set visible(value: boolean) {
        this._rootNode.visible = value
    }

    /**
     * Whether `destroy()` has run. A `PerseonAnimation` checks it before handing
     * a pooled playback back out — a host may destroy one it was given.
     */
    public get isDestroyed(): boolean {
        return this._destroyed
    }

    /** Whether any emitter is currently emitting. */
    public get isEmitting(): boolean {
        return this._emitters.some((emitter) => emitter.spawn)
    }

    /**
     * Whether the animation has run its course: **no emitter can emit again and
     * nothing spawned is still alive**. Both halves are needed — "nothing is
     * alive" alone is true before the first spawn, during a `startDelay`, in the
     * gap between repeats, and whenever one emitter has ended while another has
     * not started.
     *
     * An animation with any endless emitter (a rate cycle with no `duration`)
     * never finishes, by construction. That is the thruster, and it is right:
     * such a playback ends only when its host stops it.
     */
    public get isFinished(): boolean {
        // Short-circuits on the first emitter that can still emit, which is the
        // whole lifetime of an endless animation — so the common case is one
        // boolean read, and the count only runs once emission is truly over.
        return this._emitters.every((emitter) => emitter.isExhausted) && this.numberOfParticles === 0
    }

    /**
     * Subscribe to the end of a play session. Fires once, with the `reason` it
     * ended: the animation ran its course (`'completed'`), or a
     * host called `stop()`, `release()` or `destroy()`, or destroyed its
     * container. An animation with an endless emitter never completes, so a
     * listener that waits for `'completed'` alone would wait forever. A
     * `reset()` is not an end: it tells nothing.
     *
     * Multi-listener on purpose: a single assignable slot would let one host
     * listener silently overwrite another. The pool does not listen: the
     * instance hands itself back at its natural end (`pool.reclaim`).
     *
     * Not an entry in the event catalog (`EMITTER_EVENT_TRIGGERS`): that catalog
     * is for names a user authors and binds in the editor, while this is the
     * engine's own lifecycle.
     *
     * @param generation the generation of the handle that registers it: only
     * an end of that generation reaches the listener.
     * @returns an unsubscribe function, which takes out this registration and
     * no other: not the same function registered again by a later owner.
     */
    public onFinished(
        listener: (result: PlaybackFinishedResult) => void,
        generation: number = this.generation,
    ): () => void {
        const registration: FinishedRegistration = { listener, generation }
        if (this._finishedListeners === null) this._finishedListeners = [registration]
        else this._finishedListeners.push(registration)
        return () => {
            const index = this._finishedListeners?.indexOf(registration) ?? -1
            if (index >= 0) this._finishedListeners?.splice(index, 1)
        }
    }

    /**
     * The end of this play session, as something a host can `await`:
     *
     * ```ts
     * await explosion.play({ parent: world, x, y }).finished
     * ```
     *
     * It **resolves and never rejects** — an unhandled rejection is the last
     * thing a fire-and-forget `play()` should be able to produce — with the
     * same `{ reason }` the `onFinished` listeners are told. An animation with
     * an endless emitter never completes, so a host awaiting one is waiting for
     * its own `stop()` or `release()`. A `reset()` does not answer it: the
     * session starts over and it keeps waiting for the real end.
     *
     * It answers for the session that is running, or the one that just ended.
     * The next `start()` — including the one a pool does when it replays this
     * instance — begins a new session with a new promise. A handle that is
     * over keeps answering for its own generation (`PerseonPlayback.finished`).
     */
    public get finished(): Promise<PlaybackFinishedResult> {
        if (!this._finishedPromise) {
            this._finishedPromise = new Promise<PlaybackFinishedResult>((resolve) => {
                this._resolveFinished = resolve
            })
            // Asked for after the end it describes: answer with that end rather
            // than wait for one that has been and gone.
            if (this._finishedResult) this._settleFinished(this._finishedResult)
        }
        return this._finishedPromise
    }

    /**
     * End the session with `reason` and tell it to `finished` and to the
     * `onFinished` listeners, once per session. At a natural end
     * with `autoRelease` the pool takes the instance back first, as it always
     * did: a listener that plays the animation again is handed this same
     * instance, and the handle the listener was given is over by then. Without
     * it, or with no pool, the instance is left
     * stopped first, so a listener can `start()` it again. A
     * natural end over a root the host destroyed is `'hostDestroyed'`, and
     * the instance is destroyed instead of taken back.
     */
    protected _notifyFinished(reason: 'completed' | 'stopped') {
        if (this._finishedNotified) return
        const hostGone = reason === 'completed' && !this._destroyed && this._rootNode.hostDestroyed
        if (hostGone) {
            this._endHostDestroyed()
            return
        }
        const current = this._endSession(reason)
        if (reason === 'completed' && !this._destroyed) {
            if (this._autoRelease && this.pool !== null) this.pool.reclaim(this)
            else this._park()
        }
        this._tellFinished(current, reason)
    }

    /**
     * Leave the instance stopped at its natural end, as it is: off the
     * ticker, not running, nothing cleared (it is already empty, and
     * `isFinished` keeps saying so). `start()` begins a new session.
     */
    protected _park() {
        this._stopUpdate()
        this._isRunning = false
        this._isPaused = false
    }

    /** Whether the instance is stopped at its natural end, still its host's, with a pool to go back to. */
    protected get _parkedAtItsEnd(): boolean {
        return (
            !this._isRunning &&
            this._finishedResult === FINISHED.completed &&
            this.pool !== null &&
            this.handle !== null &&
            !this._destroyed
        )
    }

    /** Hand back an instance parked at its end; asked from its own tick, at the end of it. */
    protected _releaseParked() {
        if (this._tickDepth > 0) {
            this.defer('autoRelease', () => {
                if (this._autoRelease && this._parkedAtItsEnd) this._releaseParked()
            })
            return
        }
        this.pool?.reclaim(this)
    }

    /**
     * Latch the end of the session and settle `finished` with `reason`.
     * @returns the `onFinished` listeners to tell, taken before the instance
     * goes back to its pool or is destroyed, which drops them; `undefined`
     * when this session was already told. Only the listeners of the
     * generation that ended are told; those of a handle that was already over
     * are dropped.
     */
    protected _endSession(reason: PlaybackFinishedReason): readonly FinishedRegistration[] | undefined {
        if (this._finishedNotified) return undefined
        this._finishedNotified = true
        this._settleFinished(FINISHED[reason])
        const registrations = this._finishedListeners
        if (registrations === null) return NO_REGISTRATIONS
        const generation = this.generation
        const current = registrations.filter((registration) => registration.generation === generation)
        // Another array than the one fired: a listener that unsubscribes itself must not shift it under the loop.
        this._finishedListeners = current.length > 0 ? current.slice() : null
        return current
    }

    /** Call the listeners `_endSession` took, if it took any, with `reason`. */
    protected _tellFinished(current: readonly FinishedRegistration[] | undefined, reason: PlaybackFinishedReason) {
        if (current === undefined) return
        const result = FINISHED[reason]
        for (let i = 0; i < current.length; i++) current[i].listener(result)
    }

    /**
     * Take away what the generation in force did to the instance: its
     * overlay, which gives every unit and
     * node back to the data; the locals its `set`s and `params` pinned; the
     * listeners of its bus and of its end, and the event names a host added
     * or removed; and its placement, `x`/`y` at 0 and visible, and that of
     * each emitter, with its layers in declaration order; and the emission
     * transforms of all three levels, at 0, 0, `timeScale`, at 1, and
     * `autoRelease`, at `false`. The template's defaults stay: `prepare`
     * copies them again.
     * The session is emptied first (`reset`), which also closes the `spawn`
     * of every emitter. Rebuilds nothing when there is no overlay and
     * allocates nothing to empty what it empties.
     *
     * @internal For the pool (`PerseonAnimation`).
     */
    public backToTemplate() {
        this.overlay = null
        const locals = this._locals
        if (locals !== null) {
            // A pin of a default is the template's: `prepare` copies it again, so only the `set`s go.
            for (const [id, pin] of locals.pins) if (pin.bySet) this.unpinLocal(id)
        }
        this._events.clearListeners()
        if (this._eventNamesChanged) {
            this._events.restoreNames(this.data.options.events)
            this._eventNamesChanged = false
        }
        this._finishedListeners = null
        const root = this._rootNode
        root.x = 0
        root.y = 0
        root.visible = true
        this.transformX = 0
        this.transformY = 0
        this._timeScale = 1
        this._autoRelease = false
        this.hostVariationSeed = undefined
        this._lastEvent = undefined
        this._invalidDeltaReported = false
        for (let i = 0; i < this._emitters.length; i++) this._emitters[i].backToTemplate()
    }

    /**
     * End the generation in force: its handle, and all it handed out, stop
     * answering for the instance. Called when the instance
     * goes back to its pool and when it is destroyed.
     *
     * @internal For the pool (`PerseonAnimation`).
     */
    public retire() {
        const handle = this.handle
        this.generation += 1
        this.handle = null
        handle?.retireWith(this._finishedResult ?? FINISHED.released)
    }

    /**
     * Forget how the generation that just retired ended, so the next one starts with its end pending
     * rather than inheriting it. After `retire()`, which hands that end to the handle that goes.
     *
     * @internal For the pool (`PerseonAnimation`).
     */
    public reopenFinished() {
        this._reopenFinished()
    }

    /**
     * Whether the instance is in its tick (an `update()`, or the
     * `beginSession` of a `start()`): what is asked of it now waits for the
     * end of the tick (`defer`). One integer compared: a game writes a
     * shortcut every frame.
     *
     * @internal For the instance's handles and views.
     */
    public get inTick(): boolean {
        return this._tickDepth > 0
    }

    /**
     * Queue `run` for the end of the tick the instance is in, in order. If the
     * generation in force is over
     * by its turn, `what` is reported as stale and it does nothing.
     *
     * @internal For the instance's handles and views, behind `inTick`.
     */
    public defer(what: string, run: () => void) {
        ;(this._deferred ??= new DeferredOperations()).defer(what, this.generation, run)
    }

    /**
     * Report that the operations asked from the instance's own tick kept
     * asking for more, and the rest was dropped (`MAX_DEFERRAL_ROUNDS`).
     *
     * @internal For its queue (`DeferredOperations`).
     */
    public reportDeferralRunaway(rounds: number, loop: string) {
        const diagnostics = this.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS
        const emitters = this._emitters.map((emitter) => emitter.id).filter((id) => id !== undefined)
        const which =
            emitters.length > 0
                ? `the animation with emitters ${emitters.map((id) => `'${id}'`).join(', ')}`
                : 'an animation'
        const event = this._lastEvent === undefined ? '' : ` Its last event was '${this._lastEvent}'.`
        diagnostics.warnOnce(
            'deferral:runaway',
            `the operations asked from a playback's own tick (${loop}), on ${which}, asked for more ${rounds} ` +
                `times in a row: the rest was dropped.${event} Something it does on an event brings the same event ` +
                'back (a listener of its warm-up that restarts it). React once, with a flag, or do not restart ' +
                'from an event that the restart itself causes.',
        )
    }

    /**
     * Whether something asked of the instance in its tick is waiting for its
     * end: a `set` asked behind it is validated when it is applied.
     *
     * @internal For the instance's handles.
     */
    public get hasDeferred(): boolean {
        return this._deferred !== null && this._deferred.pending
    }

    /**
     * The end of a tick, also of one a listener threw
     * in: what was asked in it is applied, and then, after an `update()`, the
     * natural end of the session is told, also when an operation threw. A
     * tick that threw throws its own error, the first; otherwise the first
     * error of the operations is thrown.
     */
    protected _endTick(completed: boolean, update: boolean) {
        try {
            try {
                const deferred = this._deferred
                if (deferred !== null && deferred.pending && this._tickDepth === 0) deferred.apply(this)
            } finally {
                // One the operations ended (`stop`, `release`, `destroy`) has no natural end to tell.
                if (update && this._isRunning && !this._finishedNotified && this.isFinished) {
                    this._notifyFinished('completed')
                }
            }
        } catch (error) {
            if (completed) throw error
        }
    }

    /**
     * Report `what` asked of a handle that is over, by the animation's
     * diagnostics policy: told once under `'warn'`, an `Error` under
     * `'throw'`.
     *
     * @internal For the handles and what they hand out.
     */
    public reportStale(what: string) {
        const diagnostics = this.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS
        diagnostics.warnOnce(
            `stale:${what}`,
            `${what} on a playback that is over: its instance went back to the pool or was destroyed, and it ` +
                "may already be another play()'s. Nothing was done. A playback is yours until it ends: check `alive`.",
        )
    }

    /**
     * Report a `PlaybackHost.globals` that is not an integration, so the
     * instance reads no global from it.
     *
     * @internal For the handle (`new PerseonPlayback`).
     */
    public reportUnreadableGlobals() {
        const diagnostics = this.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS
        diagnostics.warnOnce(
            'globals:unreadable',
            'new PerseonPlayback(…, { globals }): globals is not a Perseon or a PerseonIntegration, so the playback ' +
                'reads no global from it and each global holds the value its config declares.',
        )
    }

    /**
     * Report a `release()` of an instance with no pool, which is destroyed
     * instead.
     *
     * @internal For the handle (`PerseonPlayback.release`).
     */
    public reportNoPool() {
        const diagnostics = this.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS
        diagnostics.warnOnce(
            'release:no-pool',
            'release() on a playback built with new PerseonPlayback: it has no pool to go back to, so it was ' +
                'destroyed. Its host is its only owner: destroy() it.',
        )
    }

    /** Whether the host destroyed the root this instance draws under. */
    public get hostDestroyed(): boolean {
        return this._rootNode.hostDestroyed
    }

    /**
     * Report that the host destroyed the root, by the diagnostics policy.
     *
     * @internal For the pool and the instance's own tick.
     */
    public reportHostDestroyed() {
        const diagnostics = this.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS
        diagnostics.warnOnce(
            'host-destroyed',
            "the container of a playback was destroyed by its host: the playback ended as 'hostDestroyed' and its instance was destroyed, not pooled. Stop or release a playback before destroying its parent.",
        )
    }

    /**
     * End the session as `'hostDestroyed'` and destroy the instance: the report
     * first, then the end, the destroy and the listeners. Under `'throw'` the
     * report throws once to the caller, and the rest still happens: otherwise
     * the instance would stay on the ticker and throw again on every frame.
     */
    protected _endHostDestroyed() {
        try {
            this.reportHostDestroyed()
        } finally {
            const current = this._endSession('hostDestroyed')
            this.destroy()
            this._tellFinished(current, 'hostDestroyed')
        }
    }

    /** Record how the session ended and hand it to whoever is awaiting. */
    protected _settleFinished(result: PlaybackFinishedResult) {
        this._finishedResult = result
        this._resolveFinished?.(result)
        this._resolveFinished = undefined
    }

    // ── External forces ─────────────────────────────────────────────────────
    //
    // The setters are shortcuts of `option('externalForces.…').set`: they
    // validate, clip with a warning and stay in the instance's
    // overlay.

    public set windVector(value: VectorValue) {
        this._shortcut('externalForces.wind').set(value)
    }
    /** The wind as a point: the overlay holds it as the format does, `{angle, magnitude}`. */
    public set wind(value: PointValue) {
        const point = { x: value.x, y: value.y }
        const vector = ParameterSampler.vectorFromPoint(point)
        const handle = this._shortcut('externalForces.wind')
        handle.set(vector)
        // In the tick the set waits for its end (validated now), and the point with it, right after.
        if (this._tickDepth > 0) {
            this.defer('wind', () => this._keepWindPoint(handle, vector, point))
            return
        }
        this._keepWindPoint(handle, vector, point)
    }
    /** The point itself when nothing was clipped: through the vector it comes back off by the last bit. */
    protected _keepWindPoint(handle: ParameterHandle<unknown>, vector: VectorValue, point: PointValue) {
        const held = handle.heldConfig as VectorValue | undefined
        if (held?.angle === vector.angle && held.magnitude === vector.magnitude) this._externalForces.wind = point
    }
    public set gravity(value: number) {
        this._shortcut('externalForces.gravity').set(value)
    }
    public set damping(value: number) {
        this._shortcut('externalForces.damping').set(value)
    }

    public get gravity(): number {
        return this._externalForces.gravity
    }
    public get damping(): number {
        return this._externalForces.damping
    }
    public get dampingCoefficient(): number {
        return this._externalForces.dampingCoefficient
    }
    /** A copy: writing to it does not change the wind. */
    public get wind(): PointValue {
        const { x, y } = this._externalForces.wind
        return { x, y }
    }
    /** A copy, like `wind`. */
    public get windVector(): VectorValue {
        const { angle, magnitude } = this._externalForces.windVector
        return { angle, magnitude }
    }
    /**
     * The uniform forces themselves, which the instance writes when its
     * overlay changes, with no `set` in between.
     *
     * @internal For the instance's nodes (`instanceNodes`).
     */
    public get externalForces(): ExternalForces {
        return this._externalForces
    }
    /**
     * The uniform forces every emitter's particle context points at
     * (`ctx.env`): the same object for the playback's whole life, so a change
     * of gravity, damping or wind reaches the particles on the next tick.
     */
    public get environment(): ParticleEnvironment {
        return this._externalForces
    }
    public get windMagnitude(): number {
        return this._externalForces.windMagnitude
    }
    public get windAngle(): number {
        return this._externalForces.windAngle
    }

    // ── Point forces ────────────────────────────────────────────────────────

    /**
     * Hot-path accessor used by the compiled per-particle updaters. Returns the
     * compiled force for `id`, or `undefined` when it is missing or disabled — in
     * which case the particle simply skips it (no recompilation needed).
     */
    public getCompiledPointForce(id: string): CompiledPointForce | undefined {
        return this._pointForces.getCompiled(id)
    }

    /**
     * Every point force's compilation, by the index the compiler gave its id
     * (`undefined` while disabled or removed). The array every emitter's
     * particle context points at: it is never replaced, only rewritten.
     */
    public get compiledPointForces(): readonly (CompiledPointForce | undefined)[] {
        return this._pointForces.compiled
    }

    /**
     * Register a point force, or put it over the one with its id: a shortcut
     * of `set` on `pointForces.<id>`, validated and clipped as
     * one. It lives in the instance's overlay: `overlay = null` takes it away
     * again, or gives back the data's. An id with a dot throws a
     * `PerseonConfigError`.
     */
    public addPointForce(config: PointForceConfig) {
        this.option(`pointForces.${idWithoutDot('addPointForce', 'pointForces', config.id)}`).add(config)
    }

    /**
     * Patch a point force by id: the patch is merged with the force and the
     * whole of it is `set`. No-op for unknown ids.
     */
    public updatePointForce(id: string, patch: Partial<Omit<PointForceConfig, 'id'>>) {
        const current = this.getPointForce(id)
        if (current === undefined) return
        this.option(`pointForces.${id}`).set({ ...current, ...patch })
    }

    /**
     * Remove a point force from this instance until `overlay = null` gives the
     * data's back. No-op for unknown ids.
     */
    public removePointForce(id: string) {
        if (this.getPointForce(id) === undefined) return
        this.option(`pointForces.${id}`).remove()
    }

    /**
     * Register `config` over the point force with its id, or as a new one,
     * with no `set` in between.
     *
     * @internal For the instance's nodes (`instanceNodes`).
     */
    public registerPointForce(config: PointForceConfig) {
        this._pointForces.add(config)
    }

    /**
     * Take a point force out and clear its factor from every live particle,
     * so no stale sensitivity lingers in any pool.
     *
     * @internal For the instance's nodes (`instanceNodes`).
     */
    public unregisterPointForce(id: string) {
        if (!this._pointForces.remove(id)) return
        this._emitters.forEach((emitter) => emitter.forgetPointForce(id))
    }

    /** Snapshot of all registered point forces (enabled and disabled). */
    public getPointForces(): PointForceConfig[] {
        return this._pointForces.listConfigs()
    }

    /** A single point force config by id, or `undefined` when unknown. */
    public getPointForce(id: string): PointForceConfig | undefined {
        return this._pointForces.getConfig(id)
    }

    // ── Regions ─────────────────────────────────────────────────────────────

    /**
     * Register a region, or put it over the one with its id: a shortcut of
     * `set` on `regions.<id>`, validated and clipped as one.
     * It lives in the instance's overlay: `overlay = null` takes it away again.
     * An id with a dot throws a `PerseonConfigError`.
     */
    public addRegion(region: RegionOptions) {
        this.option(`regions.${idWithoutDot('addRegion', 'regions', region.id)}`).add(region)
    }

    /**
     * What a region was registered with, or `undefined` when unknown. Not a
     * copy: read it, never write it.
     *
     * @internal For the instance's handles (`ParameterHandle`).
     */
    public getRegion(regionId: string): RegionOptions | undefined {
        return this._regions.getOptions(regionId)
    }

    /**
     * Register `region` over the one with its id, or as a new one, and point
     * the particles alive in the old one at the new: a region's area is read
     * in the tick. Never in the middle of the tick.
     *
     * @internal For the instance's nodes (`instanceNodes`).
     */
    public replaceRegion(region: RegionOptions) {
        const previous = this._regions.getShape(region.id)
        this._regions.add(region)
        const shape = this._regions.getShape(region.id)
        if (previous === null || shape === null) return
        for (const emitter of this._emitters) emitter.retargetRegion(previous, shape)
    }

    /**
     * Take a region out. The particles alive in it keep its shape until they
     * die: only the overlay takes a region out, and the layers that name it
     * go back with it.
     *
     * @internal For the instance's nodes (`instanceNodes`).
     */
    public unregisterRegion(regionId: string) {
        this._regions.remove(regionId)
    }

    /**
     * Ids of every declared region — what a layer's `kill.regionId` may
     * name. Read when a layer is added to a live emitter, which is validated
     * against the same set a scene file is.
     */
    public get regionIds(): Set<string> {
        return this._regions.ids()
    }

    /** A region's shape, read at spawn so each particle carries a direct reference. */
    public getRegionShape(regionId: string): IShape | null {
        return this._regions.getShape(regionId)
    }

    // ── Events ──────────────────────────────────────────────────────────────

    /** Whether `eventName` is registered on this engine and can therefore fire. */
    public hasEvent(eventName: string): boolean {
        return this._events.has(eventName)
    }

    /**
     * Register an event name. Idempotent; blank names are ignored, since a name
     * is an identity and every blank one would be the same identity.
     */
    public addEventName(eventName: string) {
        this._events.add(eventName)
        this._eventNamesChanged = true
    }

    /**
     * Unregister an event name and drop its listeners. Bindings referencing it
     * stay compiled but go inert — no recompilation needed.
     * @returns whether the name was registered.
     */
    public removeEventName(eventName: string): boolean {
        this._eventNamesChanged = true
        return this._events.remove(eventName)
    }

    /** Registered event names. */
    public getEventNames(): string[] {
        return this._events.names()
    }

    /**
     * Register `listener` on `eventName` at the playback level (`pb.on`):
     * kept through `stop()` and `reset()`, dropped when the instance goes
     * back to its pool. The handle checks the name.
     *
     * @internal For the handle (`PerseonPlayback.on`).
     */
    public listen(eventName: string, listener: (event: PerseonEvent) => void): EventRegistration {
        return this._events.listeners.add(eventName, listener)
    }

    /**
     * Take out one registration of the playback level, and no other.
     *
     * @internal For the `Unsubscribe` of `PerseonPlayback.on`.
     */
    public unlisten(registration: EventRegistration) {
        this._events.listeners.delete(registration)
    }

    /**
     * Whether an event named `eventName` reaches anybody: the name is
     * registered and some level has a listener for it. Read
     * before anything of the event is built.
     */
    protected _isHeard(eventName: string): boolean {
        return (
            this._events.has(eventName) &&
            (this._events.listeners.hears(eventName) ||
                this._animationListeners.hears(eventName) ||
                this._perseonListeners.hears(eventName))
        )
    }

    /** Whether no level has any listener: then an event reads three integers and builds nothing. */
    protected get _isUnheard(): boolean {
        return (
            this._events.listeners.size === 0 &&
            this._animationListeners.size === 0 &&
            this._perseonListeners.size === 0
        )
    }

    /** Hand `event` to the levels in order, synchronously: the playback, its animation, its `Perseon`. */
    protected _dispatch(event: PerseonEvent) {
        const name = event.name
        this._lastEvent = name
        this._events.listeners.dispatch(name, event)
        this._animationListeners.dispatch(name, event)
        this._perseonListeners.dispatch(name, event)
    }

    /** Fire every event name bound to an emitter trigger. Called by the emitter. */
    public emitEmitterEvents(emitter: Emitter, eventNames: string[], trigger: EmitterEventTrigger) {
        // An instance waiting in its pool has no playback to name: it fires nothing.
        const target = this.handle
        if (eventNames.length === 0 || target === null || this._isUnheard) return
        for (let i = 0; i < eventNames.length; i++) {
            const name = eventNames[i]
            if (!this._isHeard(name)) continue
            // What the host is handed is the playback in force and plain data.
            this._dispatch({
                name,
                trigger,
                target,
                animation: this._animation,
                emitter: emitter.eventRef,
                layer: undefined,
                regionId: undefined,
                particle: undefined,
            })
        }
    }

    /**
     * Fire every event name bound to a particle trigger. Called by the emitter.
     * The copy of the particle is built only if some level listens, and once
     * for all the names of the trigger.
     */
    public emitParticleEvents(
        emitter: Emitter,
        eventNames: readonly string[],
        trigger: ParticleEventTrigger,
        particle: ParticleItem,
        regionId?: string,
    ) {
        const target = this.handle
        if (eventNames.length === 0 || target === null || this._isUnheard) return
        let snapshot: ParticleSnapshot | undefined
        for (let i = 0; i < eventNames.length; i++) {
            const name = eventNames[i]
            if (!this._isHeard(name)) continue
            snapshot ??= new ReadonlyParticleSnapshot(particle, this._rootNode.x, this._rootNode.y)
            this._dispatch({
                name,
                trigger,
                target,
                animation: this._animation,
                emitter: emitter.eventRef,
                layer: emitter.eventLayerRef(particle['layer']),
                regionId,
                particle: snapshot,
            })
        }
    }

    // ── Globals and `'playback'` locals ─────────────────────────────────────

    /**
     * The value of a `'playback'` local, or the effective value of a global
     * (a label's index). Always up-to-date
     * regardless of value mode:
     *   - Fixed → the registered scalar.
     *   - Range / Random list → the most recent sample.
     *   - Linked → the value computed during the most recent tick.
     *   - Pinned → the value pinned (`param(id).set`).
     *
     * @internal What a Linked source the compilation could not place reads
     * (`LinkedSourceScope`). The host reads a local with `param(id).current`.
     */
    public readParameter(name: string): number | string | undefined {
        if (this._playbackLocals.has(name)) return this._playbackLocals.get(name)
        const slot = this.data.locals.globalSlotOf(name)
        return slot === undefined ? undefined : this._globals.values[slot]
    }

    /** The `'playback'` locals by slot: what the compiled reads index. */
    public get playbackLocalValues(): readonly number[] {
        return this._playbackLocals.values
    }

    /** The effective values of the globals by slot (`globals[k]`): what the compiled reads index. */
    public get globalValues(): readonly number[] {
        return this._globals.values
    }

    // ── Playback ────────────────────────────────────────────────────────────

    /**
     * Main update entry point. Callable with a delta-ms number directly so the
     * engine is decoupled from any ticker library — the ITicker adapter just
     * forwards the per-frame delta.
     *
     * The delta is real time: it is turned into seconds once, here, and fed to
     * the animation's gate. When the gate opens, what it lets through is
     * multiplied by `timeScale` and simulated as one step (`_tick`). Called by
     * hand, the delta is not capped; the ticker's is (`MAX_FRAME_SECONDS`).
     */
    public update(deltaMS: number) {
        this._frame(deltaMS, Infinity)
    }

    /**
     * One frame of the host: `update()` with the real time of the frame capped
     * at `maxSec`.
     */
    protected _frame(deltaMS: number, maxSec: number) {
        // One boolean read per tick and instance.
        if (this._rootNode.hostDestroyed) {
            this._endHostDestroyed()
            return
        }
        // A delta that is not a finite, non-negative number (a `Ticker` handed over instead of its
        // `deltaMS`) would turn the clock into NaN for good, or leave it owing time: nothing advances.
        // The `!(x > 0)` form also catches NaN and a non-number, with one comparison on the normal path.
        if (!(deltaMS > 0) || deltaMS === Infinity) {
            if (deltaMS !== 0) this._reportInvalidDelta(deltaMS)
            return
        }
        const frameSec = deltaMS / 1000
        const realSec = this._gate.advance(frameSec > maxSec ? maxSec : frameSec)
        if (realSec === 0) return
        const stepSec = realSec * this._timeScale
        // At a `timeScale` of 0 the gate has emptied and nothing steps: a frozen
        // animation does not owe the time it spent frozen.
        if (stepSec === 0) return

        this._tickDepth += 1
        let completed = false
        try {
            this._tick(realSec, stepSec, false)
            completed = true
        } finally {
            this._tickDepth -= 1
            this._endTick(completed, true)
        }
    }

    /**
     * Start a play session: every emitter is armed, the declared warm-up is
     * simulated, and the ticker is connected. The second step of `play`, after
     * `animation.prepare()`: what was customized in between is already there
     * when the session draws.
     *
     * On a paused playback it resumes it where it was, with no new session; on
     * one that is already running it does nothing, and says so through the
     * diagnostics.
     * @param emit whether emitters open their emission immediately; `true` by
     * default, as in `play`. Pass a predicate to decide per emitter — the
     * decision has to be made here, before the warm-up runs, or a warm-up would
     * simulate the wrong emission state. It is given each emitter and its
     * declaration index. A `reset()` begins the session again with each emitter
     * open or closed as it is then.
     */
    public start(emit: boolean | ((emitter: Emitter, index: number) => boolean) = true) {
        if (this._tickDepth > 0) {
            this.defer('start()', () => this.start(emit))
            return
        }
        if (this._isRunning) {
            if (this._isPaused) this._resume()
            else this._reportAlreadyRunning()
            return
        }

        // A SETTLED promise cannot report a second end, so a replayed playback
        // needs a new one — otherwise a host awaiting it would be handed the end
        // of the showing before this one. An unsettled promise is someone
        // waiting for the session that is about to begin, which is this one, so
        // it is kept rather than dropped and left hanging.
        this._reopenFinished()
        this._runSession(emit)
    }

    public pause() {
        if (this._tickDepth > 0) {
            this.defer('pause()', () => this.pause())
            return
        }
        if (!this._isRunning || this._isPaused) return
        this._isPaused = true
        this._stopUpdate()
    }

    /**
     * Stop the session: it stops updating, is left stopped, its
     * session is cleared and the end is told as `'stopped'`. From a pause too.
     * The instance stays the host's: the pool does not take it back.
     */
    public stop() {
        if (this._tickDepth > 0) {
            this.defer('stop()', () => this.stop())
            return
        }
        if (!this._isRunning) return
        this.halt()
        // Last: a listener that starts the playback again begins a session of its own.
        this._notifyFinished('stopped')
    }

    /**
     * Start the session over without ending it: no end is told, and `finished`
     * keeps waiting for the real one. Running, the session begins again — back
     * to the seed, drawn, with each emitter open or closed as its `start()` or
     * the host left it (`Emitter.opened`) — and goes on running; paused, it is
     * left clean and stays paused, and the `start()` that resumes it begins it;
     * stopped, it is only cleared.
     */
    public reset() {
        if (this._tickDepth > 0) {
            this.defer('reset()', () => this.reset())
            return
        }
        if (!this._isRunning) {
            this._clearAll()
            return
        }
        if (this._isPaused) {
            this._clearAll()
            this._sessionPending = true
            return
        }
        // Defensive: a session that ended by itself is left stopped (`_park`), so this one is not told yet.
        this._reopenFinished()
        // The session begins over: those alive that kept an empty overlay go first, and with them the overlay.
        if (this._sets?.overlay?.holders.length === 0) this._clearAll()
        this._runSession(KEEP_OPENED)
    }

    /**
     * Hand the instance back to its pool, telling its end as `'released'`;
     * asked from its own tick, at the end of it. One
     * with no pool is destroyed instead, with a diagnostic.
     */
    public release() {
        if (this._tickDepth > 0) {
            this.defer('release()', () => this.release())
            return
        }
        const current = this._endSession('released')
        if (this.pool !== null) {
            // Told also when the pool's report of a destroyed container throws: the instance is gone by then.
            try {
                this.pool.reclaim(this)
            } finally {
                this._tellFinished(current, 'released')
            }
            return
        }
        this.reportNoPool()
        this.destroy()
        this._tellFinished(current, 'released')
    }

    /**
     * Stop updating and empty the session, with no end told: what `stop()`
     * does before telling it, and what the pool does to an instance it takes
     * back. Draws nothing.
     *
     * @internal For the pool (`PerseonAnimation`).
     */
    public halt() {
        this._stopUpdate()
        this._isRunning = false
        this._isPaused = false
        this._clearAll()
    }

    public destroy() {
        if (this._tickDepth > 0) {
            this.defer('destroy()', () => this.destroy())
            return
        }
        this._destroyed = true
        // Whoever is waiting for this session is told, or destroying a playback
        // would hang them for good. Only when the session had no end of its own:
        // destroying a one-shot that already ran out must not rewrite that end.
        // The listeners are taken now and called once it is all gone.
        const current = this._endSession('destroyed')
        this.halt()
        this._emitters.forEach((emitter) => emitter.destroy())
        this._emitters.length = 0
        this._playbackLocals.clear()
        this._globalRegistry?.detach(this._globals)
        this._globalRegistry = null
        this._pointForces.clear()
        this._regions.clear()
        // Listeners are host closures: without this a destroyed engine keeps
        // them (and whatever they capture) alive, and hosts that rebuild engines
        // on config changes accumulate one bus per dead engine.
        this._events.destroy()
        // Same reason as the bus above: these are host closures, and a destroyed
        // playback holding them keeps whatever they captured alive.
        this._finishedListeners = null
        // Takes every emitter node and group with it.
        this._rootNode.destroy()
        // Its handle is over, and its pool lets it go.
        this.retire()
        this.pool?.forget(this)
        this._tellFinished(current, 'destroyed')
    }

    /**
     * Report a `maxUpdateRate` or `warmUpMaxTicks` that is not a positive
     * number, by the diagnostics policy: it is not applied, the
     * previous one stays. "No limit" is `Infinity`.
     *
     * @internal For the shortcuts of the playback and of its emitters.
     */
    public reportPerformanceRefused(name: 'maxUpdateRate' | 'warmUpMaxTicks', value: number) {
        const diagnostics = this.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS
        diagnostics.warnOnce(
            `performance:${name}`,
            `${name} = ${value} is not a positive number: it was not applied. For no limit use Infinity.`,
            `performance.${name}`,
        )
    }

    /**
     * Whether a `maxUpdateRate` or `warmUpMaxTicks` given to a shortcut is
     * refused, and then reported by the diagnostics policy and not applied:
     * one that is not a positive number (`reportPerformanceRefused`), or a
     * finite one with decimals when its field counts whole things
     * (`WHOLE_NUMBER_FIELDS`). `Infinity`, "no limit", is taken.
     *
     * @internal For the shortcuts of the playback and of its emitters.
     */
    public refusesPerformance(name: 'maxUpdateRate' | 'warmUpMaxTicks', value: number): boolean {
        if (!ParameterTypeChecker.isPositiveNumber(value)) {
            this.reportPerformanceRefused(name, value)
            return true
        }
        if (!Number.isFinite(value) || Number.isInteger(value) || !WHOLE_NUMBER_FIELDS.has(name)) return false
        const domain = EMITTER_OPTION_DOMAINS[name]
        const diagnostics = this.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS
        diagnostics.warnOnce(
            `performance-whole:${name}`,
            `${name} = ${value} is not a whole number from ${domain.min} to ${domain.max}: it was not applied.`,
            `performance.${name}`,
        )
        return true
    }

    /**
     * Report an `update()` with a delta that is not a finite, non-negative number, by the
     * diagnostics policy: once per instance, and the delta is ignored.
     */
    protected _reportInvalidDelta(deltaMS: unknown) {
        if (this._invalidDeltaReported) return
        this._invalidDeltaReported = true
        const diagnostics = this.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS
        diagnostics.warnOnce(
            'update:delta',
            `update(${String(deltaMS)}) is not a finite, non-negative number of milliseconds: it was ignored. ` +
                "A ticker callback receives the ticker itself in Pixi 8: pass its 'deltaMS'.",
        )
    }

    /**
     * Report a `start()` on a playback that is already running, by the
     * diagnostics policy.
     */
    protected _reportAlreadyRunning() {
        const diagnostics = this.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS
        diagnostics.warnOnce(
            'start:running',
            'start() on a playback that is already running: nothing was done. To begin it again, reset() it; ' +
                'start() goes on after a pause().',
        )
    }

    // ── Internals ───────────────────────────────────────────────────────────

    /**
     * The one initialization of a play session, the same for a new playback and
     * a recycled one: the session's variation seed (the host's, or a new one),
     * the RNG back to the session's seed,
     * an empty session, the `'playback'` locals drawn with that RNG (read or
     * not) and the Linked ones evaluated, in topological order; then each
     * emitter is armed (its seeds, its session nodes, and its `'emitter'` locals
     * when its emission opens) and the warm-up runs.
     */
    protected _beginSession(emit: boolean | ((emitter: Emitter, index: number) => boolean)) {
        this._variationSeed = this.hostVariationSeed ?? SeededRNG.createRandomSeed()
        this._rng.reseed(this.sessionSeed)
        this._clearSession()

        this._playbackLocals.draw(this._rng)
        this._playbackLocals.updateLinked(this)
        // Clock modulators are not sampled here: a modifier stack is only read in
        // the values phase of a tick, and every tick samples them first.

        this._emitters.forEach((emitter, index) =>
            emitter.begin(typeof emit === 'function' ? emit(emitter, index) : emit),
        )
        this._runWarmUp()
    }

    /**
     * Go on after a `pause()`, where it was; after a `reset()`
     * in the pause, the session it left clean begins now.
     */
    protected _resume() {
        this._isPaused = false
        if (!this._sessionPending) {
            this._startUpdate()
            return
        }
        // Defensive, as in `reset()`: the session it begins gets an end of its own.
        this._reopenFinished()
        this._runSession(KEEP_OPENED)
    }

    /**
     * Begin a session and connect the ticker. The whole `beginSession` is a
     * tick of the instance: what its draws, its arming, its warm-up
     * and its `ensureAliveCount` ask of it is applied once the session is
     * running.
     */
    protected _runSession(emit: boolean | ((emitter: Emitter, index: number) => boolean)) {
        this._sessionPending = false
        this._tickDepth += 1
        let completed = false
        try {
            this._beginSession(emit)
            completed = true
        } finally {
            this._tickDepth -= 1
            if (completed) {
                this._startUpdate()
                this._isRunning = true
            }
            this._endTick(completed, false)
        }
    }

    /** Make room for the end of a new session when the last one was already told. */
    protected _reopenFinished() {
        this._finishedNotified = false
        if (this._finishedResult) {
            this._finishedPromise = undefined
            this._resolveFinished = undefined
            this._finishedResult = undefined
        }
    }

    /** Empty the session of the instance and of every emitter. Draws nothing and leaves the RNG as it is. */
    protected _clearAll() {
        this._sessionPending = false
        this._clearSession()
        this._emitters.forEach((emitter) => emitter.reset())
        // No particle alive follows a Linked outside the data any more: an empty overlay has nothing left to keep.
        if (this._sets?.overlay?.holders.length === 0) this.overlay = null
    }

    /**
     * Time `path` at the next step: a `traceTo` has just left a call pending in it.
     *
     * @internal For the `transform` of every level.
     */
    public queuePath(path: EmissionPath) {
        this.tracing = true
        if (path.queued) return
        path.queued = true
        this._pendingPaths[this._pendingCount++] = path
    }

    /** Empty the path of every level: the playback's, its emitters' and their layers'. */
    protected _clearPaths() {
        this.tracing = false
        this.transformPath?.clear()
        for (const emitter of this._emitters) emitter.clearPaths()
        for (let i = 0; i < this._pendingCount; i++) this._pendingPaths[i].queued = false
        this._pendingCount = 0
    }

    /** Rewind the clock and the list memory of the `'playback'` locals, and empty the paths of `traceTo`. Draws nothing. */
    protected _clearSession() {
        this._gate.reset()
        this._elapsedTotal = 0
        this.stepStartTime = 0
        // No path of `traceTo` outlives its session.
        if (this.tracing) this._clearPaths()
        this._playbackLocals.resetState()
    }

    /** The emitters of the animation itself are validated once at load, not per playback. */
    protected _createEmitter(data: EmitterData): Emitter {
        const emitter = new Emitter(data, this, this._rootNode.createChildNode())
        this._emitters.push(emitter)
        return emitter
    }

    /**
     * Simulate the declared warm-up before the first real frame, through the
     * same step as a frame (`_tick`), at real and simulated time alike (the
     * warm-up ignores `timeScale`). The longest `simulateTime` of the emitters
     * is covered in `ceil(simulateTime × maxUpdateRate)` steps of
     * `1 / maxUpdateRate` (no shorter than `WARM_UP_MIN_STEP_SECONDS`), the last
     * one only as long as what is left; each emitter only steps while it has
     * its own `simulateTime` and `warmUpMaxTicks` left. An emitter with a rate
     * of its own then steps by the time its gate still holds. Then every emitter is
     * topped up to its `ensureAliveCount`, and the render groups are synced
     * once.
     */
    protected _runWarmUp() {
        let targetTime = 0
        for (const emitter of this._emitters) {
            targetTime = Math.max(targetTime, emitter.warmUpTime)
        }

        if (targetTime > 0) {
            const stepSec = Math.max(this._gate.minInterval, WARM_UP_MIN_STEP_SECONDS)
            // The steps add up in floating point: an exact multiple must not run one more, a sliver long.
            const steps = Math.ceil((targetTime - WARM_UP_TIME_TOLERANCE_SECONDS) / stepSec)
            for (let i = 1; i <= steps && this._anyWarmUpBudget(); i++) {
                const deltaSec = i < steps ? stepSec : targetTime - (steps - 1) * stepSec
                this._tick(deltaSec, deltaSec, true)
            }
        }

        // A listener of a birth or of a step may throw: the groups are synced all the same and its error is the one that leaves.
        try {
            this._emitters.forEach((emitter) => emitter.releaseHeldWarmUp())
            this._emitters.forEach((emitter) => emitter.fillEnsureAliveCount())
        } catch (error) {
            try {
                this._syncEmitters()
            } catch {
                // The listener's own error is the one to report.
            }
            throw error
        }
        this._syncEmitters()
    }

    /** Whether any emitter still has warm-up to simulate. */
    protected _anyWarmUpBudget(): boolean {
        for (const emitter of this._emitters) {
            if (emitter.hasWarmUpBudget) return true
        }
        return false
    }

    /**
     * One step of the animation: its simulated time advances by `stepSec`, its
     * linked parameters and clock modulators are refreshed, and every emitter
     * steps (`Emitter.tick`). In a frame, the render groups of every emitter
     * that stepped are synced once, at the end of the step; the warm-up syncs
     * once, when it is over.
     *
     * A host listener that throws leaves the step there, and the emitters after
     * it do not step. The groups are synced all the same, so no particle that
     * died is left drawn, and the error the listener threw is the one that
     * leaves.
     * @param realSec the real time the step covers, which an emitter's own gate counts.
     * @param stepSec the simulated time: `realSec × timeScale`.
     */
    protected _tick(realSec: number, stepSec: number, warmUp: boolean) {
        this.stepStartTime = this._elapsedTotal
        this._elapsedTotal += stepSec
        if (this.tracing) this._advancePaths()
        // BEFORE any emitter reads them: the Linked
        // `'playback'` locals in topological order, then the clock modulators.
        // Fixed, Range and Random list parameters were already sampled at their
        // scope's transition moment, so this only touches the linked subset.
        // They resolve against the animation itself: an animation parameter can
        // only see animation state, never an emitter's. No modulator reads a
        // local, so the modulators need no place in that order.
        this._playbackLocals.updateLinked(this)
        this._sampleClockModulators()

        try {
            for (const emitter of this._emitters) emitter.tick(realSec, stepSec, warmUp)
        } catch (error) {
            try {
                this._syncEmitters()
            } catch {
                // The step's own error is the one to report.
            }
            throw error
        }
        // The end of the session is told by `update()`, after what was asked in the tick. The warm-up is
        // simulated before the session opens, so an animation short enough to end inside it reports
        // finished on the first real frame instead of during `start()`.
        if (!warmUp) this._syncEmitters()
    }

    /**
     * At the start of a step, bring the paths of `traceTo` up to it, before
     * any birth reads them: first drop the points no emitter can ask for any
     * more, then give the calls made since the last step their times in this
     * one. The slowest emitter decides for the playback's path, by the end of
     * its last step, whatever rate it declares. A step asked from inside
     * another (an `update()` from a listener) drops nothing: the emitters of
     * the outer step that have not stepped yet still read its points.
     */
    protected _advancePaths() {
        if (this._tickDepth === 1) {
            const emitters = this._emitters
            for (let i = 0; i < emitters.length; i++) emitters[i].prunePaths()
            let horizon = this.stepStartTime
            for (let i = 0; i < emitters.length; i++) {
                if (emitters[i].pathHorizon < horizon) horizon = emitters[i].pathHorizon
            }
            this.pathHorizon = horizon
            this.transformPath?.prune(this)
        }
        const pending = this._pendingPaths
        for (let i = 0; i < this._pendingCount; i++) pending[i].stamp(this)
        this._pendingCount = 0
    }

    /**
     * Sync the render groups of every emitter that stepped since its last
     * sync. Every one is synced even if one throws; the first error is
     * rethrown at the end.
     */
    protected _syncEmitters() {
        let failed = false
        let firstError: unknown
        for (const emitter of this._emitters) {
            try {
                emitter.syncLayers()
            } catch (error) {
                if (!failed) {
                    failed = true
                    firstError = error
                }
            }
        }
        if (failed) throw firstError
    }

    /**
     * Each clock modulator once, at this playback's clock, into the layer that
     * owns it: every particle of the tick reads that value.
     */
    protected _sampleClockModulators() {
        const time = this._elapsedTotal
        for (const emitter of this._emitters) {
            const layers = emitter.layers
            for (let i = 0; i < layers.length; i++) layers[i].sampleClockModulators(time)
        }
    }

    protected _startUpdate() {
        if (this._clockConnected) return
        this._clockConnected = true
        this._ticker.add(this._tickerCallback)
    }

    protected _stopUpdate() {
        if (!this._clockConnected) return
        this._clockConnected = false
        this._ticker.remove(this._tickerCallback)
    }
}
