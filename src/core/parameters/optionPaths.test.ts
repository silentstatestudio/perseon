import { describe, expect, test } from 'vitest'
import {
    OPTION_PATH_CATALOG,
    findOptionPathEntry,
    type OptionNodeKind,
    type OptionPathEntry,
    type OptionScope,
    type OptionStage,
    type OptionStrategy,
} from './optionPaths'
import type { EmitterOptionPath, LayerOptionPath, PlaybackOptionPath } from '../types/optionPaths'

/**
 * The catalog of addressable nodes.
 *
 * Contract assumed here (the module's shape is not fixed elsewhere):
 *
 * - `OPTION_PATH_CATALOG[scope]` lists every entry of a scope. A path is written
 *   as the dev writes it, with `<id>` standing for the open segment (point force,
 *   region and point-force-factor ids), as in `pointForces.<id>.*`.
 * - `findOptionPathEntry(scope, path)` resolves a concrete path (`'pointForces.toCounter.position'`)
 *   to its entry, or `undefined` if the scope has no such node.
 * - An entry carries `path`, `kind` (`'value' | 'composite' | 'record' | 'constant'`, the four
 *   node types), `stage` (the stages of `ParameterDescription.stage`),
 *   optionally `stageByStrategy` (the strategies whose stage differs from `stage`;
 *   a composite that can be a single value carries it too: `scale.*` uniform, `color.value`
 *   as a live gradient, which reads its source like a Linked),
 *   `validate(value)` (throws on a value of the wrong type or non-finite, with the
 *   `PerseonConfigError` path) and `sanitize(value)` (returns a clamped copy;
 *   `sanitize*Parameter`).
 */

const SCOPES: readonly OptionScope[] = ['playback', 'emitter', 'layer']

type ExpectedEntry = {
    kind: OptionNodeKind
    stage: OptionStage
    /** Strategies whose stage differs from `stage`. */
    stageByStrategy?: Partial<Record<OptionStrategy, OptionStage>>
}

/** A value read in the tick when Linked or modulated, at birth otherwise (layer). */
const BIRTH_OR_TICK: ExpectedEntry['stageByStrategy'] = { linked: 'tick', modulated: 'tick' }

/**
 * One row per path the catalog must hold. Paths marked `derived` are not rows of
 * the reference list of options (`REFERENCE_ROWS`): they come from the structure it
 * describes (see `DERIVED` below).
 */
