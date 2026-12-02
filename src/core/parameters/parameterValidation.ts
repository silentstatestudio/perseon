import type {
    CapsuleArea,
    CircleArea,
    ColorGradientDefinition,
    ColorRandomRange,
    ColorStop,
    CurveDefinition,
    CustomParameterOption,
    CustomParameterSampleScope,
    CustomParameterType,
    GlobalParameterOption,
    ModulatableNumber,
    ModulatedValue,
    ModulatorOptions,
    ModulatorShape,
    NumericDomain,
    ParameterLinkRelation,
    ParameterModifier,
    ParticleLimitStrategy,
    ParticleSpawnStrategy,
    RandomnessSeedMode,
    RandomValueListMode,
    EmitterOptions,
    ParticleAnimationOptions,
    ParticleLayerOptions,
    KillOptions,
    PointForceConfig,
    PointForceFalloff,
    PointForceMode,
    PointValue,
    PolygonArea,
    RandomValueList,
    RandomValueRange,
    RectangleArea,
    RingArea,
    ShapeArea,
    SpawnColor,
    SpawnNumber,
    SpawnPoint,
    SpawnPosition,
    SpawnVector,
    SpriteAnimationOptions,
    TextDomain,
    TextureElement,
    VectorValue,
} from '../types'
import { ANIMATION_FORMAT_VERSION } from '../types'
import { ParameterCompiler } from './ParameterCompiler'
import { LINKED_SOURCE_CATALOG } from './linkedSourceCatalog'
import { sourceIdOr } from './compiler/modifiers'
import { MODULATOR_TIME_ELAPSED_SOURCE } from './Modulator'
import { clamp } from '../utils'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import {
    COMMON_NUMERIC_DOMAINS,
    CUSTOM_PARAMETER_DOMAINS,
    EMITTER_OPTION_DOMAINS,
    EMITTER_PARAMETER_DOMAINS,
    MODIFIER_DOMAINS,
    MODULATOR_DOMAINS,
    PARAMETER_OPTION_DOMAINS,
    PARTICLE_OPTION_DOMAINS,
    PARTICLE_PARAMETER_DOMAINS,
    POINT_FORCE_DOMAINS,
    SPRITE_ANIMATION_DOMAINS,
    TEXT_DOMAINS,
    WHOLE_NUMBER_FIELDS,
} from './parametersDefinitions'
import { ParameterTypeChecker } from './ParameterTypeChecker'
import { EMITTER_EVENT_TRIGGERS, PARTICLE_EVENT_TRIGGERS } from '../events'
import { BLEND_MODE_CATALOG, isParticleBlendMode } from '../rendering/blendModeCatalog'

export const POINT_FORCE_MODES: readonly PointForceMode[] = ['attract', 'repel']
export const POINT_FORCE_FALLOFFS: readonly PointForceFalloff[] = ['none', 'linear', 'smooth']
const SELECTION_MODES: readonly RandomValueListMode[] = ['ordered', 'shuffle', 'random']
export const LIMIT_STRATEGIES: readonly ParticleLimitStrategy[] = ['preventNew', 'killOldest', 'killRandom']
export const SPAWN_STRATEGIES: readonly ParticleSpawnStrategy[] = ['front', 'back', 'random']
export const SEED_MODES: readonly RandomnessSeedMode[] = ['fixed', 'auto']
const SAMPLE_SCOPES: readonly CustomParameterSampleScope[] = ['playback', 'emitter', 'particle']
/** Every field a Linked can read: no parameter may take one of these names. */
const LINKED_SOURCE_PATHS: ReadonlySet<string> = new Set(Object.values(LINKED_SOURCE_CATALOG).flat())
/** The range a packed `0xRRGGBB` color number must sit in: `0` to `0xffffff` (24 bits, no alpha). It does not have to be an integer. */
export const COLOR_DOMAIN: NumericDomain = { min: 0, max: 0xffffff }

/**
 * What the animation declares and the layers and emitters refer to by name.
 * Passed to the layer and emitter asserts so they can check those references;
 * without it a reference cannot be checked and is left alone.
 */
export type DeclaredReferences = {
    eventNames: ReadonlySet<string>
    pointForceIds: ReadonlySet<string>
    /** The globals and locals, and where each is sampled: what a Linked's source scope is checked against. */
    parameterScopes: ReadonlyMap<string, CustomParameterSampleScope>
}

/**
 * The events, point forces and parameters an animation declares, as the
 * references to them are checked against.
 */
export const declaredReferencesOf = (options: ParticleAnimationOptions): DeclaredReferences => ({
    eventNames: new Set(options.events ?? []),
    pointForceIds: new Set((options.pointForces ?? []).map((pointForce) => pointForce.id)),
    parameterScopes: declaredScopesOf(options),
})

/** The declared names and where each is sampled: a global, on the playback. */
export const declaredScopesOf = (options: ParticleAnimationOptions): Map<string, CustomParameterSampleScope> =>
    new Map([
        ...(options.globalParameters ?? []).map((parameter) => [parameter.id, 'playback'] as const),
        ...(options.localParameters ?? []).map(
            (parameter) => [parameter.id, parameter.sampleScope ?? 'playback'] as const,
        ),
    ])

export const assertOneOf = (name: string, value: unknown, allowed: readonly string[]) => {
    if (typeof value !== 'string' || !allowed.includes(value)) {
        throw new PerseonConfigError(`Parameter ${name} must be one of ${allowed.join(', ')}`, name)
    }
}

const assertSelectionMode = (name: string, list: RandomValueList<unknown>) => {
    assertOneOf(`${name}.selectionMode`, list.selectionMode, SELECTION_MODES)
}

/**
 * What every random list shares, whatever it holds: a selection mode that exists
 * and at least one entry to select, since an empty list cannot be sampled.
 */
export const assertRandomList = (name: string, list: RandomValueList<unknown>) => {
    assertSelectionMode(name, list)
    if (list.values.length === 0) {
        throw new PerseonConfigError(`Parameter ${name}: RandomValueList must contain at least one entry`, name)
    }
}
const DEFAULT_POINT_FORCE_MODE: PointForceMode = 'attract'
const DEFAULT_POINT_FORCE_FALLOFF: PointForceFalloff = 'none'
const finiteOrZero = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

const assertFiniteNumber = (name: string, value: unknown) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new PerseonConfigError(`Parameter ${name}: Value must be a finite number (got ${String(value)})`, name)
    }
}

/**
 * A field that holds an object and is missing or `null`: reading its first
 * property would fail with no word about which field it is. Any other wrong
 * value is left to the checks of its own properties.
 */
const assertObjectPresent = (name: string, value: unknown, what: string) => {
    if (value === undefined || value === null) {
        throw new PerseonConfigError(`Parameter ${name} must be ${what}`, name)
    }
}

export const assertParameterDomain = (name: string, value: number, domain: NumericDomain) => {
    assertFiniteNumber(name, value)
    if (value < domain.min || value > domain.max) {
        throw new PerseonConfigError(
            `Parameter ${name}: Value ${value} is out of bounds for domain [${domain.min}, ${domain.max}]`,
            name,
        )
    }
}

/**
 * A value of a field that counts whole things (`WHOLE_NUMBER_FIELDS`), already
 * in its domain: a `PerseonConfigError` when it has decimals, naming the value
 * and what the field takes.
 */
export const assertWholeNumber = (name: string, value: number, domain: NumericDomain) => {
    if (Number.isInteger(value)) return
    throw new PerseonConfigError(
        `Parameter ${name}: must be a whole number from ${domain.min} to ${domain.max} (got ${value})`,
        name,
    )
}

/**
 * The numbers of a value of a field that counts whole things, as they come
 * (before they are clipped to the domain): a fixed number, the bounds of a
 * Range, the values of a List. A `PerseonConfigError` for the first one with
 * decimals. Anything else (a Linked, a value of the wrong shape) is left to the
 * field's own checks.
 */
export const assertWholeSpawnNumber = (name: string, value: unknown, domain: NumericDomain) => {
    if (typeof value === 'number') return assertWholeNumber(name, value, domain)
    if (typeof value !== 'object' || value === null) return
    if (ParameterTypeChecker.isRandomValueList(value)) {
        const entries = (value as RandomValueList<unknown>).values
        if (!Array.isArray(entries)) return
        for (let index = 0; index < entries.length; index++) {
            const entry = entries[index] as { value?: unknown } | undefined
            if (typeof entry?.value === 'number')
                assertWholeNumber(`${name}.values[${index}].value`, entry.value, domain)
        }
        return
    }
    if (ParameterTypeChecker.isRandomValueRange(value)) {
        const { min, max } = value as { min: unknown; max: unknown }
        if (typeof min === 'number') assertWholeNumber(`${name}.min`, min, domain)
        if (typeof max === 'number') assertWholeNumber(`${name}.max`, max, domain)
    }
}

/** `assertParameterDomain`, and for a field that counts whole things, `assertWholeNumber`. */
const assertFieldValue = (name: string, value: number, domain: NumericDomain, whole: boolean) => {
    assertParameterDomain(name, value, domain)
    if (whole) assertWholeNumber(name, value, domain)
}

/**
 * Throw if the supplied custom parameter list contains a Linked
 * cycle. A cycle exists when a Linked parameter's
 * `sourceParameterId` points (directly or transitively) back at
 * itself through other Linked custom parameters.
 *
 * Built-in sources (`lifeProgress`, `spawnRate`, particle field
 * names, etc.) are terminal — they don't form edges in the graph.
 * Only sources whose first path segment matches another custom
 * parameter's `id` produce an edge.
 *
 * Why it matters: Linked params evaluate every frame against
 * their source. A cycle doesn't loop infinitely (each frame runs
 * each sampler exactly once), but it produces self-referential
 * value behavior that's never what was intended. Catching
 * it at config-compile time turns a silent footgun into a clear
 * configuration error.
 *
 * Each node has at most one outgoing edge (Linked has a single
 * source), so detection reduces to chain-walking with a coloring
 * pass — no recursion required.
 */
