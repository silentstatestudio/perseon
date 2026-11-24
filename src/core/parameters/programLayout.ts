import type {
    CustomParameterOption,
    ExternalForcesFactorOptions,
    KineticsOptions,
    ModulatableNumber,
    NumberOptions,
    ParameterLinkRelation,
    ParticleLayerOptions,
    ScaleOptions,
    SpawnPoint,
    SpawnVector,
} from '../types'
import { ParameterTypeChecker } from './ParameterTypeChecker'
import { isShapeArea } from './compiler/areas'
import { isDynamicNumber, resolveModulated } from './compiler/modifiers'

/**
 * What a slot of `ParticleItem.mem` holds for its node:
 * - `'base'`: the base a modifier stack is re-applied over every tick, frozen
 *   at birth (only for a base that is not Linked: a Linked one is read live);
 * - `'polar'`: the static component (angle or magnitude) of a velocity or
 *   acceleration recomposed every tick, so the other component's birth roll
 *   survives across ticks;
 * - `'pointForceFactor'`: the particle's sensitivity to one point force;
 * - `'accumulator'`: what the level below integrates into a level whose value
 *   is `stack(base + accumulator)`, under the node of that level.
 *   Only for a level with a Linked base or a stack and a level below it: a
 *   birth base without stack integrates in the particle's own field. In a
 *   kinetics velocity it also holds what the forces add.
 * - `'local'`: the value of a `'particle'` local the layer reads,
 *   under `localNode(id)`: drawn at birth, or evaluated every tick if Linked.
 * - `'linked'`: for a `'particle'` local with a Linked, in force or retired
 *   (`LayerLocal`), under the same node, the mark of the Linked the particle
 *   was born following (`linkedMarkOf`); 0 if it was born pinned or under
 *   another strategy. A particle evaluates in the tick the Linked whose mark
 *   it has, and keeps its value with 0.
 */
export type ProgramSlotRole = 'base' | 'polar' | 'pointForceFactor' | 'accumulator' | 'local' | 'linked'

/**
 * A `'particle'` local as a layer's program reads it: its declaration, with
 * the strategy the instance runs, and the Linked the instance put away
 * while particles born following them are alive (`retiredLinks`, newest
 * first). Those particles go on following theirs, so the
 * program keeps evaluating them, its `'linked'` slot and the locals they
 * read; `unitProgram` lets one go when no particle with its mark is alive.
 */
export type LayerLocal = CustomParameterOption & { readonly retiredLinks?: readonly ParameterLinkRelation[] }

/**
 * Every Linked a particle of the layer may follow for `local`: the one in
 * force first, if it is Linked, then the retired ones.
 */
export function linksOf(local: LayerLocal): readonly ParameterLinkRelation[] {
    const retired = local.retiredLinks ?? []
    if (!ParameterTypeChecker.isParameterLinkRelation(local.value)) return retired
    return [local.value as ParameterLinkRelation, ...retired]
}

/** One `(node, role)` pair and the index of `mem` it was given. */
export interface ProgramSlot {
    /** Path of the node in the layer's config: `'alpha.value'`, `'kinetics.velocity.angle'`… */
    readonly node: string
    readonly role: ProgramSlotRole
    readonly index: number
}

/**
 * How one layer's program lays out the per-particle memory it needs. Each program hands out its own indices: a particle uses the layout of
 * the program its layer runs, whatever the other layers of the emitter need.
 * An index means nothing outside its layout: the pair `(node, role)` is the
 * key, and a layer that changes program migrates its live particles by it
 * (`migrateLayerParticles`).
 */
export interface ProgramLayout {
    /** Length of `mem` this program addresses. */
    readonly size: number
    /** Every slot, in index order. */
    readonly entries: readonly ProgramSlot[]
    /** The index of `(node, role)`, or `undefined` when the program keeps no such state. */
    slotOf(node: string, role: ProgramSlotRole): number | undefined
}

const POINT_FORCE_FACTORS_NODE = 'externalForces.pointForceFactors'

/** The node of the factor for the point force `forceId`. */
export function pointForceFactorNode(forceId: string): string {
    return `${POINT_FORCE_FACTORS_NODE}.${forceId}`
}

/** The force id of a factor node built by `pointForceFactorNode`. */
export function pointForceIdOf(node: string): string {
    return node.slice(POINT_FORCE_FACTORS_NODE.length + 1)
}

/** The node of the `'particle'` local `id`: it is declared at the root, not in the layer. */
export function localNode(id: string): string {
    return `localParameters.${id}`
}

/**
 * The node of the Y accumulator of a level that writes both axes from one
 * node (a uniform scale, a kinetics velocity): its X accumulator goes under the
 * node itself, the Y one under `<node>.y`.
 */
export function accumulatorNodeY(node: string): string {
    return `${node}.y`
}

