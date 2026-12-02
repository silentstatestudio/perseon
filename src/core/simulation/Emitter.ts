import { ParticleItem } from './ParticleItem'
import { ParticleLayer } from './ParticleLayer'
import { ParameterHandle, UNGUARDED } from './ParameterHandle'
import { ParticlePool } from './ParticlePool'
import { EmissionScheduler } from './EmissionScheduler'
import { PATH_MASK, type EmissionPath } from './EmissionPath'
import { FrameGate } from './FrameGate'
import { WARM_UP_TIME_TOLERANCE_SECONDS } from './warmUpStep'
import { oldestParticleIndex, randomEvictionRank, spawnInsertIndex } from './particleLimitStrategies'
import { createParticleProgramContext } from './particleProgramContext'
import { migrateLayerParticles, migrateListState } from './layerMigration'
import { pointForceFactorNode } from '../parameters/programLayout'
import type { PlaybackInstance } from './PlaybackInstance'
import type { EmitterData } from './AnimationData'
import type { EmitterPrograms } from '../parameters/unitProgram'
import type { EmitterOptionPath, EmitterOptionType } from '../types/optionPaths'
import { particleTouchesShape } from '../regions'
import { ParameterStore } from '../parameters/ParameterStore'
import { sanitizeEmitterParameter } from '../parameters/parameterValidation'
import { ParameterTypeChecker } from '../parameters/ParameterTypeChecker'
import { REMOVED } from './instanceNodes'
import { SeededRNG, mixSeed32, streamSeed } from '../utils/SeededRNG'
import type { EmitterEventTrigger, ParticleEventTrigger } from '../events'
import type { RandomListSlotAllocator, RandomListState } from '../types'
import type { IRenderNode, IRenderer, IShape } from '../rendering'
import type {
    CompiledEmitterParameters,
    CompiledParticleInitOptions,
    CompiledParticleParameters,
    CompiledPointForce,
    RandomnessSeedMode,
    EmitterUpdateOptions,
    ParticleLayerOptions,
    ParticleHookEmitter,
    ParticleHookPlayback,
    ParticleLimitStrategy,
    ParticleProgramContext,
    ParticleSpawnStrategy,
    PointValue,
    VectorValue,
} from '../types'

/**
 * Mixed into an emitter's seed to get the base of its births' seeds. The mix
 * is on the number itself, outside the string keys of `SeededRNG.deriveSeed`,
 * so no emitter id can derive the same stream.
 */
const BIRTH_STREAM_SALT = 0x2f6e2b1d

/**
 * Mixed into the seed of a birth to get its insertion depth under the
 * `'random'` spawn strategy, so that depth is independent of the rank
 * `killRandom` takes from the same seed.
 */
const INSERT_DEPTH_SALT = 0x5bd1e995

/** The values of an emitter its program and its instance write (`Emitter.writeValue`). */
export interface EmitterValues {
    spawnRate: number
    spawnDuration: number
    spawnCount: number
    repeatInterval: number
    startDelay: number
    repeat: number
    simulateTime: number
    ensureAliveCount: number
    maxPoolSize: number
    particleLimitStrategy: ParticleLimitStrategy
    particleSpawnStrategy: ParticleSpawnStrategy
}

/** The numeric values of an emitter its parameters write. */
export type EmitterNumberField = Exclude<
    keyof EmitterValues,
    'maxPoolSize' | 'particleLimitStrategy' | 'particleSpawnStrategy'
>

/** What an emitter keeps of the `set`s of its instance, built at the first. */
interface EmitterSets {
    /**
     * The Fixed values a `set` put in place of the ones its program was
     * compiled with (`Emitter.setFixedValue`), or `null`.
     */
    fixed: Partial<Record<EmitterNumberField, number>> | null
    /** The handles of the shortcuts (`spawnRate`, `maxPoolSize`…), built the first time each is used. */
    shortcuts: Record<string, ParameterHandle<unknown>>
}

/** The name a pool reports its cuts under, one per emitter of a data: every playback of it shares the string. */
const poolOwners = new WeakMap<EmitterData, string>()

/** `emitter <id>`, or its index in the playback, as `_derivationKey` names an emitter without id. */
const poolOwnerOf = (data: EmitterData, index: number): string => {
    let owner = poolOwners.get(data)
    if (owner === undefined) poolOwners.set(data, (owner = `emitter ${data.options.id ?? index}`))
    return owner
}

/** Whether a layer program calls an `onInit` or `onUpdate` of its options: host code that can write a particle's age. */
const layersCallHostHooks = (layers: readonly CompiledParticleParameters[]): boolean =>
    layers.some((layer) => layer.onInit !== null || layer.onUpdate !== null)

/** An emitter or a layer as an event names it (`PerseonEvent`). */
interface EventRef {
    readonly id: string | undefined
    readonly index: number
}

/**
 * One emitter of an animation: it owns an emission cycle, a particle pool, the live
 * particles it spawned, and one or more `ParticleLayer`s drawn under its own
 * node of the scene graph.
 *
 * Everything shared by the animation — regions, event names, point forces, external
 * forces, global parameters, the renderer and the master clock — lives on the
 * `PerseonPlayback` and is read through it. That is also why the compiled
 * closures take an `Emitter` as their `emitter`: it is the single façade a
 * particle needs, whether the value it wants is the emitter's or the animation's.
 *
 * Multi-layer: `options.particles` may be a single `ParticleLayerOptions` or a
 * `RandomValueList` of them. Each entry compiles into its own layer, and the
 * list's `selectionMode` (`ordered` | `shuffle` | `random` with optional
 * weights) picks which layer a particle is born into. The pool, the live list,
 * the spawn-order strategy and the kill strategies span every layer.
 */
export class Emitter {
    /** Host-supplied id (`EmitterOptions.id`); `undefined` when not given. */
    public readonly id: string | undefined

    /** The animation this emitter belongs to. */
    public readonly playback: PlaybackInstance

    /**
     * This emitter's emission transform: what it adds to where
     * its particles are born, written through its view's `transform`. It moves
     * no node: the emitter's stays at 0, 0.
     */
    public transformX: number = 0
    public transformY: number = 0
    /**
     * The path `traceTo` draws on this emitter's transform; `null` until its first call.
     *
     * @internal For its view's `transform`.
     */
    public transformPath: EmissionPath | null = null

    /**
     * Where the birth in hand starts from: the three levels of the emission
     * transform, each at its point of its path, written by `_spawnParticle`
     * before it asks the pool for the particle and read by `ParticleItem.init`.
     *
     * @internal For the particle it gives birth to.
     */
    public birthX: number = 0
    public birthY: number = 0

    protected _pool: ParticlePool<ParticleItem>

    /** This emitter's node in the scene graph — the parent of its layer groups. */
    protected _renderNode: IRenderNode
    /**
     * Whether its options draw it (`EmitterOptions.visible`): what its node is
     * built with and goes back to in the pool.
     */
    protected readonly _initialVisible: boolean
    /**
     * One `ParticleLayer` per entry of `options.particles`, in compiled order.
     * The creation order sets the initial z-order between layers; each particle holds the layer it was born into.
     */
    protected _layers: ParticleLayer[]
    /** How an event names this emitter and its layers; built at the first event heard. */
    protected _eventRefs: { emitter: EventRef; layers: readonly EventRef[] } | null = null
    /** Picks which layer spawns next, per the declared selection mode. */
    protected _selectLayerIndex: (rng: SeededRNG, state: RandomListState) => number
    /**
     * The layer-selection list's own memory, separate from `_listState`: the two
     * compilations are separate, so neither may renumber the other's slots.
     */
    protected _layerSelectionState: RandomListState
    /**
     * This emitter's own `RandomValueList` memory — its emission parameters. Per
     * instance, because the compiled tree it indexes into is shared — see
     * `RandomListState`.
     */
    protected _listState: RandomListState = []
    /** Slots handed out while compiling this emitter's own lists. */
    protected _listSlots: RandomListSlotAllocator = { listStateSlotCount: 0 }

    protected _compiledParameters: CompiledEmitterParameters

    /**
     * This emitter's own generator, for its own draws only: its start setters
     * and the arming of each cycle (its emit setters and `'emitter'` locals),
     * its per-step setters, and the `'emitter'` locals a live change adds. No
     * birth draws from it, so it never depends on how many particles were born.
     * Each session reseeds it.
     */
    protected readonly _rng: SeededRNG = new SeededRNG(0)
    /** The playback's generator of the births (`PlaybackInstance.birthRng`), reseeded by each birth. */
    protected readonly _birthRng: SeededRNG
    /** What the seed of each birth of the session is derived from (`streamSeed`); set when the session begins. */
    protected _birthBase: number = 0
    /** How many births this session has attempted: the number of the next one, dropped ones included. */
    protected _births: number = 0
    /**
     * What a birth hands the pool, built at the first birth and refilled with the
     * layer on every one. The particle reads it inside `init` and keeps nothing.
     */
    protected _birthOptions: CompiledParticleInitOptions | null = null
    /**
     * What a particle's first advance, by its age, hands `updatePhysics`:
     * built at the first birth with an age, refilled on every one. Apart from
     * `_particleContext`, whose `elapsedSec` keeps the whole step: one shared
     * value rewritten for every birth made the step box a number for every
     * live particle.
     */
    protected _firstAdvance: ParticleProgramContext | null = null
    /**
     * What every operation of this emitter's particles receives, built once
     * and reused for every particle and tick. Its `rng` is `_birthRng`.
     */
    protected _particleContext: ParticleProgramContext
    /**
     * What the tick's emitter updaters receive, built once and refilled on
     * every tick: `update` runs per emitter and tick and must not allocate.
     * Built at the first tick with Linked emitter values: most emitters have none.
     */
    protected _updateOptions: EmitterUpdateOptions | null = null
    /** What the particle hooks of the generation in force are handed as `emitter` (`hookEmitter`). */
    protected _hookEmitter: ParticleHookEmitter | null = null
    /** How it seeds itself (`randomness.seedMode`); `undefined` inherits from the playback. */
    protected readonly _seedMode: RandomnessSeedMode | undefined
    /** Its own seed, sanitized: read only in `'fixed'` mode. */
    protected readonly _fixedSeed: number
    /**
     * What this emitter's seed is derived from: its id, or its declaration index
     * when it has none. Fixed when it is built, so every session derives every
     * emitter from its own key.
     */
    protected readonly _derivationKey: string

