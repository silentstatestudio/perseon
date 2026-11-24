import { findOptionPathEntry, type OptionPathEntry } from '../parameters/optionPaths'
import {
    EMITTER_FIELD_PATHS,
    sameHolders,
    withHolders,
    type InstanceOverlay,
    type OverlayHolder,
} from '../parameters/unitProgram'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { FrameGate } from './FrameGate'
import type {
    ParticleLimitStrategy,
    ParticleSpawnStrategy,
    PointForceConfig,
    RegionOptions,
    VectorValue,
} from '../types'
import type { Emitter } from './Emitter'
import type { PlaybackInstance } from './PlaybackInstance'

/**
 * The nodes of an instance no unit compiles: those of
 * the playback, which its forces, regions and clock hold, and the fields of an
 * emitter (`EMITTER_FIELD_PATHS`). Their holders are in the overlay like any
 * other; what the overlay's setter does with them is here, and what reads
 * and writes them for `ParameterHandle`.
 */

// ─── Paths and configs ───────────────────────────────────────────────────────

const ID_SEGMENT = '<id>'

/** The id in a path with an open segment, or `undefined`. */
export const openIdOf = (entry: OptionPathEntry, path: string): string | undefined => {
    const at = entry.path.indexOf(ID_SEGMENT)
    if (at < 0) return undefined
    return path.slice(at, path.length - (entry.path.length - at - ID_SEGMENT.length))
}

/** The keys of a concrete path, its id as one key (it may hold dots). */
export const keysOf = (entry: OptionPathEntry, path: string): readonly string[] => {
    const id = openIdOf(entry, path)
    return entry.path.split('.').map((key) => (key === ID_SEGMENT ? (id as string) : key))
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

export const startsWith = (keys: readonly string[], prefix: readonly string[]) =>
    prefix.length <= keys.length && prefix.every((key, index) => keys[index] === key)

export const valueAt = (node: unknown, keys: readonly string[]): unknown => {
    let value = node
    for (const key of keys) {
        if (!isRecord(value)) return undefined
        value = value[key]
    }
    return value
}

/** A copy of `node` with `value` at `keys`: what lies on the way is copied, the rest shared. */
export const withValueAt = (node: unknown, keys: readonly string[], value: unknown): unknown => {
    if (keys.length === 0) return value
    const [key, ...rest] = keys
    const record = isRecord(node) ? node : {}
    return { ...record, [key]: withValueAt(record[key], rest, value) }
}

/** A copy of `node` without the field at `keys`: what lies on the way is copied, the rest shared. */
export const withoutValueAt = (node: unknown, keys: readonly string[]): unknown => {
    if (keys.length === 0 || !isRecord(node)) return node
    const [key, ...rest] = keys
    const { [key]: held, ...others } = node
    return rest.length === 0 ? others : { ...others, [key]: withoutValueAt(held, rest) }
}

/** A copy of a config made of plain objects and arrays; any other object (a texture) is shared. */
export const copyOf = (value: unknown): unknown => {
    if (typeof value !== 'object' || value === null) return value
    if (Array.isArray(value)) return value.map(copyOf)
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) return value
    const copy: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) copy[key] = copyOf(item)
    return copy
}

// ─── The playback's nodes ────────────────────────────────────────────────────

/** A node of the playback that is set whole: a point force, a region, or a node with no record above it. */
export interface PlaybackRoot {
    readonly path: string
    readonly entry: OptionPathEntry
    readonly keys: readonly string[]
}

/** The record of a playback node (a point force, a region), or the node itself. */
export const playbackRootOf = (entry: OptionPathEntry, keys: readonly string[]): PlaybackRoot => {
    const rootKeys = entry.path.includes(ID_SEGMENT) ? keys.slice(0, 2) : keys
    const path = rootKeys.join('.')
    return { path, entry: findOptionPathEntry('playback', path) as OptionPathEntry, keys: rootKeys }
}

/**
 * The config of a holder that takes a record the data declares out of the
 * instance (`removePointForce`): no record at all, until the holder goes.
 */
export const REMOVED = null

/** The playback's own rate when the data gives none. */
const DEFAULT_MAX_UPDATE_RATE = new FrameGate().maxUpdateRate

