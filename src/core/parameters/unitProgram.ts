import {
    appendLayerSegment,
    compileLayerSegment,
    createLayerProgram,
    LAYER_SEGMENTS,
    layerUnitsOf,
    linkedMarkOf,
    particleLinksOf,
    putLiveNodesInOrder,
    type LayerCompileContext,
} from './compiler/animation'
import { compileEmitterParameters } from './compiler/emitter'
import { pointForceIndexer } from './compiler/forces'
import { compileLocal, emitterOwnNodes, localsReadBy, topologicalOrder, type CompiledLocal } from './localDeclarations'
import { buildStoreLayout, type StoreLayout } from './ParameterStore'
import { buildProgramLayout, type LayerLocal } from './programLayout'
import type { AnimationData, EmitterData } from '../simulation/AnimationData'
import type {
    CompiledEmitterParameters,
    CompiledParticleParameters,
    CustomParameterOption,
    CustomParameterSampleScope,
    EmitterOptions,
    LayerUnit,
    LayerUnitProgram,
    ParticleLayerOptions,
    LayerSegmentProgram,
    ParameterLinkRelation,
    RandomListSlotAllocator,
    SlotRange,
} from '../types'

/**
 * The copy-on-write units of an instance and how one rebuilds them.
 *
 * Each unit has a program in force: the data's, shared by every instance and
 * never written, or one of the instance's own, built with the holders of its
 * overlay and the data's for the rest. The units:
 *
 * - in a layer, each block the compiler builds as one (`LayerUnit`): the motion
 *   block, the composites (`scale`, `alpha`…) and its `'particle'` locals;
 * - in an emitter, its parameters (`emission`, `playback`, `initialState`,
 *   `eventBindings`, compiled together) and the store of its `'emitter'` locals;
 * - in the playback, the store of its `'playback'` locals.
 *
 * Everything here runs when the overlay changes, never in the tick.
 */

/** The units of an emitter. */
export type EmitterUnit = 'parameters' | 'localParameters'

/** The units of the playback. */
export type PlaybackUnit = 'localParameters'

/**
 * One unit of an instance: the playback's (no `emitter`), an emitter's (no
 * `layer`) or a layer's.
 */
export interface UnitRef {
    emitter?: number
    layer?: number
    unit: PlaybackUnit | EmitterUnit | LayerUnit
}

/**
 * One node an instance substitutes: its own holder, named by the scope
 * that owns it.
 */
export interface OverlayHolder {
    /**
     * Index of the emitter that owns the node, or of the emitter of its
     * layer. Without it and without `local`, a node of the playback.
     */
    emitter?: number
    /** Index of the layer that owns the node, in the emitter's declaration order. */
    layer?: number
    /** Path of the node, relative to its scope: `'kinetics.velocity'`, `'emission.count'`. */
    path?: string
    /**
     * Id of the root local whose strategy the instance substitutes
     * (`pb.param(id).set(cfg)`). Instance-wide: every emitter and layer of the
     * instance that reads it runs the new one. Then no scope nor path is given.
     */
    local?: string
    /**
     * The node's new configuration, which the instance compiles. For a record
     * of the playback (a point force, a region), the whole record the instance
     * adds or puts over the data's, or `null` for one it removes.
     */
    config: unknown
}

/** What an instance substitutes of its data: one holder per node. */
export interface InstanceOverlay {
    readonly holders: readonly OverlayHolder[]
}

/** The programs one emitter of an instance runs: the data's, or its own, unit by unit. */
export interface EmitterPrograms {
    parameters: CompiledEmitterParameters
    /** How many list memories `parameters` addresses. */
    listStateSlotCount: number
    localParameters: StoreLayout
    /** In the order of the emitter's layers. */
    layers: readonly CompiledParticleParameters[]
    /**
     * The marks of the Linked the particles alive in a layer follow (their
     * `'linked'` slots), by the layer's index: what a rebuild reads to keep
     * the Linked it retires. Only the programs an emitter runs
     * carry it.
     */
    marksAlive?: (layer: number) => ReadonlySet<number>
}

/** The programs an instance runs, unit by unit. */
export interface InstancePrograms {
    localParameters: StoreLayout
    emitters: readonly EmitterPrograms[]
}

