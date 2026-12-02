import type { Emitter } from '../simulation/Emitter'
import type { SeededRNG } from '../utils/SeededRNG'
import type { EmitterOptions } from './emitter'
import type { ParticleAnimationOptions } from './animation'
import type { ParticleLayerOptions } from './particles'
import type { ParticleItem } from '../simulation/ParticleItem'
import type { ParticleLayer } from '../simulation/ParticleLayer'
import type { EmitterEventsByTrigger, ParticleEventsByTrigger } from './events'
import type { PointValue, VectorValue } from './geometry'
import type { ParameterLinkRelation, RandomValueList } from './parameters'
import type { ProgramLayout, ProgramSlot } from '../parameters/programLayout'
import type { IParticleGroupOptions } from '../rendering'
import type { Modulator } from '../parameters/Modulator'
import type { LinkedSources } from '../parameters/sourceAccessors'
import type { LocalDeclarations } from '../parameters/localDeclarations'
import type { StoreLayout } from '../parameters/ParameterStore'
import type { ParameterInitOptions } from './particles'

/** What the engine's compiled emitter parameters receive: the emitter they write, its generator and its list memory. */
export interface EmitterSetterOptions {
    emitter: Emitter
    rng: SeededRNG
    /** The emitter's own list memory — see `RandomListState`. */
    listState: RandomListState
}

export interface EmitterUpdateOptions extends EmitterSetterOptions {
    elapsedSec: number
}

/**
 * What a particle needs from its emitter for one frame of physics. Narrower
 * than `EmitterUpdateOptions` on purpose: it carries no `listState`, because a
 * particle reads its own layer's, not its emitter's. Requiring one here meant
 * writing the wrong owner's memory into every particle on every frame — the
 * hottest loop there is — for a field nothing read.
 */
export interface ParticlePhysicsOptions {
    emitter: Emitter
    rng: SeededRNG
    elapsedSec: number
}

/**
 * What a spawn hands the particle it is initializing: the layer it is born
 * into, and the emitter that spawned it.
 *
 * The layer carries the rest — its compiled setters and its list memory — and
 * carrying it whole is what lets a particle route itself back to its own render
 * group without an index into an array its emitter may re-sequence.
 */
export interface CompiledParticleInitOptions {
    layer: ParticleLayer
    emitter: Emitter
}

/**
 * Per-instance memory of every compiled `RandomValueList` an owner holds, one
 * slot per list, assigned at compile time.
 *
 * It lives out here rather than inside the compiled list because **the compiled
 * tree is immutable and shared between playbacks** while this changes on every
 * spawn: it is the cursor of `ordered` and the bag of `shuffle`. Sharing it
 * would correlate every playback of the same animation and break seeded replay.
 *
 * `random` needs no memory — it is weighted sampling with no history — so a slot
 * is created only when first written, and an animation whose lists are all
 * `random` allocates nothing at all.
 */
export type RandomListState = number[][]

/**
 * Hands out `RandomListState` slots while compiling one owner's tree, and ends
 * up holding how many it handed out.
 *
 * `CompiledParticleParameters` satisfies this structurally, so every compile
 * helper that already carries the layer's `setters` allocates from it directly
 * and needs no extra parameter.
 */
export interface RandomListSlotAllocator {
    listStateSlotCount: number
    /**
     * When given, the key of each slot: the node it was handed to, and its
     * list config. Its memory keeps it across a change of program: the data is
     * never written, so the same config is the same object, and the same object compiles to the same list. The
     * node tells apart one object that two nodes share.
     */
    listKeys?: { readonly node: string | undefined; readonly list: unknown }[]
}

export type CompiledRandomValueList<T> = {
    /** Index into the owner's `RandomListState`. Baked at compile time. */
    stateSlot: number
    cumulativeWeights: Float64Array
    totalWeight: number
} & RandomValueList<T>

export type CompiledSpawnVector = ({ kind: 'vector' } & VectorValue) | CompiledRandomValueList<VectorValue>

export type CompiledSpawnNumber = (() => number) | number

/**
 * Callback function executed when a particle is initialized. Only the host's
 * `onInit` has this shape now: the engine's own operations are `ParticleSpawnOp`.
 */
export type ParticleParameterSetter = (options: CompiledParameterInitOptions) => void
/**
 * Callback function executed during particle updates. Only the host's
 * `onUpdate` has this shape now: the engine's own operations are `ParticleUpdateOp`.
 */
export type ParticleParameterUpdater = (options: CompiledParameterUpdateOptions) => void

