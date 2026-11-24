import { ParticleItem } from './ParticleItem'
import { ParticleLayer } from './ParticleLayer'
import { ParameterHandle, UNGUARDED } from './ParameterHandle'
import { ParticlePool } from './ParticlePool'
import { EmissionScheduler } from './EmissionScheduler'
import { FrameGate } from './FrameGate'
import { particleIndexToEvict, spawnInsertIndex } from './particleLimitStrategies'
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
import { SeededRNG } from '../utils/SeededRNG'
import type { EmitterEventTrigger, ParticleEventTrigger } from '../events'
import type { RandomListSlotAllocator, RandomListState } from '../types'
import type { IRenderNode, IRenderer, IShape } from '../rendering'
import type {
    CompiledEmitterParameters,
    CompiledParticleInitOptions,
    CompiledPointForce,
    EmitterOptions,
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

    protected _rng: SeededRNG
    /**
     * The generator's next draw, as a function: what the spawn and limit strategies
     * take. Reads `_rng` on every call, so a reseed that replaces it is followed.
     */
    protected readonly _nextRandom = () => this._rng.next()
    /**
     * What a birth hands the pool, built at the first birth and refilled with the
     * layer on every one. The particle reads it inside `init` and keeps nothing.
     */
    protected _birthOptions: CompiledParticleInitOptions | null = null
    /**
     * What every operation of this emitter's particles receives, built once
     * and reused for every particle and tick. Its `rng` follows `_rng`.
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
    /**
     * Seed to return to when a session begins. `undefined` means this emitter does
     * not replay: either it asked for `'auto'`, or it inherits from an unseeded animation.
     */
    protected _initialRngSeed: number | undefined
    /** Kept so an inherited seed can be re-derived when the playback is reseeded. */
    protected _randomness: EmitterOptions['randomness']
    /**
     * What this emitter's seed is derived from: its id, or its declaration index
     * when it has none. Fixed when it is built, so a reseed derives every emitter
     * from its own key.
     */
    protected readonly _derivationKey: string

    /** This emitter's own frame gate (`performance.maxUpdateRate`). Simulated
     *  time is the animation's, read through `elapsedTotal`. */
    protected _gate: FrameGate = new FrameGate()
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

    protected _liveParticles: ParticleItem[] = []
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
            spawnParticle: () => this._spawnParticle(),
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

        // RNG. No declared mode means "inherit": a seed derived from the animation's,
        // so the whole animation replays while each emitter still runs its own stream.
        this._randomness = options.randomness
        // The playback pushes this emitter once built, so its length is our index.
        this._derivationKey = options.id ?? String(playback.emitters.length)
        const seedMode = options.randomness?.seedMode
        this._initialRngSeed =
            seedMode === 'fixed'
                ? sanitizeEmitterParameter('seed', options.randomness?.seed ?? 0)
                : seedMode === 'auto'
                  ? undefined
                  : playback.deriveEmitterSeed(this._derivationKey)
        this._rng = this._initialRngSeed !== undefined ? new SeededRNG(this._initialRngSeed) : new SeededRNG()
        this._particleContext = createParticleProgramContext(this, this._rng)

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
        return this.isExhausted && this._liveParticles.length === 0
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
     * the whole animation before an emitter ever sees a frame. A shortcut of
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
        if (value !== undefined && !ParameterTypeChecker.isPositiveNumber(value)) {
            return playback.reportPerformanceRefused(name, value)
        }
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

    /** Re-apply the effective rate to the frame gate. Called when the animation's changes. */
    public refreshInheritedPerformance() {
        this._gate.maxUpdateRate = this.effectiveMaxUpdateRate
    }

    /** Whether this emitter still has warm-up time and ticks left to spend. */
    public get hasWarmUpBudget(): boolean {
        return this._warmUpElapsed < this._simulateTime && this._warmUpTicks < this.effectiveWarmUpMaxTicks
    }

    // ── Population ──────────────────────────────────────────────────────────

    public get numberOfParticles(): number {
        return this._liveParticles.length
    }

    /** Read-only view of the live particles. Used by tests and adapters. */
    public get particles(): readonly ParticleItem[] {
        return this._liveParticles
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
     * Whether `particle` is touching its assigned region: true when its center or
     * any of its four AABB corners is inside the area. Both the kill check and the
     * region events read this single predicate, so a particle's containment is
     * computed once per frame regardless of how many of them are in play.
     *
     * Particles with no region (`regionShape === null`) are never touching.
     */
    public isTouchingRegion(particle: ParticleItem): boolean {
        const area = particle.regionShape
        if (area === null) return false
        return particleTouchesShape(particle, area)
    }

    /**
     * Whether `particle` should be culled by its assigned region:
     *   - `killInside`: killed as soon as it touches the region (any point inside).
     *   - `killOutside` (default): killed once it is fully outside (no point
     *     inside) — classic containment.
     * Particles with no region are never region-killed.
     *
     * Pass `touching` when the caller already computed containment this frame (the
     * update loop does, to detect region crossings) to skip recomputing it.
     */
    public isKilledByRegion(particle: ParticleItem, touching?: boolean) {
        if (particle.regionShape === null) return false
        const isTouching = touching ?? this.isTouchingRegion(particle)
        return particle.regionBehavior === 'killInside' ? isTouching : !isTouching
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
        for (const particle of this._liveParticles) {
            if (particle.regionShape === from) particle.regionShape = to
        }
    }

    /** Clear a removed point force's factor from every live particle of this emitter. */
    public forgetPointForce(id: string) {
        const node = pointForceFactorNode(id)
        for (const particle of this._liveParticles) {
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
        for (const particle of this._liveParticles) {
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
        this._layers.forEach((layer, index) => {
            const previous = layer.compiledParameters
            const program = programs.layers[index]
            // A uniform force factor the layer no longer declares is 0 from the next tick.
            // Before the migration, which leaves the field of a Fixed factor alone: it has no slot.
            const dropped = previous.uniformForceFactors.filter(
                (factor) => !program.uniformForceFactors.includes(factor),
            )
            if (dropped.length > 0) {
                for (const particle of this._liveParticles) {
                    if (particle['layer'] !== layer) continue
                    for (const factor of dropped) particle[factor] = 0
                }
            }
            const regrouped = layer.useProgram(program)
            if (layer.aliveCount === 0 && !regrouped) return
            migrateLayerParticles(
                this._liveParticles,
                layer,
                previous,
                program,
                this._particleContext,
                this._particleMemSize,
            )
            if (regrouped) this._drawAgain(layer)
        })
    }

    /**
     * Put the live particles of `layer` in its render group again, after the
     * layer rebuilt it: in the order its spawn strategy gave them, which a
     * `'random'` one cannot repeat.
     */
    protected _drawAgain(layer: ParticleLayer) {
        const particles = this._liveParticles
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
        for (const particle of this._liveParticles) {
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
     * Arm this emitter for a play session: back to its seed and an empty session,
     * then its start setters, and its emission open (or left closed). Called by
     * the playback's `_beginSession` once the `'playback'` locals are drawn.
     */
    public begin(emit: boolean) {
        if (this._initialRngSeed !== undefined) {
            this._rng.reseed(this._initialRngSeed)
        }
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
     * One frame of this emitter: its own frame gate, then linked local
     * parameters and the emitter's Linked `rate` / `duration`, emission, the
     * particle loop, and the visual sync of every layer.
     *
     * @param warmUp whether this frame is part of the pre-roll. It changes one
     * thing: the terminal `onFinished` edge is not spent there — see below.
     */
    public update(deltaMS: number, warmUp: boolean = false) {
        const frameElapsedSec = this._gate.advance(deltaMS)
        if (frameElapsedSec === 0) return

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
            updateOptions.rng = this._rng
            updateOptions.elapsedSec = frameElapsedSec
            for (let i = 0; i < updaters.length; i++) updaters[i](updateOptions)
        }

        // While the start delay counts down there is no spawning, no physics and
        // no visual sync.
        if (!this._scheduler.update(frameElapsedSec)) return

        // Written once per tick: every particle below gets the same context. A
        // host callback can re-enter this method (a `start()` that warms up),
        // so the value found on entry is put back after the loop.
        const particleContext = this._particleContext
        const outerElapsedSec = particleContext.elapsedSec
        particleContext.elapsedSec = frameElapsedSec

        for (let i = this._liveParticles.length - 1; i >= 0; i--) {
            const particleItem = this._liveParticles[i]

            // Region crossings are resolved before the kill check so a particle
            // culled by its region still reports the crossing that killed it —
            // with `killInside`, onRegionEnter and onDeath fire the same frame,
            // in that order. Particles with no region skip this entirely.
            const touching = particleItem.regionShape !== null ? this._updateRegionCrossing(particleItem) : false

            if (particleItem.currentLife >= particleItem.lifetime || this.isKilledByRegion(particleItem, touching)) {
                this._killParticle(i)
                continue
            }
            particleItem.updatePhysics(particleContext)
        }
        particleContext.elapsedSec = outerElapsedSec

        // Visual sync — each layer flushes its own particles to the backend.
        for (const layer of this._layers) layer.syncFrame()

        // After the sync, so a listener reading the emitter sees the finished
        // frame rather than one mid-flush.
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
            this.emitEmitterEvents(this._compiledParameters.events.onFinished, 'onFinished')
        }
        this._wasFinished = finished
    }

    /**
     * One warm-up slice: simulates only while this emitter still has
     * `simulateTime` budget left, so emitters with different warm-up lengths can
     * be stepped together by the playback.
     * @returns whether the emitter simulated this slice.
     */
    public warmUpStep(deltaMS: number): boolean {
        if (!this.hasWarmUpBudget) return false
        this._warmUpElapsed += deltaMS / 1000
        this._warmUpTicks += 1
        this.update(deltaMS, true)
        return true
    }

    /** Top up to `ensureAliveCount` right after warm-up. */
    public fillEnsureAliveCount() {
        const expectedMinParticles = Math.min(this._pool.maxPoolSize, this._ensureAliveCount)
        if (this._ensureAliveCount > 0 && this._liveParticles.length < expectedMinParticles) {
            const toSpawn = expectedMinParticles - this._liveParticles.length
            for (let i = 0; i < toSpawn; i++) this._spawnParticle()
        }
    }

    /**
     * Re-derive this emitter's seed from the playback's current one. Called when
     * a pooled playback is replayed: without it every reuse would replay the
     * same stream, which is exactly what the per-playback seed exists to avoid.
     *
     * An emitter with its own `'fixed'` or `'auto'` mode is untouched — it
     * declared that it does not inherit.
     */
    public reseedFromAnimation() {
        if (this._randomness?.seedMode === 'fixed' || this._randomness?.seedMode === 'auto') return
        this._initialRngSeed = this.playback.deriveEmitterSeed(this._derivationKey)
        this._rng = this._initialRngSeed !== undefined ? new SeededRNG(this._initialRngSeed) : new SeededRNG()
        this._particleContext.rng = this._rng
    }

    /**
     * Empty the session: frame gate, scheduler, list memory and particles. It
     * draws nothing and leaves the RNG alone: `begin` rewinds it when the next
     * session starts.
     */
    public reset() {
        this._gate.reset()
        this._scheduler.reset()
        this._wasFinished = false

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
            this._liveParticles.forEach((particle) => this._pool.return(particle))
        } finally {
            this._liveParticles.length = 0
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

    protected _spawnParticle() {
        // The layer, not just its compilation: the particle's setters read the
        // list memory that belongs to this layer instance, and it is what the
        // particle routes itself back to when it dies.
        const layer = this._layers[this._selectLayerIndex(this._rng, this._layerSelectionState)]

        const birthOptions = this._birthOptions ?? (this._birthOptions = { layer, emitter: this })
        birthOptions.layer = layer
        let particle = this._pool.get(birthOptions)

        if (particle === undefined) {
            // Pool exhausted — the limit strategy decides whether an existing
            // particle makes room for this one, or the spawn is dropped.
            const evictIndex = particleIndexToEvict(this._particleLimitStrategy, this._liveParticles, this._nextRandom)
            if (evictIndex !== null) {
                this._killParticle(evictIndex)
                // A listener of the kill may have run a birth of its own, which left its layer here.
                birthOptions.layer = layer
                particle = this._pool.get(birthOptions)
            }
        }

        if (particle !== undefined) {
            this._addParticle(particle, layer)
        }
    }

    /**
     * @param layer the one the particle was born into — handed in rather than
     * read back off the particle, which types it as nullable for the stretch it
     * spends in the pool.
     */
    protected _addParticle(particle: ParticleItem, layer: ParticleLayer) {
        // `_liveParticles` drives physics only; its order does not affect the
        // z-order (that lives in the per-layer render groups), so append.
        this._liveParticles.push(particle)

        // Insertion index is relative to the particle's own layer group — the
        // spawn strategy decides where inside that layer's container it draws.
        layer.addParticle(particle, spawnInsertIndex(this._particleSpawnStrategy, layer.size, this._nextRandom))

        // Emitted last: the listener sees a particle already live and counted.
        if (particle.events.onSpawn.length > 0) {
            this.emitParticleEvents(particle.events.onSpawn, 'onSpawn', particle)
        }
    }

    protected _killParticle(index: number) {
        if (index < 0 || index >= this._liveParticles.length) return
        const particle = this._liveParticles[index]

        // Emitted before `_pool.return()` below, which resets the item and clears
        // its ids — after that the payload would carry a blank particle.
        //
        // With listeners the particle is retired even if one of them throws: left
        // live and expired, it would be killed again, and announced again, every
        // frame. The error still leaves this method. The retire code is repeated
        // on purpose so the branch without listeners stays free of a `try`.
        if (particle.events.onDeath.length > 0) {
            try {
                this.emitParticleEvents(particle.events.onDeath, 'onDeath', particle)
            } finally {
                this._liveParticles.splice(index, 1)
                particle['layer']?.removeParticle(particle)
                this._pool.return(particle)
            }
            return
        }

        this._liveParticles.splice(index, 1)
        // Removed before `return()` resets the item and drops its layer.
        particle['layer']?.removeParticle(particle)

        this._pool.return(particle)
    }

    /**
     * Fire the particle's region events for this frame and refresh its crossing
     * state. Only a change of side triggers: outside→inside is `onRegionEnter`,
     * inside→outside is `onRegionExit`.
     * @returns the particle's containment this frame, for the kill check to reuse.
     */
    protected _updateRegionCrossing(particle: ParticleItem): boolean {
        const touching = this.isTouchingRegion(particle)
        if (touching === particle.wasInsideRegion) return touching

        // Written before the emit: if a listener throws, the crossing is already
        // noted and the next frame does not announce it again.
        particle.wasInsideRegion = touching
        const events = touching ? particle.events.onRegionEnter : particle.events.onRegionExit
        if (events.length > 0) {
            this.emitParticleEvents(
                events,
                touching ? 'onRegionEnter' : 'onRegionExit',
                particle,
                particle.regionId ?? undefined,
            )
        }
        return touching
    }
}
