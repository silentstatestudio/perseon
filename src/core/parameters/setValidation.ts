import type {
    CustomParameterOption,
    CustomParameterSampleScope,
    CustomParameterValue,
    NumericDomain,
    ParticleAnimationOptions,
    ParticleLayerOptions,
} from '../types'
import type { Diagnostics } from '../utils/diagnostics'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { localsReadBy } from './localDeclarations'
import { LINKED_SOURCE_CATALOG } from './linkedSourceCatalog'
import {
    OPTION_PATH_CATALOG,
    assertFiniteNumbers,
    findOptionPathEntry,
    spawnNumber as sanitizeSpawnNumber,
    type OptionPathEntry,
    type OptionScope,
} from './optionPaths'
import { CUSTOM_PARAMETER_DOMAINS } from './parametersDefinitions'
import { customValueBoundsOf, sanitizeCustomValue, wholeNumberStrategy } from './customValues'
import {
    assertNoGlobalParameterCycles,
    assertPlainSpawnNumber,
    assertSourceScope,
    declaredScopesOf,
    linkedSourcesOf,
} from './parameterValidation'
import { ParameterCompiler } from './ParameterCompiler'
import { buildProgramOrder } from './programOrder'
import { declaredParameterNames } from './sourceAccessors'

/**
 * What a `set` replaces: a node of a scope by its concrete
 * path, relative to the scope (`'regions.water.area'`, `'emission.rate'`,
 * `'alpha.value'`), or a root local by its id (`param(id).set(config)`).
 */
export interface SetTarget {
    readonly scope: OptionScope | 'local'
    readonly path: string
    /**
     * Who holds the node, when more than one can hold the same path: the
     * instance, and in it the emitter or the layer (`'3/0/1'`). A clip is told
     * once per node, and two owners of one path are two nodes.
     */
    readonly owner?: string
}

/**
 * What a `set` is checked against. `options` is the config the target's owner
 * runs: an animation's, or the view an instance builds of it, with the regions,
 * point forces and events it added and the locals it replaced, since those are
 * what references, sources and cycles resolve against. `diagnostics` is the
 * animation's channel, which a clip is reported through.
 */
export interface SetContext {
    readonly options: ParticleAnimationOptions
    readonly diagnostics: Diagnostics
    /**
     * For a layer node, the layer that holds it, as its owner runs it: the
     * node's config goes into a copy of it to check that its fields do not
     * read each other in a cycle. Without it, that check is skipped.
     * A local is checked against every layer of `options`.
     */
    readonly layer?: ParticleLayerOptions
}

/**
 * Validate a whole node config for `set` and return the copy the node keeps.
 * Never on the hot path.
 *
 * In this order, and nothing is reported until everything has passed:
 * 1. every point is read by name into a copy, so a Pixi
 *    `ObservablePoint`, whose own keys are `_x`/`_y`, is `{x, y}` and not `{}`;
 * 2. the copy is validated whole, with the node's effects: the ids in the path,
 *    the references (regions, events, point forces), the Linked sources (an
 *    unresolved one is an error here), the scope rule, the cycles
 *    among the locals and those between the fields of a layer, with the
 *    new config in place. A shape the format does not have, a
 *    wrong type or a number that is not finite is a `PerseonConfigError`;
 * 3. every number is clipped to its domain, reported once per
 *    node through `context.diagnostics`;
 * 4. the result is frozen at every level.
 *
 * Neither `config` nor `context` is written to, so a rejected config leaves
 * nothing behind.
 */
export const prepareSet = (target: SetTarget, config: unknown, context: SetContext): unknown => {
    const copy = normalizedCopy(config, target.path)
    const prepared =
        target.scope === 'local'
            ? prepareLocal(target.path, copy, context)
            : prepareNode(target.scope, target.path, copy, context, target.owner)
    return deepFreeze(prepared)
}

/**
 * What of a `set` does not depend on what its target runs: the shape of the
 * config, its types and its numbers, checked as `prepareSet` checks them. For
 * a `set` asked in the tick behind other operations of the same instance,
 * which may change what the rest is checked against: the
 * whole of `prepareSet` runs when it is applied.
 * @param domain a local's declared domain; without it, a local's config is only copied.
 * @returns a copy of `config`: what the host does with its own after asking changes nothing.
 */
