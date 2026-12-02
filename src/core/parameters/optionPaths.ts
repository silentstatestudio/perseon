import type { KillOptions, NumericDomain, PointForceConfig, ShapeArea } from '../types'
import { EMITTER_EVENT_TRIGGERS, PARTICLE_EVENT_TRIGGERS } from '../events'
import { BLEND_MODE_CATALOG } from '../rendering/blendModeCatalog'
import { ParameterTypeChecker } from './ParameterTypeChecker'
import {
    COMMON_NUMERIC_DOMAINS,
    EMITTER_OPTION_DOMAINS,
    EMITTER_PARAMETER_DOMAINS,
    MODIFIER_DOMAINS,
    MODULATOR_DOMAINS,
    PARAMETER_OPTION_DOMAINS,
    PARTICLE_OPTION_DOMAINS,
    PARTICLE_PARAMETER_DOMAINS,
    POINT_FORCE_DOMAINS,
    SPRITE_ANIMATION_DOMAINS,
    WHOLE_NUMBER_FIELDS,
} from './parametersDefinitions'
import {
    COLOR_DOMAIN,
    LIMIT_STRATEGIES,
    POINT_FORCE_FALLOFFS,
    POINT_FORCE_MODES,
    SEED_MODES,
    SPAWN_STRATEGIES,
    assertColorValue,
    assertEventBindings,
    assertKillOptions,
    assertName,
    assertOneOf,
    assertParameterDomain,
    assertParticleTexture,
    assertScaleValue,
    assertShapeArea,
    assertPlainSpawnNumber,
    assertSpawnNumber,
    assertSpawnPosition,
    assertSpawnVector,
    assertWholeNumber,
    assertWholeSpawnNumber,
    sanitizeName,
    sanitizeRuntimeValue,
} from './parameterValidation'
import { PerseonConfigError } from '../utils/PerseonConfigError'

/**
 * The addressable nodes of each scope: what
 * `option(path)` reaches, the node type, when the engine reads it, and
 * how a value for it is checked and clipped. The paths are those of the
 * format, relative to the scope; `<id>` stands for the one open
 * segment a point force, a region or a point force factor has.
 *
 * Left out, each for its own reason: identities (`id`), structure the
 * editor rebuilds (`emitters`, `particles`), the lists changed by
 * their own methods (`pointForces`, `regions`, `events`), the parameters
 * (`param()`), functions and constructors, the animation's
 * `randomness.seed` (a play option) and the inside of a node replaced whole
 * (a texture's sprite fields, an event binding's trigger).
 */

export type OptionScope = 'playback' | 'emitter' | 'layer'

/** The four node types. */
export type OptionNodeKind = 'value' | 'composite' | 'record' | 'constant'

/** When the engine reads a node; `ParameterDescription.stage`. */
export type OptionStage = 'construction' | 'session' | 'cycle' | 'birth' | 'tick' | 'immediate'

/** A value's strategy; `ParameterDescription.strategy`. */
export type OptionStrategy = 'fixed' | 'range' | 'list' | 'linked' | 'modulated'

/**
 * One addressable node of a scope: its path, what kind of node it is, when the engine reads it,
 * and the functions that check and clip a value for it.
 */
export interface OptionPathEntry {
    /** As the dev writes it, with `<id>` for an open segment. */
    readonly path: string
    /** What kind of node it is: a value, a composite, a record or a constant. */
    readonly kind: OptionNodeKind
    /** When the engine reads the node. */
    readonly stage: OptionStage
    /**
     * The strategies read at another stage than `stage`: a Fixed or Linked
     * `rate` in the tick, a layer value in the tick when Linked or
     * modulated. A composite that can be a single value (`scale.value`
     * uniform, `color.value` as a live gradient) carries it too.
     */
    readonly stageByStrategy?: Readonly<Partial<Record<OptionStrategy, OptionStage>>>
    /**
     * Throws on a shape the format does not have, a wrong type or a number that
     * is not finite. A number out of the node's domain is not an error: it is
     * `sanitize`'s to clip. `path` is the concrete path the
     * errors name (`'regions.water.area'`); by default, the catalog's.
     */
    readonly validate: (value: unknown, path?: string) => void
    /**
     * Every number clipped to its domain. The input is not touched: what it
     * clips is rebuilt, but the rest may be the input's own objects (a node
     * with nothing to clip, an event binding, a region reference, comes back
     * as the same reference). `set` takes its own deep copy of the config before it sanitizes it.
     */
    readonly sanitize: (value: unknown) => unknown
    /**
     * The domain a plain number of this node is clipped to, when one is all
     * `validate` and `sanitize` do with it (a constant number, an emitter
     * value): a shortcut checks and clips it in place, with nothing built.
     */
    readonly numberDomain?: NumericDomain
    /** The same for each number of a node that is a pair of them (the wind). */
    readonly pairDomains?: Readonly<Record<string, NumericDomain>>
}

