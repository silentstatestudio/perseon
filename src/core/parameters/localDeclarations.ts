import { ParameterCompiler } from './ParameterCompiler'
import { customNumberSettler, customValueBoundsOf, wholeRangeSampler } from './customValues'
import { buildStoreLayout, ParameterStore, type StoreLayout } from './ParameterStore'
import { ParameterTypeChecker } from './ParameterTypeChecker'
import { assertLocalScopes, assertNoGlobalParameterCycles } from './parameterValidation'
import { declaredParameterNames, type LinkedSources, type LocalSlot, type LocalSlots } from './sourceAccessors'
import type { Diagnostics } from '../utils/diagnostics'
import type { SeededRNG } from '../utils/SeededRNG'
import type {
    CustomParameterOption,
    CustomParameterSampleScope,
    CustomParameterType,
    EmitterOptions,
    LinkedSourceScope,
    ParameterLinkRelation,
    ParticleAnimationOptions,
    ParticleLayerOptions,
    RandomListState,
    RandomValueList,
    RandomValueRange,
} from '../types'

/** The emitters and layers that read one local, in declaration order. */
export interface LocalReaders {
    emitters: EmitterOptions[]
    layers: ParticleLayerOptions[]
}

/**
 * Every source name a config subtree reads: the `sourceParameterId` of its
 * Linked values and `paramRef` modifiers, and the `timeSource` of its
 * modulators. Only plain data is walked: functions (`onInit`, `ParticleClass`)
 * are code and a host object (a texture) is not configuration.
 */
const collectSourceNames = (node: unknown, names: Set<string>) => {
    if (Array.isArray(node)) {
        for (const entry of node) collectSourceNames(entry, names)
        return
    }
    if (typeof node !== 'object' || node === null) return
    const prototype = Object.getPrototypeOf(node)
    if (prototype !== Object.prototype && prototype !== null) return
    for (const [key, value] of Object.entries(node)) {
        if ((key === 'sourceParameterId' || key === 'timeSource') && typeof value === 'string') {
            names.add(value)
        } else {
            collectSourceNames(value, names)
        }
    }
}

/**
 * The locals `node` reads, directly or through other locals (a Linked local
 * reads its source), in declaration order. A source is matched by its exact
 * name, as `ParameterSampler` resolves it.
 */
export const localsReadBy = (locals: readonly CustomParameterOption[], node: unknown): CustomParameterOption[] => {
    const byId = new Map(locals.map((local) => [local.id, local]))
    const read = new Set<string>()
    const pending: string[] = []
    const visit = (subtree: unknown) => {
        const names = new Set<string>()
        collectSourceNames(subtree, names)
        for (const name of names) {
            if (!byId.has(name) || read.has(name)) continue
            read.add(name)
            pending.push(name)
        }
    }
    visit(node)
    while (pending.length > 0) visit(byId.get(pending.pop() as string)?.value)
    return locals.filter((local) => read.has(local.id))
}

/** An emitter's own nodes: everything but its layers, which read on their own. */
export const emitterOwnNodes = (emitter: EmitterOptions): Omit<EmitterOptions, 'particles'> => {
    const { particles: _layers, ...own } = emitter
    return own
}

/** An emitter's layers, in declaration order: one, or the entries of its list. */
const layersOf = (emitter: EmitterOptions): ParticleLayerOptions[] =>
    ParameterTypeChecker.isRandomValueList(emitter.particles)
        ? (emitter.particles as RandomValueList<ParticleLayerOptions>).values.map((entry) => entry.value)
        : [emitter.particles as ParticleLayerOptions]

/**
 * Who reads the local `id` of a format-2 animation: the emitters whose own nodes name it and the layers whose
 * nodes name it, directly or through other locals. Only those draw it.
 */
export const readersOf = (options: ParticleAnimationOptions, id: string): LocalReaders => {
    const locals = options.localParameters ?? []
    const reads = (node: unknown) => localsReadBy(locals, node).some((local) => local.id === id)
    const readers: LocalReaders = { emitters: [], layers: [] }
    for (const emitter of options.emitters) {
        if (reads(emitterOwnNodes(emitter))) readers.emitters.push(emitter)
        for (const layer of layersOf(emitter)) {
            if (reads(layer)) readers.layers.push(layer)
        }
    }
    return readers
}

// ── Compiled once, per scope ──────────────────────────────────────────────

/** One root parameter compiled once: what every store of its scope draws or evaluates. */
export interface CompiledLocal {
    id: string
    type: CustomParameterType
    /** The Fixed value; 0 for the other modes until their first draw or evaluation. */
    fixed: number
    /** Range / Random list sampler over the list memory of the store that draws it. */
    draw: ((rng: SeededRNG, state: RandomListState) => number) | null
    /** Whether `draw` keeps list memory: a Random list does, a Range does not. */
    keepsListState: boolean
    /** Linked evaluator; `own` is the values of the store that evaluates it. */
    linked: ((scope: LinkedSourceScope, own: readonly number[]) => number) | null
}

