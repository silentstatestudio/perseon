import type {
    CompiledAnimation,
    CompiledEmitter,
    CompiledParticleParameters,
    LayerSegmentProgram,
    LayerUnit,
    LayerUnitProgram,
    CustomParameterOption,
    CustomParameterValue,
    ParameterLinkRelation,
    LinkedSourceScope,
    EmitterOptions,
    ParticleAnimationOptions,
    ParticleLayerOptions,
    ParticleSpawnOp,
    ParticleUpdateOp,
    RandomListSlotAllocator,
    RandomListState,
    RandomValueList,
    RandomValueRange,
    UniformForceFactor,
} from '../../types'
import type { SeededRNG } from '../../utils/SeededRNG'
import { groupParticleEventNamesByTrigger } from '../../events'
import { ParameterSampler } from '../ParameterSampler'
import { ParameterTypeChecker } from '../ParameterTypeChecker'
import { compileLocalDeclarations } from '../localDeclarations'
import { customNumberSettler, customValueBoundsOf, wholeRangeSampler, withWholeNumberParameters } from '../customValues'
import { compileRandomValueList } from './lists'
import { compileAlpha } from './alpha'
import { compileColor } from './color'
import { compileEmitterParameters } from './emitter'
import { compilePointForceFactor, pointForceIndexer } from './forces'
import { compileKinetics } from './kinetics'
import {
    compileLinkedParameter,
    compileNumberParameter,
    compileScopeLinkedParameter,
    compileSpawnDraw,
    type SpawnDraw,
} from './modifiers'
import { declaredParameterNames, NO_SOURCES, type LinkedSources } from '../sourceAccessors'
import { createDiagnostics, type Diagnostics } from '../../utils/diagnostics'
import {
    buildProgramLayout,
    linksOf,
    localNode,
    requireSlot,
    type LayerLocal,
    type ProgramLayout,
    type ProgramSlot,
} from '../programLayout'
import { buildProgramOrder } from '../programOrder'
import { compileRotation } from './rotation'
import { compileScale } from './scale'
import { compileTexture } from './texture'

/**
 * Compile a `CustomParameterOption.value` into its runtime
 * representation. Returned shape decouples the four supported
 * value modes (Fixed / Range / Random list / Linked) from the
 * engine's storage:
 *
 *   - `initialValue` — the value to seed the engine's cached
 *     scalar with at registration time: drawn with `rng` for Range
 *     and Random list, 0 without one.
 *   - `resample(rng)` — re-sampler for Range and Random list, over a
 *     list memory of its own. `null` for Fixed and Linked.
 *   - `draw(rng, state)` — the same sampler over a list memory the
 *     caller keeps, so one compilation serves every instance (a
 *     local's stores, `compileLocalDeclarations`). `null` for Fixed
 *     and Linked.
 *   - `linkedSampler(scope, own)` — per-frame evaluator for Linked
 *     relations, resolved against the scope that owns the store
 *     (and against `own`, its values, for a source of its scope).
 *     `null` for the other modes.
 */