export const assertNoGlobalParameterCycles = (parameters: CustomParameterOption[]): void => {
    // Build the id set first — only Linked sources that match a
    // member of this set count as graph edges.
    const knownIds = new Set<string>()
    for (const parameter of parameters) {
        if (parameter && parameter.id) knownIds.add(parameter.id)
    }

    // Adjacency: id → linked-source id (custom-param-only).
    const linkedSource: Map<string, string> = new Map()
    for (const parameter of parameters) {
        const value = parameter?.value
        if (!ParameterTypeChecker.isParameterLinkRelation(value)) continue
        const sourceId = (value as ParameterLinkRelation).sourceParameterId
        if (typeof sourceId !== 'string' || sourceId.length === 0) continue
        // The whole id: a local's name may hold dots, and a source resolves by its exact name.
        if (!knownIds.has(sourceId)) continue
        linkedSource.set(parameter.id, sourceId)
    }

    // Coloring pass: WHITE = unseen, GRAY = on current path,
    // BLACK = fully explored.
    const WHITE = 0,
        GRAY = 1,
        BLACK = 2
    const color: Map<string, number> = new Map()
    for (const id of knownIds) color.set(id, WHITE)

    for (const startId of knownIds) {
        if (color.get(startId) !== WHITE) continue
        const path: string[] = []
        let current: string | undefined = startId
        while (current !== undefined) {
            const state = color.get(current)
            if (state === BLACK) break
            if (state === GRAY) {
                // Found a back-edge into the current path — the
                // cycle is the suffix from `current` onwards plus
                // the closing edge back to `current`.
                const cycleStart = path.indexOf(current)
                const cyclePath = [...path.slice(cycleStart), current]
                throw new PerseonConfigError(
                    `Custom parameter Linked cycle: ${cyclePath.join(' → ')}`,
                    `ParticleAnimationOptions.localParameters['${current}']`,
                )
            }
            color.set(current, GRAY)
            path.push(current)
            current = linkedSource.get(current)
        }
        for (const id of path) color.set(id, BLACK)
    }
}

/** The scope each catalog field belongs to: what a Linked reading it has to be at least as narrow as. */
const CATALOG_FIELD_SCOPES: ReadonlyMap<string, CustomParameterSampleScope> = new Map(
    Object.entries(LINKED_SOURCE_CATALOG).flatMap(([scope, fields]) =>
        fields.map((field) => [field, scope as CustomParameterSampleScope] as const),
    ),
)

/**
 * Every source a config reads: a Linked's or a gradient's `sourceParameterId`,
 * a `paramRef` modifier's, and a modulator's `timeSource` other than the clock,
 * at any depth. A blank `sourceParameterId` reads `fallback`, as it compiles.
 */
export const linkedSourcesOf = (value: unknown, fallback: string, found: string[] = []): string[] => {
    if (typeof value !== 'object' || value === null) return found
    const node = value as Record<string, unknown>
    if (typeof node.sourceParameterId === 'string') found.push(sourceIdOr(node.sourceParameterId, fallback))
    if (typeof node.timeSource === 'string' && node.timeSource !== MODULATOR_TIME_ELAPSED_SOURCE) {
        found.push(node.timeSource)
    }
    for (const item of Object.values(node)) linkedSourcesOf(item, fallback, found)
    return found
}

/**
 * The scope rule, the one check the load and
 * `set` share: a node reads sources of its own scope or a wider one
 * (playback → emitter → particle). A source is matched by its exact declared
 * name first, as it resolves, then as a catalog field.
 * @param declared the declared names and their scopes (`declaredScopesOf`).
 * @returns the source's scope; `undefined` for one that does not resolve,
 * which is not this rule's business (the load warns, `set` refuses it).
 */
export const assertSourceScope = (
    label: string,
    sourceId: string,
    readerScope: CustomParameterSampleScope,
    reader: string,
    declared: ReadonlyMap<string, CustomParameterSampleScope>,
    path: string = label,
): CustomParameterSampleScope | undefined => {
    const local = declared.get(sourceId)
    const sourceScope = local ?? CATALOG_FIELD_SCOPES.get(sourceId)
    if (sourceScope === undefined || SAMPLE_SCOPES.indexOf(sourceScope) <= SAMPLE_SCOPES.indexOf(readerScope)) {
        return sourceScope
    }
    // Only a local can be narrower than a reader: a global is sampled on the playback.
    const what = local !== undefined ? `a '${sourceScope}' local` : `a field of the ${sourceScope}`
    throw new PerseonConfigError(
        `${label}: ${reader} reads sources of its scope or wider, and '${sourceId}' is ${what}`,
        path,
    )
}

/**
 * Throw if a Linked local reads a source of a narrower scope than its own:
 * a `'playback'` reads the
 * globals, other `'playback'` locals and the playback's fields; an
 * `'emitter'` also the `'emitter'` locals and the emitter's fields; a
 * `'particle'` anything. A blank source is read as the one it falls back to
 * (`spawnRate`, as `compileScopeLinkedParameter` reads it).
 */
export const assertLocalScopes = (parameters: readonly CustomParameterOption[]): void => {
    const declared = new Map<string, CustomParameterSampleScope>()
    for (const parameter of parameters) declared.set(parameter.id, parameter.sampleScope ?? 'playback')

    for (const parameter of parameters) {
        const scope = parameter.sampleScope ?? 'playback'
        const path = `ParticleAnimationOptions.localParameters['${parameter.id}'].value.sourceParameterId`
        for (const sourceId of linkedSourcesOf(parameter.value, 'spawnRate')) {
            assertSourceScope(path, sourceId, scope, `a '${scope}' local`, declared)
        }
    }
}

/**
 * Throw if a node of an emitter reads a source narrower than the emitter: a
 * field or a local of the particle. Every option
 * of the emitter but its layers, which are the particle's, is such a node.
 */
const assertEmitterSources = (
    options: EmitterOptions,
    parameterScopes: ReadonlyMap<string, CustomParameterSampleScope>,
    prefix: string,
) => {
    for (const [group, nodes] of Object.entries(options)) {
        if (group === 'particles' || typeof nodes !== 'object' || nodes === null) continue
        for (const [key, node] of Object.entries(nodes as Record<string, unknown>)) {
            const label = `${prefix}.${group}.${key}`
            for (const sourceId of linkedSourcesOf(node, 'spawnRate')) {
                assertSourceScope(label, sourceId, 'emitter', 'an emitter option', parameterScopes)
            }
        }
    }
}

/**
 * The id of an emitter, a region or a point force is one segment of an
 * `option()` path, so it takes no dot. Parameters keep theirs:
 * they are read with `param(id)`, never in a path.
 */
export const assertIdHasNoDot = (name: string, id: string) => {
    if (id.includes('.')) {
        throw new PerseonConfigError(
            `Name ${name}: '${id}' must not contain a dot, as it is a segment of an option path`,
            name,
        )
    }
}

/**
 * Strict check that a name conforms to its `TextDomain`: a string whose length
 * (measured after trimming when the domain trims) sits within
 * [minLength, maxLength]. Throws like the numeric asserts so a malformed config
 * fails loudly at the boundary instead of silently truncating downstream.
 */
export const assertName = (name: string, value: string, domain: TextDomain = TEXT_DOMAINS.name) => {
    if (typeof value !== 'string') {
        throw new PerseonConfigError(`Name ${name}: must be a string`, name)
    }
    const length = (domain.trim ? value.trim() : value).length
    if (length < domain.minLength) {
        throw new PerseonConfigError(`Name ${name}: must be at least ${domain.minLength} character(s)`, name)
    }
    if (length > domain.maxLength) {
        throw new PerseonConfigError(`Name ${name}: must be ${domain.maxLength} characters or fewer`, name)
    }
}

/**
 * The value space a curve's axes live in. Curves are not all normalized:
 *   - a probability `distribution` and a modulator's custom waveform map a 0..1
 *     progress to a 0..1 output, so both axes are `curveAxis`
 *   - a link relation's `transferFunction` maps REAL source values to REAL
 *     target values, so its axes are those parameters' own domains.
 */
export type CurveAxisDomains = { x: NumericDomain; y: NumericDomain }

const NORMALIZED_CURVE_DOMAINS: CurveAxisDomains = {
    x: PARAMETER_OPTION_DOMAINS.curveAxis,
    y: PARAMETER_OPTION_DOMAINS.curveAxis,
}

export const assertCurveDefinition = (
    name: string,
    curve: CurveDefinition,
    domains: CurveAxisDomains = NORMALIZED_CURVE_DOMAINS,
) => {
    // Only what would otherwise fail on a property read: any other wrong shape keeps the checks below.
    if (typeof curve !== 'object' || curve === null || Array.isArray(curve)) {
        throw new PerseonConfigError(
            `Parameter ${name} must be a CurveDefinition object { points, segmentBends }`,
            name,
        )
    }
    if (curve.points === undefined || curve.points === null) {
        throw new PerseonConfigError(`Parameter ${name}.points must be an array of points`, `${name}.points`)
    }
    if (curve.segmentBends === undefined || curve.segmentBends === null) {
        throw new PerseonConfigError(
            `Parameter ${name}.segmentBends must be an array of numbers`,
            `${name}.segmentBends`,
        )
    }
    if (curve.segmentBends.length !== Math.max(0, curve.points.length - 1)) {
        throw new PerseonConfigError(`Parameter ${name}: segmentBends length must be points.length - 1`, name)
    }
    if (!Array.isArray(curve.points)) {
        throw new PerseonConfigError(`Parameter ${name}.points must be an array of points`, `${name}.points`)
    }
    if (!Array.isArray(curve.segmentBends)) {
        throw new PerseonConfigError(
            `Parameter ${name}.segmentBends must be an array of numbers`,
            `${name}.segmentBends`,
        )
    }

    curve.points.forEach((point, index) => {
        assertParameterDomain(`${name}.points[${index}].x`, point.x, domains.x)
        assertParameterDomain(`${name}.points[${index}].y`, point.y, domains.y)
    })

    curve.segmentBends.forEach((bend, index) => {
        assertParameterDomain(`${name}.segmentBends[${index}]`, bend, PARAMETER_OPTION_DOMAINS.curveSegmentBend)
    })
}

export const assertParameterModifiers = (name: string, modifiers: ParameterModifier[]) => {
    modifiers.forEach((modifier, index) => {
        const label = `${name}[${index}]`
        if (modifier.blend !== 'add' && modifier.blend !== 'multiply') {
            throw new PerseonConfigError(`Parameter ${label}.blend must be 'add' or 'multiply'`, `${label}.blend`)
        }
        assertParameterDomain(`${label}.strength`, modifier.strength, MODIFIER_DOMAINS.strength)
        const source = modifier.source
        if (!source || typeof source !== 'object') {
            throw new PerseonConfigError(`Parameter ${label}.source must be an object`, `${label}.source`)
        }
        if (source.type === 'paramRef') {
            if (typeof source.sourceParameterId !== 'string' || source.sourceParameterId.length === 0) {
                throw new PerseonConfigError(
                    `Parameter ${label}.source.sourceParameterId must be a non-empty string`,
                    `${label}.source.sourceParameterId`,
                )
            }
        } else if (source.type === 'modulator') {
            assertModulatorOptions(`${label}.source.modulator`, source.modulator)
        } else {
            throw new PerseonConfigError(
                `Parameter ${label}.source.type must be 'paramRef' or 'modulator'`,
                `${label}.source.type`,
            )
        }
    })
}