/**
 * The root locals of an animation, compiled once
 * and laid out per scope in topological order. Each instance
 * scope builds its store from here, which compiles nothing.
 */
export interface LocalDeclarations extends LocalSlots {
    /** The ids of the locals of `scope`, in topological order. */
    order(scope: CustomParameterSampleScope): string[]
    /** How many locals `scope` declares: its slots. */
    size(scope: CustomParameterSampleScope): number
    /**
     * The layout of the stores of `scope` that hold `held` of its locals,
     * built at compile time and shared by those stores.
     */
    layoutOf(scope: CustomParameterSampleScope, held: readonly string[]): StoreLayout
    /**
     * The layout of a store of `scope` that holds every local of the scope:
     * the one `createStore` builds its stores with, frozen.
     */
    storeLayoutOf(scope: CustomParameterSampleScope): StoreLayout
    /** A store for one instance of `scope` that holds every local of the scope. */
    createStore(scope: CustomParameterSampleScope): ParameterStore
    /**
     * The ids of the `'emitter'` locals `emitter` reads, in topological order:
     * those its own nodes or its layers name, directly or through other locals
     * (`readersOf`). Its store holds only these, so it draws them when it arms
     * a cycle and an emitter that reads none consumes no RNG for them.
     * Computed once, here; empty for an emitter not of this animation.
     */
    emitterReads(emitter: EmitterOptions): readonly string[]
    /**
     * The `'particle'` locals `layer` reads, in topological order: those its
     * nodes name, directly or through other locals (`localsReadBy`). Its
     * program keeps a slot of `mem` for each and draws them at every birth,
     * so a layer that reads none consumes no RNG for them.
     * Computed once, here; empty for a layer not of this animation.
     */
    layerReads(layer: ParticleLayerOptions): readonly CustomParameterOption[]
    /** What every source of the animation resolves against, this table included. */
    sources: LinkedSources
}

/**
 * Compile one `'playback'` or `'emitter'` local: at load, for each declared
 * one, and for an instance that substitutes its strategy (`unitProgram`).
 * @param sources what it resolves against, with `ownScope` set to its scope.
 */
export const compileLocal = (local: CustomParameterOption, sources: LinkedSources): CompiledLocal => {
    const value = ParameterCompiler.compileGlobalParameterValue(local.value, undefined, sources)
    const linked = value.linkedSampler as CompiledLocal['linked']
    // A `'discrete'` or `'label'` local holds whole numbers: what its strategy computes is settled, chosen here
    // once. A `'continuous'` one keeps the compiled functions as they are.
    const settle = customNumberSettler(customValueBoundsOf(local))
    let draw = value.draw
    if (settle !== null && draw !== null) {
        if (ParameterTypeChecker.isRandomValueRange(local.value)) {
            // Uniform over its whole numbers, with the same reads of the RNG as the continuous draw.
            const whole = wholeRangeSampler(local.value as RandomValueRange)
            draw = (rng) => settle(whole(rng))
        } else {
            const drawn = draw
            draw = (rng, state) => settle(drawn(rng, state))
        }
    }
    return {
        id: local.id,
        type: local.type,
        fixed: settle === null ? value.initialValue : settle(value.initialValue),
        draw,
        keepsListState: ParameterTypeChecker.isRandomValueList(local.value),
        linked: settle === null || linked === null ? linked : (scope, own) => settle(linked(scope, own)),
    }
}

/** The layout of a scope that compiles no local (`'particle'`). */
const EMPTY_SCOPE_LAYOUT: StoreLayout = Object.freeze(buildStoreLayout([], new Map()))

const SCOPES: readonly CustomParameterSampleScope[] = ['playback', 'emitter', 'particle']
/**
 * The scopes whose locals compile here. A `'particle'` one is compiled by each
 * layer that reads it (`compileParticleLayer`), as its value lives in the
 * particle's `mem`, at that layer's slot: no store holds it.
 */
const COMPILED_SCOPES: readonly CustomParameterSampleScope[] = ['playback', 'emitter']

/**
 * The locals of one scope in topological order: each one after the local of
 * its scope it reads. Ties keep the declaration order, so the Range and
 * Random list locals, which read nothing, draw in the order they did.
 */
export const topologicalOrder = (locals: readonly CustomParameterOption[]): CustomParameterOption[] => {
    const ids = new Set(locals.map((local) => local.id))
    const dependencyOf = (local: CustomParameterOption): string | undefined => {
        if (!ParameterTypeChecker.isParameterLinkRelation(local.value)) return undefined
        const sourceId = (local.value as ParameterLinkRelation).sourceParameterId
        return ids.has(sourceId) && sourceId !== local.id ? sourceId : undefined
    }
    const placed = new Set<string>()
    const ordered: CustomParameterOption[] = []
    while (ordered.length < locals.length) {
        const next = locals.find((local) => {
            if (placed.has(local.id)) return false
            const dependency = dependencyOf(local)
            return dependency === undefined || placed.has(dependency)
        })
        // `assertNoGlobalParameterCycles` ran first: a cycle here is a bug in this function.
        if (next === undefined) throw new Error('compileLocalDeclarations: the locals left form a cycle')
        placed.add(next.id)
        ordered.push(next)
    }
    return ordered
}