export const checkSetShape = (target: SetTarget, config: unknown, domain?: NumericDomain): unknown => {
    const { scope, path } = target
    const copy = normalizedCopy(config, path)
    if (scope === 'local') {
        if (typeof copy === 'string' || domain === undefined) return copy
        const sanitize = sanitizeSpawnNumber(domain)
        validating(path, () => {
            assertFiniteNumbers(path, copy)
            assertPlainSpawnNumber(path, sanitize(copy) as never, domain, [path])
        })
        return copy
    }
    const entry = findOptionPathEntry(scope, path)
    if (entry !== undefined) validating(path, () => entry.validate(copy, path))
    return copy
}

/**
 * `prepareSet` for a node whose config is a plain value: a number, a label,
 * or a pair of numbers (the wind), which names no region, event, point force
 * nor source. Validated and clipped as `prepareSet` does, with no copy of
 * what needs none: a number or a label is its own copy, and a pair comes back
 * as a frozen copy.
 * @param clipKey the node in the key of a clip warning (`SetTarget.owner`).
 */
export const preparePlainValue = (
    entry: OptionPathEntry,
    path: string,
    value: unknown,
    clipKey: string,
    diagnostics: Diagnostics,
): unknown => {
    try {
        entry.validate(value, path)
    } catch (error) {
        if (error instanceof PerseonConfigError) throw error
        throw new PerseonConfigError(`${path}: not a value this option takes`, path, { cause: error })
    }
    const sanitized = entry.sanitize(value)
    if (!sameData(value, sanitized)) reportClip(clipKey, path, path, diagnostics)
    return typeof sanitized === 'object' && sanitized !== null ? deepFreeze(sanitized) : sanitized
}

// ─── Nodes ───────────────────────────────────────────────────────────────────

/** Whose sources a node of each scope reads: its own and the wider ones. */
const READER_SCOPE: Record<OptionScope, CustomParameterSampleScope> = {
    playback: 'playback',
    emitter: 'emitter',
    layer: 'particle',
}

/** What a blank `sourceParameterId` reads, as the compilation falls back (`sourceIdOr`). */
const DEFAULT_SOURCE: Record<OptionScope, string> = {
    playback: 'spawnRate',
    emitter: 'spawnRate',
    layer: 'lifeProgress',
}

const prepareNode = (
    scope: OptionScope,
    path: string,
    copy: unknown,
    context: SetContext,
    owner: string | undefined,
): unknown => {
    const entry = findOptionPathEntry(scope, path)
    if (entry === undefined) {
        const paths = OPTION_PATH_CATALOG[scope].map((candidate) => candidate.path)
        throw new PerseonConfigError(`${path}: the ${scope} has no such option. Its options: ${paths.join(', ')}`, path)
    }
    const { options } = context
    const openId = assertOpenSegment(entry, path, options)

    validating(path, () => entry.validate(copy, path))
    if (openId !== undefined && isWholeRecord(entry)) assertRecordId(path, copy, openId)
    assertReferences(entry.path, path, copy, options)
    for (const sourceId of linkedSourcesOf(copy, DEFAULT_SOURCE[scope])) {
        assertSource(
            path,
            sourceId,
            READER_SCOPE[scope],
            `${scope === 'emitter' ? 'an' : 'a'} ${scope} option`,
            options,
        )
    }
    if (scope === 'layer' && context.layer !== undefined) {
        const segments = entry.path.split('.').map((segment) => (segment === ID_SEGMENT ? (openId as string) : segment))
        const layer = withNode(context.layer, segments, copy)
        assertLayerOrder(layer, options, path, path)
    }

    const sanitized = entry.sanitize(copy)
    const node = owner === undefined ? `${scope}:${path}` : `${scope}:${owner}:${path}`
    if (!sameData(copy, sanitized)) reportClip(node, path, path, context.diagnostics)
    return sanitized
}

/** The registries an open segment (`<id>`) names, by the fixed text before it. */
const OPEN_SEGMENTS: Record<string, { noun: string; idsOf: (options: ParticleAnimationOptions) => string[] }> = {
    'pointForces.': { noun: 'point force', idsOf: (options) => pointForceIdsOf(options) },
    'regions.': { noun: 'region', idsOf: (options) => regionIdsOf(options) },
    'externalForces.pointForceFactors.': { noun: 'point force', idsOf: (options) => pointForceIdsOf(options) },
}

const ID_SEGMENT = '<id>'