// An object keyed by the type, so a shape added to `ModulatorShape` is a compile error here until it is listed.
const MODULATOR_SHAPE_KEYS: Record<ModulatorShape, true> = {
    sine: true,
    square: true,
    sawtooth: true,
    triangle: true,
    noise: true,
    custom: true,
}
const MODULATOR_SHAPES: readonly string[] = Object.keys(MODULATOR_SHAPE_KEYS)

export const assertModulatorOptions = (name: string, modulator: ModulatorOptions) => {
    if (!modulator || typeof modulator !== 'object') {
        throw new PerseonConfigError(`Parameter ${name} must be a ModulatorOptions object`, name)
    }
    // Required by the type, with no default to fall back on: an unknown or missing shape would otherwise be a sine.
    assertOneOf(`${name}.shape`, modulator.shape, MODULATOR_SHAPES)
    if (
        modulator.timeSource !== undefined &&
        (typeof modulator.timeSource !== 'string' || modulator.timeSource.trim().length === 0)
    ) {
        throw new PerseonConfigError(
            `Parameter ${name}.timeSource must be a non-empty string when defined`,
            `${name}.timeSource`,
        )
    }
    assertParameterDomain(`${name}.frequency`, modulator.frequency, MODULATOR_DOMAINS.frequency)
    assertParameterDomain(`${name}.amplitude`, modulator.amplitude, MODULATOR_DOMAINS.amplitude)
    assertParameterDomain(`${name}.offset`, modulator.offset, MODULATOR_DOMAINS.offset)
    assertParameterDomain(`${name}.phase`, modulator.phase, MODULATOR_DOMAINS.phase)
    if (modulator.shape === 'custom' && modulator.curve) {
        assertCurveDefinition(`${name}.curve`, modulator.curve)
    }
}

/**
 * A sprite sheet's own numbers. `startFrame`'s upper bound depends on the frame
 * count, which only exists here — the domain alone cannot express it.
 */
export const assertSpriteAnimationOptions = (name: string, sprite: SpriteAnimationOptions) => {
    if (!Array.isArray(sprite.textures) || sprite.textures.length === 0) {
        throw new PerseonConfigError(
            `Parameter ${name}: SpriteAnimationOptions must declare at least one texture`,
            name,
        )
    }
    sprite.textures.forEach((frame, index) => {
        if (typeof frame !== 'string' || frame.length === 0) {
            throw new PerseonConfigError(
                `Parameter ${name}.textures[${index}] must be a non-empty source string`,
                `${name}.textures[${index}]`,
            )
        }
    })
    if (sprite.animationLoop !== undefined && typeof sprite.animationLoop !== 'boolean') {
        throw new PerseonConfigError(
            `Parameter ${name}.animationLoop must be a boolean when defined`,
            `${name}.animationLoop`,
        )
    }
    if (sprite.animationFPS !== undefined) {
        assertFieldValue(
            `${name}.animationFPS`,
            sprite.animationFPS,
            SPRITE_ANIMATION_DOMAINS.animationFPS,
            WHOLE_NUMBER_FIELDS.has('animationFPS'),
        )
    }
    if (sprite.startFrame !== undefined) {
        assertFieldValue(
            `${name}.startFrame`,
            sprite.startFrame,
            SPRITE_ANIMATION_DOMAINS.startFrame,
            WHOLE_NUMBER_FIELDS.has('startFrame'),
        )
        if (sprite.startFrame >= sprite.textures.length) {
            throw new PerseonConfigError(
                `Parameter ${name}.startFrame: frame ${sprite.startFrame} is out of range for ${sprite.textures.length} texture(s)`,
                `${name}.startFrame`,
            )
        }
    }
}

export const assertTextureElement = (name: string, texture: TextureElement) => {
    if (typeof texture === 'string') {
        return
    }
    if (!texture || typeof texture !== 'object') {
        throw new PerseonConfigError(
            `Parameter ${name}: a texture must be a source string or a SpriteAnimationOptions object`,
            name,
        )
    }
    assertSpriteAnimationOptions(name, texture as SpriteAnimationOptions)
}

/**
 * @param whole whether the field counts whole things (`WHOLE_NUMBER_FIELDS`): its fixed value, the bounds
 * of its Range and the values of its List must then be whole numbers. A Linked is worked out while it plays.
 */
export const assertSpawnNumber = (
    name: string,
    value: ModulatableNumber,
    domain: NumericDomain,
    ownParameterIds?: string[],
    whole: boolean = false,
) => {
    if (ParameterTypeChecker.isModulatedValue(value)) {
        const modulated = value as ModulatedValue
        if (ParameterTypeChecker.isModulatedValue(modulated.base)) {
            throw new PerseonConfigError(
                `Parameter ${name}.base: the base of a modulated value is a number, a Range, a List or a Linked, not another modulated value`,
                `${name}.base`,
            )
        }
        assertSpawnNumber(`${name}.base`, modulated.base, domain, ownParameterIds, whole)
        assertParameterModifiers(`${name}.modifiers`, modulated.modifiers)
        return
    }
    if (ParameterTypeChecker.isParameterLinkRelation(value)) {
        assertParameterLinkRelation(name, value as ParameterLinkRelation, ownParameterIds, domain)
    } else if (ParameterTypeChecker.isRandomValueList(value)) {
        const randomListValue = value as RandomValueList<number>

        assertRandomList(name, randomListValue)

        // A loop, not a closure over `name` and `domain`: V8 would build its context on every call, and a
        // shortcut validates a plain number here every frame.
        const entries = randomListValue.values
        for (let index = 0; index < entries.length; index++) {
            const v = entries[index]
            assertParameterDomain(
                `${name}.values[${index}].weight`,
                v.weight ?? 1,
                PARAMETER_OPTION_DOMAINS.randomListWeight,
            )
            assertFieldValue(`${name}.values[${index}].value`, v.value, domain, whole)
        }
    } else if (ParameterTypeChecker.isRandomValueRange(value)) {
        const randomRangeValue = value as RandomValueRange
        if (randomRangeValue.distribution) {
            assertCurveDefinition(`${name}.distribution`, randomRangeValue.distribution)
        }
        assertFieldValue(`${name}.min`, randomRangeValue.min, domain, whole)
        assertFieldValue(`${name}.max`, randomRangeValue.max, domain, whole)
        if (randomRangeValue.min > randomRangeValue.max) {
            throw new PerseonConfigError(
                `Parameter ${name}.min (${randomRangeValue.min}) must not exceed max (${randomRangeValue.max})`,
                `${name}.min`,
            )
        }
    } else {
        assertFieldValue(name, value as number, domain, whole)
    }
}

export const assertSpawnPosition = (
    name: string,
    value: SpawnPosition,
    domains: { x: NumericDomain; y: NumericDomain },
    ownParameterIds?: { x?: string[]; y?: string[] },
) => {
    if (ParameterTypeChecker.isRandomValueList(value)) {
        const randomListValue = value as RandomValueList<PointValue>

        assertRandomList(name, randomListValue)
        randomListValue.values.forEach((v, index) => {
            assertParameterDomain(
                `${name}.values[${index}].weight`,
                v.weight ?? 1,
                PARAMETER_OPTION_DOMAINS.randomListWeight,
            )
            assertObjectPresent(`${name}.values[${index}].value`, v.value, 'a point { x, y }')
            assertParameterDomain(`${name}.values[${index}].value.x`, v.value.x, domains.x)
            assertParameterDomain(`${name}.values[${index}].value.y`, v.value.y, domains.y)
        })
    } else if (ParameterTypeChecker.isPointValue(value)) {
        const separated = value as { x: SpawnNumber; y: SpawnNumber }
        assertSpawnNumber(`${name}.x`, separated.x, domains.x, ownParameterIds?.x)
        assertSpawnNumber(`${name}.y`, separated.y, domains.y, ownParameterIds?.y)
    } else {
        assertShapeArea(name, value as ShapeArea)
    }
}

export const assertSpawnVector = (
    name: string,
    vector: SpawnVector,
    domains: { magnitude: NumericDomain; angle: NumericDomain },
    ownParameterIds?: { angle?: string[]; magnitude?: string[] },
) => {
    if (ParameterTypeChecker.isRandomValueList(vector)) {
        const randomListValue = vector as RandomValueList<VectorValue>

        assertRandomList(name, randomListValue)
        randomListValue.values.forEach((v, index) => {
            assertParameterDomain(
                `${name}.values[${index}].weight`,
                v.weight ?? 1,
                PARAMETER_OPTION_DOMAINS.randomListWeight,
            )
            assertObjectPresent(`${name}.values[${index}].value`, v.value, 'a vector { angle, magnitude }')
            assertParameterDomain(`${name}.values[${index}].value.angle`, v.value.angle, domains.angle)
            assertParameterDomain(`${name}.values[${index}].value.magnitude`, v.value.magnitude, domains.magnitude)
        })
    } else if (ParameterTypeChecker.isVectorValue(vector)) {
        const separated = vector as { angle: SpawnNumber; magnitude: SpawnNumber }
        assertSpawnNumber(`${name}.angle`, separated.angle, domains.angle, ownParameterIds?.angle)
        assertSpawnNumber(`${name}.magnitude`, separated.magnitude, domains.magnitude, ownParameterIds?.magnitude)
    } else {
        throw new PerseonConfigError(`Parameter ${name}: Invalid SpawnVector value`, name)
    }
}