    /**
     * This emitter's own frame gate (`performance.maxUpdateRate`), in use only
     * while it declares a rate below the animation's (`_ownRate`). It counts
     * the real time of the animation's steps; the simulated time they carried
     * waits in `_heldSec` until it opens.
     */
    protected _gate: FrameGate = new FrameGate()
    /** Whether this emitter runs slower than its animation, behind `_gate`. */
    protected _ownRate: boolean = false
    /** Simulated time of the animation's steps `_gate` has not let through yet, in seconds. */
    protected _heldSec: number = 0
    /** Emission state machine: start delay → emit → duration → gap → repeat. */
    protected _scheduler: EmissionScheduler
    /** See `opened`. */
    protected _opened: boolean = false
    /**
     * Whether this emitter read as finished at the end of the previous frame,
     * so `onFinished` fires on the edge rather than on every frame after the
     * last particle died.
     *
     * An edge and not a once-per-session latch, because an emitter can stop
     * being finished without a `reset()`: re-opening a spent one
     * (`spawn = true`) arms a fresh cycle, and that emitter running its course
     * a second time is a second end, not a repeat of the first.
     */
    protected _wasFinished: boolean = false
    /** The `'emitter'` locals this emitter reads, drawn with its RNG each time it arms a cycle. */
    protected _localParameters: ParameterStore
    /** The playback's `'playback'` locals by slot: what the compiled reads index. */
    public readonly playbackLocalValues: readonly number[]
    /** The effective values of its animation's globals by slot (`globals[k]`): what the compiled reads index. */
    public readonly globalValues: readonly number[]
    /** This emitter's `'emitter'` locals by slot: what the compiled reads index. */
    public readonly emitterLocalValues: readonly number[]

    /**
     * The live particles in birth order. A death leaves its slot empty
     * (`null`) instead of shifting the rest: the pool can hand the same item to
     * a birth in the same step, so the mark is the slot's, not the
     * particle's. The empty slots are packed out in one pass that keeps the
     * order (`_compact`): when a step starts, for the slots that retirements
     * made outside a step left empty, at the end of the step, and before
     * anything outside the step reads the list.
     */
    protected _liveParticles: (ParticleItem | null)[] = []
    /** How many slots of `_liveParticles` hold a particle. */
    protected _aliveCount: number = 0
    /** The lowest empty slot of `_liveParticles`; meaningful while the list has empty slots (its length is above `_aliveCount`). */
    protected _firstHole: number = 0
    /** Every slot of `_liveParticles` before this one is empty. */
    protected _firstLive: number = 0
    /**
     * Whether the render groups are behind the particles: a step moved live
     * particles, or a particle joined or left a group, since the groups were
     * last synced (`syncLayers`).
     */
    protected _needsSync: boolean = false
    /**
     * Whether something other than the engine's own step can write a
     * particle's age: a `ParticleClass` of the host, or a layer with an
     * `onInit` or `onUpdate`. Read when the emitter is built and when its
     * programs change.
     */
    protected _hostMayWriteAge: boolean
    /** Whether the pool builds a `ParticleClass` of the host, whose code can write anything of a particle. */
    protected readonly _ownParticleClass: boolean
    /**
     * Whether the first live particle is the oldest, so `killOldest` can evict
     * it without scanning. Every live particle is stepped by the same time and
     * a birth starts at 0 and is appended, so the ages never increase along
     * the list while only the engine writes them; a tie goes to the lowest
     * slot, as the scan does. Off while the host may write an age, and from a
     * step a listener broke off (the particles it left unstepped are younger
     * than the ones after them) until the next `reset()`.
     */
    protected _oldestIsFirst: boolean = false
    /**
     * Length of `mem` every particle of this emitter gets: the most any of its
     * layers' programs asks for, because the pool hands one particle to any
     * layer of the emitter.
     */
    protected _particleMemSize: number = 0

    /** Own cap, or `undefined` while inheriting the animation's. */
    protected _warmUpMaxTicksOverride: number | undefined
    /** Own frame rate, or `undefined` while inheriting the animation's. */
    protected _maxUpdateRateOverride: number | undefined
    protected _warmUpElapsed: number = 0
    protected _warmUpTicks: number = 0
    protected _simulateTime: number = 0
    protected _ensureAliveCount: number = 0

    /** What it keeps of the `set`s of its instance; `null` until the first. */
    protected _sets: EmitterSets | null = null

    protected _particleLimitStrategy: ParticleLimitStrategy = 'preventNew'
    protected _particleSpawnStrategy: ParticleSpawnStrategy = 'back'

    /**
     * @param compiled this emitter's share of the animation's data. It is
     * shared between playbacks and never written to, so everything mutable an
     * emitter needs is built here instead.
     */
    constructor(compiled: EmitterData, playback: PlaybackInstance, renderNode: IRenderNode) {
        const { options } = compiled

        this.id = options.id
        this.playback = playback
        this._renderNode = renderNode
        this._initialVisible = options.visible ?? true
        this._renderNode.visible = this._initialVisible

        this._scheduler = new EmissionScheduler({
            spawnParticle: () => this._spawnParticle(true),
            onEmissionArming: () => {
                // Emission just turned on — fresh cycle for this emitter.
                // Draw the `'emitter'` locals it reads and run the emit setters
                // that have been compiled for this moment.
                this._drawEmitterLocals()
                this._compiledParameters.onEmitSetters.forEach((setter) =>
                    setter({ emitter: this, rng: this._rng, listState: this._listState }),
                )
            },
            onEmissionStarted: () => this.emitEmitterEvents(this._compiledParameters.events.onEmitStart, 'onEmitStart'),
            onEmissionStopped: () => this.emitEmitterEvents(this._compiledParameters.events.onEmitStop, 'onEmitStop'),
        })

        // Pool — one per emitter, indifferent to layer
        const initialPoolSize = sanitizeEmitterParameter('initialPoolSize', options.capacity?.initialPoolSize ?? 0)
        const maxAlive = sanitizeEmitterParameter('maxAlive', options.capacity?.maxAlive ?? Number.POSITIVE_INFINITY)
        this._pool = new ParticlePool(
            options.ParticleClass ?? ParticleItem,
            initialPoolSize,
            maxAlive,
            compiled.sources.diagnostics,
            poolOwnerOf(compiled, playback.emitters.length),
        )
        this._particleLimitStrategy = options.capacity?.limitStrategy ?? this._particleLimitStrategy

        // Nothing is compiled here: the layers, the selector and this emitter's
        // own parameters all come pre-built. What IS built here is the mutable
        // half — one `ParticleLayer` per type, with its render group and its own
        // list memory.
        this._selectLayerIndex = compiled.selectLayerIndex
        // Over `layers` and not `particleOptions`: mapping that frozen array
        // kept some 250 B more per playback built (bench `play-cold`).
        this._layers = compiled.layers.map(
            (layerProgram, layerIndex) =>
                new ParticleLayer(
                    layerIndex,
                    compiled.particleOptions[layerIndex],
                    layerProgram,
                    this._renderNode,
                    this,
                ),
        )
        this._ownParticleClass = options.ParticleClass !== undefined && options.ParticleClass !== ParticleItem
        this._hostMayWriteAge = this._ownParticleClass || layersCallHostHooks(compiled.layers)
        this._layerSelectionState = Array.from({ length: compiled.layerSelectionSlotCount }, () => [])
        for (const layer of compiled.layers) {
            this._particleMemSize = Math.max(this._particleMemSize, layer.layout.size)
        }

        // Own allocator seeded from the shared counts, never the shared object:
        // what other playbacks of this animation read must stay untouched.
        this._listSlots.listStateSlotCount = compiled.listStateSlotCount
        this._compiledParameters = compiled.parameters
        this._scheduler.linkedRate = compiled.parameters.linkedRate
        this._resizeListState()
        this._particleSpawnStrategy = options.emission?.spawnStrategy ?? this._particleSpawnStrategy

        this.writeMaxUpdateRate(options.performance?.maxUpdateRate)
        this.writeWarmUpMaxTicks(options.performance?.warmUpMaxTicks)

        // Seeds: which one each session begins from is decided in `begin`.
        this._seedMode = options.randomness?.seedMode
        this._fixedSeed = sanitizeEmitterParameter('seed', options.randomness?.seed ?? 0)
        // The playback pushes this emitter once built, so its length is our index.
        this._derivationKey = options.id ?? String(playback.emitters.length)
        this._birthRng = playback.birthRng
        this._particleContext = createParticleProgramContext(this)

        // Local parameters, compiled with the animation: this emitter's store
        // holds only the root's `'emitter'` locals it reads, and draws them in
        // topological order when it arms a cycle.
        this._localParameters = new ParameterStore(compiled.localLayout)
        this.emitterLocalValues = this._localParameters.values
        this.playbackLocalValues = playback.playbackLocalValues
        this.globalValues = playback.globalValues

        this.reset()
    }