/** The id of a path with an open segment, which the animation must declare; `undefined` for one without. */
const assertOpenSegment = (
    entry: OptionPathEntry,
    path: string,
    options: ParticleAnimationOptions,
): string | undefined => {
    const at = entry.path.indexOf(ID_SEGMENT)
    if (at < 0) return undefined
    const prefix = entry.path.slice(0, at)
    const suffix = entry.path.slice(at + ID_SEGMENT.length)
    const id = path.slice(prefix.length, path.length - suffix.length)
    const { noun, idsOf } = OPEN_SEGMENTS[prefix]
    const declared = idsOf(options)
    if (!declared.includes(id)) {
        throw new PerseonConfigError(`${path}: the animation declares no ${noun} '${id}'. ${listed(declared)}`, path)
    }
    return id
}

/** `pointForces.<id>` and `regions.<id>`: a whole registry entry, which carries its own id. */
const isWholeRecord = (entry: OptionPathEntry) => entry.kind === 'record' && entry.path.endsWith(ID_SEGMENT)

/** The id inside a whole point force or region is the one in the path. */
const assertRecordId = (path: string, config: unknown, id: string) => {
    const own = (config as { id?: unknown }).id
    if (own !== id) {
        throw new PerseonConfigError(
            `${path}: the config's id (${JSON.stringify(own)}) must be '${id}', the one in the path`,
            `${path}.id`,
        )
    }
}

/** What a layer or emitter node names by id: a region, an event, a point force. */
const assertReferences = (catalogPath: string, path: string, config: unknown, options: ParticleAnimationOptions) => {
    if (catalogPath === 'kill') {
        const regionId = (config as { regionId: string }).regionId
        const declared = regionIdsOf(options)
        if (!declared.includes(regionId)) {
            throw new PerseonConfigError(
                `${path}.regionId: the animation declares no region '${regionId}'. ${listed(declared)}`,
                `${path}.regionId`,
            )
        }
    } else if (catalogPath === 'events' || catalogPath === 'eventBindings') {
        const declared = options.events ?? []
        for (const eventName of Object.keys(config as object)) {
            if (declared.includes(eventName)) continue
            throw new PerseonConfigError(
                `${path}['${eventName}']: the animation declares no event '${eventName}'. ${listed(declared)}`,
                `${path}['${eventName}']`,
            )
        }
    } else if (catalogPath === 'externalForces.pointForceFactors') {
        const declared = pointForceIdsOf(options)
        for (const id of Object.keys(config as object)) {
            if (declared.includes(id)) continue
            throw new PerseonConfigError(
                `${path}.${id}: the animation declares no point force '${id}'. ${listed(declared)}`,
                `${path}.${id}`,
            )
        }
    }
}

// ─── Locals ──────────────────────────────────────────────────────────────────

/**
 * A root local: a config of its own (Fixed, Range, List, Linked) or, for a
 * `'label'` local, one of its labels. Checked as the load checks the locals
 * (cycles first, so a Linked to itself reads as the cycle it is), against its
 * declared domain, and with the scope rule.
 */
const prepareLocal = (id: string, copy: unknown, context: SetContext): unknown => {
    const { options } = context
    const label = `param('${id}')`
    const locals = options.localParameters ?? []
    const declaration = localDeclarationOf(id, options)

    if (typeof copy === 'string') return prepareLabel(label, id, copy, declaration)

    const replaced = locals.map((parameter) =>
        parameter.id === id ? { ...parameter, value: copy as CustomParameterValue } : parameter,
    )
    try {
        assertNoGlobalParameterCycles(replaced)
    } catch (error) {
        if (!(error instanceof PerseonConfigError)) throw error
        throw new PerseonConfigError(`${label}: ${error.message}`, id, { cause: error })
    }

    const domain = localDomainOf(declaration)
    const sanitize = sanitizeSpawnNumber(domain)
    validating(id, () => {
        assertFiniteNumbers(id, copy)
        assertPlainSpawnNumber(id, sanitize(copy) as never, domain, [id])
    })
    const scope = declaration.sampleScope ?? 'playback'
    for (const sourceId of linkedSourcesOf(copy, 'spawnRate')) {
        assertSource(label, sourceId, scope, `a '${scope}' local`, options, id)
    }
    const withLocal = { ...options, localParameters: replaced }
    for (const emitter of options.emitters ?? []) {
        for (const layer of ParameterCompiler.extractParticleOptionsList(emitter.particles)) {
            assertLayerOrder(layer, withLocal, label, id)
        }
    }

    const sanitized = sanitize(copy)
    if (!sameData(copy, sanitized)) reportClip(`local:${id}`, label, id, context.diagnostics)
    // A `'discrete'` or `'label'` local holds whole numbers: what came with decimals is rounded, as the load rounds it.
    const whole = wholeNumberStrategy(customValueBoundsOf(declaration), sanitized)
    if (whole !== sanitized) {
        context.diagnostics.warnOnce(
            `set-round:local:${id}`,
            `${label}: a '${declaration.type}' local holds whole numbers; its values with decimals were rounded to the nearest one`,
            id,
        )
    }
    return whole
}