export function compileGlobalParameterValue(
    value: CustomParameterValue,
    rng?: SeededRNG,
    sources: LinkedSources = NO_SOURCES,
): {
    initialValue: number
    resample: ((rng: SeededRNG) => number) | null
    draw: ((rng: SeededRNG, state: RandomListState) => number) | null
    linkedSampler: ((scope: LinkedSourceScope, own?: readonly number[]) => number) | null
    /** Rewinds the list memory `resample` keeps, when it keeps any. */
    resetState?: () => void
} {
    // Fixed scalar — backwards-compatible default.
    if (typeof value === 'number') {
        return { initialValue: value, resample: null, draw: null, linkedSampler: null }
    }
    // Linked: evaluated per frame against the live source.
    if (ParameterTypeChecker.isParameterLinkRelation(value)) {
        const linkedSampler = compileScopeLinkedParameter(value as ParameterLinkRelation, sources)
        return { initialValue: 0, resample: null, draw: null, linkedSampler }
    }
    // Random list: precompiled sampler reused at every re-sample. Its one
    // memory slot is index 0 of whichever state it is handed: `draw` takes
    // the caller's, `resample` this compilation's own.
    if (ParameterTypeChecker.isRandomValueList(value)) {
        const listState: RandomListState = []
        const sampler = compileRandomValueList<number>(value as RandomValueList<number>, {
            listStateSlotCount: 0,
        })
        const boundSampler = (sampleRng: SeededRNG) => sampler(sampleRng, listState)
        return {
            initialValue: rng !== undefined ? boundSampler(rng) : 0,
            resample: boundSampler,
            draw: sampler,
            linkedSampler: null,
            // A reset is a replay for these too: without rewinding, a seeded
            // animation repeats every draw except which item the list serves.
            resetState: () => listState.forEach((slot) => (slot.length = 0)),
        }
    }
    // Range: precompiled sampler reused at every re-sample.
    if (ParameterTypeChecker.isRandomValueRange(value)) {
        const sampler = ParameterSampler.randomValueFromRange(value as RandomValueRange)
        return {
            initialValue: rng !== undefined ? sampler(rng) : 0,
            resample: sampler,
            draw: sampler,
            linkedSampler: null,
        }
    }
    // Fallback for unrecognized shapes — treat as 0 so the engine
    // doesn't crash. Validation should have caught this upstream.
    return { initialValue: 0, resample: null, draw: null, linkedSampler: null }
}

/**
 * Normalises the `particles` field of `ParticleAnimationOptions` to a plain
 * array of `ParticleLayerOptions`, so call sites that just need to iterate the
 * declared particle types do not have to branch on the union shape.
 */
export function extractParticleOptionsList(
    particles: ParticleLayerOptions | RandomValueList<ParticleLayerOptions>,
): ParticleLayerOptions[] {
    if (ParameterTypeChecker.isRandomValueList(particles)) {
        return (particles as RandomValueList<ParticleLayerOptions>).values.map((entry) => entry.value)
    }
    return [particles as ParticleLayerOptions]
}

/**
 * Compile a whole animation once. This is the expensive work — walking the
 * option tree and building every closure — and doing it here rather than in
 * each `Emitter` constructor is what lets many playbacks of one animation
 * share the result.
 *
 * Nothing in the returned value changes as a playback runs: the mutable half
 * (list cursors, RNG, pools, render nodes) belongs to the playback's own
 * objects. See `RandomListState`.
 *
 * The values of its `'discrete'` and `'label'` parameters are made whole
 * numbers first (`withWholeNumberParameters`), told once each: the returned
 * `options` is that config, `options` itself when nothing had decimals.
 */
export function compileAnimation(
    loaded: ParticleAnimationOptions,
    diagnostics: Diagnostics = createDiagnostics(),
): CompiledAnimation {
    const options = withWholeNumberParameters(loaded, diagnostics)
    const locals = options.localParameters ?? []
    const pointForceIndexOf = pointForceIndexer(options.pointForces)
    // The locals first: their slot table is part of what every source resolves against.
    const declarations = compileLocalDeclarations(options, diagnostics)
    const sources = declarations.sources
    return {
        options,
        emitters: options.emitters.map((emitterOptions) =>
            compileEmitter(emitterOptions, locals, pointForceIndexOf, sources),
        ),
        locals: declarations,
        sources,
    }
}

/** For a layer compiled outside an animation: it knows no point force, so its factors never apply. */
const NO_POINT_FORCES = (): number => -1

/** For a piece compiled outside an animation: the only names it knows are the locals it was given. */
const localSources = (locals: readonly CustomParameterOption[]): LinkedSources => ({
    declared: declaredParameterNames({ localParameters: locals }),
})

/**
 * One emitter's share of `compileAnimation`.
 * @param locals the animation's root locals, whose names a piece compiled on
 * its own resolves against. The `'emitter'` ones the emitter reads and the
 * `'particle'` ones each layer reads come from `sources.locals`.
 * @param pointForceIndexOf the index of each point force id in the playback's
 * table (see `pointForceIndexer`).
 */
