import type { ParticleAnimationOptions, PointValue } from '../types'
import { PerseonConfigError } from './PerseonConfigError'

/**
 * Reads a point by name: `{ x: p.x, y: p.y }`.
 *
 * By name and not by own keys, because the points a host hands over are not
 * always plain: a Pixi `ObservablePoint` keeps its coordinates in `_x`/`_y`
 * behind getters, so a spread of one gives `{}`. Anything else on the point is
 * dropped.
 */
export const normalizePoint = (point: PointValue): PointValue => ({ x: point.x, y: point.y })

/**
 * A deep, frozen copy of an animation's configuration, taken once at load.
 *
 * The animation keeps this and never the host's object, so mutating the config
 * after `createAnimation` reaches no playback, and nothing in the
 * engine can write into it either.
 *
 * What is copied and what is shared:
 * - plain objects and arrays are copied and frozen, all the way down;
 * - functions (`ParticleClass`, `onInit`, `onUpdate`) are kept by reference;
 * - at the places the config declares a point (see `OBJECT_ROLES`), a non-plain
 *   object (an `ObservablePoint`, say) is read by name into a plain, frozen
 *   `{x, y}`;
 * - any other non-plain object (a host texture, a class instance) is the host's:
 *   kept by reference and not frozen, and left to the validation as it is.
 *
 * Load-time work only: it walks the tree once and is never called per frame.
 * The input is neither mutated nor frozen.
 *
 * Throws `PerseonConfigError` on an own `"__proto__"` key (what `JSON.parse`
 * makes of one): assigned to the copy it would become its prototype instead of
 * data, and it cannot be kept as a key either.
 */
export const snapshotAnimationOptions = (options: ParticleAnimationOptions): ParticleAnimationOptions =>
    snapshotValue(options, 'animation', new Map(), 'animation') as ParticleAnimationOptions

/**
 * Where a value sits in the config, as far as points are concerned. Points are
 * normalized by path and not by shape: a host object that merely has `x` and
 * `y` (a Pixi `Rectangle`) must still fail the validation where it does not
 * belong, instead of loading as a point that lost the rest of its fields.
 */
type Role =
    | 'animation'
    | 'emitters'
    | 'emitter'
    | 'layers'
    | 'layerEntries'
    | 'layerEntry'
    | 'kinetics'
    | 'scale'
    | 'position'
    | 'regions'
    | 'area'
    | 'pointForces'
    | 'pointForce'
    | 'points'
    | 'pointEntries'
    | 'pointEntry'
    | 'point'

/** The role of each key of a plain object, by the role of the object. */
const OBJECT_ROLES: Partial<Record<Role, Record<string, Role>>> = {
    animation: { emitters: 'emitters', regions: 'regions', pointForces: 'pointForces' },
    emitter: { particles: 'layers' },
    // `particles` is one layer or a `RandomValueList` of them.
    layers: { values: 'layerEntries', kinetics: 'kinetics', scale: 'scale' },
    layerEntry: { value: 'layers' },
    kinetics: { position: 'position' },
    // Each a number, a `ModulatableNumber` or a `SpawnPoint` (scalar or per axis):
    // read like a position, which leaves numbers and plain objects as they are.
    scale: { value: 'position', velocity: 'position', acceleration: 'position' },
    // A point, a `ShapeArea` or a `RandomValueList<PointValue>`.
    position: { center: 'point', points: 'points', values: 'pointEntries' },
    // `regions` is one region or an array of them.
    regions: { area: 'area' },
    area: { center: 'point', points: 'points' },
    pointForce: { position: 'point' },
    pointEntry: { value: 'point' },
}

/** The role of the items of an array, by the role of the array. */
const ARRAY_ROLES: Partial<Record<Role, Role>> = {
    emitters: 'emitter',
    layerEntries: 'layerEntry',
    regions: 'regions',
    pointForces: 'pointForce',
    points: 'point',
    pointEntries: 'pointEntry',
}

/** Keys that make a spawn position an area, not a point. */
const AREA_KEYS = ['center', 'points', 'width', 'height', 'radius', 'innerRadius', 'outerRadius', 'length']

const isPlainObject = (value: object): boolean => {
    const proto = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}

/**
 * Whether a non-plain object at `role` is read as a point. A spawn position may
 * also be an area, so there it has to carry `x` and `y` and nothing of an area.
 */
const readsAsPoint = (value: object, role: Role | undefined): boolean => {
    if (role === 'point') return true
    if (role !== 'position') return false
    const point = value as Partial<PointValue>
    return typeof point.x === 'number' && typeof point.y === 'number' && AREA_KEYS.every((key) => !(key in value))
}

/**
 * `copies` maps every object already visited to its copy, so a sub-tree the
 * config reuses stays shared in the copy and a cycle does not recurse forever.
 */
const snapshotValue = (value: unknown, role: Role | undefined, copies: Map<object, unknown>, path: string): unknown => {
    if (typeof value !== 'object' || value === null) return value

    if (!Array.isArray(value) && !isPlainObject(value)) {
        return readsAsPoint(value, role) ? Object.freeze(normalizePoint(value as PointValue)) : value
    }

    const known = copies.get(value)
    if (known !== undefined) return known

    if (Array.isArray(value)) {
        const copy: unknown[] = []
        copies.set(value, copy)
        const itemRole = role && ARRAY_ROLES[role]
        value.forEach((item, index) => copy.push(snapshotValue(item, itemRole, copies, `${path}[${index}]`)))
        return Object.freeze(copy)
    }

    const copy: Record<string, unknown> = {}
    copies.set(value, copy)
    const keyRoles = role && OBJECT_ROLES[role]
    for (const [key, item] of Object.entries(value)) {
        if (key === '__proto__') {
            throw new PerseonConfigError(`${path}: the key "__proto__" is not allowed in a config`, `${path}.__proto__`)
        }
        copy[key] = snapshotValue(item, keyRoles?.[key], copies, `${path}.${key}`)
    }
    return Object.freeze(copy)
}