const ID_SEGMENT = '<id>'

// ─── Sanitizers ──────────────────────────────────────────────────────────────
//
// Each takes what the dev passed, whatever it is, and only rebuilds what has the
// shape it expects: anything else goes through as it came, for the validator to
// reject. That is what lets `validate` run the load asserts on the clipped copy.

type Sanitizer = (value: unknown) => unknown

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const clipped = (value: unknown, domain: NumericDomain): unknown =>
    typeof value === 'number' ? sanitizeRuntimeValue(value, domain) : value

const asIs: Sanitizer = (value) => value

const NORMALIZED_CURVE = { x: PARAMETER_OPTION_DOMAINS.curveAxis, y: PARAMETER_OPTION_DOMAINS.curveAxis }

const sanitizeCurve = (curve: unknown, axes: { x: NumericDomain; y: NumericDomain } = NORMALIZED_CURVE): unknown => {
    if (!isRecord(curve) || !Array.isArray(curve.points)) return curve
    return {
        ...curve,
        points: curve.points.map((point: unknown) =>
            isRecord(point) ? { ...point, x: clipped(point.x, axes.x), y: clipped(point.y, axes.y) } : point,
        ),
        segmentBends: Array.isArray(curve.segmentBends)
            ? curve.segmentBends.map((bend: unknown) => clipped(bend, PARAMETER_OPTION_DOMAINS.curveSegmentBend))
            : curve.segmentBends,
    }
}

const sanitizeModifier = (modifier: unknown): unknown => {
    if (!isRecord(modifier)) return modifier
    const source = modifier.source
    const modulator = isRecord(source) && source.type === 'modulator' ? source.modulator : undefined
    return {
        ...modifier,
        strength: clipped(modifier.strength, MODIFIER_DOMAINS.strength),
        source: isRecord(modulator)
            ? {
                  ...(source as Record<string, unknown>),
                  modulator: {
                      ...modulator,
                      frequency: clipped(modulator.frequency, MODULATOR_DOMAINS.frequency),
                      amplitude: clipped(modulator.amplitude, MODULATOR_DOMAINS.amplitude),
                      offset: clipped(modulator.offset, MODULATOR_DOMAINS.offset),
                      phase: clipped(modulator.phase, MODULATOR_DOMAINS.phase),
                      ...(modulator.curve !== undefined && { curve: sanitizeCurve(modulator.curve) }),
                  },
              }
            : source,
    }
}

const sanitizeWeight = (entry: Record<string, unknown>) =>
    entry.weight === undefined ? {} : { weight: clipped(entry.weight, PARAMETER_OPTION_DOMAINS.randomListWeight) }

/** The entries of a `RandomValueList`, each value through `value`. */
const sanitizeList = (list: Record<string, unknown>, value: Sanitizer): unknown => ({
    ...list,
    values: (list.values as unknown[]).map((entry) =>
        isRecord(entry) ? { ...entry, ...sanitizeWeight(entry), value: value(entry.value) } : entry,
    ),
})

/** Each strategy's numbers into `domain`, a modulated value's base and modifiers too. */
export const spawnNumber =
    (domain: NumericDomain): Sanitizer =>
    (value) => {
        if (!isRecord(value)) return clipped(value, domain)
        if (ParameterTypeChecker.isModulatedValue(value)) {
            return {
                ...value,
                base: spawnNumber(domain)(value.base),
                modifiers: (value.modifiers as unknown[]).map(sanitizeModifier),
            }
        }
        if (ParameterTypeChecker.isParameterLinkRelation(value)) {
            return {
                ...value,
                transferFunction: sanitizeCurve(value.transferFunction, {
                    x: COMMON_NUMERIC_DOMAINS.signedDecimal,
                    y: domain,
                }),
            }
        }
        if (ParameterTypeChecker.isRandomValueList(value)) return sanitizeList(value, (entry) => clipped(entry, domain))
        if (ParameterTypeChecker.isRandomValueRange(value)) {
            return {
                ...value,
                min: clipped(value.min, domain),
                max: clipped(value.max, domain),
                ...(value.distribution !== undefined && { distribution: sanitizeCurve(value.distribution) }),
            }
        }
        return value
    }

/** A plain `{a, b}` of numbers, each into its domain. */
const plainPair =
    <K extends string>(domains: Record<K, NumericDomain>): Sanitizer =>
    (value) => {
        if (!isRecord(value)) return value
        const copy: Record<string, unknown> = { ...value }
        for (const key of Object.keys(domains) as K[]) copy[key] = clipped(value[key], domains[key])
        return copy
    }