    // ── Emission / timing ───────────────────────────────────────────────────
    //
    // The setters are shortcuts of `option(path).set`: they
    // validate, clip with a warning and stay in the instance's overlay, so the
    // next cycle armed and a `reset()` keep them. Each takes effect when
    // the engine reads its node: `rate` and `duration` in the tick,
    // `count` and `interval` when a cycle is armed, the rest at the session.
    // A getter reads what is in force in the overlay, as `option(path).get()`
    // does, and, for a value that is drawn or Linked, the value drawn or
    // evaluated last.

    public set repeatInterval(value: number) {
        this._shortcut('playback.interval').set(value)
    }
    public get repeatInterval(): number {
        return (this._shortcut('playback.interval').plainValue as number | undefined) ?? this._scheduler.repeatInterval
    }

    public set repeat(value: number) {
        this._shortcut('playback.repeat').set(value)
    }
    public get repeat(): number {
        return (this._shortcut('playback.repeat').plainValue as number | undefined) ?? this._scheduler.repeat
    }

    public set startDelay(value: number) {
        this._shortcut('playback.startDelay').set(value)
    }
    public get startDelay(): number {
        return (this._shortcut('playback.startDelay').plainValue as number | undefined) ?? this._scheduler.startDelay
    }

    public set spawnCount(value: number) {
        this._shortcut('emission.count').set(value)
    }
    public get spawnCount(): number {
        return (this._shortcut('emission.count').plainValue as number | undefined) ?? this._scheduler.spawnCount
    }

    public set spawnDuration(value: number) {
        this._shortcut('emission.duration').set(value)
    }
    public get spawnDuration(): number {
        return (this._shortcut('emission.duration').plainValue as number | undefined) ?? this._scheduler.spawnDuration
    }

    public set spawnRate(value: number) {
        this._shortcut('emission.rate').set(value)
    }
    public get spawnRate(): number {
        return (this._shortcut('emission.rate').plainValue as number | undefined) ?? this._scheduler.spawnRate
    }

    /**
     * Write the value in force of one of this emitter's nodes with no `set` in
     * between: what its program does at the node's stage, and what the
     * instance does when its overlay changes.
     *
     * @internal For the compiled emitter parameters and the instance's nodes.
     */
    public writeValue<F extends keyof EmitterValues>(field: F, value: EmitterValues[F]) {
        const scheduler = this._scheduler
        switch (field) {
            case 'spawnRate':
                scheduler.spawnRate = value as number
                return
            case 'spawnDuration':
                scheduler.spawnDuration = value as number
                return
            case 'spawnCount':
                scheduler.spawnCount = value as number
                return
            case 'repeatInterval':
                scheduler.repeatInterval = value as number
                return
            case 'startDelay':
                scheduler.startDelay = value as number
                return
            case 'repeat':
                scheduler.repeat = value as number
                return
            case 'simulateTime':
                this._simulateTime = sanitizeEmitterParameter('simulateTime', value as number)
                return
            case 'ensureAliveCount':
                this._ensureAliveCount = sanitizeEmitterParameter('ensureAliveCount', value as number)
                return
            case 'maxPoolSize':
                this._pool.maxPoolSize = value as number
                return
            case 'particleLimitStrategy':
                this._particleLimitStrategy = value as ParticleLimitStrategy
                return
            case 'particleSpawnStrategy':
                this._particleSpawnStrategy = value as ParticleSpawnStrategy
                return
        }
    }

    /**
     * Write the value of a Fixed node, as its program does at the node's
     * stage: the one a `set` with no change of shape put in its place, if any
     * (`setFixedValue`), or the one the program was compiled with.
     *
     * @internal For the compiled emitter parameters.
     */
    public writeFixedValue(field: EmitterNumberField, compiled: number) {
        const own = this._sets?.fixed?.[field]
        this.writeValue(field, own === undefined ? compiled : own)
    }

    /**
     * Put `value` in the place of the Fixed value the program of `field` was
     * compiled with: a `set` from Fixed to Fixed, which rebuilds nothing
     * The next rebuild compiles it and drops it from here.
     *
     * @internal For the instance's handles (`ParameterHandle`).
     */
    public setFixedValue(field: EmitterNumberField, value: number) {
        const sets = this._setsOf()
        ;(sets.fixed ??= {})[field] = value
    }

    /**
     * Drop every value `setFixedValue` put in place: the programs were
     * rebuilt with the overlay that holds them.
     *
     * @internal For the playback's overlay.
     */
    public clearFixedValues() {
        if (this._sets !== null) this._sets.fixed = null
    }

    /**
     * The warm-up this emitter simulates in its session: the value its
     * program wrote, drawn or not.
     *
     * @internal For the playback's warm-up.
     */
    public get warmUpTime(): number {
        return this._simulateTime
    }

    /**
     * The handle of a shortcut (`spawnRate`, `maxPoolSize`…), built the first
     * time and kept: a game writes one every frame.
     */
    protected _shortcut(path: EmitterOptionPath): ParameterHandle<unknown> {
        // A record, not a Map: a Linked source reads a getter of a shortcut in the tick.
        const handles = this._setsOf().shortcuts
        return (handles[path] ??= this.option(path) as ParameterHandle<unknown>)
    }

    /** What this emitter keeps of the `set`s of its instance; built the first time. */
    protected _setsOf(): EmitterSets {
        return (this._sets ??= { fixed: null, shortcuts: {} })
    }

    public set spawn(value: boolean) {
        this._opened = value
        this._scheduler.spawn = value
    }
    public get spawn(): boolean {
        return this._scheduler.spawn
    }

    /**
     * Whether its emission was last opened or closed from outside its cycle: by
     * the `emit` of a `start()` or by a host's `spawn`. The cycle opening and
     * closing itself (a burst spent, the gap between repeats) does not change
     * it. What a `reset()` begins the session again with.
     */
    public get opened(): boolean {
        return this._opened
    }

    /**
     * Whether this emitter can never spawn again before a reset — its emission
     * cycles are all spent. Says nothing about the particles already out there,
     * which outlive emission by their own `lifetime`; pair it with
     * `numberOfParticles` for "this emitter is done", which is what
     * `isFinished` does here and `PerseonPlayback.isFinished` does across the
     * whole animation.
     */
    public get isExhausted(): boolean {
        return this._scheduler.isExhausted
    }

    /**
     * Whether this emitter has run its course: **it can never spawn again and
     * nothing it spawned is still alive**. The same two halves as
     * `PerseonPlayback.isFinished`, read over one emitter — an animation is
     * finished when every one of its emitters is.
     *
     * An emitter with an endless cycle (a rate with no `duration`) never
     * finishes, by construction, and neither does one a host merely closed with
     * `spawn = false`: it can be opened again.
     */
    public get isFinished(): boolean {
        return this.isExhausted && this._aliveCount === 0
    }

    public get isEmitting(): boolean {
        return this.spawn
    }

    public set ensureAliveCount(value: number) {
        this._shortcut('initialState.ensureAliveCount').set(value)
    }
    public get ensureAliveCount(): number {
        return (
            (this._shortcut('initialState.ensureAliveCount').plainValue as number | undefined) ?? this._ensureAliveCount
        )
    }

    public set simulateTime(value: number) {
        this._shortcut('initialState.simulateTime').set(value)
    }
    public get simulateTime(): number {
        return (this._shortcut('initialState.simulateTime').plainValue as number | undefined) ?? this._simulateTime
    }

    /**
     * Warm-up tick budget. The animation's value is both the default and the
     * ceiling: an emitter may spend fewer ticks than the animation allows, never
     * more, so one emitter can never raise the cost of starting the animation.
     * Only `undefined` goes back to inheriting the animation's (not the data's
     * of the emitter); 0 or a negative is told through the diagnostics and not
     * applied. The getter gives what was assigned, `undefined`
     * when inheriting; the one in force is `effectiveWarmUpMaxTicks`.
     * A shortcut of `set` on `performance.warmUpMaxTicks`: either way it
     * stays in the instance's overlay, which the return to the pool takes away.
     */
    public set warmUpMaxTicks(value: number | undefined) {
        this._setPerformance('performance.warmUpMaxTicks', 'warmUpMaxTicks', value)
    }
    public get warmUpMaxTicks(): number | undefined {
        return this._warmUpMaxTicksOverride
    }

    /** The warm-up tick budget in force: the lower of this emitter's and the animation's. */
    public get effectiveWarmUpMaxTicks(): number {
        return Math.min(this._warmUpMaxTicksOverride ?? this.playback.warmUpMaxTicks, this.playback.warmUpMaxTicks)
    }