/**
 * The declaration of the root local `id` of `options`: what `param(id)` of an
 * instance or of an animation reaches. Throws a `PerseonConfigError` that lists
 * the declared locals, or says that `id` is a global, which is not set there.
 */
export const localDeclarationOf = (id: string, options: ParticleAnimationOptions): CustomParameterOption => {
    const locals = options.localParameters ?? []
    const declaration = locals.find((parameter) => parameter.id === id)
    if (declaration !== undefined) return declaration
    const declared = listed(locals.map((parameter) => parameter.id))
    const global = (options.globalParameters ?? []).some((parameter) => parameter.id === id)
    const what = global
        ? `'${id}' is a global, which the game sets (setGlobalParameter)`
        : 'the animation declares no such local'
    throw new PerseonConfigError(`param('${id}'): ${what}. ${declared}`, id)
}

/**
 * The key and message that tell, once per local, that a number set at it was
 * clipped to its domain: what `prepareSet` reports for a config, for the
 * number that pins a local (`param(id).set(n)`).
 */
export const localClipReport = (id: string): { key: string; message: string } => ({
    key: clipKey(`local:${id}`),
    message: clipMessage(`param('${id}')`),
})

/** What bounds a local's value, as the load holds it (`assertParameterValue`). */
export const localDomainOf = (declaration: CustomParameterOption): NumericDomain => {
    if (!Array.isArray(declaration.domain)) return declaration.domain
    const { min } = CUSTOM_PARAMETER_DOMAINS.labelIndex
    return { ...CUSTOM_PARAMETER_DOMAINS.labelIndex, max: Math.max(min, declaration.domain.length - 1) }
}

/**
 * A label as a config fixes a `'label'` local: one of the labels it declares,
 * as `sanitizeCustomValue` reads it. A config is checked whole before it is
 * taken, so here a label of a local of another type, or one it does not
 * declare, is an error. A handle never brings one here: `param(id).set(label)`
 * pins through `localValueOf`, which tells it and keeps the local's value.
 */
const prepareLabel = (label: string, id: string, value: string, declaration: CustomParameterOption) => {
    const bounds = customValueBoundsOf(declaration)
    const { outcome } = sanitizeCustomValue(bounds, value, { value: 0, outcome: 'taken' })
    if (outcome === 'wrongType') {
        throw new PerseonConfigError(
            `${label}: a label fixes a 'label' local, and '${id}' is '${declaration.type}'`,
            id,
        )
    }
    if (outcome !== 'taken') {
        throw new PerseonConfigError(
            `${label}: '${value}' is not one of its labels. Labels: ${(bounds.labels ?? []).join(', ')}`,
            id,
        )
    }
    return value
}

// ─── Sources ─────────────────────────────────────────────────────────────────

const SCOPE_ORDER: readonly CustomParameterSampleScope[] = ['playback', 'emitter', 'particle']

/**
 * A source resolves (as it compiles: an exact declared name
 * first, then a catalog field) and is of the reader's scope or a wider one,
 * checked by `assertSourceScope` as the load checks it.
 * What does not resolve is an error in `set`, where the load only warns.
 */
const assertSource = (
    label: string,
    sourceId: string,
    readerScope: CustomParameterSampleScope,
    reader: string,
    options: ParticleAnimationOptions,
    path: string = label,
) => {
    const declared = declaredScopesOf(options)
    if (assertSourceScope(label, sourceId, readerScope, reader, declared, path) !== undefined) return
    const fields = SCOPE_ORDER.slice(0, SCOPE_ORDER.indexOf(readerScope) + 1).flatMap(
        (scope) => LINKED_SOURCE_CATALOG[scope],
    )
    throw new PerseonConfigError(
        `${label}: Linked source '${sourceId}' is neither a declared parameter nor a source field. ` +
            `${listed([...declared.keys()])} Fields: ${fields.join(', ')}`,
        path,
    )
}

// ─── Field cycles ────────────────────────────────────────────────────────────