export const assertSpawnPoint = (
    name: string,
    point: SpawnPoint,
    domains: { x: NumericDomain; y: NumericDomain },
    ownParameterIds?: { x?: string[]; y?: string[] },
) => {
    if (ParameterTypeChecker.isRandomValueList(point)) {
        const randomListValue = point as RandomValueList<PointValue>
        assertRandomList(name, randomListValue)
        randomListValue.values.forEach((v, index) => {
            assertParameterDomain(
                `${name}.values[${index}].weight`,
                v.weight ?? 1,
                PARAMETER_OPTION_DOMAINS.randomListWeight,
            )
            assertObjectPresent(`${name}.values[${index}].value`, v.value, 'a point { x, y }')
            assertParameterDomain(`${name}.values[${index}].value.x`, v.value.x, domains.x)
            assertParameterDomain(`${name}.values[${index}].value.y`, v.value.y, domains.y)
        })
    } else if (ParameterTypeChecker.isPointValue(point)) {
        const separated = point as { x: SpawnNumber; y: SpawnNumber }
        assertSpawnNumber(`${name}.x`, separated.x, domains.x, ownParameterIds?.x)
        assertSpawnNumber(`${name}.y`, separated.y, domains.y, ownParameterIds?.y)
    } else {
        throw new PerseonConfigError(`Parameter ${name}: Invalid SpawnPoint value`, name)
    }
}

/**
 * Scale's `value/velocity/acceleration` accept the dual `SpawnNumber | SpawnPoint`.
 * SpawnNumber → uniform scalar applied to both axes; SpawnPoint → per-axis values.
 */
export const assertScaleValue = (
    name: string,
    value: ModulatableNumber | SpawnPoint,
    domains: { x: NumericDomain; y: NumericDomain },
    ownParameterIds?: { x?: string[]; y?: string[] },
) => {
    if (ParameterTypeChecker.isSpawnNumber(value)) {
        // Uniform scalar: applies to both axes, so check against both IDs
        const uniformIds = [...(ownParameterIds?.x ?? []), ...(ownParameterIds?.y ?? [])]
        assertSpawnNumber(name, value as ModulatableNumber, domains.x, uniformIds.length > 0 ? uniformIds : undefined)
    } else {
        assertSpawnPoint(name, value as SpawnPoint, domains, ownParameterIds)
    }
}

/**
 * `assertSpawnNumber` for a value only the layers modulate: an emitter value or a
 * local. The `{ base, modifiers }` wrapper is a layer's, and nothing else
 * compiles it, so here it would load and be read as no value at all.
 * Not a flag of `assertSpawnNumber`, which a shortcut runs on a number every frame.
 */
export const assertPlainSpawnNumber = (
    name: string,
    value: ModulatableNumber,
    domain: NumericDomain,
    ownParameterIds?: string[],
    whole: boolean = false,
) => {
    if (typeof value !== 'number' && ParameterTypeChecker.isModulatedValue(value)) {
        throw new PerseonConfigError(
            `Parameter ${name}: a modulated value ({ base, modifiers }) is only taken by a particle layer; use a number, a Range, a List or a Linked`,
            name,
        )
    }
    assertSpawnNumber(name, value, domain, ownParameterIds, whole)
}

/**
 * @param name the key of the field's domain.
 * @param path where the field sits in the file, for the error; the key by default.
 */
export const assertEmitterNumberParameter = (name: string, value: SpawnNumber, path: string = name) => {
    const parameterDomain =
        (EMITTER_OPTION_DOMAINS as Record<string, NumericDomain>)[name] ||
        (EMITTER_PARAMETER_DOMAINS as Record<string, NumericDomain>)[name]

    if (!parameterDomain) {
        throw new Error(`No domain defined for emitter parameter ${name}`)
    }

    assertPlainSpawnNumber(path, value, parameterDomain, [name], WHOLE_NUMBER_FIELDS.has(name))
}

/**
 * A capacity, seed or performance field: typed `number`, so a plain number in
 * its domain and nothing else. A Range, a List or a Linked here would load and
 * be read as a number that is not one.
 */
export const assertEmitterOptionNumber = (
    name: keyof typeof EMITTER_OPTION_DOMAINS,
    value: unknown,
    path: string = name,
) => {
    if (typeof value !== 'number') {
        const got = typeof value === 'object' && value !== null ? 'an object' : String(value)
        throw new PerseonConfigError(`Parameter ${path}: must be a plain number (got ${got})`, path)
    }
    assertFieldValue(path, value, EMITTER_OPTION_DOMAINS[name], WHOLE_NUMBER_FIELDS.has(name))
}

const assertEmitterPlainNumber = (name: string, value: unknown, path: string = name) => {
    const parameterDomain = (EMITTER_PARAMETER_DOMAINS as Record<string, NumericDomain>)[name]

    if (!parameterDomain) {
        throw new Error(`No domain defined for emitter parameter ${name}`)
    }

    assertParameterDomain(path, value as number, parameterDomain)
}

export const assertParticleNumberParameter = (name: string, value: ModulatableNumber, path: string = name) => {
    const parameterDomain =
        (PARTICLE_OPTION_DOMAINS as Record<string, NumericDomain>)[name] ||
        (PARTICLE_PARAMETER_DOMAINS as Record<string, NumericDomain>)[name]

    if (!parameterDomain) {
        throw new Error(`No domain defined for particle parameter ${name}`)
    }

    assertSpawnNumber(path, value, parameterDomain, [name])
}

const CUSTOM_PARAMETER_TYPE_DOMAINS: Record<CustomParameterType, NumericDomain> = {
    continuous: CUSTOM_PARAMETER_DOMAINS.continuous,
    discrete: CUSTOM_PARAMETER_DOMAINS.discrete,
    label: CUSTOM_PARAMETER_DOMAINS.labelIndex,
}

/**
 * A custom parameter carries its OWN domain, so it is validated in two steps:
 * the declared domain must sit inside what its type allows, and the value must
 * sit inside the declared domain. The value uses the full SpawnNumber system
 * (Fixed / Range / List / Linked), not just a scalar.
 */
export const assertCustomParameterOption = (label: string, parameter: CustomParameterOption) => {
    assertParameterName(label, parameter.id)
    if (parameter.sampleScope !== undefined) {
        assertOneOf(`${label}.sampleScope`, parameter.sampleScope, SAMPLE_SCOPES)
    }
    assertParameterValue(label, parameter)
}

/**
 * A global holds one value the game sets: a plain number (the label index for a
 * `'label'` global) inside its own domain. Anything with modes is a local.
 */
export const assertGlobalParameterOption = (label: string, parameter: GlobalParameterOption) => {
    assertParameterName(label, parameter.id)
    if (typeof parameter.value !== 'number') {
        throw new PerseonConfigError(
            `${label}.value: a global parameter holds a single number, without modes (got ${JSON.stringify(parameter.value)})`,
            `${label}.value`,
        )
    }
    assertParameterValue(label, parameter)
}

/**
 * A parameter's public name: any text of 1 to 50 characters. It is
 * what the game and every `sourceParameterId` address the parameter by.
 */
const assertParameterName = (label: string, id: string) => {
    assertName(`${label}.id`, id)
    if (id.trim().length === 0) {
        throw new PerseonConfigError(`Name ${label}.id: a parameter name must not be empty`, `${label}.id`)
    }
}

/** What a global and a local share: label, type, domain, and a value inside it. */
const assertParameterValue = (label: string, parameter: CustomParameterOption | GlobalParameterOption) => {
    assertName(`${label}.label`, parameter.label)
    const typeDomain = CUSTOM_PARAMETER_TYPE_DOMAINS[parameter.type]
    if (!typeDomain) {
        throw new PerseonConfigError(`${label}: unknown custom parameter type '${parameter.type}'`, label)
    }

    // A 'label' parameter's value indexes into its own list of labels, so the
    // list length — not a NumericDomain — is what bounds it. An EMPTY list is a
    // valid editing state (a label parameter is born with no labels), and it
    // pins the only legal index to 0 rather than making the parameter invalid.
    if (parameter.type === 'label') {
        if (!Array.isArray(parameter.domain)) {
            throw new PerseonConfigError(
                `${label}: a 'label' custom parameter must declare a label list as its domain`,
                label,
            )
        }
        parameter.domain.forEach((entry, index) => {
            if (typeof entry !== 'string') {
                throw new PerseonConfigError(
                    `${label}.domain[${index}]: a label must be a string`,
                    `${label}.domain[${index}]`,
                )
            }
        })
        assertPlainSpawnNumber(
            label,
            parameter.value,
            {
                ...typeDomain,
                max: Math.max(typeDomain.min, parameter.domain.length - 1),
            },
            [parameter.id],
        )
        return
    }

    if (!parameter.domain || Array.isArray(parameter.domain)) {
        throw new PerseonConfigError(
            `${label}: a '${parameter.type}' custom parameter must declare a NumericDomain as its domain`,
            label,
        )
    }
    if (parameter.domain.min > parameter.domain.max) {
        throw new PerseonConfigError(
            `${label}.domain: min (${parameter.domain.min}) must not exceed max (${parameter.domain.max})`,
            `${label}.domain`,
        )
    }
    assertParameterDomain(`${label}.domain.min`, parameter.domain.min, typeDomain)
    assertParameterDomain(`${label}.domain.max`, parameter.domain.max, typeDomain)
    assertPlainSpawnNumber(label, parameter.value, parameter.domain, [parameter.id])
}

const MIN_POLYGON_POINTS = 3