/**
 * What the data gives a playback root, as the playback's constructor reads
 * it; `undefined` for a record the data does not declare.
 */
export const playbackDataOf = (playback: PlaybackInstance, root: PlaybackRoot): unknown => {
    const options = playback.data.options
    switch (root.entry.path) {
        case 'externalForces.gravity':
            return options.externalForces?.gravity || 0
        case 'externalForces.damping':
            return options.externalForces?.damping || 0
        case 'externalForces.wind':
            return options.externalForces?.wind ?? { angle: 0, magnitude: 0 }
        case 'performance.maxUpdateRate':
            return options.performance?.maxUpdateRate ?? DEFAULT_MAX_UPDATE_RATE
        case 'performance.warmUpMaxTicks':
            return options.performance?.warmUpMaxTicks ?? Number.POSITIVE_INFINITY
    }
    const id = root.keys[1]
    if (root.entry.path === 'pointForces.<id>') return options.pointForces?.find((force) => force.id === id)
    const regions = options.regions === undefined ? [] : [options.regions].flat()
    return regions.find((region) => region.id === id)
}

const unknownId = (path: string, noun: string, id: string, declared: readonly string[]) =>
    new PerseonConfigError(
        `${path}: the instance has no ${noun} '${id}'. Declared: ${declared.length > 0 ? declared.join(', ') : 'none'}.`,
        path,
    )

/** A playback node as the instance runs it: its forces, regions and clock hold it. */
export const readPlaybackNode = (playback: PlaybackInstance, entry: OptionPathEntry, path: string): unknown => {
    switch (entry.path) {
        case 'externalForces.gravity':
            return playback.gravity
        case 'externalForces.damping':
            return playback.damping
        case 'externalForces.wind':
            return playback.windVector
        case 'performance.maxUpdateRate':
            return playback.maxUpdateRate
        case 'performance.warmUpMaxTicks':
            return playback.warmUpMaxTicks
    }
    const id = openIdOf(entry, path) as string
    const field = entry.path.split('.')[2]
    if (entry.path.startsWith('pointForces.')) {
        const pointForce = playback.getPointForce(id)
        if (pointForce === undefined) {
            throw unknownId(
                path,
                'point force',
                id,
                playback.getPointForces().map((config) => config.id),
            )
        }
        return field === undefined ? pointForce : pointForce[field as keyof PointForceConfig]
    }
    const region = playback.getRegion(id)
    if (region === undefined) throw unknownId(path, 'region', id, [...playback.regionIds])
    return field === undefined ? region : region.area
}

/**
 * Write a whole root into the playback's forces, regions or clock, read from
 * the next tick: with no `set` in between, since the playback's setters are
 * shortcuts of one. A record with no value (one the instance removed, or
 * added and then dropped) is taken out.
 */
const writePlaybackRoot = (playback: PlaybackInstance, root: PlaybackRoot, value: unknown) => {
    const forces = playback.externalForces
    switch (root.entry.path) {
        case 'externalForces.gravity':
            forces.gravity = value as number
            return
        case 'externalForces.damping':
            forces.damping = value as number
            return
        case 'externalForces.wind':
            forces.windVector = value as VectorValue
            return
        case 'performance.maxUpdateRate':
            playback.writeMaxUpdateRate(value as number)
            return
        case 'performance.warmUpMaxTicks':
            playback.writeWarmUpMaxTicks(value as number)
            return
    }
    const id = root.keys[1]
    const absent = value === undefined || value === REMOVED
    if (root.entry.path === 'pointForces.<id>') {
        if (absent) playback.unregisterPointForce(id)
        else playback.registerPointForce(value as PointForceConfig)
        return
    }
    if (absent) playback.unregisterRegion(id)
    else playback.replaceRegion(value as RegionOptions)
}

/** A holder of a playback node. */
const isPlaybackHolder = (holder: OverlayHolder) => holder.local === undefined && holder.emitter === undefined