/** The programs of `emitter`'s data. */
export const emitterProgramsOf = (emitter: EmitterData, data: AnimationData): EmitterPrograms => ({
    parameters: emitter.parameters,
    listStateSlotCount: emitter.listStateSlotCount,
    localParameters: emitter.localLayout ?? data.locals.storeLayoutOf('emitter'),
    layers: emitter.layers,
})

/**
 * Whether some particle alive under `programs` follows a Linked the data's
 * program of its layer does not have: one the instance put in place, or
 * retired. The data's programs would leave it without it.
 */
export const followsLinksOutsideData = (data: AnimationData, programs: InstancePrograms): boolean =>
    programs.emitters.some((emitter, emitterIndex) =>
        emitter.layers.some((layer, layerIndex) => {
            const dataLayer = data.emitters[emitterIndex].layers[layerIndex]
            if (layer === dataLayer || layer.particleLinks.size === 0 || emitter.marksAlive === undefined) return false
            const ofData = new Set([...dataLayer.particleLinks.values()].flat().map(linkedMarkOf))
            return [...emitter.marksAlive(layerIndex)].some((mark) => !ofData.has(mark))
        }),
    )

/** The programs of the data: what an instance without overlay runs. */
export const dataProgramsOf = (data: AnimationData): InstancePrograms => ({
    localParameters: data.locals.storeLayoutOf('playback'),
    emitters: data.emitters.map((emitter) => emitterProgramsOf(emitter, data)),
})

/** The program in force for `ref` among `programs`. */
export const programOf = (programs: InstancePrograms, ref: UnitRef): object => {
    if (ref.emitter === undefined) {
        if (ref.unit === 'localParameters') return programs.localParameters
        throw new Error(`programOf - the playback has no unit '${ref.unit}'`)
    }
    const emitter = programs.emitters[ref.emitter]
    if (emitter === undefined) throw new Error(`programOf - no emitter ${ref.emitter}`)
    if (ref.layer === undefined) {
        if (ref.unit === 'parameters') return emitter.parameters
        if (ref.unit === 'localParameters') return emitter.localParameters
        throw new Error(`programOf - an emitter has no unit '${ref.unit}'`)
    }
    const unit = emitter.layers[ref.layer]?.units.get(ref.unit as LayerUnit)
    if (unit === undefined) throw new Error(`programOf - no unit '${ref.unit}' in layer ${ref.layer}`)
    return unit
}

// ── Where a path belongs ───────────────────────────────────────────────────

/** The unit of each first key of a layer path. */
const LAYER_UNIT_OF_KEY: Readonly<Record<string, LayerUnit>> = {
    lifetime: 'lifetime',
    texture: 'texture',
    kinetics: 'motion',
    externalForces: 'motion',
    scale: 'scale',
    rotation: 'rotation',
    alpha: 'alpha',
    color: 'color',
    region: 'region',
}

/**
 * The first keys of a layer path the program holds outside its units: its
 * `events`, which every rebuild of the layer's program groups again.
 */
const LAYER_PROGRAM_KEYS: ReadonlySet<string> = new Set(['events'])

/**
 * The emitter nodes no unit compiles: the emitter holds each in a field of
 * its own (`particleSpawnStrategy`, `maxPoolSize`…), which the playback writes
 * when its overlay changes (`PerseonPlayback.overlay`).
 */
export const EMITTER_FIELD_PATHS: ReadonlySet<string> = new Set([
    'emission.spawnStrategy',
    'capacity.maxAlive',
    'capacity.limitStrategy',
    'performance.maxUpdateRate',
    'performance.warmUpMaxTicks',
])

/** The first keys of an emitter path that its parameters compile. */
const EMITTER_PARAMETER_KEYS: ReadonlySet<string> = new Set(['emission', 'playback', 'initialState', 'eventBindings'])

const firstKeyOf = (path: string) => path.split('.')[0]

/** The layer unit `path` belongs to; throws for a path no unit holds. */
export const layerUnitOf = (path: string): LayerUnit => {
    const unit = LAYER_UNIT_OF_KEY[firstKeyOf(path)]
    if (unit === undefined) throw new Error(`overlay - no unit of a layer holds '${path}'`)
    return unit
}

/** Whether a holder of a layer at `path` rebuilds one of its units, and not only its program. */
const isUnitPath = (path: string) => !LAYER_PROGRAM_KEYS.has(firstKeyOf(path))

/** The open segment of a layer path: a point force id, which may hold dots (`optionPaths`). */
const POINT_FORCE_FACTOR_PREFIX = 'externalForces.pointForceFactors.'