export function compileEmitter(
    options: EmitterOptions,
    locals: readonly CustomParameterOption[] = [],
    pointForceIndexOf: (id: string) => number = NO_POINT_FORCES,
    sources: LinkedSources = localSources(locals),
): CompiledEmitter {
    // Two allocators, because the two compilations are recompiled at
    // different moments: a runtime patch rebuilds the emitter's parameters,
    // and adding or removing a layer rebuilds the selector. Sharing one
    // would have either renumber the other's slots.
    const layerSelectionSlots: RandomListSlotAllocator = { listStateSlotCount: 0 }
    const slots: RandomListSlotAllocator = { listStateSlotCount: 0 }

    const particleOptions = extractParticleOptionsList(options.particles)
    const { layers, selectLayerIndex } = compileParticleLayers(
        options.particles,
        layerSelectionSlots,
        locals,
        pointForceIndexOf,
        sources,
    )
    const parameters = compileEmitterParameters(options, slots, sources)

    return {
        options,
        localLayout: sources.locals?.layoutOf('emitter', sources.locals.emitterReads(options)),
        particleOptions,
        layers,
        selectLayerIndex,
        parameters,
        layerSelectionSlotCount: layerSelectionSlots.listStateSlotCount,
        listStateSlotCount: slots.listStateSlotCount,
        sources,
    }
}

/**
 * Compiles one `CompiledParticleParameters` per Particle Layer, plus the
 * selector that picks which layer spawns next.
 *
 * - Single `ParticleLayerOptions` → one layer, always selected.
 * - `RandomValueList<ParticleLayerOptions>` → one layer per entry, and the list's
 *   selection mode (ordered/shuffle/random with weights) picks one per spawn.
 *
 * The compiled order matches `extractParticleOptionsList` (both derive from
 * `options.particles`), so the engine can pair each compiled set with its
 * own layer and render group.
 */
export function compileParticleLayers(
    options: ParticleLayerOptions | RandomValueList<ParticleLayerOptions>,
    slots: RandomListSlotAllocator,
    locals: readonly CustomParameterOption[] = [],
    pointForceIndexOf: (id: string) => number = NO_POINT_FORCES,
    sources: LinkedSources = localSources(locals),
): {
    layers: CompiledParticleParameters[]
    selectLayerIndex: (rng: SeededRNG, state: RandomListState) => number
} {
    if (ParameterTypeChecker.isRandomValueList(options)) {
        const particleList = options as RandomValueList<ParticleLayerOptions>
        const layers = particleList.values.map((entry) =>
            compileParticleLayer(entry.value, sources.locals?.layerReads(entry.value), pointForceIndexOf, sources),
        )
        // The selector runs over layer indices with the entries' own weights
        // and selection mode, so the pick sequence is exactly the one the
        // declared list describes.
        const indexList: RandomValueList<number> = {
            ...particleList,
            values: particleList.values.map((entry, layerIndex) => ({
                value: layerIndex,
                weight: entry.weight,
            })),
        }
        return { layers, selectLayerIndex: compileLayerSelection(indexList, slots) }
    }
    const layer = options as ParticleLayerOptions
    const compiledParameters = compileParticleLayer(
        layer,
        sources.locals?.layerReads(layer),
        pointForceIndexOf,
        sources,
    )
    return { layers: [compiledParameters], selectLayerIndex: () => 0 }
}

/**
 * Compile the selector that picks which layer spawns next. It runs over
 * layer **indices**, so the same compilation serves an emitter whose layers
 * changed: `compileParticleLayers` builds it while compiling an animation,
 * and an emitter rebuilds it on its own when a layer is added or removed.
 */
export function compileLayerSelection(
    selection: RandomValueList<number>,
    slots: RandomListSlotAllocator,
): (rng: SeededRNG, state: RandomListState) => number {
    return compileRandomValueList<number>(selection, slots)
}

/** What a step of a layer's compile reads besides the layer's options and its program. */
export interface LayerCompileContext {
    /** The `'particle'` locals the layer reads, in topological order, with the Linked an instance retired. */
    localParameters: readonly LayerLocal[]
    pointForceIndexOf: (id: string) => number
}

/** One step of a layer's compile, and the unit it belongs to. */
export interface LayerSegment {
    unit: LayerUnit
    compile(options: ParticleLayerOptions, setters: CompiledParticleParameters, context: LayerCompileContext): void
}

