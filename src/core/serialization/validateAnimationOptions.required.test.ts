import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import Ajv, { type ValidateFunction } from 'ajv'
import { describe, expect, it } from 'vitest'
import { validateAnimationOptions } from './validateAnimationOptions'

/*
 * Every field the JSON Schema marks as required, taken out of a valid file or given a value of the wrong
 * type, must make `validateAnimationOptions` say which field it is and what is wrong with it, in words a
 * person or a model can act on, never the text of a property read off a missing value.
 *
 * The cases are generated: the schema is walked alongside each valid file, and every required field met
 * on the way is removed, set to `null`, or set to a value of another type. A change that leaves the
 * file valid by the schema is not a case (a gradient without its source is a random range, a texture
 * id is a string). The test also checks that the files reach every required field the schema declares.
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type Schema = Record<string, unknown>
/** A key of an object, an index of a list, or a name chosen by the file (an event name in a binding map). */
type Segment = string | number | { readonly id: string }

const keyOf = (segment: Segment): string | number => (typeof segment === 'object' ? segment.id : segment)

const SCHEMA_FILE = fileURLToPath(new URL('../../../schema/perseon-animation.schema.json', import.meta.url))
const SCENES = fileURLToPath(new URL('../../testSupport/scenes/', import.meta.url))

const schema = JSON.parse(readFileSync(SCHEMA_FILE, 'utf8')) as Schema
const SCHEMA_ID = schema.$id as string
const ajv = new Ajv({ allErrors: false })
ajv.addSchema(schema)
const validateWithSchema = ajv.getSchema(SCHEMA_ID) as ValidateFunction

/** The schema node at a JSON pointer of the schema file (`#/definitions/PointValue`). */
const nodeAt = (pointer: string): Schema =>
    pointer
        .slice(2)
        .split('/')
        .filter((part) => part.length > 0)
        .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], schema) as Schema

const matchers = new Map<string, ValidateFunction>()
/** Whether `value` is valid against the schema node at `pointer`. */
const matches = (pointer: string, value: unknown): boolean => {
    let matcher = matchers.get(pointer)
    if (matcher === undefined) {
        matcher = ajv.compile({ $ref: `${SCHEMA_ID}${pointer}` })
        matchers.set(pointer, matcher)
    }
    return matcher(value)
}

/** Every object of the schema that declares required fields, by pointer, with those fields. */
const requiredFieldsOfSchema = (): Map<string, string[]> => {
    const found = new Map<string, string[]>()
    const visit = (node: unknown, pointer: string) => {
        if (typeof node !== 'object' || node === null) return
        const required = (node as Schema).required
        if (Array.isArray(required)) found.set(pointer, required as string[])
        for (const [key, child] of Object.entries(node)) {
            if (key === 'required' || key === 'enum') continue
            visit(child, `${pointer}/${key}`)
        }
    }
    visit(schema, '#')
    return found
}

const isRecord = (value: unknown): value is Record<string, Json> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/** A required field, found in a valid file: where it is, and which object of the schema asks for it. */
interface RequiredField {
    readonly file: Json
    /** The path, in the file, of the object that holds the field. */
    readonly owner: readonly Segment[]
    readonly field: string
    /** The pointer of the schema object that declares the field required. */
    readonly declaredAt: string
}

/** Walks `value` with the schema node at `pointer`, collecting every required field it holds. */
const walk = (file: Json, value: Json, pointer: string, path: Segment[], into: RequiredField[]) => {
    const node = nodeAt(pointer)
    if (typeof node.$ref === 'string') {
        walk(file, value, node.$ref, path, into)
        return
    }
    if (Array.isArray(node.anyOf)) {
        const branch = node.anyOf.findIndex((_, index) => matches(`${pointer}/anyOf/${index}`, value))
        if (branch >= 0) walk(file, value, `${pointer}/anyOf/${branch}`, path, into)
        return
    }
    if (isRecord(value)) {
        for (const field of (node.required as string[] | undefined) ?? []) {
            if (field in value) into.push({ file, owner: path, field, declaredAt: pointer })
        }
        const properties = (node.properties as Record<string, unknown> | undefined) ?? {}
        for (const [key, child] of Object.entries(value)) {
            if (key in properties) walk(file, child, `${pointer}/properties/${key}`, [...path, key], into)
            else if (isRecord(node.additionalProperties)) {
                walk(file, child, `${pointer}/additionalProperties`, [...path, { id: key }], into)
            }
        }
    }
    if (Array.isArray(value) && isRecord(node.items)) {
        value.forEach((item, index) => walk(file, item, `${pointer}/items`, [...path, index], into))
    }
}