/**
 * The keys a path goes through, from its scope: one per dot, except the id of
 * a point force factor, which is one key whatever it holds.
 */
export const pathKeysOf = (path: string): string[] =>
    path.startsWith(POINT_FORCE_FACTOR_PREFIX)
        ? ['externalForces', 'pointForceFactors', path.slice(POINT_FORCE_FACTOR_PREFIX.length)]
        : path.split('.')

/** Throws for a path that is not one of an emitter's parameters. */
const assertEmitterParameterPath = (path: string) => {
    if (!EMITTER_PARAMETER_KEYS.has(firstKeyOf(path))) {
        throw new Error(`overlay - no unit of an emitter holds '${path}'`)
    }
}

/**
 * A copy of `node` with `config` at `path`: only the objects on the way are
 * copied, so the data stays as it is and shares the rest.
 */
const withConfigAt = <T extends object>(node: T, keys: readonly string[], config: unknown): T => {
    const [key, ...rest] = keys
    const current = (node as Record<string, unknown>)[key]
    const child = typeof current === 'object' && current !== null && !Array.isArray(current) ? current : {}
    return { ...node, [key]: rest.length === 0 ? config : withConfigAt(child, rest, config) }
}

/** A copy of `options` with each holder's config at its path, in order: a later holder wins. */
export const withHolders = <T extends object>(options: T, holders: readonly OverlayHolder[]): T =>
    holders.reduce((node, holder) => withConfigAt(node, pathKeysOf(holder.path as string), holder.config), options)

// ── Rebuild, unit by unit ──────────────────────────────────────────────────

/** Where a unit of a rebuilt layer program comes from. */
export type UnitSource = 'data' | 'current' | 'compile'

const overlaps = (a: SlotRange, b: SlotRange) => a.from < b.to && b.from < a.to

/**
 * Hands out the slots of one kind (list memories or clock modulators) to the
 * steps of a rebuilt program. Every range in use is taken: those of the steps
 * kept and of the steps already placed, and those of the data's steps, which
 * a step may go back to. A step compiled anew goes into a range it may reuse
 * (the one of the step it replaces, or its data's) if it fits there and
 * overlaps nothing taken, and otherwise right after the last range taken: the
 * slots of a replaced step nobody uses are given out again, never piled up.
 */
const slotAllocator = (dataRanges: readonly SlotRange[], keptRanges: readonly SlotRange[]) => {
    const taken = [...keptRanges]
    const endOf = (ranges: readonly SlotRange[]) => ranges.reduce((end, range) => Math.max(end, range.to), 0)
    return {
        place(index: number, count: number, reusable: readonly SlotRange[]): number {
            const others = [...taken, ...dataRanges.filter((_, other) => other !== index)]
            const fits = reusable.find((range) => {
                const candidate = { from: range.from, to: range.from + count }
                return count <= range.to - range.from && !others.some((other) => overlaps(candidate, other))
            })
            return fits?.from ?? Math.max(endOf(taken), endOf(dataRanges))
        },
        take(range: SlotRange) {
            taken.push(range)
        },
        get end(): number {
            return Math.max(endOf(taken), endOf(dataRanges))
        },
    }
}

/**
 * A layer's own program, unit by unit: the data's steps, those of `current`
 * (the program the layer runs, the data's or one of the instance's), or
 * steps compiled anew from `options`, as `sourceOf` says. Its layout is its
 * own, laid out from `options` as the data's is: a step
 * is taken as it is only if that layout gives every slot of `mem` it
 * addresses the index it compiled with, and is compiled anew otherwise. A
 * step taken as it is keeps its closures, its list memories and its clock
 * modulators in their slots. One compiled anew goes where the step it
 * replaces had them, or where the data's had them, when it fits, and after
 * the slots in use if not (`slotAllocator`): setting a node again and again,
 * whatever its shape, does not make the program grow. The clock modulators
 * of no step are left out of the tick (`sampledClockModulators`).
 */