/**
 * The steps of a layer's compile, in the order their operations run: at birth
 * the locals are drawn before the fields that read them, and the factors of
 * the forces go after the visual blocks, as they always did, so the RNG is
 * consumed in the same order. Each step belongs to one unit;
 * the motion block has two, `kinetics` and the factors that integrate into it.
 */
export const LAYER_SEGMENTS: readonly LayerSegment[] = [
    {
        unit: 'localParameters',
        compile: (_options, setters, context) => compileParticleLocals(context.localParameters, setters),
    },
    {
        unit: 'lifetime',
        compile: (options, setters) => {
            if (options.lifetime !== undefined) {
                compileNumberParameter('lifetime', options.lifetime, 'lifetime', setters)
            }
        },
    },
    { unit: 'texture', compile: (options, setters) => compileTexture(options, setters) },
    {
        unit: 'motion',
        compile: (options, setters, context) => compileKinetics(options, setters, context.pointForceIndexOf),
    },
    { unit: 'scale', compile: (options, setters) => compileScale(options, setters) },
    { unit: 'rotation', compile: (options, setters) => compileRotation(options, setters) },
    { unit: 'alpha', compile: (options, setters) => compileAlpha(options, setters) },
    { unit: 'color', compile: (options, setters) => compileColor(options, setters) },
    { unit: 'motion', compile: (options, setters) => compileForceFactors(options, setters) },
    { unit: 'kill', compile: (options, setters) => compileKill(options, setters) },
]

/**
 * Which vertex buffers the renderer has to refresh for a layer's particles:
 * computed per layer, so a layer whose particles never change
 * scale/rotation/color keeps static buffers.
 */
export function layerDynamicProperties(options: ParticleLayerOptions): CompiledParticleParameters['dynamicProperties'] {
    return {
        vertex: options.scale !== undefined,
        rotation: options.rotation !== undefined,
        color: options.color !== undefined || options.alpha !== undefined,
        uvs: true,
    }
}

/** An empty program for `options`, laid out by `layout`: what the steps of its compile fill. */
export function createLayerProgram(
    options: ParticleLayerOptions,
    layout: ProgramLayout,
    sources: LinkedSources,
): CompiledParticleParameters {
    return {
        id: options.id,
        listStateSlotCount: 0,
        listKeys: [],
        dynamicProperties: layerDynamicProperties(options),
        layout,
        particleLinks: new Map(),
        // A source naming one of the layer's `'particle'` locals reads its slot.
        sources: { ...sources, layout },
        onSpawnSetters: [],
        onUpdateSetters: [],
        liveSetters: new Map(),
        clockModulators: [],
        sampledClockModulators: null,
        onInit: typeof options.onInit === 'function' ? options.onInit : null,
        onUpdate: typeof options.onUpdate === 'function' ? options.onUpdate : null,
        events: groupParticleEventNamesByTrigger(options.events),
        uniformForceFactors: UNIFORM_FORCE_FACTORS.filter((factor) => options.externalForces?.[factor] !== undefined),
        segments: [],
        units: new Map(),
    }
}

const UNIFORM_FORCE_FACTORS: readonly UniformForceFactor[] = ['gravityFactor', 'dampingFactor', 'windFactor']

/** Where a step of a layer's compile puts its list memories and its clock modulators. */
export interface SegmentSlots {
    listStates: number
    clockModulators: number
}

/**
 * Run one step of a layer's compile over `setters` and keep what it added, frozen.
 * @param at where its list memories and clock modulators start; after those
 * of `setters` when omitted. An instance that rebuilds the step puts them
 * where the step it replaces had them (`rebuildLayerProgram`), and a clock
 * modulator there replaces the one in that slot.
 */