    /**
     * Write the warm-up tick budget of this emitter, with no `set` in
     * between; `undefined`, or a value that is not positive, inherits.
     *
     * @internal For the instance's nodes (`instanceNodes`).
     */
    public writeWarmUpMaxTicks(value: number | undefined) {
        this._warmUpMaxTicksOverride =
            value !== undefined && ParameterTypeChecker.isPositiveNumber(value)
                ? sanitizeEmitterParameter('warmUpMaxTicks', value)
                : undefined
    }

    /**
     * Simulation rate, under the same inherit-or-lower rule as
     * `warmUpMaxTicks`: the animation's rate is the ceiling, since the engine gates
     * the whole animation before an emitter ever sees a frame. Only a rate below
     * the animation's gives the emitter a gate of its own, which counts real
     * time like the animation's. A shortcut of
     * `set` on `performance.maxUpdateRate`, with the inheriting and the getter
     * of `warmUpMaxTicks`; the one in force is `effectiveMaxUpdateRate`.
     */
    public set maxUpdateRate(value: number | undefined) {
        this._setPerformance('performance.maxUpdateRate', 'maxUpdateRate', value)
    }
    public get maxUpdateRate(): number | undefined {
        return this._maxUpdateRateOverride
    }

    /** The simulation rate in force: the lower of this emitter's and the animation's. */
    public get effectiveMaxUpdateRate(): number {
        return Math.min(this._maxUpdateRateOverride ?? this.playback.maxUpdateRate, this.playback.maxUpdateRate)
    }

    /**
     * Write the simulation rate of this emitter, with no `set` in between;
     * `undefined`, or a value that is not positive, inherits.
     *
     * @internal For the instance's nodes (`instanceNodes`).
     */
    public writeMaxUpdateRate(value: number | undefined) {
        this._maxUpdateRateOverride =
            value !== undefined && ParameterTypeChecker.isPositiveNumber(value)
                ? sanitizeEmitterParameter('maxUpdateRate', value)
                : undefined
        this.refreshInheritedPerformance()
    }

    /**
     * A `set` of `performance.<name>` with the value sanitized as it always
     * was, so nothing is clipped twice; `undefined` holds the node with no
     * value in the overlay, which the emitter reads as inheriting
     * (`instanceNodes`), and any other value that is not a positive number is
     * told and not applied.
     */
    protected _setPerformance(
        path: 'performance.maxUpdateRate' | 'performance.warmUpMaxTicks',
        name: 'maxUpdateRate' | 'warmUpMaxTicks',
        value: number | undefined,
    ) {
        const playback = this.playback
        if (value !== undefined && playback.refusesPerformance(name, value)) return
        // Whole, in the instance's tick: the holders below are read from the overlay as it is when it is applied.
        if (playback.inTick) return playback.defer(`emitter.${name}`, () => this._setPerformance(path, name, value))
        if (value !== undefined) {
            this._shortcut(path).set(sanitizeEmitterParameter(name, value))
            return
        }
        const emitter = playback.emitters.indexOf(this)
        const holders = (playback.overlay?.holders ?? []).filter(
            (holder) =>
                holder.local !== undefined ||
                holder.emitter !== emitter ||
                holder.layer !== undefined ||
                holder.path !== path,
        )
        holders.push({ emitter, path, config: REMOVED })
        playback.overlay = { holders }
    }

    /**
     * Re-apply the effective rate to the frame gate, and decide whether the
     * emitter needs one: only when it runs slower than its animation. Called
     * when the animation's rate or this emitter's changes. An emitter that
     * stops needing its gate drops what it held, which is less than one
     * interval of its rate.
     */
    public refreshInheritedPerformance() {
        const rate = this.effectiveMaxUpdateRate
        this._gate.maxUpdateRate = rate
        // Intervals, not rates: `1 / x` does not always give `x` back, and an emitter that declares the
        // animation's own rate must not get a gate of its own for the last digit.
        const declared = this._maxUpdateRateOverride
        this._ownRate = declared !== undefined && 1 / declared > this.playback.minUpdateInterval
        if (!this._ownRate) {
            this._gate.reset()
            this._heldSec = 0
        }
    }

    /**
     * Whether this emitter still has warm-up time and ticks left to spend. The
     * time is compared with a tolerance: the steps add up in floating point,
     * and half a second at 60 Hz sums to a hair under it.
     */
    public get hasWarmUpBudget(): boolean {
        return (
            this._warmUpElapsed < this._simulateTime - WARM_UP_TIME_TOLERANCE_SECONDS &&
            this._warmUpTicks < this.effectiveWarmUpMaxTicks
        )
    }

    // ── Population ──────────────────────────────────────────────────────────

    public get numberOfParticles(): number {
        return this._aliveCount
    }

    /**
     * Read-only view of the live particles, in birth order. Used by tests and
     * adapters. Packed when it is read, with no gaps. It is the emitter's own
     * array, not a copy: kept from an earlier read and walked in the middle of
     * a step, it can hold `null` where a particle died in that step.
     */
    public get particles(): readonly ParticleItem[] {
        return this._packedParticles()
    }

    /** Read-only view of this emitter's Particle Layers, in compiled order. */
    public get layers(): readonly ParticleLayer[] {
        return this._layers
    }

    /** A layer by its host-supplied id (`ParticleLayerOptions.id`), or `undefined` when unknown. */
    public getLayer(id: string): ParticleLayer | undefined {
        return this._layers.find((layer) => layer.id === id)
    }

    /**
     * The handle of one of this emitter's nodes in this instance, by its path
     * from the emitter: `'emission.rate'`,
     * `'playback.startDelay'`. Throws a `PerseonConfigError` for a path an
     * emitter does not have.
     * @param generation the generation of the handle that asks for it (its
     * view, `EmitterView`); without it, the instance's own.
     */
    public option<P extends EmitterOptionPath>(
        path: P,
        generation: number = UNGUARDED,
    ): ParameterHandle<EmitterOptionType<P>> {
        return ParameterHandle.create(
            this.playback,
            { scope: 'emitter', emitter: this.playback.emitters.indexOf(this) },
            path,
            generation,
        )
    }

    /**
     * Number of currently-alive particles spawned from the given particle-type
     * id (`ParticleLayerOptions.id`). Returns 0 for unknown ids. Sums the counters
     * the layers keep incrementally, so it scans layers (a handful), never particles.
     */
    public getParticlesAliveById(particleId: string): number {
        let alive = 0
        for (const layer of this._layers) {
            if (layer.id === particleId) alive += layer.aliveCount
        }
        return alive
    }

    /** Shortcut of `option('capacity.maxAlive')`, read at the next birth. */
    public get maxPoolSize(): number {
        return this._pool.maxPoolSize
    }
    public set maxPoolSize(value: number) {
        this._shortcut('capacity.maxAlive').set(value)
    }

    /** Shortcut of `option('capacity.limitStrategy')`, read at the next birth. */
    public get particleLimitStrategy(): ParticleLimitStrategy {
        return this._particleLimitStrategy
    }
    public set particleLimitStrategy(value: ParticleLimitStrategy) {
        this._shortcut('capacity.limitStrategy').set(value)
    }

    /** Shortcut of `option('emission.spawnStrategy')`, read at the next birth. */
    public get particleSpawnStrategy(): ParticleSpawnStrategy {
        return this._particleSpawnStrategy
    }
    public set particleSpawnStrategy(value: ParticleSpawnStrategy) {
        this._shortcut('emission.spawnStrategy').set(value)
    }

    /** Whether this emitter (and its layers) are drawn. */
    public get visible(): boolean {
        return this._renderNode.visible
    }
    public set visible(value: boolean) {
        this._renderNode.visible = value
    }

    /**
     * Put this emitter back as it was built: its node and its layers drawn as
     * their options say, its emission transform and its layers' at 0, 0, and
     * its layers drawn in declaration order. Part of the return to the pool;
     * a draw order nobody moved costs nothing.
     *
     * @internal For the instance (`PlaybackInstance.backToTemplate`).
     */
    public backToTemplate() {
        this._renderNode.visible = this._initialVisible
        this.transformX = 0
        this.transformY = 0
        const layers = this._layers
        for (let i = 0; i < layers.length; i++) {
            layers[i].transformX = 0
            layers[i].transformY = 0
            layers[i].visible = layers[i].initialVisible
        }
        ParticleLayer.restoreDrawOrder(this, layers)
    }

    /**
     * Re-sequence the draw order of this emitter's layers. `layerIndices` lists
     * layer indices from bottom to top; layers left out keep their relative
     * order after the listed ones.
     */
    public setLayerOrder(layerIndices: number[]) {
        const ordered = layerIndices
            .map((index) => this._layers[index])
            .filter((layer): layer is ParticleLayer => layer !== undefined)
        const remaining = this._layers.filter((layer) => !ordered.includes(layer))
        ;[...ordered, ...remaining].forEach((layer, position) => {
            layer.zIndex = position
        })
    }

    // ── Animation-shared reads (what the compiled closures ask the emitter for) ──

    /** This emitter's own generator (`_rng`): not the one its particles draw from, which is `particleContext.rng`. */
    public getRng(): SeededRNG {
        return this._rng
    }