export const assertShapeArea = (name: string, area: ShapeArea) => {
    if (ParameterTypeChecker.isRectangleArea(area)) {
        const rect = area as RectangleArea
        assertObjectPresent(`${name}.center`, rect.center, 'a point { x, y }')
        assertParameterDomain(`${name}.center.x`, rect.center.x, PARAMETER_OPTION_DOMAINS.areaCoordinate)
        assertParameterDomain(`${name}.center.y`, rect.center.y, PARAMETER_OPTION_DOMAINS.areaCoordinate)
        assertParameterDomain(`${name}.width`, rect.width, PARAMETER_OPTION_DOMAINS.areaSize)
        assertParameterDomain(`${name}.height`, rect.height, PARAMETER_OPTION_DOMAINS.areaSize)
        if (rect.rotation !== undefined) {
            assertParameterDomain(`${name}.rotation`, rect.rotation, PARAMETER_OPTION_DOMAINS.areaRotation)
        }
    } else if (ParameterTypeChecker.isCapsuleArea(area)) {
        const capsule = area as CapsuleArea
        assertObjectPresent(`${name}.center`, capsule.center, 'a point { x, y }')
        assertParameterDomain(`${name}.center.x`, capsule.center.x, PARAMETER_OPTION_DOMAINS.areaCoordinate)
        assertParameterDomain(`${name}.center.y`, capsule.center.y, PARAMETER_OPTION_DOMAINS.areaCoordinate)
        assertParameterDomain(`${name}.radius`, capsule.radius, PARAMETER_OPTION_DOMAINS.areaSize)
        assertParameterDomain(`${name}.length`, capsule.length, PARAMETER_OPTION_DOMAINS.areaSize)
        if (capsule.rotation !== undefined) {
            assertParameterDomain(`${name}.rotation`, capsule.rotation, PARAMETER_OPTION_DOMAINS.areaRotation)
        }
    } else if (ParameterTypeChecker.isRingArea(area)) {
        const ring = area as RingArea
        assertObjectPresent(`${name}.center`, ring.center, 'a point { x, y }')
        assertParameterDomain(`${name}.center.x`, ring.center.x, PARAMETER_OPTION_DOMAINS.areaCoordinate)
        assertParameterDomain(`${name}.center.y`, ring.center.y, PARAMETER_OPTION_DOMAINS.areaCoordinate)
        assertParameterDomain(`${name}.innerRadius`, ring.innerRadius, PARAMETER_OPTION_DOMAINS.areaSize)
        assertParameterDomain(`${name}.outerRadius`, ring.outerRadius, PARAMETER_OPTION_DOMAINS.areaSize)
        if (ring.innerRadius > ring.outerRadius) {
            throw new PerseonConfigError(
                `Parameter ${name}.innerRadius (${ring.innerRadius}) must not exceed outerRadius (${ring.outerRadius})`,
                `${name}.innerRadius`,
            )
        }
    } else if (ParameterTypeChecker.isCircleArea(area)) {
        const circle = area as CircleArea
        assertObjectPresent(`${name}.center`, circle.center, 'a point { x, y }')
        assertParameterDomain(`${name}.center.x`, circle.center.x, PARAMETER_OPTION_DOMAINS.areaCoordinate)
        assertParameterDomain(`${name}.center.y`, circle.center.y, PARAMETER_OPTION_DOMAINS.areaCoordinate)
        assertParameterDomain(`${name}.radius`, circle.radius, PARAMETER_OPTION_DOMAINS.areaSize)
    } else if (ParameterTypeChecker.isPolygonArea(area)) {
        const polygon = area as PolygonArea
        if (polygon.points.length < MIN_POLYGON_POINTS) {
            throw new PerseonConfigError(
                `Parameter ${name}.points: a polygon needs at least ${MIN_POLYGON_POINTS} points (got ${polygon.points.length})`,
                `${name}.points`,
            )
        }
        polygon.points.forEach((point, index) => {
            assertParameterDomain(`${name}.points[${index}].x`, point.x, PARAMETER_OPTION_DOMAINS.areaCoordinate)
            assertParameterDomain(`${name}.points[${index}].y`, point.y, PARAMETER_OPTION_DOMAINS.areaCoordinate)
        })
    } else {
        throw new PerseonConfigError(`Parameter ${name}: Invalid ShapeArea value`, name)
    }
}

/**
 * The source of a Linked or a gradient is read as text when it compiles, and a
 * falsy one (left out, `null`, `''`, `0`, `false`) reads the scope's default
 * source: that stays as it always loaded. Any other value that is not a string
 * could not be read as text, and is refused here.
 */
const assertSourceParameterId = (name: string, sourceParameterId: unknown) => {
    if (!sourceParameterId || typeof sourceParameterId === 'string') return
    throw new PerseonConfigError(
        `Parameter ${name}.sourceParameterId must be a string (got ${JSON.stringify(sourceParameterId)})`,
        `${name}.sourceParameterId`,
    )
}

/**
 * `targetDomain` is the domain of the parameter being driven — the transfer
 * curve's y axis outputs directly into it. The x axis is left permissive: it
 * lives in the source parameter's space, and the source is only resolved by id
 * at compile time (it may be a custom parameter with a user-defined domain).
 */
export const assertParameterLinkRelation = (
    name: string,
    value: ParameterLinkRelation,
    ownParameterIds?: string[],
    targetDomain?: NumericDomain,
) => {
    assertSourceParameterId(name, value.sourceParameterId)
    if (ownParameterIds !== undefined && ownParameterIds.includes(value.sourceParameterId)) {
        throw new PerseonConfigError(
            `Parameter ${name}: a parameter cannot link to itself (sourceParameterId '${value.sourceParameterId}')`,
            name,
        )
    }
    assertCurveDefinition(`${name}.transferFunction`, value.transferFunction, {
        x: COMMON_NUMERIC_DOMAINS.signedDecimal,
        y: targetDomain ?? COMMON_NUMERIC_DOMAINS.signedDecimal,
    })
}

/**
 * Validates the shared shape of a color gradient's stops. `positionDomain` is
 * optional because stop positions mean different things per mode:
 *   - Gradient (`ColorGradientDefinition`): positions live in the SOURCE
 *     parameter's value space (e.g. velocity magnitude 0..10000), whose range
 *     isn't known here — so only finiteness is checked.
 *   - Random Range (`ColorRandomRange`): positions are normalized to [0,1], so
 *     the caller passes that domain to enforce it.
 */
const assertColorStops = (name: string, stops: ColorStop[], positionDomain?: NumericDomain) => {
    if (!Array.isArray(stops) || stops.length < 2) {
        throw new PerseonConfigError(
            `Parameter ${name}: a color gradient must define at least 2 stops (got ${stops?.length ?? 0})`,
            name,
        )
    }
    stops.forEach((stop, index) => {
        if (!Array.isArray(stop) || stop.length !== 2) {
            throw new PerseonConfigError(
                `Parameter ${name}.stops[${index}]: a color stop must be a [position, color] pair`,
                `${name}.stops[${index}]`,
            )
        }
        if (typeof stop[0] !== 'number' || !Number.isFinite(stop[0])) {
            throw new PerseonConfigError(
                `Parameter ${name}.stops[${index}].position must be a finite number (got ${stop[0]})`,
                `${name}.stops[${index}].position`,
            )
        }
        // The compiled segments walk the stops in order: a stop before its predecessor reads the wrong colors.
        if (index > 0 && stop[0] < stops[index - 1][0]) {
            throw new PerseonConfigError(
                `Parameter ${name}.stops[${index}].position (${stop[0]}) must not be below the one before it (${stops[index - 1][0]})`,
                `${name}.stops[${index}].position`,
            )
        }
        assertParameterDomain(`${name}.stops[${index}].color`, stop[1], COLOR_DOMAIN)
        if (positionDomain !== undefined) {
            assertParameterDomain(`${name}.stops[${index}].position`, stop[0], positionDomain)
        }
    })
}

export const assertColorGradientDefinition = (
    name: string,
    gradient: ColorGradientDefinition,
    ownParameterIds?: string[],
) => {
    assertSourceParameterId(name, gradient.sourceParameterId)
    if (ownParameterIds !== undefined && ownParameterIds.includes(gradient.sourceParameterId)) {
        throw new PerseonConfigError(
            `Parameter ${name}: a color gradient cannot use itself as source (sourceParameterId '${gradient.sourceParameterId}')`,
            name,
        )
    }
    // No position domain: a gradient maps a source value → color, so its stop
    // positions are in the source's units, not [0,1].
    assertColorStops(name, gradient.stops)
}

export const assertColorRandomRange = (name: string, range: ColorRandomRange) => {
    assertColorStops(name, range.stops, PARAMETER_OPTION_DOMAINS.colorStopPosition)
    if (range.distribution !== undefined) {
        assertCurveDefinition(`${name}.distribution`, range.distribution)
    }
}

/**
 * A particle's color: a fixed number, a list of numbers, a gradient or a random
 * range. Every color number must sit in 0..0xFFFFFF; it need not be an integer.
 */
export const assertColorValue = (name: string, value: SpawnColor) => {
    if (ParameterTypeChecker.isColorRandomRange(value)) {
        assertColorRandomRange(name, value as ColorRandomRange)
    } else if (ParameterTypeChecker.isColorGradientDefinition(value)) {
        // 'tint' is the ParticleItem field that the gradient writes to each frame.
        assertColorGradientDefinition(name, value as ColorGradientDefinition, ['tint'])
    } else if (ParameterTypeChecker.isRandomValueList(value)) {
        assertRandomList(name, value as RandomValueList<number>)
        ;(value as RandomValueList<number>).values.forEach((entry, index) => {
            assertParameterDomain(
                `${name}.values[${index}].weight`,
                entry.weight ?? 1,
                PARAMETER_OPTION_DOMAINS.randomListWeight,
            )
            assertParameterDomain(`${name}.values[${index}].value`, entry.value, COLOR_DOMAIN)
        })
    } else {
        assertParameterDomain(name, value as number, COLOR_DOMAIN)
    }
}

/** A layer's texture: one element, or a weighted list of them. */
export const assertParticleTexture = (name: string, texture: ParticleLayerOptions['texture']) => {
    if (ParameterTypeChecker.isRandomValueList(texture)) {
        const textureList = texture as RandomValueList<TextureElement>
        assertRandomList(name, textureList)
        textureList.values.forEach((v, index) => {
            assertParameterDomain(
                `${name}.values[${index}].weight`,
                v.weight ?? 1,
                PARAMETER_OPTION_DOMAINS.randomListWeight,
            )
            assertTextureElement(`${name}.values[${index}].value`, v.value)
        })
    } else {
        assertTextureElement(name, texture as TextureElement)
    }
}

/** The shape of a layer's `kill`: whether its region exists is the caller's to check. */
export const assertKillOptions = (name: string, kill: KillOptions) => {
    if (!kill || typeof kill !== 'object' || Array.isArray(kill)) {
        throw new PerseonConfigError(`${name} must be an object with a regionId and a behavior`, name)
    }
    if (kill.behavior !== 'inside' && kill.behavior !== 'outside') {
        throw new PerseonConfigError(`${name}.behavior must be 'inside' or 'outside'`, `${name}.behavior`)
    }
    if (typeof kill.regionId !== 'string' || kill.regionId.length === 0) {
        throw new PerseonConfigError(`${name}.regionId must be a non-empty string`, `${name}.regionId`)
    }
}