const AREA_COORDINATE = { x: PARAMETER_OPTION_DOMAINS.areaCoordinate, y: PARAMETER_OPTION_DOMAINS.areaCoordinate }

const shapeArea: Sanitizer = (area) => {
    if (!isRecord(area)) return area
    const copy: Record<string, unknown> = { ...area }
    if (area.center !== undefined) copy.center = plainPair(AREA_COORDINATE)(area.center)
    for (const size of ['width', 'height', 'radius', 'length', 'innerRadius', 'outerRadius'] as const) {
        if (area[size] !== undefined) copy[size] = clipped(area[size], PARAMETER_OPTION_DOMAINS.areaSize)
    }
    if (area.rotation !== undefined) copy.rotation = clipped(area.rotation, PARAMETER_OPTION_DOMAINS.areaRotation)
    if (Array.isArray(area.points)) copy.points = area.points.map(plainPair(AREA_COORDINATE))
    return copy
}

/** The split mode by axis, the list by entry, an area by its numbers. */
const axes =
    <K extends string>(domains: Record<K, NumericDomain>): Sanitizer =>
    (value) => {
        if (!isRecord(value)) return value
        if (ParameterTypeChecker.isRandomValueList(value)) return sanitizeList(value, plainPair(domains))
        const keys = Object.keys(domains) as K[]
        if (keys.every((key) => key in value) && Object.keys(value).length === keys.length) {
            const copy: Record<string, unknown> = {}
            for (const key of keys) copy[key] = spawnNumber(domains[key])(value[key])
            return copy
        }
        return shapeArea(value)
    }

/** A single value for both axes, or a `SpawnPoint`. */
const scaleValue =
    (domains: { x: NumericDomain; y: NumericDomain }): Sanitizer =>
    (value) =>
        ParameterTypeChecker.isSpawnNumber(value) ? spawnNumber(domains.x)(value) : axes(domains)(value)

const colorStops = (stops: unknown, positionDomain?: NumericDomain): unknown =>
    Array.isArray(stops)
        ? stops.map((stop: unknown) =>
              Array.isArray(stop) && stop.length === 2
                  ? [positionDomain ? clipped(stop[0], positionDomain) : stop[0], clipped(stop[1], COLOR_DOMAIN)]
                  : stop,
          )
        : stops

const spawnColor: Sanitizer = (value) => {
    if (!isRecord(value)) return clipped(value, COLOR_DOMAIN)
    if (ParameterTypeChecker.isColorRandomRange(value)) {
        return {
            ...value,
            stops: colorStops(value.stops, PARAMETER_OPTION_DOMAINS.colorStopPosition),
            ...(value.distribution !== undefined && { distribution: sanitizeCurve(value.distribution) }),
        }
    }
    if (ParameterTypeChecker.isColorGradientDefinition(value)) return { ...value, stops: colorStops(value.stops) }
    if (ParameterTypeChecker.isRandomValueList(value))
        return sanitizeList(value, (entry) => clipped(entry, COLOR_DOMAIN))
    return value
}

const textureElement: Sanitizer = (value) => {
    if (!isRecord(value)) return value
    return {
        ...value,
        ...(value.animationFPS !== undefined && {
            animationFPS: clipped(value.animationFPS, SPRITE_ANIMATION_DOMAINS.animationFPS),
        }),
        ...(value.startFrame !== undefined && {
            startFrame: clipped(value.startFrame, SPRITE_ANIMATION_DOMAINS.startFrame),
        }),
    }
}

/** The whole numbers of one texture as it comes: a sprite's `animationFPS` and `startFrame` (`WHOLE_NUMBER_FIELDS`). */
const textureElementWhole = (name: string, value: unknown) => {
    if (!isRecord(value)) return
    for (const key of ['animationFPS', 'startFrame'] as const) {
        const field = value[key]
        if (typeof field === 'number' && WHOLE_NUMBER_FIELDS.has(key)) {
            assertWholeNumber(`${name}.${key}`, field, SPRITE_ANIMATION_DOMAINS[key])
        }
    }
}

/** `textureElementWhole` for a texture or each texture of a List of them. */
const textureWhole: Check = (name, value) => {
    if (isRecord(value) && ParameterTypeChecker.isRandomValueList(value) && Array.isArray(value.values)) {
        value.values.forEach((item: unknown, index: number) =>
            textureElementWhole(`${name}.values[${index}].value`, isRecord(item) ? item.value : undefined),
        )
        return
    }
    textureElementWhole(name, value)
}

