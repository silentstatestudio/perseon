import type {
    CompiledParticleParameters,
    ModulatableNumber,
    ModulatedValue,
    ParameterLinkRelation,
    ParameterModifier,
    LinkedSourceScope,
    ParticleProgramContext,
    ParticleSpawnOp,
    RandomListSlotAllocator,
    RandomListState,
    RandomValueList,
    RandomValueRange,
    SpawnNumber,
} from '../../types'
import type { ParticleItem } from '../../simulation/ParticleItem'
import type { ParticleLayer } from '../../simulation/ParticleLayer'
import { SeededRNG } from '../../utils/SeededRNG'
import { Modulator, MODULATOR_TIME_ELAPSED_SOURCE } from '../Modulator'
import { compileNoiseEvaluator } from '../noiseModulator'
import { ParameterSampler } from '../ParameterSampler'
import { ParameterTypeChecker } from '../ParameterTypeChecker'
import { particleParameterSanitizer } from '../parameterValidation'
import { compileCurveEvaluator } from '../curveEvaluator'
import { fieldWriter, type ParticleNumericField } from '../fieldWriters'
import { requireSlot } from '../programLayout'
import { compileRandomValueList } from './lists'
import { compileParticleSource, compileScopeSource, type LinkedSources } from '../sourceAccessors'

/** A per-tick read of a compiled value for one particle. */
export type ParticleEvaluator = (p: ParticleItem, ctx: ParticleProgramContext) => number

/**
 * Fields whose modulated value must be clamped to its domain on every write.
 * These are the "directly rendered" fields a modifier can push out of range
 * (alpha outside [0,1], scale negative). Other fields either wrap (rotation),
 * are unbounded (position/velocity), or get sanitized downstream by their
 * integration step (alphaVelocity → alpha, scaleVelocity → scaleX). Matches the
 * sanitization the non-modulated value/velocity paths already apply.
 */
export const MODULATED_CLAMPED_FIELDS = new Set(['alpha', 'scaleX', 'scaleY'])

export function compileLinkedParameter(relation: ParameterLinkRelation, sources: LinkedSources): ParticleEvaluator {
    const evaluateCurve = compileCurveEvaluator(relation.transferFunction)
    const readSource = compileParticleSource(
        sourceIdOr(relation.sourceParameterId, 'lifeProgress'),
        sources.declared,
        sources.diagnostics,
        0,
        sources.locals,
        sources.layout,
    )

    return (p, ctx) => evaluateCurve(readSource(p, ctx.emitter))
}

/**
 * Compiles a Linked relation that resolves against the scope declaring it —
 * an `Emitter` for an emitter parameter, the `PerseonPlayback` for a
 * animation-scope one. The scope is passed in at evaluation time, so the same
 * compiled curve serves both levels without either knowing about the other.
 * A local's store passes its value array too (`own`, see `ScopeSourceAccessor`).
 */
export function compileScopeLinkedParameter(
    relation: ParameterLinkRelation,
    sources: LinkedSources,
): (scope: LinkedSourceScope, own?: readonly number[]) => number {
    const evaluateCurve = compileCurveEvaluator(relation.transferFunction)
    const readSource = compileScopeSource(
        sourceIdOr(relation.sourceParameterId, 'spawnRate'),
        sources.declared,
        sources.diagnostics,
        sources.locals,
        sources.ownScope,
    )

    return (scope: LinkedSourceScope, own?: readonly number[]) => evaluateCurve(readSource(scope, own))
}

/** A blank source id reads the scope's default source. */
export const sourceIdOr = (sourceId: string, fallback: string): string =>
    sourceId && sourceId.trim().length > 0 ? sourceId : fallback

// ── Modifiers ────────────────────────────────────────────────────────────

/**
 * Peels a `ModulatedValue` wrapper off a numeric slot. Returns the
 * effective base plus the modifier list ONLY when there is at least one
 * modifier — an empty stack collapses back to a plain base so the value
 * keeps its original (possibly spawn-only) compile path and per-frame cost.
 */