export const rebuildLayerProgram = (
    data: CompiledParticleParameters,
    current: CompiledParticleParameters,
    options: ParticleLayerOptions,
    sourceOf: (unit: LayerUnit) => UnitSource,
    context: LayerCompileContext,
): CompiledParticleParameters => {
    const layout = buildProgramLayout(options, context.localParameters)
    const program = createLayerProgram(options, layout, data.sources)
    program.particleLinks = particleLinksOf(context.localParameters)
    const sources = LAYER_SEGMENTS.map((segment) => sourceOf(segment.unit))
    const fits = (step: LayerSegmentProgram) =>
        step.memorySlots.every(({ node, role, index }) => layout.slotOf(node, role) === index)
    const takenSteps = sources.map((source, index) =>
        source === 'compile' ? undefined : (source === 'data' ? data : current).segments[index],
    )
    const keptSteps = takenSteps.map((step) => (step !== undefined && fits(step) ? step : undefined))
    // A step taken from the data or `current` that the layout no longer fits is compiled anew from the same
    // config, in the very slots it had: the same lists, the same clock modulators.
    const relaidSteps = takenSteps.map((step, index) => (keptSteps[index] === undefined ? step : undefined))
    const reserved = [...keptSteps, ...relaidSteps].filter((step): step is LayerSegmentProgram => step !== undefined)
    const lists = slotAllocator(
        data.segments.map((step) => step.listStateSlots),
        reserved.map((step) => step.listStateSlots),
    )
    const clocks = slotAllocator(
        data.segments.map((step) => step.clockModulatorSlots),
        reserved.map((step) => step.clockModulatorSlots),
    )
    // Every slot below the end in use holds a modulator of the current program or the data's.
    program.clockModulators = Array.from(
        { length: clocks.end },
        (_, slot) => current.clockModulators[slot] ?? data.clockModulators[slot],
    )
    keptSteps.forEach((step, index) => {
        if (step === undefined) return
        const from = sources[index] === 'data' ? data : current
        const { from: start, to } = step.clockModulatorSlots
        for (let slot = start; slot < to; slot++) program.clockModulators[slot] = from.clockModulators[slot]
    })

    program.segments = LAYER_SEGMENTS.map((segment, index) => {
        const keptStep = keptSteps[index]
        if (keptStep !== undefined) {
            appendLayerSegment(program, keptStep)
            return keptStep
        }
        const relaidStep = relaidSteps[index]
        if (relaidStep !== undefined) {
            program.listStateSlotCount = lists.end
            return compileLayerSegment(segment, options, program, context, {
                listStates: relaidStep.listStateSlots.from,
                clockModulators: relaidStep.clockModulatorSlots.from,
            })
        }
        // A first pass over a program of its own counts the slots the step takes.
        const counted = compileLayerSegment(
            segment,
            options,
            createLayerProgram(options, layout, data.sources),
            context,
        )
        const replaced = [current.segments[index], data.segments[index]]
        const listCount = counted.listStateSlots.to - counted.listStateSlots.from
        const clockCount = counted.clockModulatorSlots.to - counted.clockModulatorSlots.from
        program.listStateSlotCount = lists.end
        const step = compileLayerSegment(segment, options, program, context, {
            listStates: lists.place(
                index,
                listCount,
                replaced.map((other) => other.listStateSlots),
            ),
            clockModulators: clocks.place(
                index,
                clockCount,
                replaced.map((other) => other.clockModulatorSlots),
            ),
        })
        lists.take(step.listStateSlots)
        clocks.take(step.clockModulatorSlots)
        return step
    })
    program.listStateSlotCount = lists.end
    program.clockModulators.length = clocks.end
    program.sampledClockModulators = program.segments.flatMap((step) =>
        Array.from(
            { length: step.clockModulatorSlots.to - step.clockModulatorSlots.from },
            (_, offset) => step.clockModulatorSlots.from + offset,
        ),
    )

    const units = new Map<LayerUnit, LayerUnitProgram>()
    for (const [unit, own] of layerUnitsOf(program.segments)) {
        const same = (other: CompiledParticleParameters) => {
            const unitProgram = other.units.get(unit)
            const shared = unitProgram?.segments.every((step, index) => step === own.segments[index])
            return shared ? unitProgram : undefined
        }
        units.set(unit, same(data) ?? same(current) ?? own)
    }
    program.units = units
    putLiveNodesInOrder(options, program, context.localParameters)
    return Object.freeze(program)
}

/** An emitter's own parameters, compiled from `options` over list memories of their own. */
export const rebuildEmitterParameters = (
    emitter: EmitterData,
    options: EmitterOptions,
): { parameters: CompiledEmitterParameters; listStateSlotCount: number } => {
    const slots: RandomListSlotAllocator = { listStateSlotCount: 0 }
    const parameters = Object.freeze(compileEmitterParameters(options, slots, emitter.sources))
    return { parameters, listStateSlotCount: slots.listStateSlotCount }
}