/**
 * Whether the layer declares a factor of some force (gravity, damping, wind or
 * a point force): the only way a force reaches its particles, as a factor it
 * does not declare is 0.
 */
export function declaresForceFactor(layer: ParticleLayerOptions): boolean {
    const forces = layer.externalForces
    if (!forces) return false
    return (
        forces.gravityFactor !== undefined ||
        forces.dampingFactor !== undefined ||
        forces.windFactor !== undefined ||
        (forces.pointForceFactors !== undefined && Object.keys(forces.pointForceFactors).length > 0)
    )
}

/**
 * Whether something integrates into the layer's `kinetics.velocity`: its acceleration, or the forces whose factor it declares. A Linked or
 * modulated velocity then composes over it (`stack(base + accumulator)`) instead
 * of being rewritten in phase B.
 */
export function velocityHasLevelBelow(layer: ParticleLayerOptions): boolean {
    const kinetics = layer.kinetics
    if (kinetics && ParameterTypeChecker.isObject(kinetics) && kinetics.acceleration !== undefined) return true
    return declaresForceFactor(layer)
}

/**
 * Whether something integrates into the layer's `kinetics.position`: a velocity, an acceleration or forces. A
 * Linked or modulated axis of the position then composes over it, `born +
 * stack(base + accumulator)` in phase C, instead of being rewritten in phase B.
 */
export function positionHasLevelBelow(layer: ParticleLayerOptions): boolean {
    const kinetics = layer.kinetics
    if (kinetics && ParameterTypeChecker.isObject(kinetics) && kinetics.velocity !== undefined) return true
    return velocityHasLevelBelow(layer)
}

/**
 * The index the compiler asks for. Missing means the layout and the compiler
 * disagree on which nodes keep state: a bug here, not in the config.
 */
export function requireSlot(layout: ProgramLayout, node: string, role: ProgramSlotRole): number {
    const index = layout.slotOf(node, role)
    if (index === undefined) {
        throw new Error(`programLayout: no '${role}' slot for '${node}'`)
    }
    return index
}

/**
 * Lays out the memory of one layer's program: walks its nodes in schema order
 * (that of `ParticleLayerOptions`, not of the keys in the JSON) and gives each
 * `(node, role)` that keeps per-particle state the next free index. Depends on
 * the shape of the config only, so the same config always gets the same
 * layout.
 * @param locals the `'particle'` locals the layer reads, in topological order
 * (`LocalDeclarations.layerReads`). They go first, as they are drawn first at
 * birth, and then the marks of those with a Linked, in force
 * or retired.
 */
export function buildProgramLayout(layer: ParticleLayerOptions, locals: readonly LayerLocal[] = []): ProgramLayout {
    const entries: ProgramSlot[] = []
    const add = (node: string, role: ProgramSlotRole) => {
        entries.push({ node, role, index: entries.length })
    }
    const number = (node: string, value: ModulatableNumber | undefined) => {
        if (value !== undefined && holdsBase(value)) add(node, 'base')
    }

    for (const local of locals) add(localNode(local.id), 'local')
    for (const local of locals) {
        if (linksOf(local).length > 0) add(localNode(local.id), 'linked')
    }
    number('lifetime', layer.lifetime)
    if (layer.kinetics && ParameterTypeChecker.isObject(layer.kinetics)) {
        layoutKinetics(layer.kinetics, positionHasLevelBelow(layer), velocityHasLevelBelow(layer), add, number)
    }
    if (layer.scale && ParameterTypeChecker.isObject(layer.scale)) layoutScale(layer.scale, add, number)
    if (layer.rotation && ParameterTypeChecker.isObject(layer.rotation))
        layoutNumber('rotation', layer.rotation, add, number)
    if (layer.alpha && ParameterTypeChecker.isObject(layer.alpha)) layoutNumber('alpha', layer.alpha, add, number)
    if (layer.externalForces) layoutExternalForces(layer.externalForces, add, number)

    const byKey = new Map<string, number>()
    for (const entry of entries) byKey.set(slotKey(entry.node, entry.role), entry.index)

    return {
        size: entries.length,
        entries,
        slotOf: (node, role) => byKey.get(slotKey(node, role)),
    }
}

type AddSlot = (node: string, role: ProgramSlotRole) => void
type AddNumber = (node: string, value: ModulatableNumber | undefined) => void

const slotKey = (node: string, role: ProgramSlotRole) => `${role}:${node}`

/** Whether a numeric node freezes a base at birth: a modifier stack over a base that is not Linked. */
function holdsBase(value: ModulatableNumber): boolean {
    const { base, modifiers } = resolveModulated(value)
    return modifiers !== null && !ParameterTypeChecker.isParameterLinkRelation(base)
}

/**
 * Every level counts: a dynamic velocity over its acceleration or forces keeps one accumulator per axis,
 * and so does a dynamic axis of the position over what integrates into it.
 */
