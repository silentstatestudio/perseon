import { accumulatorNodeY, pointForceFactorNode, type ProgramLayout } from '../parameters/programLayout'
import type {
    CompiledParticleParameters,
    ParticleProgramContext,
    ParticleSpawnOp,
    RandomListSlotAllocator,
    RandomListState,
} from '../types'
import type { ParticleItem } from './ParticleItem'
import type { ParticleLayer } from './ParticleLayer'

/**
 * What a layer's live particles go through when the layer changes program: each index of `mem`
 * is a pair `(node, role)` of the layout of the program, and a particle keeps its state
 * by that key, not by its index. What goes on is copied to its new index, what
 * is new is seeded and what goes away is forgotten. The list
 * memories go by key too: the node each slot serves and its list config.
 *
 * Everything here runs when a program changes, never in the particle loop.
 */

/**
 * Whether a particle laid out by `from` reads the same under `to`: every slot
 * of `to` at the index it has in `from`, and no slot that `from` lacks.
 */
export function layoutsMatch(from: ProgramLayout, to: ProgramLayout): boolean {
    if (from === to) return true
    if (from.entries.length !== to.entries.length) return false
    return to.entries.every((entry) => from.slotOf(entry.node, entry.role) === entry.index)
}

/** The key of a list memory: the node it serves and its list config (`RandomListSlotAllocator.listKeys`). */
type ListKey = NonNullable<RandomListSlotAllocator['listKeys']>[number]

/**
 * Give `state` the slots of `nextKeys`, `count` of them: a slot whose key a
 * slot of `previousKeys` had (the same node, the very same list config) takes
 * that memory, cursor and bag included, and any other starts empty. `state`
 * stays the same array, which the particles and the contexts hold.
 */
export function migrateListState(
    state: RandomListState,
    previousKeys: readonly (ListKey | undefined)[],
    nextKeys: readonly (ListKey | undefined)[],
    count: number,
) {
    // By list, then by node: one config two nodes share is two memories.
    const memories = new Map<unknown, Map<string | undefined, number[]>>()
    for (let slot = 0; slot < state.length; slot++) {
        const key = previousKeys[slot]
        if (key === undefined) continue
        let byNode = memories.get(key.list)
        if (byNode === undefined) memories.set(key.list, (byNode = new Map()))
        if (!byNode.has(key.node)) byNode.set(key.node, state[slot])
    }
    const next: number[][] = []
    for (let slot = 0; slot < count; slot++) {
        const key = nextKeys[slot]
        const byNode = key !== undefined ? memories.get(key.list) : undefined
        const kept = key !== undefined ? byNode?.get(key.node) : undefined
        if (kept !== undefined) byNode?.delete(key?.node)
        next.push(kept ?? [])
    }
    state.length = 0
    state.push(...next)
}

/** How one slot of the new layout is filled. */
type SlotSource =
    /** The value the particle had under `from`, at `index`. */
    | { kind: 'copy'; index: number; from: number }
    /**
     * 0: a new accumulator, a new point force factor (neutral: the particle was not born with it), or the
     * mark of a Linked the particle was not born following, which it does not follow.
     */
    | { kind: 'zero'; index: number }
    /** The field's value now, less what the accumulator of the node kept (`stack(base + accumulator)`). */
    | { kind: 'field'; index: number; read: (p: ParticleItem) => number; accumulator: number }
    /** A component of a polar vector, from its cartesian value less its accumulators. */
    | { kind: 'polar'; index: number; vector: PolarVector; angle: boolean; accumulatorX: number; accumulatorY: number }
    /** A new point force factor's base: the factor in force, if it went on, or 0. */
    | { kind: 'factor'; index: number; from: number }

type PolarVector = 'velocity' | 'acceleration'

/** The particle field each node with a base writes, read as the base a migration seeds. */
const FIELD_OF_NODE: Readonly<Record<string, (p: ParticleItem) => number>> = {
    lifetime: (p) => p.lifetime,
    // The position less the emission transform it was born with: it is outside the stack.
    'kinetics.position.x': (p) => p.x - p['bornX'],
    'kinetics.position.y': (p) => p.y - p['bornY'],
    'scale.value': (p) => p.scaleX,
    'scale.value.x': (p) => p.scaleX,
    'scale.value.y': (p) => p.scaleY,
    'scale.velocity': (p) => p.scaleVelocityX,
    'scale.velocity.x': (p) => p.scaleVelocityX,
    'scale.velocity.y': (p) => p.scaleVelocityY,
    'scale.acceleration': (p) => p.scaleAccelerationX,
    'scale.acceleration.x': (p) => p.scaleAccelerationX,
    'scale.acceleration.y': (p) => p.scaleAccelerationY,
    'rotation.value': (p) => p.rotation,
    'rotation.velocity': (p) => p.rotationVelocity,
    'rotation.acceleration': (p) => p.rotationAcceleration,
    'alpha.value': (p) => p.alpha,
    'alpha.velocity': (p) => p.alphaVelocity,
    'alpha.acceleration': (p) => p.alphaAcceleration,
    'externalForces.gravityFactor': (p) => p.gravityFactor,
    'externalForces.dampingFactor': (p) => p.dampingFactor,
    'externalForces.windFactor': (p) => p.windFactor,
}