/**
 * A store's own layout: the slots and declarations of `base`, with the
 * locals the instance substitutes compiled anew, and drawn and evaluated in
 * the topological order of `locals` (the root's, with the substitutions).
 * @param held the ids the store holds; those of `base` when omitted.
 */
export const rebuildStoreLayout = (
    base: StoreLayout,
    scope: CustomParameterSampleScope,
    locals: readonly CustomParameterOption[],
    substitutes: ReadonlyMap<string, CompiledLocal>,
    held?: ReadonlySet<string>,
): StoreLayout => {
    const compiled = base.locals.map((local) => substitutes.get(local.id) ?? local)
    const order = topologicalOrder(locals.filter((local) => scopeOf(local) === scope)).map(
        (local) => base.slots.get(local.id) as number,
    )
    const heldIds = held ?? new Set(base.locals.filter((_, slot) => base.held[slot]).map((local) => local.id))
    return Object.freeze(buildStoreLayout(compiled, base.slots, heldIds, order))
}

const scopeOf = (local: CustomParameterOption): CustomParameterSampleScope => local.sampleScope ?? 'playback'

/** The locals of `scope` that `nodes` read, directly or through other locals, in topological order. */
const readsOf = (
    locals: readonly CustomParameterOption[],
    scope: CustomParameterSampleScope,
    nodes: unknown,
): CustomParameterOption[] => topologicalOrder(localsReadBy(locals, nodes).filter((local) => scopeOf(local) === scope))

/** The retired Linked of a layer that has none, by local. */
const NO_RETIRED_LINKS: ReadonlyMap<string, readonly ParameterLinkRelation[]> = new Map()

/**
 * The Linked of each `'particle'` local a layer keeps evaluating though the
 * instance put another strategy in its place: those its
 * program ran (`particleLinks`) that are not the one `locals` give the
 * local now and that some particle alive was born following. One whose
 * particles all died is let go here, so a `set` in a loop does not pile them
 * up. Only for the locals `layer` reads.
 * @param marksAlive asked only when the program ran some Linked.
 */
const retiredLinksOf = (
    before: CompiledParticleParameters,
    locals: readonly CustomParameterOption[],
    layer: ParticleLayerOptions,
    marksAlive: (() => ReadonlySet<number>) | undefined,
): ReadonlyMap<string, readonly ParameterLinkRelation[]> => {
    if (before.particleLinks.size === 0 || marksAlive === undefined) return NO_RETIRED_LINKS
    const alive = marksAlive()
    if (alive.size === 0) return NO_RETIRED_LINKS
    const reads = readsOf(locals, 'particle', layer)
    const retired = new Map<string, readonly ParameterLinkRelation[]>()
    for (const [id, links] of before.particleLinks) {
        if (!reads.some((local) => local.id === id)) continue
        const now = locals.find((local) => local.id === id)?.value
        const kept = links.filter((link) => link !== now && alive.has(linkedMarkOf(link)))
        if (kept.length > 0) retired.set(id, kept)
    }
    return retired.size > 0 ? retired : NO_RETIRED_LINKS
}

/** Whether two programs follow the very same Linked, local by local and in the same order. */
const sameLinks = (
    a: ReadonlyMap<string, readonly ParameterLinkRelation[]>,
    b: ReadonlyMap<string, readonly ParameterLinkRelation[]>,
) =>
    a.size === b.size &&
    [...a].every(([id, links]) => {
        const other = b.get(id)
        return other !== undefined && other.length === links.length && links.every((link, i) => link === other[i])
    })

/** Whether two lists of ids hold the same ones, in whatever order. */
const sameIds = (a: readonly string[], b: readonly string[]) => {
    const ids = new Set(a)
    return ids.size === new Set(b).size && b.every((id) => ids.has(id))
}

// ── The whole instance ─────────────────────────────────────────────────────

/** The holders of an overlay, by the scope that owns their node. */
interface SortedHolders {
    /** The substituted strategy of each local, by id: the last holder wins. */
    locals: Map<string, unknown>
    /** The holders of the locals, in the overlay's order. */
    localHolders: OverlayHolder[]
    /**
     * By emitter: the holders its parameters compile, those of its fields
     * (`emitterFieldPaths`), and its layers'.
     */
    emitters: { own: OverlayHolder[]; fields: OverlayHolder[]; layers: OverlayHolder[][] }[]
}