export function compileLayerSegment(
    segment: LayerSegment,
    options: ParticleLayerOptions,
    setters: CompiledParticleParameters,
    context: LayerCompileContext,
    at?: SegmentSlots,
): LayerSegmentProgram {
    const spawnStart = setters.onSpawnSetters.length
    const updateStart = setters.onUpdateSetters.length
    const liveStart = setters.liveSetters.size
    const listCount = setters.listStateSlotCount
    const clockModulators = setters.clockModulators
    const listStart = at?.listStates ?? listCount
    const clockStart = at?.clockModulators ?? clockModulators.length
    // The allocators hand out the next slot: they start where the step goes.
    setters.listStateSlotCount = listStart
    if (at !== undefined) setters.clockModulators = clockModulators.slice(0, clockStart)
    // The slots of `mem` the step asks for, through the program's layout or its sources'.
    const { layout, sources } = setters
    const memorySlots: ProgramSlot[] = []
    const recording: ProgramLayout = {
        size: layout.size,
        entries: layout.entries,
        slotOf: (node, role) => {
            const index = layout.slotOf(node, role)
            if (index !== undefined) memorySlots.push({ node, role, index })
            return index
        },
    }
    setters.layout = recording
    setters.sources = { ...sources, layout: recording }
    try {
        segment.compile(options, setters, context)
    } finally {
        setters.layout = layout
        setters.sources = sources
    }
    const listEnd = setters.listStateSlotCount
    const clockEnd = setters.clockModulators.length
    if (at !== undefined) {
        for (let slot = clockStart; slot < clockEnd; slot++) clockModulators[slot] = setters.clockModulators[slot]
        setters.clockModulators = clockModulators
    }
    setters.listStateSlotCount = Math.max(listCount, listEnd)
    return Object.freeze({
        onSpawnSetters: Object.freeze(setters.onSpawnSetters.slice(spawnStart)),
        onUpdateSetters: Object.freeze(setters.onUpdateSetters.slice(updateStart)),
        liveSetters: new Map([...setters.liveSetters].slice(liveStart)),
        listStateSlots: Object.freeze({ from: listStart, to: listEnd }),
        listKeys: Object.freeze(
            Array.from({ length: listEnd - listStart }, (_, offset) => setters.listKeys[listStart + offset]),
        ),
        clockModulatorSlots: Object.freeze({ from: clockStart, to: clockEnd }),
        // A copy: an operation that asked the layout again later would not write into the step.
        memorySlots: Object.freeze([...memorySlots]),
    })
}

/**
 * Put a step another program compiled into `setters`, as it is: its
 * operations, closures included, are shared with that program.
 */
export function appendLayerSegment(setters: CompiledParticleParameters, segment: LayerSegmentProgram) {
    setters.onSpawnSetters.push(...segment.onSpawnSetters)
    setters.onUpdateSetters.push(...segment.onUpdateSetters)
    for (const [node, op] of segment.liveSetters) setters.liveSetters.set(node, op)
    segment.listKeys.forEach((key, offset) => {
        setters.listKeys[segment.listStateSlots.from + offset] = key
    })
}

/** The program of each unit, from what each step of `LAYER_SEGMENTS` compiled. */
export function layerUnitsOf(segments: readonly LayerSegmentProgram[]): Map<LayerUnit, LayerUnitProgram> {
    const grouped = new Map<LayerUnit, LayerSegmentProgram[]>()
    LAYER_SEGMENTS.forEach(({ unit }, index) => {
        const list = grouped.get(unit)
        if (list) list.push(segments[index])
        else grouped.set(unit, [segments[index]])
    })
    const units = new Map<LayerUnit, LayerUnitProgram>()
    for (const [unit, list] of grouped) units.set(unit, Object.freeze({ unit, segments: Object.freeze(list) }))
    return units
}

/**
 * Compiles the spawn/update setter arrays for a single `ParticleLayerOptions`
 * entry. Public because a layer can also be added to a live emitter, which
 * is one entry compiled on its own rather than a whole animation.
 * @param localParameters the `'particle'` locals this layer reads, in
 * topological order (`LocalDeclarations.layerReads`): each particle draws them
 * at birth, before its fields, and keeps them in `mem`.
 * @param pointForceIndexOf where each point force its factors name sits in the
 * playback's table (see `pointForceIndexer`).
 */
