import type { CustomParameterSampleScope, LinkedSourceScope } from '../types'
import type { Emitter } from '../simulation/Emitter'
import type { ParticleItem } from '../simulation/ParticleItem'
import type { Diagnostics } from '../utils/diagnostics'
import type { LocalDeclarations } from './localDeclarations'
import type { ProgramLayout } from './programLayout'
import { LINKED_SOURCE_CATALOG } from './linkedSourceCatalog'
import { localNode } from './programLayout'

/** A Linked source read for one particle, resolved once at compile time. */
export type ParticleSourceAccessor = (p: ParticleItem, emitter: Emitter) => number

/**
 * A Linked source read off the scope that declares it: an `Emitter` or the
 * `PerseonPlayback`. `own` is the value array of the store that evaluates it,
 * when what is compiled is a local: a source of its own scope is read there.
 */
export type ScopeSourceAccessor = (scope: LinkedSourceScope, own?: readonly number[]) => number

/** Where one root parameter lives: the scope whose store holds it, and its slot there. */
export interface LocalSlot {
    scope: CustomParameterSampleScope
    slot: number
}

/** The slot table of an animation's root parameters (`compileLocalDeclarations`). */
export interface LocalSlots {
    slotOf(id: string): LocalSlot | undefined
    /** The slot of the global `id` in the table the game writes (`GlobalParameterTable`), or `undefined`. */
    globalSlotOf(id: string): number | undefined
}

/**
 * The value arrays an instance scope exposes, by slot. The playback has the
 * `'playback'` one; an emitter has both, the first being its playback's. Both
 * have the effective values of the globals, which are their animation's.
 */
interface LocalValuesScope {
    readonly playbackLocalValues: readonly number[]
    readonly emitterLocalValues: readonly number[]
    readonly globalValues: readonly number[]
}

/**
 * What a compilation resolves its sources against: the
 * names the animation declares, globals and locals alike, and the channel an
 * unresolved one is reported through.
 */
export interface LinkedSources {
    declared: ReadonlySet<string>
    diagnostics?: Diagnostics
    /**
     * Where each `'playback'` and `'emitter'` local and each global lives, so
     * a read goes to its slot. Absent for a piece compiled on its own, which
     * reads every name through the scope.
     */
    locals?: LocalDeclarations
    /** The scope of the local being compiled: a source of that scope is read off its own store. */
    ownScope?: CustomParameterSampleScope
    /**
     * The layout of the layer being compiled: a `'particle'` local it reads is
     * read off its slot in the particle's `mem`. Absent outside a layer.
     */
    layout?: ProgramLayout
}

/** Every field the catalog lets a Linked read, whatever its scope. */
const CATALOG_FIELDS: ReadonlySet<string> = new Set(Object.values(LINKED_SOURCE_CATALOG).flat())

type ParticleCatalogField = (typeof LINKED_SOURCE_CATALOG.particle)[number]

/**
 * One reader per particle field of the catalog, each its own function so every
 * read site stays monomorphic: the `(p) => p.lifeProgress` pattern.
 */
const PARTICLE_FIELD_READERS: Record<ParticleCatalogField, (p: ParticleItem) => unknown> = {
    lifeProgress: (p) => p.lifeProgress,
    lifetime: (p) => p.lifetime,
    lifeElapsed: (p) => p.lifeElapsed,
    positionX: (p) => p.positionX,
    positionY: (p) => p.positionY,
    velocityX: (p) => p.velocityX,
    velocityY: (p) => p.velocityY,
    velocityMagnitude: (p) => p.velocityMagnitude,
    velocityAngle: (p) => p.velocityAngle,
    accelerationX: (p) => p.accelerationX,
    accelerationY: (p) => p.accelerationY,
    accelerationMagnitude: (p) => p.accelerationMagnitude,
    accelerationAngle: (p) => p.accelerationAngle,
    scaleX: (p) => p.scaleX,
    scaleY: (p) => p.scaleY,
    scaleVelocityX: (p) => p.scaleVelocityX,
    scaleVelocityY: (p) => p.scaleVelocityY,
    scaleAccelerationX: (p) => p.scaleAccelerationX,
    scaleAccelerationY: (p) => p.scaleAccelerationY,
    rotation: (p) => p.rotation,
    rotationVelocity: (p) => p.rotationVelocity,
    rotationAcceleration: (p) => p.rotationAcceleration,
    alpha: (p) => p.alpha,
    alphaVelocity: (p) => p.alphaVelocity,
    alphaAcceleration: (p) => p.alphaAcceleration,
}

/**
 * Reads a path by segments (a `null` or `undefined` on the way gives
 * `undefined`): the one- and two-segment paths get a reader of their own.
 */
const pathReader = (path: string): ((target: unknown) => unknown) => {
    const segments = path.split('.')
    if (segments.length === 1) {
        const [field] = segments
        return (target) => (target as Record<string, unknown>)[field]
    }
    if (segments.length === 2) {
        const [head, field] = segments
        return (target) => {
            const value = (target as Record<string, unknown>)[head]
            return value === null || value === undefined ? undefined : (value as Record<string, unknown>)[field]
        }
    }
    return (target) => {
        let value = target
        for (let i = 0; i < segments.length; i++) {
            if (value === null || value === undefined) return undefined
            value = (value as Record<string, unknown>)[segments[i]]
        }
        return value
    }
}