const texture: Sanitizer = (value) =>
    isRecord(value) && ParameterTypeChecker.isRandomValueList(value)
        ? sanitizeList(value, textureElement)
        : textureElement(value)

/** A record: each field through its own sanitizer; fields it does not know go through as they are. */
const fields =
    (sanitizers: Record<string, Sanitizer>): Sanitizer =>
    (value) => {
        if (!isRecord(value)) return value
        const copy: Record<string, unknown> = { ...value }
        for (const [key, sanitize] of Object.entries(sanitizers)) {
            if (value[key] !== undefined) copy[key] = sanitize(value[key])
        }
        return copy
    }

/** A `Record<id, …>`, each entry through `sanitize`. */
const entries =
    (sanitize: Sanitizer): Sanitizer =>
    (value) =>
        isRecord(value)
            ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, sanitize(entry)]))
            : value

// ─── Validators ──────────────────────────────────────────────────────────────
//
// The load asserts (`parameterValidation.ts`), run on the clipped copy: what is
// left for them to reject is a wrong shape or type, never a number out of its
// domain. Before them, every number in the value must be finite: clipping
// `Infinity` would give a number in the domain, and `NaN` must not reach `clamp`.

type Check = (name: string, value: unknown) => void

export const assertFiniteNumbers = (name: string, value: unknown, visited?: Set<object>) => {
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            throw new PerseonConfigError(`Parameter ${name}: Value must be a finite number (got ${value})`, name)
        }
        return
    }
    // The set only for a record: a number, which a shortcut may set every frame, allocates nothing.
    if (!isRecord(value) || visited?.has(value)) return
    const seen = visited ?? new Set<object>()
    seen.add(value)
    for (const [key, item] of Object.entries(value)) assertFiniteNumbers(`${name}.${key}`, item, seen)
}

const assertObject = (name: string, value: unknown) => {
    if (!isRecord(value) || Array.isArray(value)) {
        throw new PerseonConfigError(`Parameter ${name} must be an object`, name)
    }
}

const number =
    (domain: NumericDomain): Check =>
    (name, value) =>
        assertParameterDomain(name, value as number, domain)

const oneOf =
    (allowed: readonly string[]): Check =>
    (name, value) =>
        assertOneOf(name, value, allowed)

const boolean: Check = (name, value) => {
    if (typeof value !== 'boolean') throw new PerseonConfigError(`Parameter ${name} must be a boolean`, name)
}

/** `ownId` is the field a Linked of this node may not read: itself (`assertSpawnNumber`). */
const value = (domain: NumericDomain, ownId: string): Check => {
    const ownIds = [ownId]
    return (name, config) => assertSpawnNumber(name, config as never, domain, ownIds)
}

/** `value` for an emitter value, which a layer's `{ base, modifiers }` wrapper is not part of. */
const plainValue = (domain: NumericDomain, ownId: string): Check => {
    const ownIds = [ownId]
    return (name, config) => assertPlainSpawnNumber(name, config as never, domain, ownIds)
}

const pair =
    <K extends string>(domains: Record<K, NumericDomain>): Check =>
    (name, config) => {
        assertObject(name, config)
        for (const key of Object.keys(domains) as K[]) {
            assertParameterDomain(`${name}.${key}`, (config as Record<K, number>)[key], domains[key])
        }
    }

/** A record whose present fields each pass their own check. */
const record =
    (checks: Record<string, Check>): Check =>
    (name, config) => {
        assertObject(name, config)
        for (const [key, check] of Object.entries(checks)) {
            const field = (config as Record<string, unknown>)[key]
            if (field !== undefined) check(`${name}.${key}`, field)
        }
    }

const bindings =
    (triggerKey: 'particleTrigger' | 'emitterTrigger', triggers: readonly string[]): Check =>
    (name, config) => {
        assertObject(name, config)
        assertEventBindings(name, config as Record<string, unknown>, triggerKey, triggers)
    }

// ─── Entries ─────────────────────────────────────────────────────────────────

type Node = {
    kind: OptionNodeKind
    stage: OptionStage
    stageByStrategy?: OptionPathEntry['stageByStrategy']
    check: Check
    sanitize: Sanitizer
    numberDomain?: NumericDomain
    pairDomains?: Readonly<Record<string, NumericDomain>>
    /**
     * For a node that counts whole things (`WHOLE_NUMBER_FIELDS`): its check of the value as it comes, before
     * it is clipped, so that a number with decimals is refused rather than clipped to a whole one.
     */
    whole?: Check
}

/** The domain of each entry whose plain number must be whole: the fast path of a shortcut reads it. */
const WHOLE_NUMBER_ENTRIES = new WeakMap<OptionPathEntry, NumericDomain>()