export function compileParticleLayer(
    options: ParticleLayerOptions,
    localParameters: readonly CustomParameterOption[] = [],
    pointForceIndexOf: (id: string) => number = NO_POINT_FORCES,
    sources: LinkedSources = localSources(localParameters),
): CompiledParticleParameters {
    const layout = buildProgramLayout(options, localParameters)
    const setters = createLayerProgram(options, layout, sources)
    setters.particleLinks = particleLinksOf(localParameters)
    const context: LayerCompileContext = { localParameters, pointForceIndexOf }

    setters.segments = LAYER_SEGMENTS.map((segment) => compileLayerSegment(segment, options, setters, context))
    setters.units = layerUnitsOf(setters.segments)
    putLiveNodesInOrder(options, setters, localParameters)

    return setters
}

/** The layer's factor of each force: in particle fields and `mem`, where the integration reads them. */
function compileForceFactors(options: ParticleLayerOptions, setters: CompiledParticleParameters) {
    const forces = options.externalForces
    if (!forces) return
    if (forces.dampingFactor !== undefined) {
        compileNumberParameter('dampingFactor', forces.dampingFactor, 'externalForces.dampingFactor', setters)
    }
    if (forces.gravityFactor !== undefined) {
        compileNumberParameter('gravityFactor', forces.gravityFactor, 'externalForces.gravityFactor', setters)
    }
    if (forces.windFactor !== undefined) {
        compileNumberParameter('windFactor', forces.windFactor, 'externalForces.windFactor', setters)
    }
    if (forces.pointForceFactors) {
        for (const [forceId, factor] of Object.entries(forces.pointForceFactors)) {
            compilePointForceFactor(forceId, factor, setters)
        }
    }
}

/**
 * The `'particle'` locals of a layer: one
 * birth operation each, in topological order, that writes the local's slot of
 * `mem` — a Fixed value, a draw with the generator of the particle being born, or the Linked value.
 * A Random list keeps its memory in the layer's list state, so `ordered` and
 * `shuffle` walk the particles of the layer, not each birth on its own.
 * A Linked one is also a live node, evaluated every tick in phase B.
 *
 * Each one reads first the instance's pin (`ctx.particlePins`): a pinned
 * local is neither drawn nor evaluated. A layer compiled outside an animation
 * has no slot table, and no instance pins its locals.
 *
 * A particle keeps what it was born with: a Linked one
 * writes at birth the mark of its Linked (`linkedMarkOf`) in the particle's
 * `'linked'` slot, or 0 if the local is pinned, and evaluates in the tick
 * only a particle with its mark. One born pinned keeps the value pinned after
 * the pin goes, and one born under a Range or a list (the migration leaves a
 * new mark at 0) keeps the value it drew. One born following a Linked the
 * instance retired goes on following it (`retiredLinksOp`).
 */
/** The mark of each Linked config of a 'particle' local, by the config: the same one compiled again keeps it. */
const linkedMarks = new WeakMap<ParameterLinkRelation, number>()
let lastLinkedMark = 0

/**
 * The mark a particle born following `link` keeps in its `'linked'` slot:
 * one per config object, never 0. A program that compiles the very same
 * config again (another local of the layer was substituted, or the layout
 * moved) gives the same mark, so the particles alive go on following it.
 */
export const linkedMarkOf = (link: ParameterLinkRelation): number => {
    let mark = linkedMarks.get(link)
    if (mark === undefined) linkedMarks.set(link, (mark = ++lastLinkedMark))
    return mark
}