export const assertParticleOptions = (label: string, particle: ParticleLayerOptions) => {
    if (particle === undefined || particle === null) {
        throw new PerseonConfigError(`${label} is required: a ParticleLayerOptions object`, label)
    }
    // Particle Texture
    if (particle.texture === undefined || particle.texture === null) {
        throw new PerseonConfigError(`${label}.texture is required`, `${label}.texture`)
    }
    assertParticleTexture(`${label}.texture`, particle.texture)
    if (particle.id !== undefined && (typeof particle.id !== 'string' || particle.id.length === 0)) {
        throw new PerseonConfigError(`${label}.id must be a non-empty string when it is given`, `${label}.id`)
    }
    if (particle.blendMode !== undefined && !isParticleBlendMode(particle.blendMode)) {
        throw new PerseonConfigError(
            `${label}.blendMode must be one of ${BLEND_MODE_CATALOG.map((entry) => entry.id).join(', ')}`,
            `${label}.blendMode`,
        )
    }
    // A boolean, checked: a `"false"` written by hand would leave the layer drawn without a word.
    if (particle.visible !== undefined && typeof particle.visible !== 'boolean') {
        throw new PerseonConfigError(`${label}.visible must be a boolean`, `${label}.visible`)
    }
    if (particle.lifetime !== undefined) {
        assertSpawnNumber(`${label}.lifetime`, particle.lifetime, PARTICLE_OPTION_DOMAINS.lifetime, ['lifetime'])
    }
    if (particle.kill !== undefined) {
        assertKillOptions(`${label}.kill`, particle.kill)
    }
    assertNoRegionKey(`${label}.region`, particle)
    if (particle.kinetics) {
        if (particle.kinetics.position) {
            assertSpawnPosition(
                `${label}.kinetics.position`,
                particle.kinetics.position,
                { x: PARTICLE_PARAMETER_DOMAINS.positionX, y: PARTICLE_PARAMETER_DOMAINS.positionY },
                { x: ['positionX'], y: ['positionY'] },
            )
        }
        if (particle.kinetics.velocity) {
            assertSpawnVector(
                `${label}.kinetics.velocity`,
                particle.kinetics.velocity,
                {
                    magnitude: PARTICLE_PARAMETER_DOMAINS.velocityMagnitude,
                    angle: PARTICLE_PARAMETER_DOMAINS.velocityAngle,
                },
                { angle: ['velocityAngle'], magnitude: ['velocityMagnitude'] },
            )
        }
        if (particle.kinetics.acceleration) {
            assertSpawnVector(
                `${label}.kinetics.acceleration`,
                particle.kinetics.acceleration,
                {
                    magnitude: PARTICLE_PARAMETER_DOMAINS.accelerationMagnitude,
                    angle: PARTICLE_PARAMETER_DOMAINS.accelerationAngle,
                },
                { angle: ['accelerationAngle'], magnitude: ['accelerationMagnitude'] },
            )
        }
        if (particle.kinetics.maxVelocity !== undefined) {
            assertParameterDomain(
                `${label}.kinetics.maxVelocity`,
                particle.kinetics.maxVelocity,
                PARTICLE_PARAMETER_DOMAINS.velocityMagnitude,
            )
        }
    }
    if (particle.scale) {
        if (particle.scale.value !== undefined) {
            assertScaleValue(
                `${label}.scale.value`,
                particle.scale.value,
                { x: PARTICLE_PARAMETER_DOMAINS.scaleX, y: PARTICLE_PARAMETER_DOMAINS.scaleY },
                { x: ['scaleX'], y: ['scaleY'] },
            )
        }
        if (particle.scale.velocity !== undefined) {
            assertScaleValue(
                `${label}.scale.velocity`,
                particle.scale.velocity,
                { x: PARTICLE_PARAMETER_DOMAINS.scaleVelocityX, y: PARTICLE_PARAMETER_DOMAINS.scaleVelocityY },
                { x: ['scaleVelocityX'], y: ['scaleVelocityY'] },
            )
        }
        if (particle.scale.acceleration !== undefined) {
            assertScaleValue(
                `${label}.scale.acceleration`,
                particle.scale.acceleration,
                { x: PARTICLE_PARAMETER_DOMAINS.scaleAccelerationX, y: PARTICLE_PARAMETER_DOMAINS.scaleAccelerationY },
                { x: ['scaleAccelerationX'], y: ['scaleAccelerationY'] },
            )
        }
        if (particle.scale.maxVelocity !== undefined) {
            assertParameterDomain(
                `${label}.scale.maxVelocity`,
                particle.scale.maxVelocity,
                PARTICLE_PARAMETER_DOMAINS.scaleVelocityX,
            )
        }
    }
    if (particle.rotation) {
        if (particle.rotation.value !== undefined) {
            assertSpawnNumber(`${label}.rotation.value`, particle.rotation.value, PARTICLE_PARAMETER_DOMAINS.rotation, [
                'rotation',
            ])
        }
        if (particle.rotation.velocity !== undefined) {
            assertSpawnNumber(
                `${label}.rotation.velocity`,
                particle.rotation.velocity,
                PARTICLE_PARAMETER_DOMAINS.rotationVelocity,
                ['rotationVelocity'],
            )
        }
        if (particle.rotation.acceleration !== undefined) {
            assertSpawnNumber(
                `${label}.rotation.acceleration`,
                particle.rotation.acceleration,
                PARTICLE_PARAMETER_DOMAINS.rotationAcceleration,
                ['rotationAcceleration'],
            )
        }
        if (particle.rotation.maxVelocity !== undefined) {
            assertParameterDomain(
                `${label}.rotation.maxVelocity`,
                particle.rotation.maxVelocity,
                PARTICLE_PARAMETER_DOMAINS.rotationVelocity,
            )
        }
    }
    if (particle.alpha) {
        if (particle.alpha.value !== undefined) {
            assertSpawnNumber(`${label}.alpha.value`, particle.alpha.value, PARTICLE_PARAMETER_DOMAINS.alpha, ['alpha'])
        }
        if (particle.alpha.velocity !== undefined) {
            assertSpawnNumber(
                `${label}.alpha.velocity`,
                particle.alpha.velocity,
                PARTICLE_PARAMETER_DOMAINS.alphaVelocity,
                ['alphaVelocity'],
            )
        }
        if (particle.alpha.acceleration !== undefined) {
            assertSpawnNumber(
                `${label}.alpha.acceleration`,
                particle.alpha.acceleration,
                PARTICLE_PARAMETER_DOMAINS.alphaAcceleration,
                ['alphaAcceleration'],
            )
        }
        if (particle.alpha.maxVelocity !== undefined) {
            assertParameterDomain(
                `${label}.alpha.maxVelocity`,
                particle.alpha.maxVelocity,
                PARTICLE_PARAMETER_DOMAINS.alphaVelocity,
            )
        }
    }
    if (particle.color?.value !== undefined) {
        assertColorValue(`${label}.color.value`, particle.color.value)
    }
    if (particle.externalForces) {
        if (particle.externalForces.dampingFactor !== undefined) {
            assertParticleNumberParameter(
                'dampingFactor',
                particle.externalForces.dampingFactor,
                `${label}.externalForces.dampingFactor`,
            )
        }
        if (particle.externalForces.gravityFactor !== undefined) {
            assertParticleNumberParameter(
                'gravityFactor',
                particle.externalForces.gravityFactor,
                `${label}.externalForces.gravityFactor`,
            )
        }
        if (particle.externalForces.windFactor !== undefined) {
            assertParticleNumberParameter(
                'windFactor',
                particle.externalForces.windFactor,
                `${label}.externalForces.windFactor`,
            )
        }
        if (particle.externalForces.pointForceFactors) {
            for (const [id, factor] of Object.entries(particle.externalForces.pointForceFactors)) {
                assertParticleNumberParameter(
                    'pointForceFactor',
                    factor,
                    `${label}.externalForces.pointForceFactors['${id}']`,
                )
            }
        }
    }
    if (particle.events) {
        assertEventBindings(`${label}.events`, particle.events, 'particleTrigger', PARTICLE_EVENT_TRIGGERS)
    }
    assertNoNestedLocals(`${label}.localParameters`, particle)
}

/**
 * Format 1 declared locals on emitters and layers; format 2 declares them once,
 * at the root. A file that still carries the field would otherwise load with
 * its locals silently gone.
 */
const assertNoNestedLocals = (name: string, options: object) => {
    if ((options as { localParameters?: unknown }).localParameters !== undefined) {
        throw new PerseonConfigError(
            `${name}: locals are declared once, at the root of the animation (ParticleAnimationOptions.localParameters)`,
            name,
        )
    }
}

/**
 * Earlier formats named the region that kills a layer's particles in
 * `region`; it is now `kill`. A file that still carries the old key would
 * otherwise load with its particles no longer killed by any region.
 */
const assertNoRegionKey = (name: string, options: object) => {
    if ((options as { region?: unknown }).region !== undefined) {
        throw new PerseonConfigError(
            `${name}: a layer names the region that kills its particles in \`kill\`, with behavior 'inside' or 'outside' (ParticleLayerOptions.kill)`,
            name,
        )
    }
}

/**
 * The version check every load runs before anything else. A file
 * from before the field existed declares none, and is format 1.
 */
export const assertFormatVersion = (options: object) => {
    const formatVersion = (options as { formatVersion?: unknown }).formatVersion
    if (formatVersion === ANIMATION_FORMAT_VERSION) return
    const declared = formatVersion === undefined ? 'none' : JSON.stringify(formatVersion)
    throw new PerseonConfigError(
        `ParticleAnimationOptions.formatVersion: expected ${ANIMATION_FORMAT_VERSION}, the file declares ${declared}`,
        'ParticleAnimationOptions.formatVersion',
    )
}

/**
 * The animation's globals and locals, which share one set of names: each name
 * valid, unique and not a field a Linked reads; no Linked cycle among the
 * locals; then each declaration on its own, and what each Linked local may read.
 */
const assertRootParameters = (options: ParticleAnimationOptions) => {
    const globals = (options.globalParameters ?? []).map(
        (parameter) => [`ParticleAnimationOptions.globalParameters['${parameter.id}']`, parameter] as const,
    )
    const locals = (options.localParameters ?? []).map(
        (parameter) => [`ParticleAnimationOptions.localParameters['${parameter.id}']`, parameter] as const,
    )

    const names = new Set<string>()
    for (const [label, parameter] of [...globals, ...locals]) {
        assertParameterName(label, parameter.id)
        if (LINKED_SOURCE_PATHS.has(parameter.id)) {
            throw new PerseonConfigError(
                `${label}.id: '${parameter.id}' is a field a Linked can read; choose another name`,
                `${label}.id`,
            )
        }
        if (names.has(parameter.id)) {
            throw new PerseonConfigError(
                `${label}.id: the name '${parameter.id}' is taken; globals and locals share their names`,
                `${label}.id`,
            )
        }
        names.add(parameter.id)
    }

    // Before each local's own checks, so a Linked to itself reads as the cycle it is.
    assertNoGlobalParameterCycles(options.localParameters ?? [])

    globals.forEach(([label, parameter]) => assertGlobalParameterOption(label, parameter))
    locals.forEach(([label, parameter]) => assertCustomParameterOption(label, parameter))
    // After them: it reads each local's `sampleScope`, which they check.
    assertLocalScopes(options.localParameters ?? [])
}