/**
 * What every compiled particle operation receives besides the particle: one
 * object per emitter, created with it and reused for every particle and every
 * tick, so the dispatch builds no literal per operation.
 *
 * `listState` is the only field that changes between particles: the dispatch
 * points it at the layer of the particle it is about to run, because one
 * emitter's particles come from several layers.
 *
 * It also carries `ParticlePhysicsOptions`, so the emitter hands it to
 * `updatePhysics` as is, with `elapsedSec` written once per tick, and the
 * operations read the step there. The first advance of a particle born in
 * the step, by its age, gets a second context of the same shape, with its
 * own `elapsedSec`.
 *
 * Host callbacks never see it: they get a literal of their own, as before, so
 * a callback that re-enters the engine (a `start()` that warms up) rewrites
 * nothing a caller further up the stack still reads.
 */
export interface ParticleProgramContext extends ParticlePhysicsOptions {
    listState: RandomListState
    /**
     * The playback's compiled point forces, by the index each force id has in
     * the animation's `pointForces` (`undefined` while one is disabled or
     * removed). The same array for the playback's whole life: adding, patching
     * or removing a force rewrites an entry, never the array.
     */
    pointForces: readonly (CompiledPointForce | undefined)[]
    /**
     * The playback's uniform forces (gravity, damping, wind), read live by the
     * integration of every particle (`ctx.env.*`, not a chain of
     * getters through the emitter). The same object for the playback's whole life.
     */
    env: ParticleEnvironment
    /**
     * The value the instance pins each of its `'particle'` locals to
     * (`param(id).set`), by the local's slot in its scope;
     * `NaN` while it is not pinned. A pinned local is neither drawn nor
     * evaluated: every particle reads the pin. The playback's table, the same
     * array for its whole life (an empty one, never read, without such locals).
     */
    particlePins: readonly number[]
}

/** What the integration of a particle reads of its playback's uniform forces (`ExternalForces`). */
export interface ParticleEnvironment {
    readonly gravity: number
    /** Damping scaled to the integration constant (`DAMPING_CONFIG.coefficientScale`). */
    readonly dampingCoefficient: number
    readonly wind: PointValue
}

/** A compiled operation run once when a particle is born. */
export type ParticleSpawnOp = (p: ParticleItem, ctx: ParticleProgramContext) => void
/**
 * A compiled operation run on every particle every tick. The step, in seconds, is `ctx.elapsedSec`: read from
 * the context rather than passed as an argument, because a fractional number that crosses a call the JavaScript
 * engine does not inline is boxed, and these calls are not inlined: one box per operation, particle and step.
 */
export type ParticleUpdateOp = (p: ParticleItem, ctx: ParticleProgramContext) => void

export type EmitterParameterSetter = (options: EmitterSetterOptions) => void

export type EmitterParameterUpdater = (options: EmitterUpdateOptions) => void

/**
 * The copy-on-write units of a layer's program: what an
 * instance rebuilds on its own when it substitutes a node, while the other
 * units keep running the data's. Each is the block the compiler builds as
 * one, named by the first key of the paths it holds; `'motion'` is the motion
 * block, `kinetics` with the `externalForces` factors that integrate into it,
 * and `'localParameters'` the `'particle'` locals the layer reads.
 */
export type LayerUnit =
    'localParameters' | 'lifetime' | 'texture' | 'motion' | 'scale' | 'rotation' | 'alpha' | 'color' | 'kill'

/** A run of slots, `from` included and `to` not. */
export interface SlotRange {
    readonly from: number
    readonly to: number
}

/** What one step of a layer's compile left in its program, in the program's order. */
export interface LayerSegmentProgram {
    readonly onSpawnSetters: readonly ParticleSpawnOp[]
    /** The integration it adds to phase C; its live nodes are in `liveSetters`. */
    readonly onUpdateSetters: readonly ParticleUpdateOp[]
    readonly liveSetters: ReadonlyMap<string, ParticleUpdateOp>
    /**
     * The list memories its operations address. A layer that switches to a
     * program with another step here empties them: its lists start anew.
     */
    readonly listStateSlots: SlotRange
    /** The key of each of its list memories, from `listStateSlots.from` (`RandomListSlotAllocator.listKeys`). */
    readonly listKeys: Readonly<NonNullable<RandomListSlotAllocator['listKeys']>>
    /** The clock modulators it put in the program's `clockModulators`. */
    readonly clockModulatorSlots: SlotRange
    /**
     * The slots of `mem` its operations address, with the index each had when
     * it compiled: an instance keeps the step only under a layout that gives
     * them all the same index (`rebuildLayerProgram`).
     */
    readonly memorySlots: readonly ProgramSlot[]
}

/** One unit of a layer's program: what its steps compiled. Immutable. */
export interface LayerUnitProgram {
    readonly unit: LayerUnit
    /** Its steps, in the order they run in the program (the motion block has two). */
    readonly segments: readonly LayerSegmentProgram[]
}