const curve = (from: number, to: number): Json => ({
    points: [
        { x: 0, y: from },
        { x: 1, y: to },
    ],
    segmentBends: [0],
})

/**
 * A file that reaches every branch of the format the test scenes do not: each kind of area, of list,
 * of color, of modifier source and of parameter, the events, the point forces and the regions.
 */
const everyBranch: Json = {
    formatVersion: 3,
    regions: [
        { id: 'rectangle', area: { center: { x: 0, y: 0 }, width: 10, height: 10, rotation: 0 } },
        { id: 'circle', area: { center: { x: 0, y: 0 }, radius: 5 } },
        { id: 'ring', area: { center: { x: 0, y: 0 }, innerRadius: 2, outerRadius: 5 } },
        { id: 'capsule', area: { center: { x: 0, y: 0 }, radius: 2, length: 10 } },
        {
            id: 'polygon',
            area: {
                points: [
                    { x: 0, y: 0 },
                    { x: 10, y: 0 },
                    { x: 0, y: 10 },
                ],
            },
        },
    ],
    events: ['spawned', 'started'],
    pointForces: [
        {
            id: 'pull',
            name: 'Pull',
            position: { x: 0, y: 0 },
            mode: 'attract',
            strength: 10,
            radius: 50,
            falloff: 'linear',
            enabled: true,
        },
    ],
    externalForces: { gravity: 10, damping: 0.1, wind: { angle: 0, magnitude: 5 } },
    globalParameters: [{ id: 'speed', type: 'continuous', label: 'Speed', domain: { min: 0, max: 1 }, value: 0.5 }],
    localParameters: [
        { id: 'mood', type: 'label', label: 'Mood', domain: ['calm', 'wild'], value: 0 },
        {
            id: 'drift',
            type: 'continuous',
            label: 'Drift',
            domain: { min: 0, max: 1 },
            value: { sourceParameterId: 'speed', transferFunction: curve(0, 1) },
        },
        {
            id: 'jitter',
            type: 'continuous',
            label: 'Jitter',
            domain: { min: 0, max: 1 },
            value: {
                min: 0,
                max: 1,
                distribution: curve(1, 1),
                distributionKind: { type: 'preset', presetId: 'uniform' },
            },
            sampleScope: 'particle',
        },
        {
            id: 'pick',
            type: 'discrete',
            label: 'Pick',
            domain: { min: 0, max: 3 },
            value: { selectionMode: 'shuffle', values: [{ value: 1 }, { value: 2, weight: 2 }] },
            sampleScope: 'emitter',
        },
    ],
    emitters: [
        {
            id: 'every-branch',
            eventBindings: { started: { emitterTrigger: 'onEmitStart' } },
            capacity: { maxAlive: 100 },
            emission: { rate: 10 },
            particles: {
                selectionMode: 'random',
                values: [
                    {
                        value: {
                            texture: {
                                selectionMode: 'ordered',
                                values: [{ value: 'dot' }, { value: { textures: ['frame-1', 'frame-2'] } }],
                            },
                            lifetime: 1,
                            kill: { regionId: 'ring', behavior: 'outside' },
                            events: { spawned: { particleTrigger: 'onSpawn' } },
                            kinetics: {
                                position: { center: { x: 0, y: 0 }, radius: 5 },
                                velocity: { selectionMode: 'random', values: [{ value: { angle: 0, magnitude: 10 } }] },
                                acceleration: { angle: 0, magnitude: 1 },
                            },
                            scale: { value: { x: 1, y: 1 } },
                            rotation: { value: 0 },
                            alpha: {
                                value: {
                                    base: 1,
                                    modifiers: [
                                        {
                                            source: { type: 'paramRef', sourceParameterId: 'lifeProgress' },
                                            blend: 'multiply',
                                            strength: 1,
                                        },
                                        {
                                            source: {
                                                type: 'modulator',
                                                modulator: {
                                                    shape: 'custom',
                                                    frequency: 1,
                                                    amplitude: 1,
                                                    offset: 0,
                                                    phase: 0,
                                                    curve: curve(0, 1),
                                                },
                                            },
                                            blend: 'add',
                                            strength: 0.5,
                                        },
                                    ],
                                },
                            },
                            color: {
                                value: {
                                    stops: [
                                        [0, 0xff0000],
                                        [1, 0x0000ff],
                                    ],
                                    sourceParameterId: 'lifeProgress',
                                },
                            },
                            externalForces: { pointForceFactors: { pull: 1 } },
                        },
                    },
                    {
                        value: {
                            texture: 'dot',
                            kinetics: { position: { selectionMode: 'ordered', values: [{ value: { x: 0, y: 0 } }] } },
                            scale: { value: { selectionMode: 'random', values: [{ value: { x: 1, y: 1 } }] } },
                            color: {
                                value: {
                                    stops: [
                                        [0, 0],
                                        [1, 0xffffff],
                                    ],
                                    distribution: curve(1, 1),
                                    distributionKind: { type: 'custom' },
                                },
                            },
                        },
                    },
                    {
                        value: {
                            texture: 'dot',
                            color: { value: { selectionMode: 'random', values: [{ value: 0xffffff }] } },
                        },
                    },
                ],
            },
        },
    ],
}