const sortHolders = (data: AnimationData, overlay: InstanceOverlay): SortedHolders => {
    const declared = new Set((data.options.localParameters ?? []).map((local) => local.id))
    const sorted: SortedHolders = {
        locals: new Map(),
        localHolders: [],
        emitters: data.emitters.map((emitter) => ({ own: [], fields: [], layers: emitter.layers.map(() => []) })),
    }
    for (const holder of overlay.holders) {
        if (holder.local !== undefined) {
            if (holder.path !== undefined || holder.emitter !== undefined || holder.layer !== undefined) {
                throw new Error(`overlay - the local '${holder.local}' is the instance's: it takes no scope nor path`)
            }
            if (!declared.has(holder.local)) {
                throw new Error(`overlay - the animation declares no local '${holder.local}'`)
            }
            sorted.locals.set(holder.local, holder.config)
            sorted.localHolders.push(holder)
            continue
        }
        const path = holder.path
        if (path === undefined || path === '') throw new Error('overlay - a holder names a local or a path')
        // A node of the playback: its forces, regions and clock hold it, no unit (`PerseonPlayback.overlay`).
        if (holder.emitter === undefined) continue
        const emitter = sorted.emitters[holder.emitter]
        if (emitter === undefined) throw new Error(`overlay - no emitter ${holder.emitter}`)
        if (holder.layer === undefined) {
            if (EMITTER_FIELD_PATHS.has(path)) {
                emitter.fields.push(holder)
                continue
            }
            assertEmitterParameterPath(path)
            emitter.own.push(holder)
            continue
        }
        const layer = emitter.layers[holder.layer]
        if (layer === undefined) throw new Error(`overlay - emitter ${holder.emitter} has no layer ${holder.layer}`)
        if (isUnitPath(path)) layerUnitOf(path)
        layer.push(holder)
    }
    return sorted
}

/** Whether two lists hold the very same holders, in the same order. */
export const sameHolders = (a: readonly OverlayHolder[], b: readonly OverlayHolder[]) =>
    a.length === b.length && a.every((holder, index) => holder === b[index])

/** The holders of `holders` in `unit` of a layer. */
const unitHolders = (holders: readonly OverlayHolder[], unit: LayerUnit) =>
    holders.filter((holder) => isUnitPath(holder.path as string) && layerUnitOf(holder.path as string) === unit)

/**
 * What an instance ran before its overlay changed: the overlay and the
 * programs built with it. A unit whose holders are the very same keeps its
 * program, closures and list memory included, so a `set` rebuilds only the
 * unit of its node.
 */
export interface PreviousPrograms {
    overlay: InstanceOverlay | null
    programs: InstancePrograms
}

/**
 * The programs an instance with `overlay` runs: its own for each unit a
 * holder reaches, the data's, the very same objects, for the rest. Builds
 * everything before the instance switches to any of it, so a holder that
 * throws leaves the instance as it was. The data is only read.
 * @param previous what the instance ran until now. A unit whose holders did
 * not change keeps the program it ran, and one rebuilt takes the slots of
 * the one it replaces; without it, the instance is taken to run the data's.
 * @param pointForceIndexOf the index of each point force id in the instance's
 * table (`PointForceRegistry.indexOf`), those it added included: a layer
 * rebuilt applies a factor toward one of them. Without it, the
 * data's (`pointForceIndexer`).
 */