/** The holders of the playback's nodes, by the path of their root. */
const playbackHoldersByRoot = (holders: readonly OverlayHolder[]) => {
    const byRoot = new Map<string, { root: PlaybackRoot; holders: OverlayHolder[] }>()
    for (const holder of holders) {
        if (!isPlaybackHolder(holder)) continue
        const entry = findOptionPathEntry('playback', holder.path as string) as OptionPathEntry
        const root = playbackRootOf(entry, keysOf(entry, holder.path as string))
        const group = byRoot.get(root.path)
        if (group) group.holders.push(holder)
        else byRoot.set(root.path, { root, holders: [holder] })
    }
    return byRoot
}

/** The ids of the point forces `holders` set, whole or by a field, in the order they come. */
export const pointForceIdsOf = (holders: readonly OverlayHolder[]): string[] => {
    const ids: string[] = []
    for (const { root } of playbackHoldersByRoot(holders).values()) {
        if (root.entry.path === 'pointForces.<id>') ids.push(root.keys[1])
    }
    return ids
}

// ─── The emitter's fields ────────────────────────────────────────────────────

/**
 * How each emitter field takes a node's value: at the next birth or in the
 * act. `undefined` is the data without the node: the emitter's default.
 */
const EMITTER_FIELD_WRITERS: Readonly<Record<string, (emitter: Emitter, value: unknown) => void>> = {
    'emission.spawnStrategy': (emitter, value) => {
        emitter.writeValue('particleSpawnStrategy', (value as ParticleSpawnStrategy | undefined) ?? 'back')
    },
    'capacity.maxAlive': (emitter, value) => {
        emitter.writeValue('maxPoolSize', (value as number | undefined) ?? Number.POSITIVE_INFINITY)
    },
    'capacity.limitStrategy': (emitter, value) => {
        emitter.writeValue('particleLimitStrategy', (value as ParticleLimitStrategy | undefined) ?? 'preventNew')
    },
    'performance.maxUpdateRate': (emitter, value) => {
        emitter.writeMaxUpdateRate(value as number | undefined)
    },
    'performance.warmUpMaxTicks': (emitter, value) => {
        emitter.writeWarmUpMaxTicks(value as number | undefined)
    },
}

const fieldHoldersOf = (holders: readonly OverlayHolder[], emitter: number) =>
    holders.filter(
        (holder) =>
            holder.local === undefined &&
            holder.emitter === emitter &&
            holder.layer === undefined &&
            EMITTER_FIELD_PATHS.has(holder.path as string),
    )

// ─── The overlay's setter ────────────────────────────────────────────────────

/**
 * Bring the nodes no unit compiles from `previous` to `next`: each playback
 * root and each emitter field whose holders changed takes the data's value
 * with the holders of `next` over it. With `next` at `null` every one is back
 * to the data's (the return to the pool). Never in the tick.
 */
export const applyInstanceNodes = (
    playback: PlaybackInstance,
    previous: InstanceOverlay | null,
    next: InstanceOverlay | null,
) => {
    const before = previous?.holders ?? []
    const after = next?.holders ?? []

    const rootsBefore = playbackHoldersByRoot(before)
    const rootsAfter = playbackHoldersByRoot(after)
    for (const path of new Set([...rootsBefore.keys(), ...rootsAfter.keys()])) {
        const was = rootsBefore.get(path)
        const now = rootsAfter.get(path)
        if (sameHolders(was?.holders ?? [], now?.holders ?? [])) continue
        const root = (now ?? was)?.root as PlaybackRoot
        // A record the data does not declare is the instance's from its first holder, the whole record (`add`).
        let value = playbackDataOf(playback, root)
        for (const holder of now?.holders ?? []) {
            const entry = findOptionPathEntry('playback', holder.path as string) as OptionPathEntry
            value = withValueAt(value, keysOf(entry, holder.path as string).slice(root.keys.length), holder.config)
        }
        writePlaybackRoot(playback, root, value)
    }

    playback.emitters.forEach((emitter, index) => {
        const fieldsBefore = fieldHoldersOf(before, index)
        const fieldsAfter = fieldHoldersOf(after, index)
        if (sameHolders(fieldsBefore, fieldsAfter)) return
        const options = withHolders(playback.data.emitters[index].options, fieldsAfter)
        const paths = new Set([...fieldsBefore, ...fieldsAfter].map((holder) => holder.path as string))
        for (const path of paths) EMITTER_FIELD_WRITERS[path](emitter, valueAt(options, path.split('.')))
    })
}