const sceneFiles = readdirSync(SCENES).filter((name) => name.endsWith('.perseon-runtime.json'))
const files: [string, Json][] = [
    ...sceneFiles.map((name): [string, Json] => [name, JSON.parse(readFileSync(join(SCENES, name), 'utf8')) as Json]),
    ['a file with every branch', everyBranch],
]

const found: RequiredField[] = []
for (const [, file] of files) walk(file, file, '#', [], found)

/** Where a field sits, in the engine's own notation, with every list index as `[]`. */
const pattern = (path: readonly Segment[]): string =>
    path.map((segment) => (typeof segment === 'number' ? '[]' : `.${keyOf(segment)}`)).join('')

const at = (root: Json, path: readonly Segment[]): Record<string, Json> =>
    path.reduce<Json>((node, segment) => (node as Record<string | number, Json>)[keyOf(segment)], root) as Record<
        string,
        Json
    >

const CHANGES: [string, (owner: Record<string, Json>, field: string) => void][] = [
    ['missing', (owner, field) => delete owner[field]],
    ['null', (owner, field) => (owner[field] = null)],
    ["the text 'x'", (owner, field) => (owner[field] = 'x')],
    ['the number 42', (owner, field) => (owner[field] = 42)],
    ['an empty array', (owner, field) => (owner[field] = [])],
]

interface Case {
    readonly name: string
    readonly file: Json
    /** The keys, in the file, from the root to the field: list indices and names chosen by the file left out. */
    readonly keys: readonly string[]
}

/** One case per required field, per place it is met in the files, per change that breaks the schema. */
const buildCases = (): Case[] => {
    const seen = new Set<string>()
    const cases: Case[] = []
    for (const required of found) {
        for (const [change, apply] of CHANGES) {
            const name = `${pattern(required.owner)}.${required.field} ${change}`.replace(/^\./, '')
            if (seen.has(`${required.declaredAt} ${name}`)) continue
            const file = structuredClone(required.file)
            apply(at(file, required.owner), required.field)
            // Still valid by the schema: the change picked another branch of a union, so it is not an error.
            if (validateWithSchema(file)) continue
            seen.add(`${required.declaredAt} ${name}`)
            const keys = [...required.owner, required.field].filter(
                (segment): segment is string => typeof segment === 'string',
            )
            cases.push({ name, file, keys })
        }
    }
    return cases
}

const cases = buildCases()

/** What a message must not say: the text of a property read off a value that is not there. */
const UNREADABLE = [
    'Cannot read properties',
    'undefined (reading',
    'is not iterable',
    'is not a function',
    'Cannot convert undefined or null',
    "Cannot use 'in' operator",
]