    /**
     * What a particle hook receives as `emitter`: this emitter's id and, as its
     * `playback`, the handle of the generation in force (`PerseonPlayback`),
     * which checks that generation on every call. One frozen object per
     * generation, built by the first hook that runs in it and the same for every
     * later one: kept past its generation, it is over as that handle is, and
     * whatever is asked of it does nothing and says so. An instance with no
     * handle (built by hand in a test) hands out itself.
     *
     * @internal For the hooks `ParticleItem` calls.
     */
    public get hookEmitter(): ParticleHookEmitter {
        const playback: ParticleHookPlayback = this.playback.handle ?? this.playback
        let hookEmitter = this._hookEmitter
        if (hookEmitter === null || hookEmitter.playback !== playback) {
            hookEmitter = this._hookEmitter = Object.freeze({ id: this.id, playback })
        }
        return hookEmitter
    }

    /** The context this emitter's particles run their operations with — see `ParticleProgramContext`. */
    public get particleContext(): ParticleProgramContext {
        return this._particleContext
    }

    /** Length of the `mem` a particle of this emitter needs, whatever its layer. */
    public get particleMemSize(): number {
        return this._particleMemSize
    }

    /** The animation's renderer — read by the compiled texture setters. */
    public get renderer(): IRenderer {
        return this.playback.renderer
    }

    /** Total simulated time of the animation, in seconds. */
    public get elapsedTotal(): number {
        return this.playback.elapsedTotal
    }

    public get gravity(): number {
        return this.playback.gravity
    }
    public get damping(): number {
        return this.playback.damping
    }
    public get dampingCoefficient(): number {
        return this.playback.dampingCoefficient
    }
    public get wind(): PointValue {
        return this.playback.wind
    }
    public get windVector(): VectorValue {
        return this.playback.windVector
    }
    public get windMagnitude(): number {
        return this.playback.windMagnitude
    }
    public get windAngle(): number {
        return this.playback.windAngle
    }

    /**
     * A parameter's current value as this emitter resolves it: its own
     * `'emitter'` locals first, then the playback's (`PerseonPlayback.readParameter`).
     *
     * @internal What a Linked source the compilation could not place reads
     * (`LinkedSourceScope`). The host reads a local with `param(id).current`.
     */
    public readParameter(name: string): number | string | undefined {
        return this._localParameters.has(name) ? this._localParameters.get(name) : this.playback.readParameter(name)
    }

    /**
     * Pin the `'emitter'` local at `slot` to `value`, held
     * now or not: a cycle that draws it, or a new reader of it, keeps the pin.
     *
     * @internal For `param(id)` of the playback, which pins every emitter.
     */
    public pinLocal(slot: number, value: number) {
        this._localParameters.pin(slot, value)
    }

    /**
     * Hand the `'emitter'` local at `slot` back to its strategy.
     *
     * @internal For `param(id)` of the playback.
     */
    public unpinLocal(slot: number) {
        this._localParameters.unpin(slot)
    }

    public getCompiledPointForce(id: string): CompiledPointForce | undefined {
        return this.playback.getCompiledPointForce(id)
    }

    public getRegionShape(regionId: string): IShape | null {
        return this.playback.getRegionShape(regionId)
    }

    /**
     * Whether `particle` is touching its kill region: true when its center or
     * any of its four AABB corners is inside the area. Both the kill check and the
     * region events read this single predicate, so a particle's containment is
     * computed once per frame regardless of how many of them are in play.
     *
     * Particles with no kill region (`killShape === null`) are never touching.
     */
    public isTouchingRegion(particle: ParticleItem): boolean {
        const area = particle.killShape
        if (area === null) return false
        return particleTouchesShape(particle, area)
    }

    /**
     * Whether `particle` should be culled by its kill region:
     *   - `inside`: killed as soon as it touches the region (any point inside).
     *   - `outside`: killed once it is fully outside (no point inside) —
     *     classic containment.
     * Particles with no kill region are never region-killed.
     *
     * Pass `touching` when the caller already computed containment this frame (the
     * update loop does, to detect region crossings) to skip recomputing it.
     */
    public isKilledByRegion(particle: ParticleItem, touching?: boolean) {
        if (particle.killShape === null) return false
        const isTouching = touching ?? this.isTouchingRegion(particle)
        return particle.killBehavior === 'inside' ? isTouching : !isTouching
    }

    /** Fire every event name bound to an emitter trigger. */
    public emitEmitterEvents(eventNames: string[], trigger: EmitterEventTrigger) {
        if (eventNames.length > 0) this.playback.emitEmitterEvents(this, eventNames, trigger)
    }

    /**
     * This emitter as an event names it, `{ id, index }` (as `PerseonEvent`
     * carries it): plain data, the same object in every event. Built at
     * its first event that some level hears.
     *
     * @internal For the instance (`emitEmitterEvents`, `emitParticleEvents`).
     */
    public get eventRef(): EventRef {
        return (this._eventRefs ??= this._buildEventRefs()).emitter
    }

    /**
     * One of its layers as an event names it, `{ id, index }`, `index` its
     * place in `layers`; `undefined` for a layer that is not this emitter's.
     *
     * @internal As `eventRef`.
     */
    public eventLayerRef(layer: ParticleLayer | null): EventRef | undefined {
        if (layer === null) return undefined
        const refs = (this._eventRefs ??= this._buildEventRefs())
        return refs.layers[this._layers.indexOf(layer)]
    }

    /** Frozen: an event hands them to the host, and none of them is written again. */
    protected _buildEventRefs(): { emitter: EventRef; layers: readonly EventRef[] } {
        return {
            emitter: Object.freeze({ id: this.id, index: this.playback.emitters.indexOf(this) }),
            layers: this._layers.map((layer, index) => Object.freeze({ id: layer.id, index })),
        }
    }

    /** Fire every event name bound to a particle trigger. */
    public emitParticleEvents(
        eventNames: readonly string[],
        trigger: ParticleEventTrigger,
        particle: ParticleItem,
        regionId?: string,
    ) {
        this.playback.emitParticleEvents(this, eventNames, trigger, particle, regionId)
    }

    /**
     * Point every live particle of this emitter that holds `from`, a region's
     * shape, at `to`, the one it was replaced with: a region's area is read in
     * the tick, and a particle takes its shape at birth.
     */
    public retargetRegion(from: IShape, to: IShape) {
        for (const particle of this._packedParticles()) {
            if (particle.killShape === from) particle.killShape = to
        }
    }

    /** Clear a removed point force's factor from every live particle of this emitter. */
    public forgetPointForce(id: string) {
        const node = pointForceFactorNode(id)
        for (const particle of this._packedParticles()) {
            const slot = particle['layer']?.compiledParameters.layout.slotOf(node, 'pointForceFactor')
            if (slot !== undefined) particle['mem'][slot] = 0
        }
    }

    // ── Programs ────────────────────────────────────────────────────────────

    /**
     * The programs this emitter runs, unit by unit (`unitProgram`).
     *
     * @internal For the playback's overlay and its tests.
     */
    public get programs(): EmitterPrograms {
        return {
            parameters: this._compiledParameters,
            listStateSlotCount: this._listSlots.listStateSlotCount,
            localParameters: this._localParameters.layout,
            layers: this._layers.map((layer) => layer.compiledParameters),
            marksAlive: (layer) => this._marksAlive(this._layers[layer]),
        }
    }

    /**
     * The marks of the Linked the particles alive in `layer` follow, read
     * from the `'linked'` slots of its program. Walks the live
     * particles: it runs when the overlay rebuilds, never in the tick.
     */
    protected _marksAlive(layer: ParticleLayer | undefined): ReadonlySet<number> {
        const marks = new Set<number>()
        if (layer === undefined || layer.aliveCount === 0) return marks
        const slots = layer.compiledParameters.layout.entries.filter((entry) => entry.role === 'linked')
        if (slots.length === 0) return marks
        for (const particle of this._packedParticles()) {
            if (particle['layer'] !== layer) continue
            for (const slot of slots) marks.add(particle['mem'][slot.index])
        }
        marks.delete(0)
        return marks
    }

    /**
     * Run `programs` from now on: the data's, or the ones its playback's
     * overlay rebuilt. A unit whose program does not change
     * keeps its state; a list memory goes on while its list does, by its key,
     * and the particles alive in a layer that changes layout are migrated.
     * Called by the playback, never in the middle of the tick.
     *
     * @internal
     */
    public usePrograms(programs: EmitterPrograms) {
        if (programs.parameters !== this._compiledParameters) {
            const previous = this._compiledParameters
            this._compiledParameters = programs.parameters
            this._scheduler.linkedRate = programs.parameters.linkedRate
            this._listSlots.listStateSlotCount = programs.listStateSlotCount
            migrateListState(
                this._listState,
                previous.listKeys,
                programs.parameters.listKeys,
                programs.listStateSlotCount,
            )
        }
        const heldBefore = this._localParameters.layout
        this._localParameters.useLayout(programs.localParameters)
        // A new reader of an `'emitter'` local draws it in the act, with this
        // emitter's RNG, if its cycle has drawn the others; if
        // not, the next cycle armed draws it with them. Never in the middle
        // of the tick: the playback defers a `set` asked in it.
        if (this._scheduler.hasArmedACycle && programs.localParameters !== heldBefore) {
            this._localParameters.drawNewlyHeld(heldBefore, this._rng)
            this._localParameters.updateLinked(this)
        }
        for (const program of programs.layers) {
            this._particleMemSize = Math.max(this._particleMemSize, program.layout.size)
        }
        // A hook that comes with the new programs may write an age from now on; one that goes
        // leaves the ages it wrote in place, so only a `reset()` turns the shortcut back on.
        this._hostMayWriteAge = this._ownParticleClass || layersCallHostHooks(programs.layers)
        if (this._hostMayWriteAge) this._oldestIsFirst = false
        const live = this._packedParticles()
        this._layers.forEach((layer, index) => {
            const previous = layer.compiledParameters
            const program = programs.layers[index]
            // A uniform force factor the layer no longer declares is 0 from the next tick.
            // Before the migration, which leaves the field of a Fixed factor alone: it has no slot.
            const dropped = previous.uniformForceFactors.filter(
                (factor) => !program.uniformForceFactors.includes(factor),
            )
            if (dropped.length > 0) {
                for (const particle of live) {
                    if (particle['layer'] !== layer) continue
                    for (const factor of dropped) particle[factor] = 0
                }
            }
            const regrouped = layer.useProgram(program)
            if (layer.aliveCount === 0 && !regrouped) return
            migrateLayerParticles(live, layer, previous, program, this._particleContext, this._particleMemSize)
            if (regrouped) this._drawAgain(layer)
        })
    }