/** The field of a particle that holds its factor of a uniform force; without one declared, 0. */
export type UniformForceFactor = 'gravityFactor' | 'dampingFactor' | 'windFactor'

export interface CompiledParticleParameters {
    /** Source particle-type id, forwarded from `ParticleLayerOptions.id` (if any). */
    id?: string
    /**
     * How many `RandomListState` slots this layer's setters address. The
     * `ParticleLayer` that owns them sizes its own state from it.
     */
    listStateSlotCount: number
    /** The key of each slot of the layer's list memory (`RandomListSlotAllocator.listKeys`). */
    listKeys: NonNullable<RandomListSlotAllocator['listKeys']>
    /**
     * Which vertex buffers of the layer's render group change at runtime
     * (`ParticleLayer.dynamicPropertiesFor`): a layer that switches to a program
     * with others rebuilds its group.
     */
    dynamicProperties: IParticleGroupOptions['dynamicProperties']
    /**
     * Where this layer's operations keep their per-particle state in
     * `ParticleItem.mem`: its own indices, not shared with the
     * other layers of the emitter.
     */
    layout: ProgramLayout
    /**
     * Every Linked a particle of this layer may follow, by `'particle'` local:
     * the one in force first, then those the instance retired while
     * particles born following them are alive (`LayerLocal`).
     * What a rebuild reads to keep them.
     */
    particleLinks: ReadonlyMap<string, readonly ParameterLinkRelation[]>
    /**
     * What this layer's Linked sources resolve against while it compiles:
     * the animation's declared names and its diagnostics.
     */
    sources: LinkedSources
    onSpawnSetters: ParticleSpawnOp[]
    /**
     * The program run every tick: first the live
     * nodes in topological order (`buildProgramOrder`), then the integration,
     * block by block.
     */
    onUpdateSetters: ParticleUpdateOp[]
    /**
     * Phase B as the compiler leaves it, one operation per live node (a Linked
     * base or a modifier stack) by its path in the config. `compileParticleLayer`
     * puts them at the head of `onUpdateSetters` in topological order; the
     * program does not read this map.
     */
    liveSetters: Map<string, ParticleUpdateOp>
    /**
     * The layer's clock modulators (`timeSource: 'timeElapsed'`), by slot.
     * Shared and pure: each playback evaluates them once per tick into its own
     * `ParticleLayer.clockModulatorValues`, which is what the stacks read.
     */
    clockModulators: Modulator[]
    /**
     * The slots of `clockModulators` the tick evaluates, when not every one:
     * an instance's program keeps the slots of the steps it replaced, which
     * no operation reads (`rebuildLayerProgram`). `null` in a compiled
     * layer, which uses them all.
     */
    sampledClockModulators: readonly number[] | null
    /**
     * The layer's `onInit` / `onUpdate` from the config, run after the
     * operations of their phase. Kept apart from them because they keep their
     * public shape: an options object, a new one per call.
     */
    onInit: ParticleParameterSetter | null
    onUpdate: ParticleParameterUpdater | null
    /**
     * Event names bound to this particle type, pre-grouped by trigger so the
     * spawn/kill/update paths only test `length` instead of walking the source
     * `Record` and comparing trigger strings. Every trigger key is present; a
     * particle with no events has four empty arrays.
     */
    events: ParticleEventsByTrigger
    /**
     * The factors of the uniform forces the layer declares, by their field on
     * the particle. A program that stops declaring one puts it at 0 on the
     * live particles of the layer (`Emitter.usePrograms`).
     */
    uniformForceFactors: readonly UniformForceFactor[]
    /** What each step of the compile left, one per step (`LAYER_SEGMENTS`): what an instance reassembles from. */
    segments: readonly LayerSegmentProgram[]
    /** The program of each unit: the data's, or one of an instance's own. */
    units: ReadonlyMap<LayerUnit, LayerUnitProgram>
}

export interface CompiledEmitterParameters {
    /** Session nodes, run in `begin`; Linked ones included, after the locals. */
    onStartSetters: EmitterParameterSetter[]
    /** Cycle nodes, run when a cycle arms; Linked ones included, after the `'emitter'` locals. */
    onEmitSetters: EmitterParameterSetter[]
    /** Linked `rate` and `duration`, run on every tick before the scheduler. */
    onUpdateSetters: EmitterParameterUpdater[]
    /** Whether `emission.rate` is Linked: a rate of 0 then waits for its source instead of closing the cycle. */
    linkedRate: boolean
    /** The key of each slot of the emitter's list memory (`RandomListSlotAllocator.listKeys`). */
    listKeys: Readonly<NonNullable<RandomListSlotAllocator['listKeys']>>
    /** Event names bound to the emitter, pre-grouped by trigger. See `CompiledParticleParameters.events`. */
    events: EmitterEventsByTrigger
}