/**
 * The shape of a binding map: every entry an object whose trigger is one the
 * scope defines. Which event names exist is a cross-scope question, answered by
 * `assertEventBindingsDeclared`.
 */
export const assertEventBindings = (
    name: string,
    bindings: Record<string, unknown>,
    triggerKey: 'particleTrigger' | 'emitterTrigger',
    triggers: readonly string[],
) => {
    for (const [eventName, binding] of Object.entries(bindings)) {
        const path = `${name}['${eventName}']`
        if (!binding || typeof binding !== 'object') {
            throw new PerseonConfigError(`${path} must be an object with a ${triggerKey}`, path)
        }
        assertOneOf(`${path}.${triggerKey}`, (binding as Record<string, unknown>)[triggerKey], triggers)
    }
}

const assertEventBindingsDeclared = (name: string, bindings: object, declared: DeclaredReferences) => {
    for (const eventName of Object.keys(bindings)) {
        if (!declared.eventNames.has(eventName)) {
            throw new PerseonConfigError(
                `${name}['${eventName}'] does not match any declared event`,
                `${name}['${eventName}']`,
            )
        }
    }
}

/**
 * Validate the animation-level options: the format version first, then the
 * shared registries (regions, point forces, event names), the shared forces and
 * the globals and locals declared at the root. Each
 * emitter is validated separately by `assertEmitterOptions`, which cross-checks
 * its particles against the region ids declared here.
 *
 * @returns those declared region ids, since a caller that goes on to validate
 * the emitters needs exactly this set and it is built here anyway.
 */
export const assertParticleAnimationOptions = (options: ParticleAnimationOptions): Set<string> => {
    assertFormatVersion(options)

    // REGIONS — validate declarations first so particle refs can be cross-checked.
    const regionIds = new Set<string>()
    if (options.regions !== undefined) {
        const regions = Array.isArray(options.regions) ? options.regions : [options.regions]
        regions.forEach((region, index) => {
            if (typeof region.id !== 'string' || region.id.length === 0) {
                throw new PerseonConfigError(
                    `ParticleAnimationOptions.regions[${index}].id must be a non-empty string`,
                    `ParticleAnimationOptions.regions[${index}].id`,
                )
            }
            if (regionIds.has(region.id)) {
                throw new PerseonConfigError(
                    `ParticleAnimationOptions.regions: duplicate region id '${region.id}'`,
                    'ParticleAnimationOptions.regions',
                )
            }
            assertIdHasNoDot(`ParticleAnimationOptions.regions[${index}].id`, region.id)
            regionIds.add(region.id)
            assertShapeArea(`ParticleAnimationOptions.regions['${region.id}'].area`, region.area)
        })
    }

    // POINT FORCES — validate declarations (referenced per-particle by id).
    if (options.pointForces !== undefined) {
        const pointForceIds = new Set<string>()
        options.pointForces.forEach((pointForce: PointForceConfig, index) => {
            if (typeof pointForce.id !== 'string' || pointForce.id.length === 0) {
                throw new PerseonConfigError(
                    `ParticleAnimationOptions.pointForces[${index}].id must be a non-empty string`,
                    `ParticleAnimationOptions.pointForces[${index}].id`,
                )
            }
            if (pointForceIds.has(pointForce.id)) {
                throw new PerseonConfigError(
                    `ParticleAnimationOptions.pointForces: duplicate point force id '${pointForce.id}'`,
                    'ParticleAnimationOptions.pointForces',
                )
            }
            assertIdHasNoDot(`ParticleAnimationOptions.pointForces[${index}].id`, pointForce.id)
            pointForceIds.add(pointForce.id)
            const label = `ParticleAnimationOptions.pointForces['${pointForce.id}']`
            assertName(`${label}.name`, pointForce.name)
            if (!POINT_FORCE_MODES.includes(pointForce.mode)) {
                throw new PerseonConfigError(
                    `${label}.mode must be one of ${POINT_FORCE_MODES.join(', ')}`,
                    `${label}.mode`,
                )
            }
            if (!POINT_FORCE_FALLOFFS.includes(pointForce.falloff)) {
                throw new PerseonConfigError(
                    `${label}.falloff must be one of ${POINT_FORCE_FALLOFFS.join(', ')}`,
                    `${label}.falloff`,
                )
            }
            if (pointForce.enabled !== undefined && typeof pointForce.enabled !== 'boolean') {
                throw new PerseonConfigError(`${label}.enabled must be a boolean`, `${label}.enabled`)
            }
            assertParameterDomain(`${label}.strength`, pointForce.strength, POINT_FORCE_DOMAINS.strength)
            assertParameterDomain(`${label}.radius`, pointForce.radius, POINT_FORCE_DOMAINS.radius)
            assertObjectPresent(`${label}.position`, pointForce.position, 'a point { x, y }')
            assertParameterDomain(`${label}.position.x`, pointForce.position.x, POINT_FORCE_DOMAINS.positionX)
            assertParameterDomain(`${label}.position.y`, pointForce.position.y, POINT_FORCE_DOMAINS.positionY)
        })
    }

    // EVENTS — the registered names are identities; bound the length of each so a
    // config can't smuggle in an over-long name. (Non-emptiness is enforced where
    // names are registered/bound via `isValidEventName`.)
    if (options.events !== undefined) {
        const eventNames = new Set<string>()
        options.events.forEach((eventName, index) => {
            assertName(`ParticleAnimationOptions.events[${index}]`, eventName)
            if (eventNames.has(eventName)) {
                throw new PerseonConfigError(
                    `ParticleAnimationOptions.events[${index}]: the event '${eventName}' is declared twice`,
                    `ParticleAnimationOptions.events[${index}]`,
                )
            }
            eventNames.add(eventName)
        })
    }

    if (options.randomness?.seed !== undefined) {
        assertSeed('randomness.seed', options.randomness.seed)
    }
    if (options.performance) {
        if (options.performance.maxUpdateRate !== undefined) {
            assertEmitterOptionNumber('maxUpdateRate', options.performance.maxUpdateRate, 'performance.maxUpdateRate')
        }
        if (options.performance.warmUpMaxTicks !== undefined) {
            assertEmitterOptionNumber(
                'warmUpMaxTicks',
                options.performance.warmUpMaxTicks,
                'performance.warmUpMaxTicks',
            )
        }
    }
    // The animation's forces are plain numbers: a Range or List here used to
    // load and be ignored, so they are held to the type instead of to SpawnNumber.
    if (options.externalForces) {
        if (options.externalForces.damping !== undefined) {
            assertEmitterPlainNumber('damping', options.externalForces.damping, 'externalForces.damping')
        }
        if (options.externalForces.gravity !== undefined) {
            assertEmitterPlainNumber('gravity', options.externalForces.gravity, 'externalForces.gravity')
        }
        if (options.externalForces.wind !== undefined) {
            assertEmitterPlainNumber(
                'windMagnitude',
                options.externalForces.wind.magnitude,
                'externalForces.wind.magnitude',
            )
            assertEmitterPlainNumber('windAngle', options.externalForces.wind.angle, 'externalForces.wind.angle')
        }
    }
    assertRootParameters(options)

    return regionIds
}

/**
 * One Particle Layer, plus the one check that is not local to it: a region is
 * declared by the animation, so only the caller knows which ids exist. Exported
 * because a layer can also arrive one at a time, added to a live emitter, and
 * it must be held to exactly the same bar as one that came in a scene file.
 */
export const assertParticleLayerOptions = (
    label: string,
    particle: ParticleLayerOptions,
    declaredRegionIds: Set<string> = new Set(),
    declared?: DeclaredReferences,
) => {
    assertParticleOptions(label, particle)
    if (particle.kill !== undefined && !declaredRegionIds.has(particle.kill.regionId)) {
        throw new PerseonConfigError(
            `${label}.kill.regionId '${particle.kill.regionId}' does not match any declared region`,
            `${label}.kill.regionId`,
        )
    }
    if (declared === undefined) return
    if (particle.events) {
        assertEventBindingsDeclared(`${label}.events`, particle.events, declared)
    }
    for (const id of Object.keys(particle.externalForces?.pointForceFactors ?? {})) {
        if (!declared.pointForceIds.has(id)) {
            throw new PerseonConfigError(
                `${label}.externalForces.pointForceFactors['${id}'] does not match any declared point force`,
                `${label}.externalForces.pointForceFactors['${id}']`,
            )
        }
    }
}

/**
 * Validate one emitter's options. `declaredRegionIds` are the animation's regions,
 * so a particle referencing a region that does not exist is caught here.
 * `declared` does the same for events and point forces; left out, those
 * references are not checked.
 * @param prefix where the emitter sits in the file (`emitters[1]`): every error
 * names the field by its path under it. Only the load builds it.
 */