export function resolveModulated(value: ModulatableNumber): {
    base: SpawnNumber
    modifiers: ParameterModifier[] | null
} {
    if (ParameterTypeChecker.isModulatedValue(value)) {
        const modulated = value as ModulatedValue
        const modifiers = modulated.modifiers
        if (modifiers && modifiers.length > 0) {
            return { base: modulated.base, modifiers }
        }
        return { base: modulated.base, modifiers: null }
    }
    return { base: value as SpawnNumber, modifiers: null }
}

/**
 * Compiles one modifier into a per-tick source sampler + its blend/strength.
 * A clock modulator takes the next slot of the layer's `clockModulators`: the
 * playback evaluates it once per tick into the layer
 * and every particle reads that slot. One driven by a per-particle source is
 * evaluated on each read.
 *
 * A `'noise'` modulator never becomes a `Modulator`: it is per particle even on
 * the clock, so it takes no clock slot and reads the tick's elapsed time itself.
 * Its salt comes from `saltKey` (`${node}#${index in the stack}`).
 */
export function compileParticleModifier(
    modifier: ParameterModifier,
    setters: CompiledParticleParameters,
    saltKey: string,
): {
    blend: ParameterModifier['blend']
    strength: number
    evaluateSource: ParticleEvaluator
} {
    const { source, blend, strength } = modifier
    const sources = setters.sources
    let evaluateSource: ParticleEvaluator

    if (source.type === 'modulator' && source.modulator.shape === 'noise') {
        const timeSource = source.modulator.timeSource ?? MODULATOR_TIME_ELAPSED_SOURCE
        let readTime: ParticleEvaluator | null = null
        if (timeSource !== MODULATOR_TIME_ELAPSED_SOURCE) {
            const readSource = compileParticleSource(
                timeSource,
                sources.declared,
                sources.diagnostics,
                0,
                sources.locals,
                sources.layout,
            )
            readTime = (p, ctx) => readSource(p, ctx.emitter)
        }
        // Null: the same clock the playback samples its slots with in this tick.
        evaluateSource = compileNoiseEvaluator(source.modulator, SeededRNG.deriveSeed(0, saltKey), readTime)
    } else if (source.type === 'modulator') {
        const modulator = new Modulator(source.modulator)
        if (modulator.timeSource === MODULATOR_TIME_ELAPSED_SOURCE) {
            const slot = setters.clockModulators.push(modulator) - 1
            // The program only runs on a particle that has its layer.
            evaluateSource = (p) => (p['layer'] as ParticleLayer).clockModulatorValues[slot]
        } else {
            const readTime = compileParticleSource(
                modulator.timeSource,
                sources.declared,
                sources.diagnostics,
                0,
                sources.locals,
                sources.layout,
            )
            evaluateSource = (p, ctx) => modulator.evaluate(readTime(p, ctx.emitter))
        }
    } else {
        const readSource = compileParticleSource(
            sourceIdOr(source.sourceParameterId, 'lifeProgress'),
            sources.declared,
            sources.diagnostics,
            0,
            sources.locals,
            sources.layout,
        )
        evaluateSource = (p, ctx) => readSource(p, ctx.emitter)
    }

    return { blend, strength, evaluateSource }
}

/**
 * Applies an ordered modifier stack to `base`. Each step takes the previous
 * value as `v`; `k` = strength, `s` = source sample:
 *   add:      v = v + k * s
 *   multiply: v = v * (1 + k * (s - 1))
 */
export function applyModifierStack(
    base: number,
    modifiers: {
        blend: ParameterModifier['blend']
        strength: number
        evaluateSource: ParticleEvaluator
    }[],
    p: ParticleItem,
    ctx: ParticleProgramContext,
): number {
    let value = base
    for (let i = 0; i < modifiers.length; i++) {
        const modifier = modifiers[i]
        const sourceValue = modifier.evaluateSource(p, ctx)
        if (modifier.blend === 'add') {
            value = value + modifier.strength * sourceValue
        } else {
            value = value * (1 + modifier.strength * (sourceValue - 1))
        }
    }
    return value
}

/**
 * Compiles a modulated number into a reusable accessor: an optional spawn
 * setter that freezes the base (for one-shot bases — Fixed/Range/List) and
 * a per-tick `evaluate` that re-runs the modifier stack over that base. A
 * Linked base is evaluated live each tick instead of being frozen.
 *
 * The frozen base lives in the particle's `mem`, at the `'base'` slot the
 * layer's layout gave `node`.
 */