    /**
     * Put the live particles of `layer` in its render group again, after the
     * layer rebuilt it: in the order its spawn strategy gave them, which a
     * `'random'` one cannot repeat.
     */
    protected _drawAgain(layer: ParticleLayer) {
        const particles = this._packedParticles()
        // `'front'` put each one before the older ones: the newest first.
        if (this._particleSpawnStrategy === 'front') {
            for (let i = particles.length - 1; i >= 0; i--) {
                if (particles[i]['layer'] === layer) layer.addParticle(particles[i], layer.size)
            }
            return
        }
        for (const particle of particles) {
            if (particle['layer'] === layer) layer.addParticle(particle, layer.size)
        }
    }

    /**
     * Give the particles alive in `layer` the `maxVelocity` of each block of
     * `options`: a cap is read in the tick, and the particle
     * operations read it from the particle, which takes it at birth.
     *
     * @internal For a `set` of the instance (`ParameterHandle`), never in the tick.
     */
    public applyLiveCaps(layer: ParticleLayer, options: ParticleLayerOptions) {
        const kinetics = options.kinetics?.maxVelocity ?? -1
        const scale = options.scale?.maxVelocity ?? -1
        const rotation = options.rotation?.maxVelocity ?? -1
        const alpha = options.alpha?.maxVelocity ?? -1
        for (const particle of this._packedParticles()) {
            if (particle['layer'] !== layer) continue
            particle.maxVelocityX = kinetics
            particle.maxVelocityY = kinetics
            particle.maxScaleVelocityX = scale
            particle.maxScaleVelocityY = scale
            particle.maxRotationVelocity = rotation
            particle.maxAlphaVelocity = alpha
        }
    }

    // ── Lifecycle ───────────────────────────────────────────────────────────

    /**
     * Arm this emitter for a play session: its seed for the session and an
     * empty session, then its start setters, and its emission open (or left
     * closed). Called by the playback's `_beginSession` once the session's
     * seeds are set and the `'playback'` locals drawn.
     *
     * The seed: in `'fixed'` mode its own; inheriting, one derived from the
     * playback's session seed (the declared one, or the session's variation
     * seed); in `'auto'` mode, one derived from the variation seed even when the
     * playback declares one. Derived by the emitter's id, so siblings never share
     * a stream and reordering the animation changes nothing; an emitter without
     * an id derives by its declaration index, stable only while the order is.
     * Its own generator starts from that seed, and the seeds of its births from
     * another one derived from it, so the two never share a sequence.
     */
    public begin(emit: boolean) {
        const playback = this.playback
        const seed =
            this._seedMode === 'fixed'
                ? this._fixedSeed
                : SeededRNG.deriveSeed(
                      this._seedMode === 'auto' ? playback.variationSeed : playback.sessionSeed,
                      this._derivationKey,
                  )
        this._rng.reseed(seed)
        this._birthBase = mixSeed32((seed ^ BIRTH_STREAM_SALT) >>> 0)
        this.reset()

        this._compiledParameters.onStartSetters.forEach((setter) =>
            setter({ emitter: this, rng: this._rng, listState: this._listState }),
        )

        this.spawn = emit
        this._scheduler.resetRepeatsRemaining()
        this._warmUpElapsed = 0
        this._warmUpTicks = 0
    }

    /**
     * One step of the animation, for this emitter. In the warm-up it only
     * steps while it has warm-up left, and spends it. Then, with a rate of its
     * own, its gate counts the real time and the simulated time waits until it
     * opens; without one, it steps by the animation's step as it is. The
     * render groups are synced by the animation at the end of its step
     * (`syncLayers`), not here.
     *
     * @internal For its playback (`PlaybackInstance`).
     * @param realSec the real time the animation's step covers.
     * @param stepSec the simulated time of the animation's step.
     * @param warmUp whether the step is part of the pre-roll.
     */
    public tick(realSec: number, stepSec: number, warmUp: boolean) {
        if (warmUp) {
            if (!this.hasWarmUpBudget) return
            this._warmUpElapsed += stepSec
            this._warmUpTicks += 1
        }
        if (this._ownRate) {
            this._heldSec += stepSec
            if (this._gate.advance(realSec) === 0) return
            stepSec = this._heldSec
            this._heldSec = 0
        }
        this._step(stepSec, warmUp)
    }

    /**
     * One step of this emitter: linked local parameters and the emitter's
     * Linked `rate` / `duration`, emission, and the particle loop.
     *
     * @param warmUp whether the step is part of the pre-roll. It changes one
     * thing: the terminal `onFinished` edge is not spent there — see below.
     */
    protected _step(frameElapsedSec: number, warmUp: boolean) {
        // Linked local parameters refresh before anything else in this tick
        // reads their values, in topological order. Fixed, Range and Random
        // list values were already sampled at their scope's transition moment.
        this._localParameters.updateLinked(this)

        // Then a Linked `rate` / `duration`, before the scheduler reads them:
        // read after it, the first tick saw no rate and closed the cycle.
        const updaters = this._compiledParameters.onUpdateSetters
        if (updaters.length > 0) {
            const updateOptions = (this._updateOptions ??= {
                emitter: this,
                rng: this._rng,
                listState: this._listState,
                elapsedSec: 0,
            })
            updateOptions.elapsedSec = frameElapsedSec
            for (let i = 0; i < updaters.length; i++) updaters[i](updateOptions)
        }

        // The births and the particle loop run host listeners, and one that
        // throws leaves the step there. On the way out the list is packed; the
        // animation syncs the groups all the same, so none is left drawn dead,
        // and the error still leaves this method.
        const nested = this._stepping
        try {
            // Where the ages of the births of this step count back from (`_traceOrigin`). A step asked from
            // a listener inside this one (an `update()` there) puts the outer one's back when it is done.
            if (nested) this._outerStepEndTime = this.stepEndTime
            this._stepping = true
            this.stepEndTime = this.playback.elapsedTotal

            // Retirements outside a step may have left slots empty.
            this._compact()
            if (this._aliveCount > 0) this._needsSync = true

            // Written once per tick: every particle below gets the same context, and
            // a particle born in the step gets its age for its own first advance. A
            // host callback can re-enter this method (a `start()` that warms up),
            // so the value found on entry is put back after the births.
            const particleContext = this._particleContext
            const outerElapsedSec = particleContext.elapsedSec
            particleContext.elapsedSec = frameElapsedSec

            // The live particles first, by the whole step, also inside the start
            // delay: a particle that has lived its lifetime, or that its region
            // kills, is retired in the step it happens and never drawn so.
            //
            // Backwards, as always: a death empties the slot of the particle in
            // hand, so the slots still ahead keep their particles where they were.
            // For the listeners the public API can reach, the empty slots sit at
            // the current index or above it, so a packing asked in the middle (a
            // listener reading `particles`) only moves particles already visited.
            const slots = this._liveParticles
            for (let i = slots.length - 1; i >= 0; i--) {
                const particleItem = slots[i]
                // Only a listener that emptied the list in the middle of the loop leaves a slot like this.
                if (!particleItem) continue
                particleItem.updatePhysics(particleContext)
                // A host callback of the update may have retired it already.
                if (slots[i] !== particleItem) continue
                // The checks of `_retireIfDone`, the lifetime one written out: this is the hot path.
                if (particleItem.killShape !== null) this._retireIfDone(i, particleItem)
                else if (particleItem.currentLife >= particleItem.lifetime) this._killParticle(i)
            }

            // Then the births of the step, each at its instant: the deaths above
            // have already made room for them. Each one advances by its age alone
            // and passes its own checks (`_spawnParticle`).
            this._scheduler.advance(frameElapsedSec)
            particleContext.elapsedSec = outerElapsedSec
            this._endStepTime(nested)
        } catch (error) {
            this._endStepTime(nested)
            try {
                this._settleBrokenStep()
            } catch {
                // The step's own error is the one to report.
            }
            throw error
        }

        this._compact()

        // At the end of the step, so a listener reading the emitter sees the
        // finished step. The render groups are synced after it, at the end of
        // the animation's step.
        //
        // Warm-up is excluded, unlike `onEmitStart` / `onEmitStop`, and the
        // difference is that this edge is TERMINAL: it is delivered once, and a
        // pre-roll long enough to outlive a short burst would spend it before
        // the animation had drawn a single frame — the host is told the effect
        // is over at the moment it loads, and never told again. Held back, the
        // edge is still there on the first real frame, which is where an
        // observer can act on it. `PerseonPlayback` withholds its own finished
        // notification through warm-up for the same reason, and the two levels
        // describing the same moment differently is its own bug.
        if (warmUp) return

        const finished = this.isFinished
        if (finished && !this._wasFinished) {
            // The animation syncs the groups after its step; a listener of the end sees them up to date.
            this.syncLayers()
            this.emitEmitterEvents(this._compiledParameters.events.onFinished, 'onFinished')
        }
        this._wasFinished = finished
    }