function layoutKinetics(
    kinetics: KineticsOptions,
    positionBelow: boolean,
    velocityBelow: boolean,
    add: AddSlot,
    number: AddNumber,
) {
    const position = kinetics.position
    if (position && !ParameterTypeChecker.isRandomValueList(position) && !isShapeArea(position)) {
        const separated = position as { x: ModulatableNumber; y: ModulatableNumber }
        number('kinetics.position.x', separated.x)
        if (positionBelow && isDynamicNumber(separated.x)) add('kinetics.position.x', 'accumulator')
        number('kinetics.position.y', separated.y)
        if (positionBelow && isDynamicNumber(separated.y)) add('kinetics.position.y', 'accumulator')
    }
    if (kinetics.velocity && layoutVector('kinetics.velocity', kinetics.velocity, add, number) && velocityBelow) {
        add('kinetics.velocity', 'accumulator')
        add(accumulatorNodeY('kinetics.velocity'), 'accumulator')
    }
    if (kinetics.acceleration) layoutVector('kinetics.acceleration', kinetics.acceleration, add, number)
}

/**
 * A Separated vector with a dynamic component keeps its static component's birth roll in
 * `mem`; the dynamic one is recomputed every tick and needs no `'polar'` slot.
 * @returns whether it is dynamic.
 */
function layoutVector(node: string, value: SpawnVector, add: AddSlot, number: AddNumber): boolean {
    if (ParameterTypeChecker.isRandomValueList(value)) return false
    const { angle, magnitude } = value as { angle: ModulatableNumber; magnitude: ModulatableNumber }
    const dynamic = isDynamicNumber(angle) || isDynamicNumber(magnitude)
    number(`${node}.angle`, angle)
    if (dynamic && !isDynamicNumber(angle)) add(`${node}.angle`, 'polar')
    number(`${node}.magnitude`, magnitude)
    if (dynamic && !isDynamicNumber(magnitude)) add(`${node}.magnitude`, 'polar')
    return dynamic
}

/** Every level of a scalar block is compiled: a dynamic one with a level below composes over it. */
function layoutScale(scale: ScaleOptions, add: AddSlot, number: AddNumber) {
    const integrates = scale.velocity !== undefined || scale.acceleration !== undefined
    if (scale.value !== undefined) layoutScaleValue('scale.value', scale.value, integrates, add, number)
    if (scale.velocity !== undefined) {
        layoutScaleValue('scale.velocity', scale.velocity, scale.acceleration !== undefined, add, number)
    }
    if (scale.acceleration !== undefined) layoutScaleValue('scale.acceleration', scale.acceleration, false, add, number)
}

/**
 * A uniform scalar is one node; a Separated point, one per axis. A dynamic node
 * over a level below keeps one accumulator per axis it writes.
 */
function layoutScaleValue(
    node: string,
    value: ModulatableNumber | SpawnPoint,
    below: boolean,
    add: AddSlot,
    number: AddNumber,
) {
    if (ParameterTypeChecker.isSpawnNumber(value)) {
        number(node, value as ModulatableNumber)
        if (below && isDynamicNumber(value as ModulatableNumber)) {
            add(node, 'accumulator')
            add(accumulatorNodeY(node), 'accumulator')
        }
        return
    }
    if (ParameterTypeChecker.isRandomValueList(value)) return
    const { x, y } = value as { x: ModulatableNumber; y: ModulatableNumber }
    level(`${node}.x`, x, below, add, number)
    level(`${node}.y`, y, below, add, number)
}

/** Rotation and alpha: value over velocity over acceleration. */
function layoutNumber(node: string, options: NumberOptions, add: AddSlot, number: AddNumber) {
    const integrates = options.velocity !== undefined || options.acceleration !== undefined
    level(`${node}.value`, options.value, integrates, add, number)
    level(`${node}.velocity`, options.velocity, options.acceleration !== undefined, add, number)
    level(`${node}.acceleration`, options.acceleration, false, add, number)
}

/** One level of a scalar block: its base, and its accumulator when it composes over the level below. */
function level(node: string, value: ModulatableNumber | undefined, below: boolean, add: AddSlot, number: AddNumber) {
    if (value === undefined) return
    number(node, value)
    if (below && isDynamicNumber(value)) add(node, 'accumulator')
}

function layoutExternalForces(forces: ExternalForcesFactorOptions, add: AddSlot, number: AddNumber) {
    number('externalForces.gravityFactor', forces.gravityFactor)
    number('externalForces.dampingFactor', forces.dampingFactor)
    number('externalForces.windFactor', forces.windFactor)
    if (!forces.pointForceFactors) return
    for (const [forceId, factor] of Object.entries(forces.pointForceFactors)) {
        const node = pointForceFactorNode(forceId)
        add(node, 'pointForceFactor')
        number(node, factor)
    }
}