function compileParticleLocals(locals: readonly LayerLocal[], setters: CompiledParticleParameters) {
    for (const local of locals) {
        const slot = requireSlot(setters.layout, localNode(local.id), 'local')
        const at = setters.sources.locals?.slotOf(local.id)
        const pin = at?.scope === 'particle' ? at.slot : -1
        // A `'discrete'` or `'label'` local holds whole numbers: what its strategy computes is settled, chosen
        // here once; a `'continuous'` one compiles exactly as it is.
        const settle = customNumberSettler(customValueBoundsOf(local))
        const value = typeof local.value === 'number' && settle !== null ? settle(local.value) : local.value
        const retired = local.retiredLinks ?? []
        const markSlot = linksOf(local).length > 0 ? requireSlot(setters.layout, localNode(local.id), 'linked') : -1
        let spawn: ParticleSpawnOp | undefined
        if (typeof value === 'number') {
            spawn = (p, ctx) => {
                const pinned = pin < 0 ? Number.NaN : ctx.particlePins[pin]
                p['mem'][slot] = Number.isNaN(pinned) ? value : pinned
            }
        } else if (ParameterTypeChecker.isParameterLinkRelation(value)) {
            const evaluate = settledEvaluator(
                compileLinkedParameter(value as ParameterLinkRelation, setters.sources),
                settle,
            )
            const mark = linkedMarkOf(value as ParameterLinkRelation)
            setters.onSpawnSetters.push((p, ctx) => {
                const pinned = pin < 0 ? Number.NaN : ctx.particlePins[pin]
                const follows = Number.isNaN(pinned)
                p['mem'][markSlot] = follows ? mark : 0
                p['mem'][slot] = follows ? evaluate(p, ctx) : pinned
            })
            setters.liveSetters.set(
                localNode(local.id),
                retired.length === 0
                    ? (p, ctx) => {
                          if (p['mem'][markSlot] === mark) p['mem'][slot] = evaluate(p, ctx)
                      }
                    : retiredLinksOp(slot, markSlot, retired, setters, mark, evaluate, settle),
            )
            continue
        } else if (ParameterTypeChecker.isRandomValueList(value)) {
            const drawn = compileRandomValueList<number>(value as RandomValueList<number>, setters, localNode(local.id))
            const draw: typeof drawn = settle === null ? drawn : (rng, state) => settle(drawn(rng, state))
            spawn = (p, ctx) => {
                const pinned = pin < 0 ? Number.NaN : ctx.particlePins[pin]
                p['mem'][slot] = Number.isNaN(pinned) ? draw(ctx.rng, ctx.listState) : pinned
            }
        } else if (ParameterTypeChecker.isRandomValueRange(value)) {
            spawn =
                settle === null
                    ? continuousRangeSpawn(compileSpawnDraw(value as RandomValueRange, setters), slot, pin)
                    : wholeRangeSpawn(wholeDraw(wholeRangeSampler(value as RandomValueRange), settle), slot, pin)
        }
        if (spawn === undefined) continue
        setters.onSpawnSetters.push(spawn)
        // Born under this strategy, its mark is 0 (the pool hands `mem` back cleared): it follows no Linked.
        if (retired.length > 0) {
            setters.liveSetters.set(
                localNode(local.id),
                retiredLinksOp(slot, markSlot, retired, setters, -1, null, settle),
            )
        }
    }
}

/**
 * The birth operation of a `'continuous'` local drawn in a Range: the draw writes straight into the local's slot
 * of the particle's `mem`, so the number never crosses a call (a sampler that returned it boxed it as soon as one
 * process drew from two kinds of range). A pin takes its place; a range with nothing between its bounds draws
 * nothing.
 */
const continuousRangeSpawn = (draw: SpawnDraw | number, slot: number, pin: number): ParticleSpawnOp => {
    if (typeof draw === 'number') {
        return (p, ctx) => {
            const pinned = pin < 0 ? Number.NaN : ctx.particlePins[pin]
            p['mem'][slot] = Number.isNaN(pinned) ? draw : pinned
        }
    }
    return (p, ctx) => {
        const pinned = pin < 0 ? Number.NaN : ctx.particlePins[pin]
        if (Number.isNaN(pinned)) draw(ctx.rng, ctx.listState, p['mem'], slot)
        else p['mem'][slot] = pinned
    }
}

/**
 * The birth operation of a `'discrete'` or `'label'` local drawn in a Range: uniformly over its whole numbers,
 * with the same reads of the RNG as a continuous draw. A pin takes its place.
 */
const wholeRangeSpawn = (draw: (rng: SeededRNG) => number, slot: number, pin: number): ParticleSpawnOp => {
    return (p, ctx) => {
        const pinned = pin < 0 ? Number.NaN : ctx.particlePins[pin]
        p['mem'][slot] = Number.isNaN(pinned) ? draw(ctx.rng) : pinned
    }
}

