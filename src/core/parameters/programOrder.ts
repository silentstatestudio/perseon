/*
 * The phases of a particle layer's tick, which the comments of the compiler name:
 *
 * - Before them, once per tick, the playback samples the layer's clock modulators, so that every modifier
 *   stack reads the same value of the clock.
 * - Phase B, the live nodes: the values the layer recomputes every tick (a Linked base, a modifier stack, a
 *   Linked `'particle'` local), each written into its particle field. They run first, in the topological
 *   order this module computes, so a node sees the value its sources have this very tick.
 * - Phase C, the integration: the acceleration and the forces into the velocity, the velocity into the
 *   position. It runs after phase B, block by block. An axis that something integrates into and that is
 *   Linked or modulated composes its stack over the integrated value here; with nothing integrating into it,
 *   phase B writes it instead.
 *
 * A value that is not live is written once, at birth, and no phase touches it again.
 */

import type {
    ColorGradientDefinition,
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
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { MODULATOR_TIME_ELAPSED_SOURCE } from './Modulator'
import { ParameterTypeChecker } from './ParameterTypeChecker'
import { isShapeArea } from './compiler/areas'
import { isDynamicNumber, resolveModulated, sourceIdOr } from './compiler/modifiers'
import {
    linksOf,
    localNode,
    pointForceFactorNode,
    positionHasLevelBelow,
    velocityHasLevelBelow,
    type LayerLocal,
} from './programLayout'

/**
 * One node of phase B of the tick: a value the program
 * recomputes every tick, a Linked base or a modifier stack, or a Linked
 * `'particle'` local.
 */
interface LiveNode {
    /** Path of the node in the layer's config, as in `programLayout`. */
    readonly node: string
    /** Particle fields the node writes. */
    readonly writes: readonly string[]
    /** Particle fields its Linked, modifiers and modulators read. */
    readonly reads: readonly string[]
}

/**
 * The particle fields each source reads, for the sources that are not a field
 * of their own name: the catalog's derived reads. Any other source reads the
 * field it names (`alpha`, `scaleX`…, or a path such as `gravityFactor`).
 */
const DERIVED_SOURCE_FIELDS: Readonly<Record<string, readonly string[]>> = {
    positionX: ['x'],
    positionY: ['y'],
    velocityMagnitude: ['velocityX', 'velocityY'],
    velocityAngle: ['velocityX', 'velocityY'],
    accelerationMagnitude: ['accelerationX', 'accelerationY'],
    accelerationAngle: ['accelerationX', 'accelerationY'],
}

/**
 * The order phase B of one layer's program evaluates its live nodes in:
 * topological over the
 * graph node → sources, so a node goes after the nodes that write the fields
 * it reads and sees their value of this very tick. A field that only changes
 * by integration (phase C, which runs after) adds no edge: it is read with its
 * value of the previous tick. Neither does a node reading its own field.
 *
 * Nodes no edge orders keep the order the compiler visits the blocks in, which
 * depends on the schema, not on the keys of the JSON. A recomposed vector is
 * one node, its own path (`'kinetics.velocity'`): one operation writes both axes.
 *
 * The Linked `'particle'` locals the layer reads go first, in their own
 * topological order: a node that reads one goes after it, and one that reads a
 * field goes after the node that writes the field. Their value is a slot of
 * `mem` (`localNode`), which a source naming the local reads. One with
 * retired Linked (`LayerLocal`) reads what each of them reads too.
 *
 * @param declared the names the animation declares: a source that is one reads
 * a parameter, not a field, and orders nothing here.
 * @param locals the `'particle'` locals the layer reads, in topological order,
 * as for `buildProgramLayout`.
 * @throws when the live nodes read each other in a cycle, naming its path.
 */
export function buildProgramOrder(
    layer: ParticleLayerOptions,
    declared: ReadonlySet<string> = new Set(),
    locals: readonly LayerLocal[] = [],
): readonly string[] {
    const nodes = liveNodesOf(layer, declared, locals)

    const writers = new Map<string, number[]>()
    nodes.forEach((live, index) => {
        for (const field of live.writes) {
            const list = writers.get(field)
            if (list) list.push(index)
            else writers.set(field, [index])
        }
    })
    const dependencies = nodes.map((live, index) => {
        const sources = new Set<number>()
        for (const field of live.reads) {
            for (const writer of writers.get(field) ?? []) {
                if (writer !== index) sources.add(writer)
            }
        }
        return [...sources].sort((a, b) => a - b)
    })

    const order: string[] = []
    const state: ('pending' | 'visiting' | 'done')[] = nodes.map(() => 'pending')
    const path: number[] = []
    const visit = (index: number) => {
        if (state[index] === 'done') return
        if (state[index] === 'visiting') {
            const cycle = [...path.slice(path.indexOf(index)), index].map((i) => nodes[i].node)
            throw new PerseonConfigError(
                `Linked cycle between the fields of a particle: ${cycle.join(' -> ')}`,
                cycle[0],
            )
        }
        state[index] = 'visiting'
        path.push(index)
        for (const source of dependencies[index]) visit(source)
        path.pop()
        state[index] = 'done'
        order.push(nodes[index].node)
    }
    for (let i = 0; i < nodes.length; i++) visit(i)
    return order
}

/** The live nodes of a layer, in the order `compileParticleLayer` compiles them. */
function liveNodesOf(
    layer: ParticleLayerOptions,
    declared: ReadonlySet<string>,
    locals: readonly LayerLocal[],
): LiveNode[] {
    const nodes: LiveNode[] = []
    const ownLocals = new Set(locals.map((local) => local.id))
    // A `'particle'` local of the layer reads as its slot; any other declared name is not of the particle.
    const fieldsOf = (sourceId: string): readonly string[] =>
        ownLocals.has(sourceId)
            ? [localNode(sourceId)]
            : declared.has(sourceId)
              ? []
              : (DERIVED_SOURCE_FIELDS[sourceId] ?? [sourceId])
    const readsOf = (values: readonly ModulatableNumber[]): string[] =>
        values.flatMap((value) => numberSources(value).flatMap(fieldsOf))
    const number = (node: string, value: ModulatableNumber | undefined, writes: readonly string[]) => {
        if (value === undefined || !isDynamicNumber(value)) return
        nodes.push({ node, writes, reads: readsOf([value]) })
    }

    for (const local of locals) {
        const links = linksOf(local)
        if (links.length === 0) continue
        const reads = links.flatMap((link) => fieldsOf(sourceIdOr(link.sourceParameterId, 'lifeProgress')))
        nodes.push({ node: localNode(local.id), writes: [localNode(local.id)], reads })
    }
    number('lifetime', layer.lifetime, ['lifetime'])
    if (layer.kinetics && ParameterTypeChecker.isObject(layer.kinetics)) {
        liveKinetics(layer.kinetics, positionHasLevelBelow(layer), velocityHasLevelBelow(layer), nodes, number, readsOf)
    }
    if (layer.scale && ParameterTypeChecker.isObject(layer.scale)) liveScale(layer.scale, number)
    if (layer.rotation && ParameterTypeChecker.isObject(layer.rotation)) {
        liveNumber('rotation', layer.rotation, number, ['rotation', 'rotationVelocity', 'rotationAcceleration'])
    }
    if (layer.alpha && ParameterTypeChecker.isObject(layer.alpha)) {
        liveNumber('alpha', layer.alpha, number, ['alpha', 'alphaVelocity', 'alphaAcceleration'])
    }
    if (layer.color && ParameterTypeChecker.isObject(layer.color) && layer.color.value !== undefined) {
        const value = layer.color.value
        if (!ParameterTypeChecker.isColorRandomRange(value) && ParameterTypeChecker.isColorGradientDefinition(value)) {
            const sourceId = sourceIdOr((value as ColorGradientDefinition).sourceParameterId, 'lifeProgress')
            nodes.push({ node: 'color.value', writes: ['tint'], reads: [...fieldsOf(sourceId)] })
        }
    }
    if (layer.externalForces) liveExternalForces(layer.externalForces, number)
    return nodes
}

type AddNumber = (node: string, value: ModulatableNumber | undefined, writes: readonly string[]) => void
type ReadsOf = (values: readonly ModulatableNumber[]) => string[]

/** The sources a numeric value reads every tick: its Linked base and its modifiers'. */
function numberSources(value: ModulatableNumber): string[] {
    const { base, modifiers } = resolveModulated(value)
    const sources: string[] = []
    if (ParameterTypeChecker.isParameterLinkRelation(base)) {
        sources.push(sourceIdOr((base as ParameterLinkRelation).sourceParameterId, 'lifeProgress'))
    }
    for (const { source } of modifiers ?? []) {
        if (source.type === 'modulator') {
            const timeSource = source.modulator.timeSource ?? MODULATOR_TIME_ELAPSED_SOURCE
            if (timeSource !== MODULATOR_TIME_ELAPSED_SOURCE) sources.push(timeSource)
        } else {
            sources.push(sourceIdOr(source.sourceParameterId, 'lifeProgress'))
        }
    }
    return sources
}

/**
 * Kinetics in phase B: a position or a velocity with something integrating
 * into it (a velocity, an acceleration or forces) composes over it in phase C,
 * so it is live here only when nothing does.
 */
function liveKinetics(
    kinetics: KineticsOptions,
    positionBelow: boolean,
    velocityBelow: boolean,
    nodes: LiveNode[],
    number: AddNumber,
    readsOf: ReadsOf,
) {
    const position = kinetics.position
    if (!positionBelow && position && !ParameterTypeChecker.isRandomValueList(position) && !isShapeArea(position)) {
        const separated = position as { x: ModulatableNumber; y: ModulatableNumber }
        number('kinetics.position.x', separated.x, ['x'])
        number('kinetics.position.y', separated.y, ['y'])
    }
    const vector = (node: string, value: SpawnVector, writes: readonly string[]) => {
        if (ParameterTypeChecker.isRandomValueList(value)) return
        const { angle, magnitude } = value as { angle: ModulatableNumber; magnitude: ModulatableNumber }
        if (!isDynamicNumber(angle) && !isDynamicNumber(magnitude)) return
        nodes.push({ node, writes, reads: readsOf([angle, magnitude]) })
    }
    if (kinetics.velocity && !velocityBelow) vector('kinetics.velocity', kinetics.velocity, ['velocityX', 'velocityY'])
    if (kinetics.acceleration) {
        vector('kinetics.acceleration', kinetics.acceleration, ['accelerationX', 'accelerationY'])
    }
}

/**
 * A scalar block (scale, rotation, alpha) in phase B: only its dynamic levels
 * with nothing below. One with a level below composes over what it integrates,
 * `stack(base + accumulator)`, in phase C, so it writes no field here.
 */
function liveScale(scale: ScaleOptions, number: AddNumber) {
    const level = (node: string, value: ModulatableNumber | SpawnPoint, x: string, y: string) => {
        if (ParameterTypeChecker.isSpawnNumber(value)) {
            number(node, value as ModulatableNumber, [x, y])
            return
        }
        if (ParameterTypeChecker.isRandomValueList(value)) return
        const separated = value as { x: ModulatableNumber; y: ModulatableNumber }
        number(`${node}.x`, separated.x, [x])
        number(`${node}.y`, separated.y, [y])
    }
    if (scale.acceleration !== undefined) {
        level('scale.acceleration', scale.acceleration, 'scaleAccelerationX', 'scaleAccelerationY')
    } else if (scale.velocity !== undefined) {
        level('scale.velocity', scale.velocity, 'scaleVelocityX', 'scaleVelocityY')
    } else if (scale.value !== undefined) {
        level('scale.value', scale.value, 'scaleX', 'scaleY')
    }
}

/** Rotation and alpha, as `liveScale`: only the lowest declared level can be live in phase B. */
function liveNumber(node: string, options: NumberOptions, number: AddNumber, fields: readonly string[]) {
    const [value, velocity, acceleration] = fields
    if (options.acceleration !== undefined) number(`${node}.acceleration`, options.acceleration, [acceleration])
    else if (options.velocity !== undefined) number(`${node}.velocity`, options.velocity, [velocity])
    else number(`${node}.value`, options.value, [value])
}

/** In the order `compileParticleLayer` compiles them: damping, gravity, wind, then the point forces. */
function liveExternalForces(forces: ExternalForcesFactorOptions, number: AddNumber) {
    number('externalForces.dampingFactor', forces.dampingFactor, ['dampingFactor'])
    number('externalForces.gravityFactor', forces.gravityFactor, ['gravityFactor'])
    number('externalForces.windFactor', forces.windFactor, ['windFactor'])
    if (!forces.pointForceFactors) return
    for (const [forceId, factor] of Object.entries(forces.pointForceFactors)) {
        // Its value lands in `mem`, which no source reads.
        number(pointForceFactorNode(forceId), factor, [])
    }
}