/**
 * The domain of `entry` when it counts whole things and takes a plain number, else `undefined`.
 *
 * @internal For the handles, whose plain numbers skip `validate`.
 */
export const wholeNumberDomainOf = (entry: OptionPathEntry): NumericDomain | undefined =>
    WHOLE_NUMBER_ENTRIES.get(entry)

const entry = (path: string, node: Node): OptionPathEntry => ({
    path,
    kind: node.kind,
    stage: node.stage,
    ...(node.stageByStrategy && { stageByStrategy: node.stageByStrategy }),
    ...(node.numberDomain && { numberDomain: node.numberDomain }),
    ...(node.pairDomains && { pairDomains: node.pairDomains }),
    validate: (config, concretePath = path) => {
        assertFiniteNumbers(concretePath, config)
        node.whole?.(concretePath, config)
        node.check(concretePath, node.sanitize(config))
    },
    sanitize: node.sanitize,
})

const catalog = (nodes: Record<string, Node>): readonly OptionPathEntry[] =>
    Object.freeze(
        Object.entries(nodes).map(([path, node]) => {
            const built = Object.freeze(entry(path, node))
            if (node.whole !== undefined && node.numberDomain !== undefined) {
                WHOLE_NUMBER_ENTRIES.set(built, node.numberDomain)
            }
            return built
        }),
    )

const constant = (stage: OptionStage, check: Check, sanitize: Sanitizer = asIs): Node => ({
    kind: 'constant',
    stage,
    check,
    sanitize,
})

const plainNumber = (stage: OptionStage, domain: NumericDomain): Node => ({
    ...constant(stage, number(domain), (config) => clipped(config, domain)),
    numberDomain: domain,
})

/** `plainNumber` for an emitter option, which counts whole things when its key is in `WHOLE_NUMBER_FIELDS`. */
const emitterOption = (stage: OptionStage, key: keyof typeof EMITTER_OPTION_DOMAINS): Node => {
    const domain = EMITTER_OPTION_DOMAINS[key]
    const node = plainNumber(stage, domain)
    if (!WHOLE_NUMBER_FIELDS.has(key)) return node
    return { ...node, whole: (name, config) => assertWholeSpawnNumber(name, config, domain) }
}

const enumeration = (stage: OptionStage, allowed: readonly string[]): Node => constant(stage, oneOf(allowed))

/** `rate` and `duration`: Fixed and Linked in the tick, before the scheduler; Range and List when the cycle is armed. */
const TICK_IF_FIXED_OR_LINKED: OptionPathEntry['stageByStrategy'] = { fixed: 'tick', linked: 'tick' }

/** A layer value: at birth (base), in the tick when Linked or modulated. */
const TICK_IF_LINKED_OR_MODULATED: OptionPathEntry['stageByStrategy'] = { linked: 'tick', modulated: 'tick' }

/** An emitter value. `domainKey` names its domain, as the load asserts do. */
const emitterValue = (
    stage: OptionStage,
    domainKey: keyof typeof EMITTER_OPTION_DOMAINS | keyof typeof EMITTER_PARAMETER_DOMAINS,
    stageByStrategy?: OptionPathEntry['stageByStrategy'],
): Node => {
    const domain = { ...EMITTER_PARAMETER_DOMAINS, ...EMITTER_OPTION_DOMAINS }[domainKey]
    return {
        kind: 'value',
        stage,
        stageByStrategy,
        check: plainValue(domain, domainKey),
        sanitize: spawnNumber(domain),
        numberDomain: domain,
        ...(WHOLE_NUMBER_FIELDS.has(domainKey) && {
            whole: (name: string, config: unknown) => assertWholeSpawnNumber(name, config, domain),
        }),
    }
}

/** A layer value, read at birth or, Linked or modulated, in the tick. */
const layerValue = (domain: NumericDomain, ownId: string): Node => ({
    kind: 'value',
    stage: 'birth',
    stageByStrategy: TICK_IF_LINKED_OR_MODULATED,
    check: value(domain, ownId),
    sanitize: spawnNumber(domain),
})

const particleDomain = (key: keyof typeof PARTICLE_PARAMETER_DOMAINS) => PARTICLE_PARAMETER_DOMAINS[key]