/**
 * The keys a path of the engine is made of, without list indices, quoted ids or the name of the root:
 * `ParticleAnimationOptions.regions['floor'].area` → regions, area.
 */
const keysOf = (path: string): string[] =>
    (path.replace(/\[[^\]]*\]/g, '').match(/[A-Za-z_$][\w$]*/g) ?? []).filter(
        (key) => key !== 'ParticleAnimationOptions',
    )

/** The keys of a field as the engine writes its path: a global's or a local's value is named by the parameter. */
const engineKeys = (keys: readonly string[]): readonly string[] =>
    (keys[0] === 'localParameters' || keys[0] === 'globalParameters') && keys[1] === 'value'
        ? [keys[0], ...keys.slice(2)]
        : keys

/**
 * Whether an error path names the field (or a part of the wrong value it was given), its object, or the
 * value that object belongs to: the path and the field share their keys up to at most two short of the
 * field.
 */
const pointsAt = (path: string, keys: readonly string[]): boolean => {
    const named = keysOf(path)
    const expected = engineKeys(keys)
    let shared = 0
    while (shared < named.length && shared < expected.length && named[shared] === expected[shared]) shared++
    return shared >= Math.max(1, expected.length - 2)
}

/**
 * Fields the schema requires and the engine loads without, or with a `null`. Each one is a difference
 * between the two checkers, not an error message to improve: the test fixes that they still load, so a
 * change to either side shows up here.
 */
const LOADS_ALTHOUGH_THE_SCHEMA_REFUSES: readonly [RegExp, string][] = [
    [
        /(?<!\.source)\.sourceParameterId null$/,
        "a Linked or a gradient whose source is null reads the scope's default source",
    ],
    [/^pointForces\[\]\.enabled missing$/, 'a point force without `enabled` is on'],
    [/\.distributionKind\.(type|presetId) /, 'the engine does not read `distributionKind`, only `distribution`'],
]

const loadsAnyway = (name: string): boolean => LOADS_ALTHOUGH_THE_SCHEMA_REFUSES.some(([match]) => match.test(name))

describe('a required field that is missing or of the wrong type', () => {
    it.each(files)('%s is valid by the schema and by the validator', (_, file) => {
        expect(validateWithSchema(file), JSON.stringify(validateWithSchema.errors)).toBe(true)
        const result = validateAnimationOptions(file)
        expect(result.ok, result.ok ? '' : JSON.stringify(result.errors)).toBe(true)
    })

    it('the files reach every required field the schema declares', () => {
        const reached = new Set(found.map((required) => `${required.declaredAt} ${required.field}`))
        const missing = [...requiredFieldsOfSchema()].flatMap(([pointer, fields]) =>
            fields.filter((field) => !reached.has(`${pointer} ${field}`)).map((field) => `${pointer} ${field}`),
        )
        expect(missing).toEqual([])
    })

    const refused = cases.filter(({ name }) => !loadsAnyway(name))
    const loaded = cases.filter(({ name }) => loadsAnyway(name))

    it.each(refused.map((entry): [string, Case] => [entry.name, entry]))(
        '%s is reported at the field, in words',
        (_, { file, keys }) => {
            const result = validateAnimationOptions(file)
            expect(result.ok).toBe(false)
            if (result.ok) return
            const [error] = result.errors
            expect(pointsAt(error.path, keys), `path ${error.path} for ${keys.join('.')}`).toBe(true)
            for (const text of UNREADABLE) expect(error.message).not.toContain(text)
        },
    )

    it.each(loaded.map((entry): [string, Case] => [entry.name, entry]))(
        '%s still loads, as the engine reads it',
        (_, { file }) => {
            expect(validateAnimationOptions(file).ok).toBe(true)
        },
    )

    it('every difference listed still has a case', () => {
        for (const [match, reason] of LOADS_ALTHOUGH_THE_SCHEMA_REFUSES) {
            expect(
                cases.some(({ name }) => match.test(name)),
                reason,
            ).toBe(true)
        }
    })
})