/**
 * The live nodes of `layer` and the `'particle'` locals it reads do not read
 * each other in a cycle, as the compilation would find at load.
 */
const assertLayerOrder = (
    layer: ParticleLayerOptions,
    options: ParticleAnimationOptions,
    label: string,
    path: string,
) => {
    const locals = options.localParameters ?? []
    const read = new Set(localsReadBy(locals, layer).map((local) => local.id))
    const particleLocals = locals.filter((local) => local.sampleScope === 'particle' && read.has(local.id))
    try {
        buildProgramOrder(layer, declaredParameterNames(options), particleLocals)
    } catch (error) {
        if (!(error instanceof PerseonConfigError)) throw error
        throw new PerseonConfigError(`${label}: ${error.message}`, path, { cause: error })
    }
}

/** A copy of `root` with `value` at `segments`; what lies on the way is copied, the rest shared. */
const withNode = <T extends object>(root: T, segments: readonly string[], value: unknown): T => {
    const [head, ...rest] = segments
    const current = (root as Record<string, unknown>)[head]
    const next =
        rest.length === 0
            ? value
            : withNode(typeof current === 'object' && current !== null ? current : {}, rest, value)
    return { ...root, [head]: next }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const pointForceIdsOf = (options: ParticleAnimationOptions) =>
    (options.pointForces ?? []).map((pointForce) => pointForce.id)

const regionIdsOf = (options: ParticleAnimationOptions) => {
    const regions = options.regions === undefined ? [] : [options.regions].flat()
    return regions.map((region) => region.id)
}

/** The alternatives an error names. */
const listed = (ids: readonly string[]) => `Declared: ${ids.length > 0 ? ids.join(', ') : 'none'}.`

/**
 * Runs the load asserts on a config the dev wrote by hand: whatever else they
 * throw on it (a property read off a value of the wrong type) is a shape the
 * format does not have, and so a `PerseonConfigError` too.
 */
const validating = (path: string, run: () => void) => {
    try {
        run()
    } catch (error) {
        if (error instanceof PerseonConfigError) throw error
        throw new PerseonConfigError(`${path}: not a value this option takes`, path, { cause: error })
    }
}

const clipKey = (key: string) => `set-clip:${key}`
const clipMessage = (label: string) => `${label}: a number out of its domain was clipped to it`

/** Once per node; under `'throw'`, an error with the node's path. */
export const reportClip = (key: string, label: string, path: string, diagnostics: Diagnostics) =>
    diagnostics.warnOnce(clipKey(key), clipMessage(label), path)

const isPlainObject = (value: object) => {
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
}

/**
 * A copy of what the dev passed, made of plain objects and arrays. An object
 * of a class with `x` and `y` is a point and is read by name: its
 * getters are what a spread would miss. Any other is copied by its own keys,
 * as a spread would, for the validation to reject. An own `"__proto__"` key is
 * a `PerseonConfigError`.
 */
const normalizedCopy = (value: unknown, path: string, ancestors: Set<object> = new Set()): unknown => {
    if (typeof value !== 'object' || value === null) return value
    if (ancestors.has(value)) throw new PerseonConfigError(`${path}: the config contains itself`, path)
    ancestors.add(value)
    let copy: unknown
    if (Array.isArray(value)) {
        copy = value.map((item) => normalizedCopy(item, path, ancestors))
    } else {
        const point = !isPlainObject(value) && 'x' in value && 'y' in value
        const source = (point ? { x: value.x, y: value.y } : value) as Record<string, unknown>
        const fields: Record<string, unknown> = {}
        for (const key of Object.keys(source)) {
            // An own `"__proto__"` (what `JSON.parse` makes) would become the prototype of `fields`.
            if (key === '__proto__') {
                throw new PerseonConfigError(`${path}: the key "__proto__" is not allowed in a config`, path)
            }
            fields[key] = normalizedCopy(source[key], path, ancestors)
        }
        copy = fields
    }
    ancestors.delete(value)
    return copy
}

/** Whether two plain configs hold the same data: what `sanitize` clipped is where they differ. */
const sameData = (a: unknown, b: unknown): boolean => {
    if (a === b) return true
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
    const keysOfA = Object.keys(a)
    if (keysOfA.length !== Object.keys(b).length) return false
    return keysOfA.every((key) => sameData((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]))
}

const deepFreeze = <T>(value: T): T => {
    if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
        Object.freeze(value)
        for (const item of Object.values(value)) deepFreeze(item)
    }
    return value
}