/** A vector and its two axes, which exist only in the split mode. */
const vectorNodes = (path: string, prefix: 'velocity' | 'acceleration'): Record<string, Node> => {
    const domains = { angle: particleDomain(`${prefix}Angle`), magnitude: particleDomain(`${prefix}Magnitude`) }
    return {
        [path]: {
            kind: 'composite',
            stage: 'birth',
            check: (name, config) =>
                assertSpawnVector(name, config as never, domains, {
                    angle: [`${prefix}Angle`],
                    magnitude: [`${prefix}Magnitude`],
                }),
            sanitize: axes(domains),
        },
        [`${path}.angle`]: layerValue(domains.angle, `${prefix}Angle`),
        [`${path}.magnitude`]: layerValue(domains.magnitude, `${prefix}Magnitude`),
    }
}

/** A scale field and its two axes. Uniform, it is a single value, with a value's stages. */
const scaleNodes = (path: string, prefix: 'scale' | 'scaleVelocity' | 'scaleAcceleration'): Record<string, Node> => {
    const domains = { x: particleDomain(`${prefix}X`), y: particleDomain(`${prefix}Y`) }
    return {
        [path]: {
            kind: 'composite',
            stage: 'birth',
            stageByStrategy: TICK_IF_LINKED_OR_MODULATED,
            check: (name, config) =>
                assertScaleValue(name, config as never, domains, { x: [`${prefix}X`], y: [`${prefix}Y`] }),
            sanitize: scaleValue(domains),
        },
        [`${path}.x`]: layerValue(domains.x, `${prefix}X`),
        [`${path}.y`]: layerValue(domains.y, `${prefix}Y`),
    }
}

/** A number block's `value`, `velocity` and `acceleration`, and its `maxVelocity` read in the tick. */
const numberBlockNodes = (block: 'rotation' | 'alpha'): Record<string, Node> => ({
    [`${block}.value`]: layerValue(particleDomain(block), block),
    [`${block}.velocity`]: layerValue(particleDomain(`${block}Velocity`), `${block}Velocity`),
    [`${block}.acceleration`]: layerValue(particleDomain(`${block}Acceleration`), `${block}Acceleration`),
    [`${block}.maxVelocity`]: plainNumber('tick', particleDomain(`${block}Velocity`)),
})

/**
 * A number block as a record: each field through its node. Its stage is that of
 * its values, at birth; its `maxVelocity` is still read in the tick.
 */
const blockNode = (block: string, nodes: Record<string, Node>): Node => {
    const children = Object.fromEntries(
        Object.entries(nodes)
            .filter(([path]) => path.split('.').length === 2 && path.startsWith(`${block}.`))
            .map(([path, node]) => [path.slice(block.length + 1), node]),
    )
    return {
        kind: 'record',
        stage: 'birth',
        check: record(Object.fromEntries(Object.entries(children).map(([key, node]) => [key, node.check]))),
        sanitize: fields(Object.fromEntries(Object.entries(children).map(([key, node]) => [key, node.sanitize]))),
    }
}

// ─── Playback ────────────────────────────────────────────────────────────────

const WIND_DOMAINS = { angle: EMITTER_PARAMETER_DOMAINS.windAngle, magnitude: EMITTER_PARAMETER_DOMAINS.windMagnitude }
const POINT_FORCE_POSITION = { x: POINT_FORCE_DOMAINS.positionX, y: POINT_FORCE_DOMAINS.positionY }

const POINT_FORCE_FIELDS: Record<Exclude<keyof PointForceConfig, 'id'>, Node> = {
    name: constant(
        'tick',
        (name, config) => {
            if (typeof config !== 'string') throw new PerseonConfigError(`Parameter ${name} must be a string`, name)
            assertName(name, config)
        },
        (config) => (typeof config === 'string' ? sanitizeName(config) : config),
    ),
    position: constant('tick', pair(POINT_FORCE_POSITION), plainPair(POINT_FORCE_POSITION)),
    mode: enumeration('tick', POINT_FORCE_MODES),
    strength: plainNumber('tick', POINT_FORCE_DOMAINS.strength),
    radius: plainNumber('tick', POINT_FORCE_DOMAINS.radius),
    falloff: enumeration('tick', POINT_FORCE_FALLOFFS),
    enabled: constant('tick', boolean),
}

const REGION_AREA: Node = {
    kind: 'composite',
    stage: 'tick',
    check: (name, config) => {
        assertObject(name, config)
        assertShapeArea(name, config as ShapeArea)
    },
    sanitize: shapeArea,
}