/** The polar components of the two vectors of kinetics, by node. */
const POLAR_OF_NODE: Readonly<Record<string, { vector: PolarVector; angle: boolean }>> = {
    'kinetics.velocity.angle': { vector: 'velocity', angle: true },
    'kinetics.velocity.magnitude': { vector: 'velocity', angle: false },
    'kinetics.acceleration.angle': { vector: 'acceleration', angle: true },
    'kinetics.acceleration.magnitude': { vector: 'acceleration', angle: false },
}

const POINT_FORCE_FACTOR_PREFIX = pointForceFactorNode('')

/**
 * Migrate the live particles of `layer` from the layout of `from` to that of
 * `to`, the program the layer runs from now on. For each one,
 * in the order of `particles`: every key that goes on keeps its value, and a
 * new one is seeded: a base with the field's value now, a polar component
 * from the cartesian vector, an accumulator and a point force factor with 0
 * (neutral), and a `'particle'` local with one sample, drawn as
 * a birth draws it, with the generator the particles draw from. The mark of a
 * Linked local is 0 unless that draw writes it: a particle alive does not
 * follow the Linked the instance put in place of what it was born with.
 * @param particles the emitter's live particles: those of other layers are skipped.
 * @param context the emitter's: its generator (the playback's generator of the births) draws the new locals.
 * @param memorySize the length of `mem` a particle of the emitter gets, at least `to.layout.size`.
 */
export function migrateLayerParticles(
    particles: readonly ParticleItem[],
    layer: ParticleLayer,
    from: CompiledParticleParameters,
    to: CompiledParticleParameters,
    context: ParticleProgramContext,
    memorySize: number,
) {
    const previous = from.layout
    const next = to.layout
    if (layoutsMatch(previous, next)) return

    const kept = (node: string, role: Parameters<ProgramLayout['slotOf']>[1]) =>
        next.slotOf(node, role) !== undefined ? (previous.slotOf(node, role) ?? -1) : -1
    const sources: SlotSource[] = []
    const locals: { index: number; draw: ParticleSpawnOp }[] = []
    const draws = to.units.get('localParameters')?.segments[0]?.onSpawnSetters ?? []
    let localOrder = 0
    for (const { node, role, index } of next.entries) {
        // The locals are the first entries, in the order their unit draws them (`buildProgramLayout`).
        const position = role === 'local' ? localOrder++ : -1
        const at = previous.slotOf(node, role)
        if (at !== undefined) {
            sources.push({ kind: 'copy', index, from: at })
            continue
        }
        if (role === 'local') {
            const draw = draws[position]
            if (draw === undefined) throw new Error(`layerMigration: no draw for the local '${node}'`)
            locals.push({ index, draw })
        } else if (role === 'accumulator' || role === 'pointForceFactor' || role === 'linked') {
            sources.push({ kind: 'zero', index })
        } else if (role === 'polar' || POLAR_OF_NODE[node] !== undefined) {
            const polar = POLAR_OF_NODE[node]
            if (polar === undefined) throw new Error(`layerMigration: '${node}' is no polar component`)
            const vectorNode = `kinetics.${polar.vector}`
            sources.push({
                kind: 'polar',
                index,
                ...polar,
                accumulatorX: kept(vectorNode, 'accumulator'),
                accumulatorY: kept(accumulatorNodeY(vectorNode), 'accumulator'),
            })
        } else if (node.startsWith(POINT_FORCE_FACTOR_PREFIX)) {
            sources.push({ kind: 'factor', index, from: previous.slotOf(node, 'pointForceFactor') ?? -1 })
        } else {
            const read = FIELD_OF_NODE[node]
            if (read === undefined) throw new Error(`layerMigration: no field to seed the base of '${node}'`)
            sources.push({ kind: 'field', index, read, accumulator: kept(node, 'accumulator') })
        }
    }

    // What the particle had, read before its `mem` is written over.
    const before = new Float64Array(previous.size)
    const listState = context.listState
    context.listState = layer.listState
    try {
        for (const particle of particles) {
            if (particle['layer'] !== layer) continue
            const mem = particle['mem']
            for (let index = 0; index < before.length; index++) before[index] = mem[index]
            const target = mem.length < next.size ? new Float64Array(memorySize) : mem
            for (const source of sources) target[source.index] = seed(source, particle, before)
            particle['mem'] = target
            for (const local of locals) local.draw(particle, context)
        }
    } finally {
        context.listState = listState
    }
}

function seed(source: SlotSource, particle: ParticleItem, before: Float64Array): number {
    switch (source.kind) {
        case 'copy':
            return before[source.from]
        case 'zero':
            return 0
        case 'factor':
            return source.from >= 0 ? before[source.from] : 0
        case 'field':
            return source.read(particle) - (source.accumulator >= 0 ? before[source.accumulator] : 0)
        case 'polar': {
            const velocity = source.vector === 'velocity'
            const x =
                (velocity ? particle.velocityX : particle.accelerationX) -
                (source.accumulatorX >= 0 ? before[source.accumulatorX] : 0)
            const y =
                (velocity ? particle.velocityY : particle.accelerationY) -
                (source.accumulatorY >= 0 ? before[source.accumulatorY] : 0)
            return source.angle ? Math.atan2(y, x) : Math.sqrt(x * x + y * y)
        }
    }
}