export const assertEmitterOptions = (
    options: EmitterOptions,
    declaredRegionIds: Set<string> = new Set(),
    declared?: DeclaredReferences,
    prefix: string = 'EmitterOptions',
) => {
    if (typeof options.id === 'string') assertIdHasNoDot(`${prefix}.id`, options.id)
    // A boolean, checked: a `"false"` written by hand would leave the emitter drawn without a word.
    if (options.visible !== undefined && typeof options.visible !== 'boolean') {
        throw new PerseonConfigError(`${prefix}.visible must be a boolean`, `${prefix}.visible`)
    }
    // PARTICLE LAYERS — assert each declared layer (single or random list)
    const layersPath = `${prefix}.particles`
    const isLayerList = ParameterTypeChecker.isRandomValueList(options.particles)
    if (isLayerList) {
        assertSelectionMode(layersPath, options.particles as RandomValueList<ParticleLayerOptions>)
        ;(options.particles as RandomValueList<ParticleLayerOptions>).values.forEach((entry, index) => {
            assertParameterDomain(
                `${layersPath}.values[${index}].weight`,
                entry.weight ?? 1,
                PARAMETER_OPTION_DOMAINS.randomListWeight,
            )
        })
    }
    const particleOptionsList = ParameterCompiler.extractParticleOptionsList(options.particles)
    if (particleOptionsList.length === 0) {
        throw new PerseonConfigError(`${layersPath} must declare at least one ParticleLayerOptions entry`, layersPath)
    }
    // A layer is found by its id (`getLayer`), and the lookup stops at the first: a second one would be out of reach.
    const layerIds = new Set<string>()
    particleOptionsList.forEach((particle, index) => {
        const label = isLayerList ? `${layersPath}.values[${index}].value` : layersPath
        assertParticleLayerOptions(label, particle, declaredRegionIds, declared)
        if (particle.id !== undefined) {
            if (layerIds.has(particle.id)) {
                throw new PerseonConfigError(
                    `${label}.id: the id '${particle.id}' is used by another layer of this emitter`,
                    `${label}.id`,
                )
            }
            layerIds.add(particle.id)
        }
    })

    if (options.eventBindings) {
        assertEventBindings(`${prefix}.eventBindings`, options.eventBindings, 'emitterTrigger', EMITTER_EVENT_TRIGGERS)
        if (declared !== undefined) {
            assertEventBindingsDeclared(`${prefix}.eventBindings`, options.eventBindings, declared)
        }
    }
    if (options.capacity) {
        if (options.capacity.limitStrategy !== undefined) {
            assertOneOf(`${prefix}.capacity.limitStrategy`, options.capacity.limitStrategy, LIMIT_STRATEGIES)
        }
        assertEmitterOptionNumber('maxAlive', options.capacity.maxAlive, `${prefix}.capacity.maxAlive`)
        if (options.capacity.initialPoolSize !== undefined) {
            assertEmitterOptionNumber(
                'initialPoolSize',
                options.capacity.initialPoolSize,
                `${prefix}.capacity.initialPoolSize`,
            )
        }
    }
    if (options.emission) {
        if (options.emission.spawnStrategy !== undefined) {
            assertOneOf(`${prefix}.emission.spawnStrategy`, options.emission.spawnStrategy, SPAWN_STRATEGIES)
        }
        if (options.emission.duration !== undefined) {
            assertEmitterNumberParameter('spawnDuration', options.emission.duration, `${prefix}.emission.duration`)
        }
        if (options.emission.count !== undefined) {
            assertEmitterNumberParameter('spawnCount', options.emission.count, `${prefix}.emission.count`)
        }
        if (options.emission.rate !== undefined) {
            assertEmitterNumberParameter('spawnRate', options.emission.rate, `${prefix}.emission.rate`)
        }
    }
    if (options.initialState) {
        if (options.initialState.simulateTime !== undefined) {
            assertEmitterNumberParameter(
                'simulateTime',
                options.initialState.simulateTime,
                `${prefix}.initialState.simulateTime`,
            )
        }
        if (options.initialState.ensureAliveCount !== undefined) {
            assertEmitterNumberParameter(
                'ensureAliveCount',
                options.initialState.ensureAliveCount,
                `${prefix}.initialState.ensureAliveCount`,
            )
        }
    }
    if (options.playback) {
        if (options.playback.startDelay !== undefined) {
            assertEmitterNumberParameter('startDelay', options.playback.startDelay, `${prefix}.playback.startDelay`)
        }
        if (options.playback.interval !== undefined) {
            assertEmitterNumberParameter('repeatInterval', options.playback.interval, `${prefix}.playback.interval`)
        }
        if (options.playback.repeat !== undefined) {
            assertEmitterNumberParameter('repeat', options.playback.repeat, `${prefix}.playback.repeat`)
        }
    }
    if (options.randomness) {
        if (options.randomness.seedMode !== undefined) {
            assertOneOf(`${prefix}.randomness.seedMode`, options.randomness.seedMode, SEED_MODES)
        }
        if (options.randomness.seed !== undefined) {
            assertSeed(`${prefix}.randomness.seed`, options.randomness.seed)
            // A seed is only read in 'fixed' mode. Declaring one anywhere else
            // means the user expects a replay they will not get, so say so
            // instead of silently ignoring it — that silence is what made the
            // old `'inherit'` default look like it worked.
            if (options.randomness.seedMode !== 'fixed') {
                throw new PerseonConfigError(
                    `${prefix}.randomness.seed requires seedMode: 'fixed'; ` +
                        "omit the seed to inherit the animation, or set seedMode to 'auto' for an unrepeatable one",
                    `${prefix}.randomness.seed`,
                )
            }
        }
    }
    if (options.performance) {
        if (options.performance.maxUpdateRate !== undefined) {
            assertEmitterOptionNumber(
                'maxUpdateRate',
                options.performance.maxUpdateRate,
                `${prefix}.performance.maxUpdateRate`,
            )
        }
        if (options.performance.warmUpMaxTicks !== undefined) {
            assertEmitterOptionNumber(
                'warmUpMaxTicks',
                options.performance.warmUpMaxTicks,
                `${prefix}.performance.warmUpMaxTicks`,
            )
        }
    }
    assertNoNestedLocals(`${prefix}.localParameters`, options)
    if (declared !== undefined) assertEmitterSources(options, declared.parameterScopes, prefix)
}

/**
 * Clamp/coerce a point force config to safe runtime values: strength/radius into
 * their non-negative domains, mode/falloff into the allowed sets (defaulted when
 * invalid), and a finite position. Used by the engine's CRUD setters so a bad
 * patch can never poison the hot loop.
 */
export const sanitizePointForce = (config: PointForceConfig): PointForceConfig => ({
    id: config.id,
    name: sanitizeName(config.name),
    position: {
        x: sanitizeRuntimeValue(finiteOrZero(config.position?.x), POINT_FORCE_DOMAINS.positionX),
        y: sanitizeRuntimeValue(finiteOrZero(config.position?.y), POINT_FORCE_DOMAINS.positionY),
    },
    mode: POINT_FORCE_MODES.includes(config.mode) ? config.mode : DEFAULT_POINT_FORCE_MODE,
    strength: sanitizeRuntimeValue(finiteOrZero(config.strength), POINT_FORCE_DOMAINS.strength),
    radius: sanitizeRuntimeValue(finiteOrZero(config.radius), POINT_FORCE_DOMAINS.radius),
    falloff: POINT_FORCE_FALLOFFS.includes(config.falloff) ? config.falloff : DEFAULT_POINT_FORCE_FALLOFF,
    enabled: config.enabled !== false,
})

/**
 * Coerce a name-like string into its `TextDomain`: trim (when the domain asks)
 * then clamp to `maxLength`. This is the lenient counterpart to the strict name check, which throws —
 * it always returns a conforming value rather than throwing, so hosts can pass
 * raw user input straight through. Its output always passes that check for the
 * same domain.
 */
export const sanitizeName = (value: string, domain: TextDomain = TEXT_DOMAINS.name): string => {
    const trimmed = domain.trim ? value.trim() : value
    return trimmed.length > domain.maxLength ? trimmed.slice(0, domain.maxLength) : trimmed
}

export const sanitizeRuntimeValue = (value: number, domain: NumericDomain) => {
    return clamp(value, domain.min, domain.max)
}

/**
 * Whether `value` is a seed a playback can be given: a whole number in the
 * domain of the `seed` option (`EMITTER_OPTION_DOMAINS.seed`, from 0 to
 * 4294967295, in steps of 1). Not a number, `NaN`, an infinity, a number with
 * decimals or one outside that domain is not.
 */
export const isSeed = (value: unknown): value is number => {
    const domain = EMITTER_OPTION_DOMAINS.seed
    return typeof value === 'number' && Number.isInteger(value) && value >= domain.min && value <= domain.max
}

/** How a value that is not a seed reads in a report: a string in quotes, an object as such. */
export const describeNotSeed = (value: unknown): string => {
    if (typeof value === 'string') return JSON.stringify(value)
    if (typeof value === 'bigint') return `${value}n`
    if (typeof value === 'function') return 'a function'
    if (typeof value === 'object' && value !== null) return 'an object'
    return String(value)
}

/**
 * A `randomness.seed` of the config, of the animation or of an emitter: a
 * seed (`isSeed`), or a `PerseonConfigError` at `path` that names the value
 * and the range. A number with decimals is not one either.
 */
const assertSeed = (path: string, value: unknown) => {
    if (isSeed(value)) return
    const domain = EMITTER_OPTION_DOMAINS.seed
    throw new PerseonConfigError(
        `Parameter ${path}: a seed is a whole number from ${domain.min} to ${domain.max} (got ${describeNotSeed(value)})`,
        path,
    )
}

export const sanitizeEmitterParameter = (name: string, value: number) => {
    const parameterDomain =
        (EMITTER_OPTION_DOMAINS as Record<string, NumericDomain>)[name] ||
        (EMITTER_PARAMETER_DOMAINS as Record<string, NumericDomain>)[name]

    if (!parameterDomain) {
        throw new Error(`No domain defined for emitter parameter ${name}`)
    }

    return sanitizeRuntimeValue(value, parameterDomain)
}

/**
 * The domain of a particle parameter, by name: an option's, else a parameter's.
 * `undefined` for a name that has none.
 */
const particleParameterDomain = (name: string): NumericDomain | undefined =>
    (PARTICLE_OPTION_DOMAINS as Record<string, NumericDomain>)[name] ||
    (PARTICLE_PARAMETER_DOMAINS as Record<string, NumericDomain>)[name]

export const sanitizeParticleParameter = (name: string, value: number) => {
    const parameterDomain = particleParameterDomain(name)

    if (!parameterDomain) {
        throw new Error(`No domain defined for particle parameter ${name}`)
    }

    return sanitizeRuntimeValue(value, parameterDomain)
}

/**
 * `sanitizeParticleParameter` for one parameter, with its domain looked up
 * once: for a compiled closure that clamps the same field on every particle and
 * tick. Gives the same values; a name with no domain throws on the first call,
 * as `sanitizeParticleParameter` does, not here.
 *
 * Written as comparisons, not through `clamp`: measured, the `Math.max` and
 * `Math.min` of `clamp` made a step of these paths about twice as slow. Both
 * give the very same number for every input, `NaN` included (it comes out as
 * itself), except for a zero of the other sign at a bound that is itself a zero
 * (`Math.max(0, -0)` is `0`): with a minimum of 0, `value <= min` gives that
 * 0 too, and a domain with a minimum of -0 or a maximum of 0 keeps `clamp`.
 */
export const particleParameterSanitizer = (name: string): ((value: number) => number) => {
    const parameterDomain = particleParameterDomain(name)

    if (!parameterDomain) {
        return () => {
            throw new Error(`No domain defined for particle parameter ${name}`)
        }
    }

    const { min, max } = parameterDomain
    if (Object.is(min, -0) || max === 0) return (value) => sanitizeRuntimeValue(value, parameterDomain)
    return (value) => (value <= min ? min : value >= max ? max : value)
}