    /** The births of a step are over: a step it was nested in gets its `stepEndTime` back. */
    protected _endStepTime(nested: boolean) {
        this._stepping = nested
        if (nested) this.stepEndTime = this._outerStepEndTime
    }

    /**
     * At the end of the warm-up, an emitter with a rate of its own steps once
     * more by the time its gate still holds, and empties the gate, so the
     * warm-up covers its whole time and the first frame does not inherit the
     * rest. Does nothing for an emitter that has no gate of its own.
     *
     * @internal For its playback (`PlaybackInstance`).
     */
    public releaseHeldWarmUp() {
        if (!this._ownRate) return
        const held = this._heldSec
        this._heldSec = 0
        this._gate.reset()
        if (held > 0) this._step(held, true)
    }

    /** Top up to `ensureAliveCount` right after warm-up. */
    public fillEnsureAliveCount() {
        const expectedMinParticles = Math.min(this._pool.maxPoolSize, this._ensureAliveCount)
        if (this._ensureAliveCount > 0 && this._aliveCount < expectedMinParticles) {
            const toSpawn = expectedMinParticles - this._aliveCount
            // Births only run while there are free slots, so nothing is evicted
            // here. Born at the end of the warm-up, with an age of 0: they do not
            // advance, but one with no lifetime, or inside a region that kills,
            // is retired at once and leaves its slot empty. The births mark the
            // groups as behind (`_addParticle`).
            for (let i = 0; i < toSpawn; i++) this._spawnParticle(false)
            this._compact()
        }
    }

    /**
     * Empty the session: frame gate, scheduler, list memory, particles and the
     * count of births. It draws nothing and leaves the generator alone: `begin`
     * reseeds it when the next session starts.
     */
    public reset() {
        this._gate.reset()
        this._heldSec = 0
        this.stepEndTime = 0
        this._stepping = false
        this._scheduler.reset()
        this._wasFinished = false
        this._births = 0

        // A reset is a replay: the lists have to start where they started the
        // first time, or a fixed seed reproduces everything except which item
        // each list hands out.
        for (const slot of this._listState) slot.length = 0
        for (const slot of this._layerSelectionState) slot.length = 0
        this._layers.forEach((layer) => layer.resetListState())
        this._warmUpElapsed = 0
        this._warmUpTicks = 0

        // A reset is a fresh session: rewind the lists. The `'emitter'` locals
        // draw again when the next cycle is armed.
        this._localParameters.resetState()

        try {
            this._liveParticles.forEach((particle) => {
                if (particle !== null) this._pool.return(particle)
            })
        } finally {
            this._liveParticles.length = 0
            this._aliveCount = 0
            this._firstLive = 0
            // `removeAll` takes every particle off the groups, the retired ones too.
            this._needsSync = false
            // An empty list keeps its ages in order until the host can write one.
            this._oldestIsFirst = !this._hostMayWriteAge
            this._layers.forEach((layer) => layer.removeAll())
        }
    }

    /**
     * Keep `_listState` packed and exactly as long as the compiler asked for,
     * and empty every slot from `from` on.
     */
    protected _resizeListState(from: number = 0) {
        const required = this._listSlots.listStateSlotCount
        while (this._listState.length < required) this._listState.push([])
        this._listState.length = required
        for (let slot = from; slot < required; slot++) this._listState[slot].length = 0
    }

    public destroy() {
        this.reset()
        this._pool.destroy()
        this._localParameters.clear()
        this._layers.forEach((layer) => layer.destroy())
        this._renderNode.destroy()
    }

    // ── Internals ───────────────────────────────────────────────────────────

    /**
     * Draw the `'emitter'` locals this emitter reads with its RNG, then
     * evaluate the Linked ones, both in topological order.
     */
    protected _drawEmitterLocals() {
        this._localParameters.draw(this._rng)
        this._localParameters.updateLinked(this)
    }

    /**
     * One birth. Every attempt takes the next number of the session, the
     * dropped ones too, and the seed of particle n is `streamSeed` of the
     * session's base and n: what it draws does not depend on what the births
     * before it drew, nor on how many of them a full pool dropped. With the
     * pool full, the limit strategy makes room first (or drops the birth), with
     * a rank taken from that seed; then the generator of the births is reseeded
     * with it, and the particle draws everything from it: its layer first, then
     * its own seed and its birth values, and last whatever the game's hooks ask
     * of it. The depth of its insertion (`'random'` spawn strategy) is taken from
     * the seed itself, so it moves none of those draws.
     *
     * Born, it advances by its age alone (never 0 from the scheduler; the top-up
     * to `ensureAliveCount`, born with 0, does not advance) and
     * passes the same checks as a live particle: one that has already lived
     * its lifetime, or that its region kills, is retired before it is ever
     * drawn, with its events in their order (birth, region, death).
     *
     * @param scheduled whether the scheduler hands the birth, with its age in
     * `birthAge`; any other birth is born with an age of 0. The age is read
     * there rather than passed: a decimal number handed to a call is boxed.
     */
    protected _spawnParticle(scheduled: boolean) {
        const ageSec = scheduled ? this._scheduler.birthAge : 0
        const seed = streamSeed(this._birthBase, this._births++)
        const pool = this._pool
        if (pool.totalUsed >= pool.maxPoolSize) {
            const evictIndex = this._slotToEvict(seed)
            if (evictIndex === -1) return
            this._killParticle(evictIndex)
            // A listener of the death may have run a birth of its own, which took the room.
            if (pool.totalUsed >= pool.maxPoolSize) return
        }

        // After the eviction, whose listeners may have run births that reseed it.
        const rng = this._birthRng
        rng.reseed(seed)
        // The layer, not just its compilation: the particle's setters read the
        // list memory that belongs to this layer instance, and it is what the
        // particle routes itself back to when it dies.
        const layer = this._layers[this._selectLayerIndex(rng, this._layerSelectionState)]
        // From the seed of the birth, not from the generator: neither the draws of the
        // game's hooks nor the strategy itself can move the values the particle gets.
        const insertDraw =
            this._particleSpawnStrategy === 'random' ? mixSeed32((seed ^ INSERT_DEPTH_SALT) >>> 0) / 0x100000000 : 0

        // Where it starts from: the three levels of the transform and, once a `traceTo` has drawn a path in
        // the session, each level at its point of the way for the instant of the birth (`_traceOrigin`).
        const playback = this.playback
        this.birthX = layer.transformX + this.transformX + playback.transformX
        this.birthY = layer.transformY + this.transformY + playback.transformY
        if (playback.tracing) this._traceOrigin(layer, scheduled)

        const birthOptions = this._birthOptions ?? (this._birthOptions = { layer, emitter: this })
        birthOptions.layer = layer
        const particle = pool.get(birthOptions)
        if (particle === undefined) return
        this._addParticle(particle, layer, insertDraw)

        // A listener of the birth may have retired it, or packed the list.
        let slot = this._slotOf(particle)
        if (slot === -1) return
        if (ageSec > 0) {
            // Of the same shape as the context the live particles get: `updatePhysics` sees one kind of object.
            const advance = (this._firstAdvance ??= createParticleProgramContext(this))
            advance.elapsedSec = ageSec
            particle.updatePhysics(advance)
            slot = this._slotOf(particle)
            if (slot === -1) return
        }
        this._retireIfDone(slot, particle)
    }

    /**
     * Move the origin of the birth in hand along the paths `traceTo` drew:
     * each level of the transform goes from where it is now to where its path
     * was at the instant of the birth, the end of the playback's step less the
     * age. That is the end of this emitter's step too, also when it steps by
     * several frames at once with a rate of its own. Between two points of a
     * path the origin moves in a straight line; before the oldest point kept it
     * is at that point, after the newest at the newest. A level whose calls
     * are still waiting to be timed (they came in during this step) has not
     * left the point it was at.
     *
     * The births of a step come in order of instant and nearly all of them
     * fall in the last few points, so each search walks back from the newest.
     * One method that reads the age itself, with the three levels in one loop
     * and no call inside: a decimal number handed to a call, or alive across
     * one, is boxed.
     */
    protected _traceOrigin(layer: ParticleLayer, scheduled: boolean) {
        const playback = this.playback
        const time = this.stepEndTime - (scheduled ? this._scheduler.birthAge : 0)
        for (let level = 0; level < 3; level++) {
            const holder = level === 0 ? layer : level === 1 ? this : playback
            const path = holder.transformPath
            if (path === null) continue
            let x: number
            let y: number
            const count = path.count
            if (count === 0) {
                if (path.pending === 0) continue
                x = path.fromX
                y = path.fromY
            } else {
                const ts = path.ts
                const xs = path.xs
                const ys = path.ys
                const newest = (path.head + count - 1) & PATH_MASK
                // The newest point at or before the instant, or the oldest one when they are all after it.
                let slot = newest
                for (let older = count - 1; older > 0 && ts[slot] > time; older--) slot = (slot - 1) & PATH_MASK
                if (slot === newest || ts[slot] > time) {
                    x = xs[slot]
                    y = ys[slot]
                } else {
                    const next = (slot + 1) & PATH_MASK
                    const u = (time - ts[slot]) / (ts[next] - ts[slot])
                    x = xs[slot] + (xs[next] - xs[slot]) * u
                    y = ys[slot] + (ys[next] - ys[slot]) * u
                }
            }
            this.birthX += x - holder.transformX
            this.birthY += y - holder.transformY
        }
    }