/**
 * Compile the root locals of `options` once: check their cycles and the scope
 * rule, order each scope topologically and compile each `'playback'` and
 * `'emitter'` local. The globals take no slot of any scope: a read of one
 * goes to the table the game writes (`globalSlotOf`, `GlobalParameterTable`).
 * @param diagnostics the channel an unresolved source is reported through.
 */
export const compileLocalDeclarations = (
    options: ParticleAnimationOptions,
    diagnostics?: Diagnostics,
): LocalDeclarations => {
    const locals = options.localParameters ?? []
    assertNoGlobalParameterCycles(locals)
    assertLocalScopes(locals)

    const slotOfId = new Map<string, LocalSlot>()
    const orders = new Map<CustomParameterSampleScope, string[]>()
    const compiledByScope = new Map<CustomParameterSampleScope, CompiledLocal[]>()
    const slotsByScope = new Map<CustomParameterSampleScope, Map<string, number>>()
    const fullLayouts = new Map<CustomParameterSampleScope, StoreLayout>()
    const readsByEmitter = new Map<EmitterOptions, string[]>()
    const readsByLayer = new Map<ParticleLayerOptions, CustomParameterOption[]>()
    const globalSlots = new Map((options.globalParameters ?? []).map((global, slot) => [global.id, slot]))

    const declarations: LocalDeclarations = {
        slotOf: (id) => slotOfId.get(id),
        globalSlotOf: (id) => globalSlots.get(id),
        order: (scope) => [...(orders.get(scope) ?? [])],
        size: (scope) => orders.get(scope)?.length ?? 0,
        layoutOf: (scope, held) =>
            buildStoreLayout(compiledByScope.get(scope) ?? [], slotsByScope.get(scope) ?? new Map(), new Set(held)),
        storeLayoutOf: (scope) => fullLayouts.get(scope) ?? EMPTY_SCOPE_LAYOUT,
        createStore: (scope) => new ParameterStore(fullLayouts.get(scope)),
        emitterReads: (emitter) => readsByEmitter.get(emitter) ?? [],
        layerReads: (layer) => readsByLayer.get(layer) ?? [],
        sources: { declared: declaredParameterNames(options), diagnostics },
    }
    declarations.sources.locals = declarations

    // The table first, so a Linked compiled below reads its source by slot.
    const ordered = new Map<CustomParameterSampleScope, readonly { id: string }[]>()
    for (const scope of SCOPES) {
        const scopeLocals = topologicalOrder(locals.filter((local) => (local.sampleScope ?? 'playback') === scope))
        orders.set(
            scope,
            scopeLocals.map((local) => local.id),
        )
        const slots = new Map<string, number>()
        for (const parameter of scopeLocals) {
            slotOfId.set(parameter.id, { scope, slot: slots.size })
            slots.set(parameter.id, slots.size)
        }
        if (COMPILED_SCOPES.includes(scope)) slotsByScope.set(scope, slots)
        ordered.set(scope, scopeLocals)
    }

    for (const scope of COMPILED_SCOPES) {
        const sources: LinkedSources = { ...declarations.sources, ownScope: scope }
        const compiled: CompiledLocal[] = []
        for (const local of ordered.get(scope) as CustomParameterOption[]) compiled.push(compileLocal(local, sources))
        compiledByScope.set(scope, compiled)
        fullLayouts.set(scope, Object.freeze(buildStoreLayout(compiled, slotsByScope.get(scope) ?? new Map())))
    }

    // Who reads each `'emitter'` local: an emitter reads it through its own
    // nodes or through any of its layers. Walked in topological order, so each
    // emitter's list comes out in it.
    for (const emitter of options.emitters) readsByEmitter.set(emitter, [])
    for (const id of orders.get('emitter') ?? []) {
        const readers = readersOf(options, id)
        const layers = new Set(readers.layers)
        for (const emitter of options.emitters) {
            const reads = readers.emitters.includes(emitter) || layersOf(emitter).some((layer) => layers.has(layer))
            if (reads) readsByEmitter.get(emitter)?.push(id)
        }
    }

    // Which `'particle'` locals each layer reads, in topological order.
    const particleLocals = ordered.get('particle') as CustomParameterOption[]
    for (const emitter of options.emitters) {
        for (const layer of layersOf(emitter)) {
            const read = new Set(localsReadBy(locals, layer).map((local) => local.id))
            readsByLayer.set(
                layer,
                particleLocals.filter((local) => read.has(local.id)),
            )
        }
    }

    return declarations
}