const PLAYBACK_NODES: Record<string, Node> = {
    'externalForces.gravity': plainNumber('tick', EMITTER_PARAMETER_DOMAINS.gravity),
    'externalForces.damping': plainNumber('tick', EMITTER_PARAMETER_DOMAINS.damping),
    'externalForces.wind': {
        ...constant('tick', pair(WIND_DOMAINS), plainPair(WIND_DOMAINS)),
        pairDomains: WIND_DOMAINS,
    },
    'pointForces.<id>': {
        kind: 'record',
        stage: 'tick',
        check: (name, config) => {
            // Every field: a point force is set whole (`updatePointForce` merges first).
            assertObject(name, config)
            for (const [key, node] of Object.entries(POINT_FORCE_FIELDS)) {
                node.check(`${name}.${key}`, (config as Record<string, unknown>)[key])
            }
        },
        sanitize: fields(
            Object.fromEntries(Object.entries(POINT_FORCE_FIELDS).map(([key, node]) => [key, node.sanitize])),
        ),
    },
    ...Object.fromEntries(Object.entries(POINT_FORCE_FIELDS).map(([key, node]) => [`pointForces.<id>.${key}`, node])),
    'regions.<id>': {
        kind: 'record',
        stage: 'tick',
        check: (name, config) => {
            assertObject(name, config)
            REGION_AREA.check(`${name}.area`, (config as Record<string, unknown>).area)
        },
        sanitize: fields({ area: REGION_AREA.sanitize }),
    },
    'regions.<id>.area': REGION_AREA,
    'performance.maxUpdateRate': emitterOption('immediate', 'maxUpdateRate'),
    'performance.warmUpMaxTicks': emitterOption('immediate', 'warmUpMaxTicks'),
}

// ─── Emitter ─────────────────────────────────────────────────────────────────

const EMITTER_NODES: Record<string, Node> = {
    'emission.rate': emitterValue('cycle', 'spawnRate', TICK_IF_FIXED_OR_LINKED),
    'emission.duration': emitterValue('cycle', 'spawnDuration', TICK_IF_FIXED_OR_LINKED),
    'emission.count': emitterValue('cycle', 'spawnCount'),
    'emission.spawnStrategy': enumeration('birth', SPAWN_STRATEGIES),
    'playback.interval': emitterValue('cycle', 'repeatInterval'),
    'playback.startDelay': emitterValue('session', 'startDelay'),
    'playback.repeat': emitterValue('session', 'repeat'),
    'initialState.simulateTime': emitterValue('session', 'simulateTime'),
    'initialState.ensureAliveCount': emitterValue('session', 'ensureAliveCount'),
    'capacity.maxAlive': emitterOption('birth', 'maxAlive'),
    'capacity.limitStrategy': enumeration('birth', LIMIT_STRATEGIES),
    'capacity.initialPoolSize': emitterOption('construction', 'initialPoolSize'),
    'randomness.seedMode': enumeration('construction', SEED_MODES),
    'randomness.seed': plainNumber('construction', EMITTER_OPTION_DOMAINS.seed),
    eventBindings: {
        kind: 'record',
        stage: 'immediate',
        check: bindings('emitterTrigger', EMITTER_EVENT_TRIGGERS),
        sanitize: asIs,
    },
    'performance.maxUpdateRate': emitterOption('immediate', 'maxUpdateRate'),
    'performance.warmUpMaxTicks': emitterOption('immediate', 'warmUpMaxTicks'),
}

// ─── Layer ───────────────────────────────────────────────────────────────────

const POSITION_DOMAINS = { x: particleDomain('positionX'), y: particleDomain('positionY') }

const POINT_FORCE_FACTOR = layerValue(PARTICLE_OPTION_DOMAINS.pointForceFactor, 'pointForceFactor')