/**
 * A source that is neither a declared name nor a catalog field resolves to
 * nothing: it is reported at compile time, once per channel. It is still read as a path, as it was before
 * its resolution moved here, so a source the catalog does not list but the
 * scope has (`wind.x` on the playback) keeps its value; where there is no such
 * path it reads 0.
 */
export const reportUnresolvedSource = (sourceId: string, declared: ReadonlySet<string>, diagnostics?: Diagnostics) => {
    if (diagnostics === undefined || declared.has(sourceId) || CATALOG_FIELDS.has(sourceId)) return
    diagnostics.warnOnce(
        `unresolved-source:${sourceId}`,
        `Linked source '${sourceId}' is neither a declared parameter nor a source field: it is read as a raw path, and as 0 where there is none.`,
    )
}

/**
 * Compiles the source of a Linked read by a particle (a field, a `paramRef`
 * modifier, a modulator's time source, a gradient) into a direct accessor.
 *
 * Resolution: an exact declared name first, read as a
 * `'particle'` local of the layer and, failing that, through
 * `emitter.readParameter` (the emitter's locals, then the animation's);
 * otherwise a field path on the particle. A value that is not a number reads
 * as `missing`.
 *
 * A catalog field or a path is read with no lookup at all, and so is every
 * local the compilation places: a `'particle'` one at its slot of the
 * particle's `mem` (`layout`), a `'playback'` or `'emitter'` one at its slot
 * in the emitter's or the playback's store, and a global at its slot in the
 * table of the animation (`globals[k]`, `locals`).
 * @param layout the layout of the layer the read is compiled for.
 */
export function compileParticleSource(
    sourceId: string,
    declared: ReadonlySet<string>,
    diagnostics?: Diagnostics,
    missing = 0,
    locals?: LocalSlots,
    layout?: ProgramLayout,
): ParticleSourceAccessor {
    reportUnresolvedSource(sourceId, declared, diagnostics)
    const index = declared.has(sourceId) ? layout?.slotOf(localNode(sourceId), 'local') : undefined
    if (index !== undefined) return (p) => p['mem'][index]
    const at = locals?.slotOf(sourceId)
    if (at !== undefined && at.scope !== 'particle') {
        const slot = at.slot
        return at.scope === 'playback'
            ? (_p, emitter) => emitter.playbackLocalValues[slot]
            : (_p, emitter) => emitter.emitterLocalValues[slot]
    }
    const global = locals?.globalSlotOf(sourceId)
    if (global !== undefined) return (_p, emitter) => emitter.globalValues[global]
    if (declared.has(sourceId)) {
        return (_p, emitter) => {
            const value = emitter.readParameter(sourceId)
            return typeof value === 'number' ? value : missing
        }
    }
    const read: (p: ParticleItem) => unknown = Object.hasOwn(PARTICLE_FIELD_READERS, sourceId)
        ? PARTICLE_FIELD_READERS[sourceId as ParticleCatalogField]
        : pathReader(sourceId)
    return (p) => {
        const value = read(p)
        return typeof value === 'number' ? value : missing
    }
}

/**
 * Compiles the source of a Linked declared by an emitter or the animation
 * into a direct accessor on that scope: an exact declared name first, read
 * through `scope.readParameter`; otherwise a field path on the scope.
 * A value that is not a number reads as 0. As with a particle, a name
 * `locals` places is read off its slot: the own store's when it is of
 * `ownScope`, the scope's otherwise; a global, off the scope's `globals[k]`.
 * A source of a narrower scope (a field or a local of the particle) never
 * gets here: the load refuses it (`assertSourceScope`).
 */
export function compileScopeSource(
    sourceId: string,
    declared: ReadonlySet<string>,
    diagnostics?: Diagnostics,
    locals?: LocalSlots,
    ownScope?: CustomParameterSampleScope,
): ScopeSourceAccessor {
    reportUnresolvedSource(sourceId, declared, diagnostics)
    const at = locals?.slotOf(sourceId)
    if (at !== undefined && at.scope !== 'particle') {
        const slot = at.slot
        if (at.scope === ownScope) return (_scope, own) => (own as readonly number[])[slot]
        return at.scope === 'playback'
            ? (scope) => (scope as unknown as LocalValuesScope).playbackLocalValues[slot]
            : (scope) => (scope as unknown as LocalValuesScope).emitterLocalValues[slot]
    }
    const global = locals?.globalSlotOf(sourceId)
    if (global !== undefined) return (scope) => (scope as unknown as LocalValuesScope).globalValues[global]
    if (declared.has(sourceId)) {
        return (scope) => {
            const value = scope.readParameter(sourceId)
            return typeof value === 'number' ? value : 0
        }
    }
    const read = pathReader(sourceId)
    return (scope) => {
        const value = read(scope)
        return typeof value === 'number' ? value : 0
    }
}

/** The names an animation declares: its globals and its locals, which share one namespace. */
export const declaredParameterNames = (options: {
    globalParameters?: readonly { id: string }[]
    localParameters?: readonly { id: string }[]
}): ReadonlySet<string> =>
    new Set([...(options.globalParameters ?? []), ...(options.localParameters ?? [])].map((parameter) => parameter.id))

/** For a piece compiled on its own, outside an animation: it knows no declared name and reports nothing. */
export const NO_SOURCES: LinkedSources = { declared: new Set() }