export function compileModulatedNumber(
    base: SpawnNumber,
    modifiers: ParameterModifier[],
    node: string,
    setters: CompiledParticleParameters,
): {
    spawn: ParticleSpawnOp | null
    evaluate: ParticleEvaluator
} {
    const compiledModifiers = modifiers.map((modifier, index) =>
        compileParticleModifier(modifier, setters, `${node}#${index}`),
    )

    if (ParameterTypeChecker.isParameterLinkRelation(base)) {
        const baseFunc = compileLinkedParameter(base as ParameterLinkRelation, setters.sources)
        return {
            spawn: null,
            evaluate: (p, ctx) => applyModifierStack(baseFunc(p, ctx), compiledModifiers, p, ctx),
        }
    }

    const baseGen = compileNonLinkedSpawnNumber(base, setters, node)
    const slot = requireSlot(setters.layout, node, 'base')
    return {
        spawn: (p, ctx) => {
            p['mem'][slot] = typeof baseGen === 'function' ? baseGen(ctx.rng, ctx.listState) : baseGen
        },
        evaluate: (p, ctx) => applyModifierStack(p['mem'][slot], compiledModifiers, p, ctx),
    }
}

/**
 * A level of a scalar block that composes over the level below it: `value = stack(base + accumulator)`. The block's
 * integration (phase C) adds to the accumulator and writes what `compose` gives.
 */
export interface ComposedLevel {
    /** `stack(base + accumulated)`: the base read live (Linked) or from its `'base'` slot. */
    readonly compose: (p: ParticleItem, ctx: ParticleProgramContext, accumulated: number) => number
    /**
     * No stack: the value is `base + accumulator`, so a clamp on it (max
     * velocity, domain) corrects the accumulator, as it corrects the field of a
     * level that integrates in place. A stack is not invertible: the
     * accumulator keeps integrating whatever it gives.
     */
    readonly stackless: boolean
}

/**
 * Compiles a dynamic level (Linked base or modifier stack) that has a level
 * below it to integrate. The spawn of a frozen base is pushed where the plain
 * field's would go, so births draw in the same order. `accumulators` are its
 * `'accumulator'` slots (one per axis it writes): zeroed at birth, the block
 * integrates into them.
 */
export function compileComposedNumber(
    value: ModulatableNumber,
    node: string,
    accumulators: readonly number[],
    setters: CompiledParticleParameters,
): ComposedLevel {
    const { base, modifiers } = resolveModulated(value)
    const compiledModifiers =
        modifiers?.map((modifier, index) => compileParticleModifier(modifier, setters, `${node}#${index}`)) ?? null

    const { read: readBase, spawn: spawnBase } = compileLevelBase(base, node, setters)
    setters.onSpawnSetters.push((p, ctx) => {
        if (spawnBase !== null) spawnBase(p, ctx)
        for (let i = 0; i < accumulators.length; i++) p['mem'][accumulators[i]] = 0
    })

    if (compiledModifiers === null) {
        return { compose: (p, ctx, accumulated) => readBase(p, ctx) + accumulated, stackless: true }
    }
    return {
        compose: (p, ctx, accumulated) => applyModifierStack(readBase(p, ctx) + accumulated, compiledModifiers, p, ctx),
        stackless: false,
    }
}

/**
 * The base of a level that composes over the level below it: a Linked one is
 * read live; any other is rolled at birth by `spawn` into its `'base'` slot
 * and read from there. The caller pushes `spawn` where the plain field's would
 * go, so births draw in the same order.
 */
export function compileLevelBase(
    base: SpawnNumber,
    node: string,
    setters: CompiledParticleParameters,
): { read: ParticleEvaluator; spawn: ParticleSpawnOp | null } {
    if (ParameterTypeChecker.isParameterLinkRelation(base)) {
        return { read: compileLinkedParameter(base as ParameterLinkRelation, setters.sources), spawn: null }
    }
    const baseGen = compileNonLinkedSpawnNumber(base, setters, node)
    const slot = requireSlot(setters.layout, node, 'base')
    return {
        read: (p) => p['mem'][slot],
        spawn: (p, ctx) => {
            p['mem'][slot] = typeof baseGen === 'function' ? baseGen(ctx.rng, ctx.listState) : baseGen
        },
    }
}