export const buildInstancePrograms = (
    data: AnimationData,
    overlay: InstanceOverlay,
    previous?: PreviousPrograms,
    pointForceIndexOf: (id: string) => number = pointForceIndexer(data.options.pointForces),
): InstancePrograms => {
    const holders = sortHolders(data, overlay)
    const programs = dataProgramsOf(data)
    const running = previous?.programs ?? programs
    const options = data.options
    // A substitution reaches every unit that reads the local: what is kept needs the same locals.
    const before = sortHolders(data, previous?.overlay ?? { holders: [] })
    const sameLocals = previous !== undefined && sameHolders(before.localHolders, holders.localHolders)

    const locals = (options.localParameters ?? []).map((local) =>
        holders.locals.has(local.id) ? { ...local, value: holders.locals.get(local.id) as typeof local.value } : local,
    )
    const localsBefore = (options.localParameters ?? []).map((local) =>
        before.locals.has(local.id) ? { ...local, value: before.locals.get(local.id) as typeof local.value } : local,
    )
    const substituted = (scope: CustomParameterSampleScope) =>
        locals.filter((local) => holders.locals.has(local.id) && scopeOf(local) === scope)
    // A substitution whose holder did not change keeps the local it compiled, and with it its list memory
    // (`ParameterStore.useLayout` keeps the memory of a local whose compilation is the same).
    const lastHolderOf = (list: readonly OverlayHolder[], id: string) =>
        [...list].reverse().find((holder) => holder.local === id)
    const runningLocalOf = (scope: CustomParameterSampleScope, id: string): CompiledLocal | undefined => {
        const stores =
            scope === 'playback'
                ? [{ now: running.localParameters, data: programs.localParameters }]
                : running.emitters.map((emitter, index) => ({
                      now: emitter.localParameters,
                      data: programs.emitters[index].localParameters,
                  }))
        for (const store of stores) {
            const slot = store.now.slots.get(id)
            if (slot !== undefined && store.now.locals[slot] !== store.data.locals[slot]) return store.now.locals[slot]
        }
        return undefined
    }
    const compiledSubstitutes = new Map<string, CompiledLocal>()
    for (const scope of ['playback', 'emitter'] as const) {
        const sources = { ...data.sources, ownScope: scope }
        for (const local of substituted(scope)) {
            const holder = lastHolderOf(holders.localHolders, local.id)
            const unchanged = previous !== undefined && lastHolderOf(before.localHolders, local.id) === holder
            const kept = unchanged ? runningLocalOf(scope, local.id) : undefined
            compiledSubstitutes.set(local.id, kept ?? compileLocal(local, sources))
        }
    }
    const particleSubstituted = substituted('particle').length > 0
    const emitterSubstituted = substituted('emitter').length > 0

    let localParameters = programs.localParameters
    if (sameLocals) localParameters = running.localParameters
    else if (substituted('playback').length > 0) {
        localParameters = rebuildStoreLayout(programs.localParameters, 'playback', locals, compiledSubstitutes)
    }

    const emitters = data.emitters.map((emitter, emitterIndex): EmitterPrograms => {
        const dataPrograms = programs.emitters[emitterIndex]
        const runningPrograms = running.emitters[emitterIndex]
        const { own: emitterHolders, layers: layerHolders } = holders.emitters[emitterIndex]
        const { own: emitterHoldersBefore, layers: layerHoldersBefore } = before.emitters[emitterIndex]
        const keepsOwn = sameLocals && sameHolders(emitterHoldersBefore, emitterHolders)
        const keepsLayer = (layerIndex: number) =>
            sameLocals && sameHolders(layerHoldersBefore[layerIndex], layerHolders[layerIndex])
        const emitterOptions =
            emitterHolders.length > 0 ? withHolders(emitter.options, emitterHolders) : emitter.options
        const layerOptions = emitter.particleOptions.map((layer, layerIndex) =>
            layerHolders[layerIndex].length > 0 ? withHolders(layer, layerHolders[layerIndex]) : layer,
        )
        const touched = emitterHolders.length > 0 || layerHolders.some((list) => list.length > 0)

        let parameters = { parameters: dataPrograms.parameters, listStateSlotCount: dataPrograms.listStateSlotCount }
        if (keepsOwn) {
            parameters = {
                parameters: runningPrograms.parameters,
                listStateSlotCount: runningPrograms.listStateSlotCount,
            }
        } else if (emitterHolders.length > 0) {
            parameters = rebuildEmitterParameters(emitter, emitterOptions)
        }

        // The Linked its layers retire while particles born following them are alive, by layer and local.
        const marksAlive = previous?.programs.emitters[emitterIndex]?.marksAlive
        const retiredByLayer = emitter.layers.map((_, layerIndex) =>
            retiredLinksOf(
                runningPrograms.layers[layerIndex],
                locals,
                layerOptions[layerIndex],
                marksAlive && (() => marksAlive(layerIndex)),
            ),
        )
        const retiredLinks = retiredByLayer.flatMap((byLocal) => [...byLocal.values()].flat())

        // The `'emitter'` locals it reads, which a substitution or a node of its
        // own can change: a store of its own when they do, or when one of them
        // has a strategy of the instance's. A `'particle'` local substituted
        // may read one its layers did not, and a retired
        // Linked goes on reading what it read.
        let emitterLocals = dataPrograms.localParameters
        if (keepsOwn && emitter.layers.every((_, layerIndex) => keepsLayer(layerIndex))) {
            emitterLocals = runningPrograms.localParameters
        } else if (touched || emitterSubstituted || particleSubstituted || retiredLinks.length > 0) {
            const nodes = [emitterOwnNodes(emitterOptions), ...layerOptions, retiredLinks]
            const read = readsOf(locals, 'emitter', nodes).map((local) => local.id)
            const held = data.locals.emitterReads(emitter.options)
            if (!sameIds(read, held) || read.some((id) => holders.locals.has(id))) {
                emitterLocals = rebuildStoreLayout(
                    dataPrograms.localParameters,
                    'emitter',
                    locals,
                    compiledSubstitutes,
                    new Set(read),
                )
            }
        }

        const layers = emitter.layers.map((layer, layerIndex) => {
            const current = runningPrograms.layers[layerIndex]
            if (keepsLayer(layerIndex)) return current
            const own = layerHolders[layerIndex]
            const ownBefore = layerHoldersBefore[layerIndex]
            const dataReads = data.locals.layerReads(emitter.particleOptions[layerIndex])
            const retired = retiredByLayer[layerIndex]
            // With retired Linked, it also reads what they read, and each local carries its own (`LayerLocal`).
            const reads: readonly LayerLocal[] =
                retired.size > 0
                    ? readsOf(locals, 'particle', [layerOptions[layerIndex], [...retired.values()]]).map((local) =>
                          retired.has(local.id) ? { ...local, retiredLinks: retired.get(local.id) } : local,
                      )
                    : own.length > 0 || particleSubstituted
                      ? readsOf(locals, 'particle', layerOptions[layerIndex])
                      : dataReads
            // Its `'particle'` locals are its own when it reads others than the data's, or substituted ones.
            const ownLocals = (layerReads: readonly CustomParameterOption[]) =>
                !sameIds(
                    layerReads.map((local) => local.id),
                    dataReads.map((local) => local.id),
                ) ||
                layerReads.some((local) => holders.locals.has(local.id)) ||
                retired.size > 0
            const sourceOf = (unit: LayerUnit): UnitSource => {
                if (unit === 'localParameters') {
                    if (!ownLocals(reads)) return 'data'
                    if (previous === undefined) return 'compile'
                    // The same locals, each with the very holder it had: the draws compiled before still hold.
                    const optionsBefore =
                        ownBefore.length > 0
                            ? withHolders(emitter.particleOptions[layerIndex], ownBefore)
                            : emitter.particleOptions[layerIndex]
                    const readsBefore = readsOf(localsBefore, 'particle', optionsBefore)
                    const same =
                        sameLinks(current.particleLinks, particleLinksOf(reads)) &&
                        sameIds(
                            readsBefore.map((local) => local.id),
                            reads.map((local) => local.id),
                        ) &&
                        reads.every(
                            (local) =>
                                lastHolderOf(before.localHolders, local.id) ===
                                lastHolderOf(holders.localHolders, local.id),
                        )
                    const ownedBefore =
                        !sameIds(
                            readsBefore.map((local) => local.id),
                            dataReads.map((local) => local.id),
                        ) || readsBefore.some((local) => before.locals.has(local.id))
                    return same && ownedBefore ? 'current' : 'compile'
                }
                const now = unitHolders(own, unit)
                if (now.length === 0) return 'data'
                // Its operations read the locals by slot, not by strategy: a substitution does not reach them.
                const same = previous !== undefined && sameHolders(unitHolders(ownBefore, unit), now)
                return same ? 'current' : 'compile'
            }
            const sources = LAYER_UNITS.map(sourceOf)
            // A holder outside the units (`events`) still asks for a program of its own.
            if (own.length === 0 && sources.every((source) => source === 'data')) return layer
            return rebuildLayerProgram(layer, current, layerOptions[layerIndex], sourceOf, {
                localParameters: reads,
                pointForceIndexOf,
            })
        })

        return { ...parameters, localParameters: emitterLocals, layers }
    })

    return { localParameters, emitters }
}

/** Every unit of a layer, once. */
const LAYER_UNITS: readonly LayerUnit[] = [...new Set(LAYER_SEGMENTS.map((segment) => segment.unit))]