const EXPECTED: Record<OptionScope, Record<string, ExpectedEntry>> = {
    playback: {
        'externalForces.gravity': { kind: 'constant', stage: 'tick' },
        'externalForces.damping': { kind: 'constant', stage: 'tick' },
        'externalForces.wind': { kind: 'constant', stage: 'tick' },
        'pointForces.<id>': { kind: 'record', stage: 'tick' },
        'pointForces.<id>.name': { kind: 'constant', stage: 'tick' },
        'pointForces.<id>.position': { kind: 'constant', stage: 'tick' },
        'pointForces.<id>.mode': { kind: 'constant', stage: 'tick' },
        'pointForces.<id>.strength': { kind: 'constant', stage: 'tick' },
        'pointForces.<id>.radius': { kind: 'constant', stage: 'tick' },
        'pointForces.<id>.falloff': { kind: 'constant', stage: 'tick' },
        'pointForces.<id>.enabled': { kind: 'constant', stage: 'tick' },
        'regions.<id>': { kind: 'record', stage: 'tick' },
        'regions.<id>.area': { kind: 'composite', stage: 'tick' },
        'performance.maxUpdateRate': { kind: 'constant', stage: 'immediate' },
        'performance.warmUpMaxTicks': { kind: 'constant', stage: 'immediate' },
    },
    emitter: {
        // Fixed and Linked read in the tick, before the scheduler; Range and List when the cycle is armed.
        'emission.rate': { kind: 'value', stage: 'cycle', stageByStrategy: { fixed: 'tick', linked: 'tick' } },
        'emission.duration': { kind: 'value', stage: 'cycle', stageByStrategy: { fixed: 'tick', linked: 'tick' } },
        'emission.count': { kind: 'value', stage: 'cycle' },
        'playback.interval': { kind: 'value', stage: 'cycle' },
        'playback.startDelay': { kind: 'value', stage: 'session' },
        'playback.repeat': { kind: 'value', stage: 'session' },
        'initialState.simulateTime': { kind: 'value', stage: 'session' },
        'initialState.ensureAliveCount': { kind: 'value', stage: 'session' },
        'capacity.maxAlive': { kind: 'constant', stage: 'birth' },
        'capacity.limitStrategy': { kind: 'constant', stage: 'birth' },
        'emission.spawnStrategy': { kind: 'constant', stage: 'birth' },
        'capacity.initialPoolSize': { kind: 'constant', stage: 'construction' },
        'randomness.seedMode': { kind: 'constant', stage: 'construction' },
        'randomness.seed': { kind: 'constant', stage: 'construction' },
        eventBindings: { kind: 'record', stage: 'immediate' },
        'performance.maxUpdateRate': { kind: 'constant', stage: 'immediate' },
        'performance.warmUpMaxTicks': { kind: 'constant', stage: 'immediate' },
    },
    layer: {
        lifetime: { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        texture: { kind: 'composite', stage: 'birth' },
        kill: { kind: 'record', stage: 'birth' },
        events: { kind: 'record', stage: 'birth' },
        // A constant node, read at construction: a set on an instance is an error.
        blendMode: { kind: 'constant', stage: 'construction' },
        // Layer: in the tick when Linked; a live gradient is the color's Linked.
        'color.value': { kind: 'composite', stage: 'birth', stageByStrategy: { linked: 'tick' } },
        'externalForces.gravityFactor': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'externalForces.dampingFactor': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'externalForces.windFactor': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'externalForces.pointForceFactors': { kind: 'record', stage: 'birth' },
        'externalForces.pointForceFactors.<id>': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        // The movement blocks: a record each, and the values inside at birth (base).
        kinetics: { kind: 'record', stage: 'birth' },
        'kinetics.position': { kind: 'composite', stage: 'birth' },
        'kinetics.position.x': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'kinetics.position.y': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'kinetics.velocity': { kind: 'composite', stage: 'birth' },
        'kinetics.velocity.angle': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'kinetics.velocity.magnitude': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'kinetics.acceleration': { kind: 'composite', stage: 'birth' },
        'kinetics.acceleration.angle': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'kinetics.acceleration.magnitude': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'kinetics.maxVelocity': { kind: 'constant', stage: 'tick' },
        scale: { kind: 'record', stage: 'birth' },
        // Uniform, the composite is a single value, with a value's stages.
        'scale.value': { kind: 'composite', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'scale.value.x': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'scale.value.y': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        // Uniform, the composite is a single value, with a value's stages.
        'scale.velocity': { kind: 'composite', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'scale.velocity.x': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'scale.velocity.y': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        // Uniform, the composite is a single value, with a value's stages.
        'scale.acceleration': { kind: 'composite', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'scale.acceleration.x': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'scale.acceleration.y': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'scale.maxVelocity': { kind: 'constant', stage: 'tick' },
        rotation: { kind: 'record', stage: 'birth' },
        'rotation.value': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'rotation.velocity': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'rotation.acceleration': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'rotation.maxVelocity': { kind: 'constant', stage: 'tick' },
        alpha: { kind: 'record', stage: 'birth' },
        'alpha.value': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'alpha.velocity': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'alpha.acceleration': { kind: 'value', stage: 'birth', stageByStrategy: BIRTH_OR_TICK },
        'alpha.maxVelocity': { kind: 'constant', stage: 'tick' },
    },
}

/**
 * Every configurable row of the reference list of options, by level: animation (the
 * playback scope), emitter and layer. `<id>` and `<name>` stand for the
 * `Record` keys and list items. Rows the list gives together (`rotation.velocity/acceleration`)
 * are written apart. Callbacks and constructors are rows too: the list marks them as
 * not-JSON, and the catalog must say it leaves them out.
 */
const REFERENCE_ROWS: Record<OptionScope, readonly string[]> = {
    playback: [
        'emitters',
        'regions',
        'events',
        'pointForces',
        'externalForces',
        'externalForces.gravity',
        'externalForces.damping',
        'externalForces.wind',
        'globalParameters',
        'localParameters',
        'randomness.seed',
        'performance.maxUpdateRate',
        'performance.warmUpMaxTicks',
        'regions.<id>.id',
        'regions.<id>.area',
        'pointForces.<id>.id',
        'pointForces.<id>.name',
        'pointForces.<id>.position',
        'pointForces.<id>.mode',
        'pointForces.<id>.strength',
        'pointForces.<id>.radius',
        'pointForces.<id>.falloff',
        'pointForces.<id>.enabled',
    ],
    emitter: [
        'id',
        'ParticleClass',
        'particles',
        'eventBindings',
        'eventBindings.<name>.emitterTrigger',
        'capacity',
        'capacity.maxAlive',
        'capacity.limitStrategy',
        'capacity.initialPoolSize',
        'emission.duration',
        'emission.count',
        'emission.rate',
        'emission.spawnStrategy',
        'initialState.simulateTime',
        'initialState.ensureAliveCount',
        'playback.startDelay',
        'playback.interval',
        'playback.repeat',
        'randomness.seedMode',
        'randomness.seed',
        'performance.maxUpdateRate',
        'performance.warmUpMaxTicks',
        'localParameters',
    ],
    layer: [
        'id',
        'texture',
        'texture.textures',
        'texture.animationFPS',
        'texture.animationLoop',
        'texture.startFrame',
        'lifetime',
        'kinetics.position',
        'kinetics.velocity',
        'kinetics.acceleration',
        'kinetics.maxVelocity',
        'scale.value',
        'scale.velocity',
        'scale.acceleration',
        'scale.maxVelocity',
        'rotation.value',
        'rotation.velocity',
        'rotation.acceleration',
        'rotation.maxVelocity',
        'alpha.value',
        'alpha.velocity',
        'alpha.acceleration',
        'alpha.maxVelocity',
        'color.value',
        'blendMode',
        'externalForces.gravityFactor',
        'externalForces.dampingFactor',
        'externalForces.windFactor',
        'externalForces.pointForceFactors',
        'kill',
        'events',
        'events.<name>.particleTrigger',
        'localParameters',
        'onInit',
        'onUpdate',
    ],
}

/** Rows of the reference list the catalog does not address, each with its reason. */
const EXCLUDED: Record<OptionScope, Record<string, string>> = {
    playback: {
        emitters: 'structure: the editor rebuilds it; an emitter is reached with getEmitter()',
        regions: 'the list: addRegion(); each region is regions.<id>',
        events: 'the list of names: addEventName() / removeEventName()',
        pointForces: 'the list: addPointForce() / removePointForce(); each force is pointForces.<id>',
        externalForces: 'a wrapper: its three fields are the nodes',
        globalParameters: 'values of the game: perseon.setGlobalParameter()',
        localParameters: 'param(id), not option()',
        'randomness.seed': 'a play option (AnimationPlayOptions.seed): the session is already seeded',
        'regions.<id>.id': 'the identity of the node is its path',
        'pointForces.<id>.id': 'the identity of the node is its path',
    },
    emitter: {
        id: 'identity',
        ParticleClass: 'a constructor, not JSON',
        particles: 'structure: the editor rebuilds it; a layer is reached with getLayer()',
        'eventBindings.<name>.emitterTrigger': 'inside the eventBindings node, which is replaced whole',
        capacity: 'a wrapper: its fields are the nodes',
        localParameters: 'removed from the emitter: locals are declared in the root',
    },
    layer: {
        id: 'identity',
        'texture.textures': 'inside the texture node, which is replaced whole',
        'texture.animationFPS': 'inside the texture node, which is replaced whole',
        'texture.animationLoop': 'inside the texture node, which is replaced whole',
        'texture.startFrame': 'inside the texture node, which is replaced whole',
        'events.<name>.particleTrigger': 'inside the events node, which is replaced whole',
        localParameters: 'removed from the layer: locals are declared in the root',
        onInit: 'a function, not JSON',
        onUpdate: 'a function, not JSON',
    },
}

/**
 * Catalog paths that are not a row of the reference list but follow from the structure it
 * describes, each with where it comes from.
 */
const DERIVED: Record<OptionScope, Record<string, string>> = {
    playback: {
        'pointForces.<id>': 'a record node: the PointForceConfig',
        'regions.<id>': 'a record node: the RegionOptions',
    },
    emitter: {},
    layer: {
        kinetics: 'a block of the layer: a record node',
        scale: 'a block of the layer: a record node',
        rotation: 'a block of the layer: a record node',
        alpha: 'a block of the layer: a record node',
        'kinetics.position.x': 'child of kinetics.position in its split mode',
        'kinetics.position.y': 'child of kinetics.position in its split mode',
        'kinetics.velocity.angle': 'child of kinetics.velocity in its polar mode',
        'kinetics.velocity.magnitude': 'child of kinetics.velocity in its polar mode',
        'kinetics.acceleration.angle': 'child of kinetics.acceleration in its polar mode',
        'kinetics.acceleration.magnitude': 'child of kinetics.acceleration in its polar mode',
        'scale.value.x': 'child of scale.value in its per-axis mode',
        'scale.value.y': 'child of scale.value in its per-axis mode',
        'scale.velocity.x': 'child of scale.velocity in its per-axis mode',
        'scale.velocity.y': 'child of scale.velocity in its per-axis mode',
        'scale.acceleration.x': 'child of scale.acceleration in its per-axis mode',
        'scale.acceleration.y': 'child of scale.acceleration in its per-axis mode',
        'externalForces.pointForceFactors.<id>': 'an entry of the Record row',
    },
}

const catalogPaths = (scope: OptionScope): string[] => OPTION_PATH_CATALOG[scope].map((entry) => entry.path)

describe('option path catalog: shape of each entry', () => {
    for (const scope of SCOPES) {
        test(`every ${scope} entry has a path, node kind, stage, validator and sanitizer`, () => {
            expect(OPTION_PATH_CATALOG[scope].length).toBeGreaterThan(0)
            for (const entry of OPTION_PATH_CATALOG[scope]) {
                expect(entry.path, 'path').toEqual(expect.any(String))
                expect(entry.path.length, `path of ${entry.path}`).toBeGreaterThan(0)
                expect(['value', 'composite', 'record', 'constant'], `kind of ${entry.path}`).toContain(entry.kind)
                expect(
                    ['construction', 'session', 'cycle', 'birth', 'tick', 'immediate'],
                    `stage of ${entry.path}`,
                ).toContain(entry.stage)
                expect(typeof entry.validate, `validate of ${entry.path}`).toBe('function')
                expect(typeof entry.sanitize, `sanitize of ${entry.path}`).toBe('function')
            }
        })

        test(`${scope} paths are unique`, () => {
            const paths = catalogPaths(scope)
            expect(new Set(paths).size).toBe(paths.length)
        })
    }
})

describe('option path catalog: kind and stage of each path', () => {
    for (const scope of SCOPES) {
        for (const [path, expected] of Object.entries(EXPECTED[scope])) {
            test(`${scope}: ${path} is a ${expected.kind} read at ${expected.stage}`, () => {
                const entry = OPTION_PATH_CATALOG[scope].find((candidate) => candidate.path === path)
                expect(entry, `${scope} has no entry for ${path}`).toBeDefined()
                expect(entry?.kind).toBe(expected.kind)
                expect(entry?.stage).toBe(expected.stage)
                expect(entry?.stageByStrategy ?? {}).toEqual(expected.stageByStrategy ?? {})
            })
        }
    }
})

describe('option path catalog: coverage against the reference list', () => {
    for (const scope of SCOPES) {
        test(`${scope}: the catalog holds every configurable row of the reference list that is not excluded, plus the derived ones`, () => {
            const expectedPaths = [
                ...REFERENCE_ROWS[scope].filter((row) => !(row in EXCLUDED[scope])),
                ...Object.keys(DERIVED[scope]),
            ].sort()
            expect(catalogPaths(scope).sort()).toEqual(expectedPaths)
        })

        test(`${scope}: the catalog has no path the reference list does not know or the structure does not derive`, () => {
            const known = new Set([...REFERENCE_ROWS[scope], ...Object.keys(DERIVED[scope])])
            const unknown = catalogPaths(scope).filter((path) => !known.has(path))
            expect(unknown).toEqual([])
        })

        test(`${scope}: every exclusion is a row of the reference list, and no derived path is also a row`, () => {
            for (const excluded of Object.keys(EXCLUDED[scope])) {
                expect(REFERENCE_ROWS[scope], `excluded ${excluded} is not a row of the reference list`).toContain(
                    excluded,
                )
            }
            for (const derived of Object.keys(DERIVED[scope])) {
                expect(REFERENCE_ROWS[scope], `derived ${derived} is already a row`).not.toContain(derived)
            }
        })

        test(`${scope}: the kind and stage table above covers exactly the catalog`, () => {
            expect(Object.keys(EXPECTED[scope]).sort()).toEqual(catalogPaths(scope).sort())
        })
    }
})

describe('option path catalog: resolving a concrete path', () => {
    // `satisfies` makes tsc check that each sample is a path of its scope's type.
    const PLAYBACK_SAMPLES = [
        'externalForces.gravity',
        'externalForces.wind',
        'pointForces.toCounter',
        'pointForces.toCounter.position',
        'regions.water',
        'regions.water.area',
        'performance.maxUpdateRate',
    ] as const satisfies readonly PlaybackOptionPath[]
    const EMITTER_SAMPLES = [
        'emission.rate',
        'playback.startDelay',
        'capacity.maxAlive',
        'randomness.seed',
        'eventBindings',
    ] as const satisfies readonly EmitterOptionPath[]
    const LAYER_SAMPLES = [
        'alpha.value',
        'alpha',
        'kinetics.position',
        'kinetics.velocity.angle',
        'scale.value.x',
        'externalForces.pointForceFactors.toCounter',
        'texture',
    ] as const satisfies readonly LayerOptionPath[]
    const SAMPLES: Record<OptionScope, readonly string[]> = {
        playback: PLAYBACK_SAMPLES,
        emitter: EMITTER_SAMPLES,
        layer: LAYER_SAMPLES,
    }

    for (const scope of SCOPES) {
        test(`${scope}: every concrete path the type accepts resolves to an entry`, () => {
            for (const path of SAMPLES[scope]) {
                expect(findOptionPathEntry(scope, path), `${scope}: ${path}`).toBeDefined()
            }
        })
    }

    test('an id segment resolves to the `<id>` entry of its position', () => {
        expect(findOptionPathEntry('playback', 'pointForces.toCounter')?.path).toBe('pointForces.<id>')
        expect(findOptionPathEntry('playback', 'pointForces.toCounter.position')?.path).toBe(
            'pointForces.<id>.position',
        )
        expect(findOptionPathEntry('playback', 'regions.water.area')?.path).toBe('regions.<id>.area')
        expect(findOptionPathEntry('layer', 'externalForces.pointForceFactors.toCounter')?.path).toBe(
            'externalForces.pointForceFactors.<id>',
        )
    })

    // Before, the id was whatever lay between the fixed prefix and the longest fixed suffix, dots included.
    test('an id is a single segment: a dotted one names no node', () => {
        expect(findOptionPathEntry('playback', 'pointForces.a.position')?.path).toBe('pointForces.<id>.position')
        expect(findOptionPathEntry('playback', 'pointForces.toCounter')?.path).toBe('pointForces.<id>')
        expect(findOptionPathEntry('playback', 'pointForces.a.b.position')).toBeUndefined()
        expect(findOptionPathEntry('playback', 'pointForces.a.b')).toBeUndefined()
        expect(findOptionPathEntry('playback', 'pointForces.toCounter.color')).toBeUndefined()
        expect(findOptionPathEntry('playback', 'regions.a.b.area')).toBeUndefined()
        expect(findOptionPathEntry('layer', 'externalForces.pointForceFactors.a.b')).toBeUndefined()
    })

    test('an open segment is never empty', () => {
        expect(findOptionPathEntry('playback', 'pointForces.')).toBeUndefined()
        expect(findOptionPathEntry('playback', 'regions.')).toBeUndefined()
        expect(findOptionPathEntry('layer', 'externalForces.pointForceFactors.')).toBeUndefined()
    })

    test('blendMode resolves: the node exists, and it is a set on an instance that fails', () => {
        expect(findOptionPathEntry('layer', 'blendMode')?.stage).toBe('construction')
    })

    test('a path of another scope, a misspelt one and an excluded one resolve to nothing', () => {
        expect(findOptionPathEntry('playback', 'emission.rate')).toBeUndefined()
        expect(findOptionPathEntry('emitter', 'externalForces.gravity')).toBeUndefined()
        expect(findOptionPathEntry('layer', 'capacity.maxAlive')).toBeUndefined()
        expect(findOptionPathEntry('layer', 'alpha.valu')).toBeUndefined()
        expect(findOptionPathEntry('emitter', 'particles')).toBeUndefined()
        expect(findOptionPathEntry('layer', 'onUpdate')).toBeUndefined()
    })
})

describe('option path catalog: validator and sanitizer', () => {
    const entryOf = (scope: OptionScope, path: string): OptionPathEntry => {
        const entry = findOptionPathEntry(scope, path)
        if (!entry) throw new Error(`no entry for ${scope}:${path}`)
        return entry
    }

    test('a value of the right type passes the validator', () => {
        expect(() => entryOf('playback', 'externalForces.gravity').validate(9.8)).not.toThrow()
        expect(() => entryOf('emitter', 'emission.rate').validate({ min: 1, max: 3 })).not.toThrow()
        expect(() => entryOf('layer', 'alpha.value').validate(0.5)).not.toThrow()
    })

    test('NaN, Infinity and the wrong type are errors, not clipped', () => {
        const gravity = entryOf('playback', 'externalForces.gravity')
        expect(() => gravity.validate(NaN)).toThrow()
        expect(() => gravity.validate(Infinity)).toThrow()
        expect(() => gravity.validate('9.8')).toThrow()
        expect(() => entryOf('emitter', 'emission.rate').validate({ min: NaN, max: 3 })).toThrow()
        expect(() => entryOf('emitter', 'emission.spawnStrategy').validate('sideways')).toThrow()
        expect(() => entryOf('layer', 'alpha.value').validate({ unknown: true })).toThrow()
    })

    test('an out-of-domain number is still valid input: the sanitizer clips it', () => {
        const gravity = entryOf('playback', 'externalForces.gravity')
        expect(() => gravity.validate(5000)).not.toThrow()
        expect(gravity.sanitize(5000)).toBe(1000)
        expect(gravity.sanitize(-5000)).toBe(-1000)
        expect(entryOf('layer', 'alpha.value').sanitize(2)).toBe(1)
    })

    test('the sanitizer leaves an in-domain value as it is', () => {
        expect(entryOf('playback', 'externalForces.gravity').sanitize(9.8)).toBe(9.8)
        expect(entryOf('layer', 'alpha.value').sanitize(0.25)).toBe(0.25)
    })

    test('the sanitizer clips the fields of a Range and returns a copy, not the input', () => {
        const input = { min: -5, max: 3 }
        const sanitized = entryOf('emitter', 'emission.rate').sanitize(input) as { min: number; max: number }
        expect(sanitized.min).toBe(0)
        expect(sanitized.max).toBe(3)
        expect(sanitized).not.toBe(input)
        expect(input).toEqual({ min: -5, max: 3 })
    })

    test('blendMode is checked against the blend modes the format has', () => {
        expect(() => entryOf('layer', 'blendMode').validate('add')).not.toThrow()
        expect(() => entryOf('layer', 'blendMode').validate('glow')).toThrow()
    })

    test('an id segment does not change which validator a field gets', () => {
        const position = entryOf('playback', 'pointForces.toCounter.position')
        expect(() => position.validate({ x: 1, y: 2 })).not.toThrow()
        expect(() => position.validate({ x: NaN, y: 2 })).toThrow()
    })
    const TWO_PI = 2 * Math.PI

    test('each axis of a composite clips to its own domain', () => {
        const scaleValue = entryOf('layer', 'scale.value')
        expect(scaleValue.sanitize({ x: 5000, y: -1 })).toEqual({ x: 1000, y: 0 })
        expect(scaleValue.sanitize({ x: -1, y: 5000 })).toEqual({ x: 0, y: 1000 })
        expect(entryOf('layer', 'scale.velocity').sanitize({ x: 500, y: -500 })).toEqual({ x: 100, y: -100 })
        expect(entryOf('layer', 'scale.acceleration').sanitize({ x: -50, y: 50 })).toEqual({ x: -10, y: 10 })
        expect(entryOf('layer', 'scale.value.y').sanitize(5000)).toBe(1000)
        expect(entryOf('layer', 'scale.velocity.y').sanitize(500)).toBe(100)
        expect(entryOf('layer', 'scale.acceleration.y').sanitize(-50)).toBe(-10)
        // Uniform, the scale is one value in the X domain (assertScaleValue).
        expect(scaleValue.sanitize(5000)).toBe(1000)
        expect(entryOf('layer', 'kinetics.velocity').sanitize({ angle: 10, magnitude: -5 })).toEqual({
            angle: TWO_PI,
            magnitude: 0,
        })
        expect(entryOf('layer', 'kinetics.acceleration').sanitize({ angle: -10, magnitude: 5000 })).toEqual({
            angle: -TWO_PI,
            magnitude: 1000,
        })
        expect(entryOf('layer', 'kinetics.position').sanitize({ x: 1e9, y: -1e9 })).toEqual({ x: 1e5, y: -1e5 })
        expect(entryOf('layer', 'kinetics.position.y').sanitize(-1e9)).toBe(-1e5)
        expect(entryOf('layer', 'kinetics.velocity.magnitude').sanitize(-1)).toBe(0)
    })

    test('a list clips each value and each weight', () => {
        expect(
            entryOf('layer', 'alpha.value').sanitize({
                values: [{ value: 2, weight: 0 }, { value: -1 }],
                selectionMode: 'random',
            }),
        ).toEqual({ values: [{ value: 1, weight: 1 }, { value: 0 }], selectionMode: 'random' })
        expect(
            entryOf('layer', 'kinetics.position').sanitize({
                values: [{ value: { x: 1e9, y: -1e9 } }],
                selectionMode: 'ordered',
            }),
        ).toEqual({ values: [{ value: { x: 1e5, y: -1e5 } }], selectionMode: 'ordered' })
        expect(
            entryOf('layer', 'kinetics.velocity').sanitize({
                values: [{ value: { angle: 10, magnitude: -1 } }],
                selectionMode: 'shuffle',
            }),
        ).toEqual({ values: [{ value: { angle: TWO_PI, magnitude: 0 } }], selectionMode: 'shuffle' })
        expect(() =>
            entryOf('layer', 'alpha.value').validate({ values: [{ value: NaN }], selectionMode: 'random' }),
        ).toThrow()
        expect(() => entryOf('layer', 'alpha.value').validate({ values: [{ value: 1 }], selectionMode: 'x' })).toThrow()
    })

    test('an area clips its center, its sizes and its rotation', () => {
        const position = entryOf('layer', 'kinetics.position')
        expect(position.sanitize({ center: { x: 1e9, y: -1e9 }, radius: -3 })).toEqual({
            center: { x: 1e6, y: -1e6 },
            radius: 0,
        })
        expect(position.sanitize({ center: { x: 0, y: 0 }, width: -1, height: 2e6, rotation: 10 })).toEqual({
            center: { x: 0, y: 0 },
            width: 0,
            height: 1e6,
            rotation: TWO_PI,
        })
        expect(position.sanitize({ points: [{ x: 2e6, y: 0 }] })).toEqual({ points: [{ x: 1e6, y: 0 }] })
        expect(() => position.validate({ center: { x: 1e9, y: 0 }, radius: -3 })).not.toThrow()
        expect(() => position.validate({ center: { x: NaN, y: 0 }, radius: 3 })).toThrow()
        expect(() => position.validate({ center: { x: 0, y: 0 }, innerRadius: 5, outerRadius: 2 })).toThrow()
        const area = entryOf('playback', 'regions.water.area')
        expect(area.sanitize({ center: { x: -2e6, y: 0 }, innerRadius: -1, outerRadius: 5 })).toEqual({
            center: { x: -1e6, y: 0 },
            innerRadius: 0,
            outerRadius: 5,
        })
        expect(() => area.validate({ nothing: 1 })).toThrow()
        expect(() => area.validate(3)).toThrow()
    })

    test('a modulated value clips its base and its modifiers', () => {
        const sanitized = entryOf('layer', 'alpha.value').sanitize({
            base: { min: -1, max: 2 },
            modifiers: [
                {
                    blend: 'add',
                    strength: 50,
                    source: {
                        type: 'modulator',
                        modulator: { shape: 'sine', frequency: 1000, amplitude: 5000, offset: -5000, phase: 2 },
                    },
                },
                { blend: 'multiply', strength: -50, source: { type: 'paramRef', sourceParameterId: 'speed' } },
            ],
        })
        expect(sanitized).toEqual({
            base: { min: 0, max: 1 },
            modifiers: [
                {
                    blend: 'add',
                    strength: 10,
                    source: {
                        type: 'modulator',
                        modulator: { shape: 'sine', frequency: 100, amplitude: 1000, offset: -1000, phase: 1 },
                    },
                },
                { blend: 'multiply', strength: -10, source: { type: 'paramRef', sourceParameterId: 'speed' } },
            ],
        })
        expect(() =>
            entryOf('layer', 'alpha.value').validate({
                base: 0.5,
                modifiers: [{ blend: 'divide', strength: 1, source: { type: 'paramRef', sourceParameterId: 's' } }],
            }),
        ).toThrow()
    })

    test('a Linked clips its transfer function: y into the node domain, bends into [-1, 1]', () => {
        const linked = {
            sourceParameterId: 'lifeProgress',
            transferFunction: {
                points: [
                    { x: 0, y: -1 },
                    { x: 1, y: 5 },
                ],
                segmentBends: [3],
            },
        }
        expect(entryOf('layer', 'alpha.value').sanitize(linked)).toEqual({
            sourceParameterId: 'lifeProgress',
            transferFunction: {
                points: [
                    { x: 0, y: 0 },
                    { x: 1, y: 1 },
                ],
                segmentBends: [1],
            },
        })
        expect(() => entryOf('layer', 'alpha.value').validate(linked)).not.toThrow()
        // A Linked to itself is the load's error, here too.
        expect(() => entryOf('layer', 'alpha.value').validate({ ...linked, sourceParameterId: 'alpha' })).toThrow()
        expect(() =>
            entryOf('emitter', 'emission.rate').validate({ ...linked, sourceParameterId: 'spawnRate' }),
        ).toThrow()
    })

    test('a color clips its colors; a random range its positions to [0, 1], a live gradient not', () => {
        const color = entryOf('layer', 'color.value')
        expect(color.sanitize(0x1ffffff)).toBe(0xffffff)
        expect(
            color.sanitize({
                stops: [
                    [-1, 0x1ffffff],
                    [2, 0],
                ],
            }),
        ).toEqual({
            stops: [
                [0, 0xffffff],
                [1, 0],
            ],
        })
        expect(
            color.sanitize({
                stops: [
                    [-50, 0x1ffffff],
                    [500, 0],
                ],
                sourceParameterId: 'velocityMagnitude',
            }),
        ).toEqual({
            stops: [
                [-50, 0xffffff],
                [500, 0],
            ],
            sourceParameterId: 'velocityMagnitude',
        })
        expect(color.sanitize({ values: [{ value: -1 }], selectionMode: 'random' })).toEqual({
            values: [{ value: 0 }],
            selectionMode: 'random',
        })
        expect(() => color.validate({ stops: [[0, 0]] })).toThrow()
        expect(() => color.validate('red')).toThrow()
    })

    test('a texture clips its sprite numbers, alone or in a list', () => {
        const texture = entryOf('layer', 'texture')
        expect(texture.sanitize('dot')).toBe('dot')
        expect(texture.sanitize({ textures: ['a', 'b'], animationFPS: 0, startFrame: -5 })).toEqual({
            textures: ['a', 'b'],
            animationFPS: 1,
            startFrame: -1,
        })
        expect(
            texture.sanitize({
                values: [{ value: { textures: ['a'], animationFPS: 0 }, weight: 0 }],
                selectionMode: 'random',
            }),
        ).toEqual({ values: [{ value: { textures: ['a'], animationFPS: 1 }, weight: 1 }], selectionMode: 'random' })
        expect(() => texture.validate({ textures: [] })).toThrow()
        expect(() => texture.validate(3)).toThrow()
    })

    test('a record clips each field through its own node, and rejects what is not an object', () => {
        expect(entryOf('layer', 'alpha').sanitize({ value: 3, velocity: 5, maxVelocity: 9 })).toEqual({
            value: 1,
            velocity: 1,
            maxVelocity: 1,
        })
        expect(
            entryOf('layer', 'scale').sanitize({ value: { x: 5000, y: -1 }, velocity: 500, maxVelocity: 500 }),
        ).toEqual({ value: { x: 1000, y: 0 }, velocity: 100, maxVelocity: 100 })
        expect(
            entryOf('layer', 'kinetics').sanitize({
                position: { center: { x: 2e6, y: 0 }, radius: 1 },
                velocity: { angle: 0, magnitude: -1 },
                maxVelocity: 1e9,
            }),
        ).toEqual({
            position: { center: { x: 1e6, y: 0 }, radius: 1 },
            velocity: { angle: 0, magnitude: 0 },
            maxVelocity: 10_000,
        })
        expect(() => entryOf('layer', 'alpha').validate({ value: 0.5, maxVelocity: 'x' })).toThrow()
        expect(() => entryOf('layer', 'kinetics').validate(null)).toThrow()

        const factors = entryOf('layer', 'externalForces.pointForceFactors')
        expect(factors.sanitize({ a: -1, b: { min: -1, max: 2 } })).toEqual({ a: 0, b: { min: 0, max: 2 } })
        expect(() => factors.validate({ a: 'x' })).toThrow()
        expect(entryOf('layer', 'externalForces.pointForceFactors.toCounter').sanitize(-1)).toBe(0)

        const force = {
            id: 'toCounter',
            name: 'Counter',
            position: { x: 2e5, y: 0 },
            mode: 'attract',
            strength: -1,
            radius: 50,
            falloff: 'none',
            enabled: true,
        }
        const pointForce = entryOf('playback', 'pointForces.toCounter')
        expect(pointForce.sanitize(force)).toEqual({ ...force, position: { x: 1e5, y: 0 }, strength: 0 })
        expect(() => pointForce.validate(force)).not.toThrow()
        expect(() => pointForce.validate({ ...force, enabled: undefined })).toThrow()
        expect(() => pointForce.validate({ ...force, mode: 'spin' })).toThrow()

        const region = entryOf('playback', 'regions.water')
        expect(region.sanitize({ id: 'water', area: { center: { x: 2e6, y: 0 }, radius: -1 } })).toEqual({
            id: 'water',
            area: { center: { x: 1e6, y: 0 }, radius: 0 },
        })
        expect(() => region.validate({ id: 'water' })).toThrow()

        const kill = entryOf('layer', 'kill')
        expect(() => kill.validate({ regionId: '', behavior: 'inside' })).toThrow()
        expect(() => kill.validate({ regionId: 'water', behavior: 'inside' })).not.toThrow()
        expect(() => kill.validate({ regionId: 'water', behavior: 'killInside' })).toThrow()
        const events = entryOf('layer', 'events')
        expect(() => events.validate({ gone: { particleTrigger: 'onDeath' } })).not.toThrow()
        expect(() => events.validate({ gone: { particleTrigger: 'onEmitStart' } })).toThrow()
        const eventBindings = entryOf('emitter', 'eventBindings')
        expect(() => eventBindings.validate({ go: { emitterTrigger: 'onEmitStart' } })).not.toThrow()
        expect(() => eventBindings.validate({ go: { emitterTrigger: 'onDeath' } })).toThrow()
    })

    test('the sanitizer never writes into its input, frozen all the way down', () => {
        const deepFreeze = <T>(value: T): T => {
            if (typeof value === 'object' && value !== null) {
                Object.values(value).forEach(deepFreeze)
                Object.freeze(value)
            }
            return value
        }
        const curve = (y: number) => ({ points: [{ x: 2, y }], segmentBends: [] })
        const samples: [OptionScope, string, unknown][] = [
            ['layer', 'scale', { value: { x: 5000, y: -1 }, velocity: 500 }],
            ['layer', 'kinetics', { position: { center: { x: 2e6, y: 0 }, radius: -1 }, maxVelocity: 1e9 }],
            [
                'layer',
                'kinetics.position',
                { values: [{ value: { x: 1e9, y: 0 }, weight: 0 }], selectionMode: 'random' },
            ],
            [
                'layer',
                'alpha.value',
                {
                    base: { sourceParameterId: 'lifeProgress', transferFunction: curve(5) },
                    modifiers: [
                        {
                            blend: 'add',
                            strength: 50,
                            source: {
                                type: 'modulator',
                                modulator: {
                                    shape: 'custom',
                                    frequency: 1e3,
                                    amplitude: 0,
                                    offset: 0,
                                    phase: 0,
                                    curve: curve(2),
                                },
                            },
                        },
                    ],
                },
            ],
            [
                'layer',
                'color.value',
                {
                    stops: [
                        [-1, 0x1ffffff],
                        [2, 0],
                    ],
                    distribution: curve(0),
                },
            ],
            [
                'layer',
                'texture',
                { values: [{ value: { textures: ['a'], animationFPS: 0 } }], selectionMode: 'random' },
            ],
            ['layer', 'externalForces.pointForceFactors', { a: -1, b: { min: -1, max: 2 } }],
            ['emitter', 'emission.rate', { min: -5, max: 3, distribution: curve(0) }],
            [
                'playback',
                'regions.water',
                {
                    id: 'water',
                    area: {
                        points: [
                            { x: 2e6, y: 0 },
                            { x: 0, y: 1 },
                            { x: 1, y: 1 },
                        ],
                    },
                },
            ],
            [
                'playback',
                'pointForces.toCounter',
                {
                    id: 'toCounter',
                    name: 'n',
                    position: { x: 2e5, y: 0 },
                    mode: 'attract',
                    strength: -1,
                    radius: 1,
                    falloff: 'none',
                    enabled: true,
                },
            ],
            ['playback', 'externalForces.wind', { angle: 10, magnitude: -1 }],
        ]
        for (const [scope, path, sample] of samples) {
            const before = structuredClone(sample)
            const input = deepFreeze(sample)
            expect(() => entryOf(scope, path).sanitize(input), `${scope}:${path}`).not.toThrow()
            expect(() => entryOf(scope, path).validate(input), `${scope}:${path}`).not.toThrow()
            expect(input, `${scope}:${path}`).toEqual(before)
        }
    })
})