const LAYER_FIELDS: Record<string, Node> = {
    lifetime: layerValue(PARTICLE_OPTION_DOMAINS.lifetime, 'lifetime'),
    texture: {
        kind: 'composite',
        stage: 'birth',
        check: (name, config) => assertParticleTexture(name, config as never),
        sanitize: texture,
        whole: textureWhole,
    },
    kill: {
        kind: 'record',
        stage: 'birth',
        check: (name, config) => {
            assertObject(name, config)
            assertKillOptions(name, config as KillOptions)
        },
        sanitize: asIs,
    },
    events: {
        kind: 'record',
        stage: 'birth',
        check: bindings('particleTrigger', PARTICLE_EVENT_TRIGGERS),
        sanitize: asIs,
    },
    // Built once with the layer's render group: a set on an instance is an error.
    blendMode: enumeration(
        'construction',
        BLEND_MODE_CATALOG.map((blendMode) => blendMode.id),
    ),
    'kinetics.position': {
        kind: 'composite',
        stage: 'birth',
        check: (name, config) =>
            assertSpawnPosition(name, config as never, POSITION_DOMAINS, { x: ['positionX'], y: ['positionY'] }),
        sanitize: axes(POSITION_DOMAINS),
    },
    'kinetics.position.x': layerValue(POSITION_DOMAINS.x, 'positionX'),
    'kinetics.position.y': layerValue(POSITION_DOMAINS.y, 'positionY'),
    ...vectorNodes('kinetics.velocity', 'velocity'),
    ...vectorNodes('kinetics.acceleration', 'acceleration'),
    'kinetics.maxVelocity': plainNumber('tick', particleDomain('velocityMagnitude')),
    ...scaleNodes('scale.value', 'scale'),
    ...scaleNodes('scale.velocity', 'scaleVelocity'),
    ...scaleNodes('scale.acceleration', 'scaleAcceleration'),
    // `assertParticleOptions` holds both axes to the X domain: one cap for both.
    'scale.maxVelocity': plainNumber('tick', particleDomain('scaleVelocityX')),
    ...numberBlockNodes('rotation'),
    ...numberBlockNodes('alpha'),
    'color.value': {
        kind: 'composite',
        stage: 'birth',
        // A live gradient reads its source in the tick, as a Linked does.
        stageByStrategy: { linked: 'tick' },
        check: (name, config) => assertColorValue(name, config as never),
        sanitize: spawnColor,
    },
    'externalForces.gravityFactor': layerValue(PARTICLE_OPTION_DOMAINS.gravityFactor, 'gravityFactor'),
    'externalForces.dampingFactor': layerValue(PARTICLE_OPTION_DOMAINS.dampingFactor, 'dampingFactor'),
    'externalForces.windFactor': layerValue(PARTICLE_OPTION_DOMAINS.windFactor, 'windFactor'),
    'externalForces.pointForceFactors': {
        kind: 'record',
        stage: 'birth',
        check: (name, config) => {
            assertObject(name, config)
            for (const [id, factor] of Object.entries(config as Record<string, unknown>)) {
                POINT_FORCE_FACTOR.check(`${name}['${id}']`, factor)
            }
        },
        sanitize: entries(POINT_FORCE_FACTOR.sanitize),
    },
    'externalForces.pointForceFactors.<id>': POINT_FORCE_FACTOR,
}

const LAYER_NODES: Record<string, Node> = {
    ...LAYER_FIELDS,
    kinetics: blockNode('kinetics', LAYER_FIELDS),
    scale: blockNode('scale', LAYER_FIELDS),
    rotation: blockNode('rotation', LAYER_FIELDS),
    alpha: blockNode('alpha', LAYER_FIELDS),
}

/** The addressable nodes of each scope (`playback`, `emitter`, `layer`), as `OptionPathEntry` lists. */
export const OPTION_PATH_CATALOG: Readonly<Record<OptionScope, readonly OptionPathEntry[]>> = Object.freeze({
    playback: catalog(PLAYBACK_NODES),
    emitter: catalog(EMITTER_NODES),
    layer: catalog(LAYER_NODES),
})

// ─── Resolution ──────────────────────────────────────────────────────────────

/** An entry with an open segment: the fixed text before `<id>` and after it. */
type IdPattern = { prefix: string; suffix: string; entry: OptionPathEntry }

/** Per scope: the entries without an open segment by path, and those with one. */
const LOOKUP = Object.fromEntries(
    (Object.keys(OPTION_PATH_CATALOG) as OptionScope[]).map((scope) => {
        const exact = new Map<string, OptionPathEntry>()
        const patterns: IdPattern[] = []
        for (const entry of OPTION_PATH_CATALOG[scope]) {
            const at = entry.path.indexOf(ID_SEGMENT)
            if (at < 0) exact.set(entry.path, entry)
            else
                patterns.push({
                    prefix: entry.path.slice(0, at),
                    suffix: entry.path.slice(at + ID_SEGMENT.length),
                    entry,
                })
        }
        return [scope, { exact, patterns }]
    }),
) as Record<OptionScope, { exact: Map<string, OptionPathEntry>; patterns: IdPattern[] }>

/**
 * The entry of a concrete path (`'pointForces.toCounter.position'`), or
 * `undefined` if the scope has no such node. The id is a single segment, as
 * the names of emitters, regions and point forces take no dot:
 * `'pointForces.a.position'` is the `position` of the force `'a'`, and
 * `'pointForces.a.b'` names no node. Whether the id exists is the caller's to
 * check, against the ids it has.
 */
export const findOptionPathEntry = (scope: OptionScope, path: string): OptionPathEntry | undefined => {
    const { exact, patterns } = LOOKUP[scope]
    const found = exact.get(path)
    if (found) return found
    return patterns.find(({ prefix, suffix }) => {
        if (path.length <= prefix.length + suffix.length || !path.startsWith(prefix) || !path.endsWith(suffix))
            return false
        return !path.slice(prefix.length, path.length - suffix.length).includes('.')
    })?.entry
}