    /**
     * The simulated time at which its step in course, or its last one, ends:
     * what the age of a birth counts back from. Written as each step begins,
     * so an `update()` asked from a listener inside it does not move it.
     *
     * @internal For the paths of `traceTo`.
     */
    public stepEndTime: number = 0
    /** Whether a step of this emitter is placing its births, and the end of it while a nested one runs. */
    protected _stepping: boolean = false
    protected _outerStepEndTime: number = 0

    /**
     * The oldest instant a birth of this emitter may still ask the paths of
     * `traceTo` for: the end of its last step. Written by `prunePaths`.
     *
     * @internal For the paths of `traceTo`.
     */
    public pathHorizon: number = 0

    /**
     * At the start of a step of its playback, drop the points of the paths it
     * reads that it can no longer ask for: its next step only places births
     * after the end of its last one, however many frames a rate of its own
     * holds. Its playback's path waits for every emitter
     * (`PlaybackInstance._advancePaths`).
     *
     * @internal For its playback, while a `traceTo` has drawn a path.
     */
    public prunePaths() {
        this.pathHorizon = this.stepEndTime
        this.transformPath?.prune(this)
        for (let i = 0; i < this._layers.length; i++) this._layers[i].transformPath?.prune(this)
    }

    /**
     * Empty the paths of `traceTo` of this emitter and of its layers.
     *
     * @internal For its playback, when a session is emptied.
     */
    public clearPaths() {
        this.transformPath?.clear()
        for (const layer of this._layers) layer.transformPath?.clear()
    }

    /** The slot of a particle just born: the last one, unless a listener moved it; -1 once it is gone. */
    protected _slotOf(particle: ParticleItem): number {
        const slots = this._liveParticles
        const last = slots.length - 1
        return slots[last] === particle ? last : slots.indexOf(particle)
    }

    /**
     * Retire the particle in `slot` if it has lived its lifetime or its region
     * kills it. Region crossings are resolved before the kill check so a
     * particle culled by its region still reports the crossing that killed it —
     * with `inside`, onRegionEnter and onDeath fire the same step, in that
     * order. Particles with no kill region skip this entirely.
     */
    protected _retireIfDone(slot: number, particle: ParticleItem) {
        const touching = particle.killShape !== null ? this._updateRegionCrossing(particle) : false
        if (particle.currentLife >= particle.lifetime || this.isKilledByRegion(particle, touching)) {
            this._killParticle(slot)
        }
    }

    /**
     * @param layer the one the particle was born into — handed in rather than
     * read back off the particle, which types it as nullable for the stretch it
     * spends in the pool.
     * @param insertDraw a number in [0, 1) taken from the birth's seed, read by the `'random'` strategy.
     */
    protected _addParticle(particle: ParticleItem, layer: ParticleLayer, insertDraw: number) {
        // `_liveParticles` drives physics only; its order does not affect the
        // z-order (that lives in the per-layer render groups), so append.
        this._liveParticles.push(particle)
        this._aliveCount += 1
        this._needsSync = true

        // Insertion index is relative to the particle's own layer group — the
        // spawn strategy decides where inside that layer's container it draws,
        // from a number taken from the particle's seed when it is `'random'`.
        layer.addParticle(particle, spawnInsertIndex(this._particleSpawnStrategy, layer.size, insertDraw))

        // Emitted last: the listener sees a particle already live and counted.
        if (particle.events.onSpawn.length > 0) {
            this.emitParticleEvents(particle.events.onSpawn, 'onSpawn', particle)
        }
    }

    /**
     * The slot of the live particle a full pool evicts for a birth, or -1 when
     * the strategy drops the birth instead (`preventNew`) or nothing is alive.
     * @param birthSeed the seed of that birth: `killRandom` takes its rank from it.
     */
    protected _slotToEvict(birthSeed: number): number {
        if (this._aliveCount === 0) return -1
        const strategy = this._particleLimitStrategy
        if (strategy === 'killOldest') {
            const first = this._firstLiveSlot()
            return this._oldestIsFirst ? first : oldestParticleIndex(this._liveParticles, first)
        }
        if (strategy === 'killRandom') {
            // A rank among the live particles, as it always was: before the first
            // empty slot it is the slot itself, past it the list is packed first.
            const rank = randomEvictionRank(this._aliveCount, birthSeed)
            if (this._liveParticles.length > this._aliveCount && rank >= this._firstHole) this._compact()
            return rank
        }
        return -1
    }

    /** The first slot of `_liveParticles` that holds a particle; its length when none does. */
    protected _firstLiveSlot(): number {
        const slots = this._liveParticles
        let slot = this._firstLive
        while (slot < slots.length && slots[slot] === null) slot++
        return (this._firstLive = slot)
    }

    protected _killParticle(index: number) {
        if (index < 0 || index >= this._liveParticles.length) return
        const particle = this._liveParticles[index]
        if (particle === null) return

        // Emitted before `_pool.return()` below, which resets the item and clears
        // its ids — after that the payload would carry a blank particle.
        //
        // With listeners the particle is retired even if one of them throws: left
        // live and expired, it would be killed again, and announced again, every
        // frame. The error still leaves this method. Only this branch has a `try`.
        if (particle.events.onDeath.length > 0) {
            try {
                this.emitParticleEvents(particle.events.onDeath, 'onDeath', particle)
            } finally {
                // A listener that read `particles` packed the list: the particle may have moved.
                const slot = this._liveParticles[index] === particle ? index : this._liveParticles.indexOf(particle)
                // Not found: something the listener did already took it off the list.
                if (slot !== -1) this._retireParticle(slot, particle)
            }
            return
        }

        this._retireParticle(index, particle)
    }

    /**
     * Take `particle` out of the live list (its slot is left empty), off its
     * render group and back to the pool, in that order.
     */
    protected _retireParticle(slot: number, particle: ParticleItem) {
        const noHoleYet = this._liveParticles.length === this._aliveCount
        this._liveParticles[slot] = null
        this._aliveCount -= 1
        if (noHoleYet || slot < this._firstHole) this._firstHole = slot
        this._needsSync = true
        // Removed before `return()` resets the item and drops its layer.
        particle['layer']?.removeParticle(particle)

        this._pool.return(particle)
    }

    /**
     * Pack the empty slots out of `_liveParticles` in one pass, keeping the
     * order of the particles. Moves only the slots from the first empty one on,
     * and allocates nothing.
     */
    protected _compact() {
        if (this._liveParticles.length === this._aliveCount) return
        const slots = this._liveParticles
        let write = this._firstHole
        for (let read = write + 1; read < slots.length; read++) {
            const particle = slots[read]
            if (particle !== null) slots[write++] = particle
        }
        slots.length = write
        this._firstLive = 0
    }

    /** `_liveParticles` packed, with no empty slot: what a reader outside the step walks. */
    protected _packedParticles(): ParticleItem[] {
        this._compact()
        return this._liveParticles as ParticleItem[]
    }

    /**
     * Sync every layer's render group with its particles, if a step or a
     * retirement left them behind; otherwise it does nothing. Called by the
     * animation once at the end of each of its steps, and once at the end of
     * the warm-up.
     *
     * @internal For its playback (`PlaybackInstance`).
     */
    public syncLayers() {
        if (!this._needsSync) return
        this._needsSync = false
        const layers = this._layers
        // Every layer is synced even if one throws; the first error is rethrown at the end.
        let failed = false
        let firstError: unknown
        for (let i = 0; i < layers.length; i++) {
            try {
                layers[i].syncFrame()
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
     * What a step a listener broke off leaves behind: a packed list (the
     * animation syncs the groups after it). The particles the loop had
     * not reached were not stepped, so the ages may no longer run in birth
     * order: `killOldest` scans them until the next `reset()`.
     */
    protected _settleBrokenStep() {
        // The births before the break may have put particles in the groups already.
        this._needsSync = true
        this._oldestIsFirst = false
        this._compact()
    }

    /**
     * Fire the particle's region events for this frame and refresh its crossing
     * state. Only a change of side triggers: outside→inside is `onRegionEnter`,
     * inside→outside is `onRegionExit`.
     * @returns the particle's containment this frame, for the kill check to reuse.
     */
    protected _updateRegionCrossing(particle: ParticleItem): boolean {
        const touching = this.isTouchingRegion(particle)
        if (touching === particle.wasInsideKillRegion) return touching

        // Written before the emit: if a listener throws, the crossing is already
        // noted and the next frame does not announce it again.
        particle.wasInsideKillRegion = touching
        const events = touching ? particle.events.onRegionEnter : particle.events.onRegionExit
        if (events.length > 0) {
            this.emitParticleEvents(
                events,
                touching ? 'onRegionEnter' : 'onRegionExit',
                particle,
                particle.killRegionId ?? undefined,
            )
        }
        return touching
    }
}