/** A level that composes over the level below it, and the slot of its accumulator. */
export interface ComposedScalar extends ComposedLevel {
    readonly accumulator: number
}

/**
 * Compiles one level of rotation or alpha. A dynamic level with a level below
 * composes over it (`stack(base + accumulator)`) and is returned; any
 * other writes its field: at birth, or in phase B when it is live with nothing
 * below.
 */
export function compileScalarLevel(
    value: ModulatableNumber,
    field: ParticleNumericField,
    node: string,
    below: boolean,
    setters: CompiledParticleParameters,
): ComposedScalar | null {
    if (!below || !isDynamicNumber(value)) {
        compileSpawnNumberToParticleField(value, field, node, setters)
        return null
    }
    const accumulator = requireSlot(setters.layout, node, 'accumulator')
    return { ...compileComposedNumber(value, node, [accumulator], setters), accumulator }
}

/**
 * Compiles a SpawnNumber that is guaranteed NOT to be a ParameterLinkRelation
 * into a spawn-time generator. Linked relations are handled separately by callers.
 */
export function compileNonLinkedSpawnNumber(
    value: SpawnNumber,
    slots: RandomListSlotAllocator,
    node?: string,
): ((rng: SeededRNG, state: RandomListState) => number) | number {
    if (ParameterTypeChecker.isRandomValueList(value)) {
        return compileRandomValueList(value as RandomValueList<number>, slots, node)
    }
    if (ParameterTypeChecker.isRandomValueRange(value)) {
        return ParameterSampler.randomValueFromRange(value as RandomValueRange)
    }
    return value as number
}

/**
 * Compiles a SpawnNumber into either a spawn-time setter (for fixed/range/list)
 * or an update-time setter (for linked) that writes to a particle field through
 * its writer, picked here once. `node` is the path of the value in the layer's
 * config, under which a modulated one finds its base slot.
 */
export function compileSpawnNumberToParticleField(
    value: ModulatableNumber,
    fieldName: ParticleNumericField,
    node: string,
    setters: CompiledParticleParameters,
) {
    const { onSpawnSetters, liveSetters } = setters
    const write = fieldWriter(fieldName)
    const { base, modifiers } = resolveModulated(value)
    if (modifiers) {
        const compiled = compileModulatedNumber(base, modifiers, node, setters)
        const evaluate = compiled.evaluate
        if (compiled.spawn) onSpawnSetters.push(compiled.spawn)
        if (MODULATED_CLAMPED_FIELDS.has(fieldName)) {
            const sanitize = particleParameterSanitizer(fieldName)
            liveSetters.set(node, (p, _dt, ctx) => {
                write(p, sanitize(evaluate(p, ctx)))
            })
        } else {
            liveSetters.set(node, (p, _dt, ctx) => {
                write(p, evaluate(p, ctx))
            })
        }
        return
    }
    value = base

    if (ParameterTypeChecker.isParameterLinkRelation(value)) {
        const linkedFunc = compileLinkedParameter(value as ParameterLinkRelation, setters.sources)
        liveSetters.set(node, (p, _dt, ctx) => {
            write(p, linkedFunc(p, ctx))
        })
    } else {
        const compiled = compileNonLinkedSpawnNumber(value, setters, node)
        onSpawnSetters.push((p, ctx) => {
            write(p, typeof compiled === 'function' ? compiled(ctx.rng, ctx.listState) : compiled)
        })
    }
}

/** Whether a numeric slot is recomputed every frame (Linked base or a modifier stack). */
export function isDynamicNumber(value: ModulatableNumber): boolean {
    const { base, modifiers } = resolveModulated(value)
    return modifiers !== null || ParameterTypeChecker.isParameterLinkRelation(base)
}

export function compileNumberParameter(
    name: ParticleNumericField,
    value: ModulatableNumber,
    node: string,
    setters: CompiledParticleParameters,
): void {
    compileSpawnNumberToParticleField(value, name, node, setters)
}