/**
 * A point force compiled for the hot loop. The force's behavior decisions —
 * attract/repel direction (baked as a sign) and which falloff curve to use —
 * are resolved once at compile time, so `apply` runs only the intrinsic vector
 * math plus the radius / zero-distance guards. Recompiled by the engine whenever
 * a point force is added/updated/removed.
 */
export interface CompiledPointForce {
    id: string
    apply: (particle: ParticleItem, factor: number, elapsedSec: number) => void
}

export interface ColorGradientSegment {
    startPos: number
    endPos: number
    range: number
    startR: number
    startG: number
    startB: number
    deltaR: number
    deltaG: number
    deltaB: number
}

/**
 * One emitter's share of a compiled animation: everything `ParameterCompiler`
 * produces for it, and the options it still needs for the parts that are not
 * compiled at all (capacity, seeding, performance).
 *
 * Immutable. It is the expensive half of building an emitter — walking the
 * option tree and building the closures — separated from the cheap half, so
 * many playbacks of one animation can share it.
 */
export interface CompiledEmitter {
    options: EmitterOptions
    /**
     * The layout of this emitter's store: the root's `'emitter'` locals it
     * reads (`LocalDeclarations.emitterReads`), built once and shared by every
     * playback; absent for an emitter compiled outside an animation, which
     * holds no local.
     */
    localLayout?: StoreLayout
    /** One entry per Particle Layer, in declaration order. */
    particleOptions: ParticleLayerOptions[]
    layers: CompiledParticleParameters[]
    /** Picks which layer spawns next, per the declared selection mode. */
    selectLayerIndex: (rng: SeededRNG, state: RandomListState) => number
    parameters: CompiledEmitterParameters
    /**
     * How many `RandomListState` slots the layer-selection list addresses. Its
     * memory is the emitter's own, separate from the one its parameters use:
     * a runtime patch recompiles the parameters, and adding or removing a layer
     * recompiles the selector, so neither can be allowed to renumber the other's
     * slots.
     */
    layerSelectionSlotCount: number
    /** How many `RandomListState` slots the emitter's own lists address. */
    listStateSlotCount: number
    /** The animation's declared names and diagnostics, which its local parameters compile against. */
    sources: LinkedSources
}

/**
 * A whole animation, compiled once. What `PerseonAnimation` holds and every
 * playback of it reads: no playback recompiles, and nothing here changes as one
 * runs — the mutable half lives in each playback's own objects.
 */
export interface CompiledAnimation {
    options: ParticleAnimationOptions
    emitters: CompiledEmitter[]
    /** The root locals, compiled once: each playback and emitter builds its store from them. */
    locals: LocalDeclarations
    /** The declared names every source resolves against, and the animation's diagnostics channel. */
    sources: LinkedSources
}

/**
 * What the engine's own compiled setters receive: the host's options plus the
 * owning `ParticleLayer`'s list memory, passed in rather than captured so one
 * compiled tree can drive many playbacks (see `RandomListState`).
 *
 * Separate from `ParameterInitOptions` so the slot representation stays an
 * engine detail — it would otherwise ship in the published `onInit` signature
 * and every change to it would break the host callback contract.
 */
export interface CompiledParameterInitOptions extends ParameterInitOptions {
    listState: RandomListState
}

export interface CompiledParameterUpdateOptions extends CompiledParameterInitOptions {
    elapsedSec: number
}

/** Minimal interface for an RNG provider — satisfied by `Emitter`. */
export interface IParticleRngSource {
    getRng(): SeededRNG
}

/**
 * When a local parameter's Range / Random list value is drawn.
 *
 * - `'playback'` (default): once per play session, when the playback starts or
 *   resets, with the playback's RNG.
 * - `'emitter'`: once per emission cycle, by each emitter that reads it, with
 *   that emitter's RNG.
 * - `'particle'`: once per particle, at birth, by each layer that reads it.
 *
 * Only the emitters and layers that read a local draw it (`readersOf`), so an
 * unread local consumes no randomness. Has no effect on Fixed or Linked values:
 * Fixed ones never draw, and Linked ones are evaluated every frame.
 */
export type CustomParameterSampleScope = 'playback' | 'emitter' | 'particle'

/**
 * What a Linked relation walks to resolve its source. An emitter parameter
 * resolves against its `Emitter` (which chains into the animation); an animation-scope
 * parameter resolves against the `PerseonPlayback`, so it can only ever see
 * animation state — never an emitter's, which would beg the question "which one?".
 *
 * Internal to the engine (no entry point exports it): a host reads a local with `param(id).current`.
 */
export interface LinkedSourceScope {
    /** @internal A parameter's current value as this scope resolves it. */
    readParameter(name: string): number | string | undefined
}