/** A whole-number draw kept inside the local's bounds. */
const wholeDraw =
    (draw: (rng: SeededRNG) => number, settle: (value: number) => number) =>
    (rng: SeededRNG): number =>
        settle(draw(rng))

/** `evaluate` with its output settled by `settle`; `evaluate` itself without one (a `'continuous'` local). */
const settledEvaluator = (
    evaluate: ReturnType<typeof compileLinkedParameter>,
    settle: ((value: number) => number) | null,
): ReturnType<typeof compileLinkedParameter> => (settle === null ? evaluate : (p, ctx) => settle(evaluate(p, ctx)))

/**
 * The live operation of a `'particle'` local with retired Linked (`LayerLocal`):
 * each particle evaluates the Linked whose mark it has, the one in force
 * (`mark`, `evaluate`) or a retired one, and with 0, or a mark no longer
 * there, keeps its value. The retired ones are compiled against this
 * program's layout, which keeps what they read.
 */
function retiredLinksOp(
    slot: number,
    markSlot: number,
    retired: readonly ParameterLinkRelation[],
    setters: CompiledParticleParameters,
    mark = -1,
    evaluate: ReturnType<typeof compileLinkedParameter> | null = null,
    settle: ((value: number) => number) | null = null,
): ParticleUpdateOp {
    const marks = retired.map(linkedMarkOf)
    const evaluators = retired.map((link) => settledEvaluator(compileLinkedParameter(link, setters.sources), settle))
    return (p, ctx) => {
        const held = p['mem'][markSlot]
        if (held === mark && evaluate !== null) {
            p['mem'][slot] = evaluate(p, ctx)
            return
        }
        if (held === 0) return
        for (let i = 0; i < marks.length; i++) {
            if (held === marks[i]) {
                p['mem'][slot] = evaluators[i](p, ctx)
                return
            }
        }
    }
}

/** Every Linked a particle of the layer may follow, by `'particle'` local (`linksOf`): those of `locals` with any. */
export function particleLinksOf(locals: readonly LayerLocal[]): ReadonlyMap<string, readonly ParameterLinkRelation[]> {
    const links = new Map<string, readonly ParameterLinkRelation[]>()
    for (const local of locals) {
        const own = linksOf(local)
        if (own.length > 0) links.set(local.id, own)
    }
    return links
}

/**
 * Phase B of the tick before phase C (see the header of `programOrder`): the
 * live nodes the blocks compiled go at the head of `onUpdateSetters`, in the
 * topological order of `buildProgramOrder`, and the integration the blocks
 * left there runs after them. A cycle between the nodes throws here, at load.
 */
export function putLiveNodesInOrder(
    options: ParticleLayerOptions,
    setters: CompiledParticleParameters,
    locals: readonly CustomParameterOption[],
) {
    const order = buildProgramOrder(options, setters.sources.declared, locals)
    // Order and compiler walk the same nodes: a mismatch is a bug here, not in the config.
    if (order.length !== setters.liveSetters.size) {
        throw new Error(
            `programOrder: ordered [${order.join(', ')}], compiled [${[...setters.liveSetters.keys()].join(', ')}]`,
        )
    }
    const live = order.map((node) => {
        const op = setters.liveSetters.get(node)
        if (op === undefined) throw new Error(`programOrder: no live operation for '${node}'`)
        return op
    })
    setters.onUpdateSetters.unshift(...live)
}

/**
 * A layer's `kill` is static config, not a sampled parameter: resolve the
 * shape of its region once at spawn (from the engine's region map) so the
 * per-frame kill check reads a direct shape reference.
 */
export function compileKill(options: ParticleLayerOptions, setters: CompiledParticleParameters) {
    if (!options.kill) return
    const { regionId, behavior } = options.kill
    setters.onSpawnSetters.push((p, ctx) => {
        p.killShape = ctx.emitter.getRegionShape(regionId)
        p.killBehavior = behavior
        p.killRegionId = regionId
        // Seed the crossing state with where the particle is born, so a
        // particle spawned inside its region doesn't read as "just entered"
        // on its first frame. Only a change of side triggers.
        p.wasInsideKillRegion = ctx.emitter.isTouchingRegion(p)
    })
}
