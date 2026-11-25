import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import Ajv from 'ajv'
import { describe, expect, it } from 'vitest'
import { validateAnimationOptions } from '../core/serialization/validateAnimationOptions'
import { buildAnimationSchema } from '../schema/animationSchema'

/*
 * The package ships two checkers for an animation file: the JSON Schema (structure and spelling, for
 * editors and tools that only read JSON) and `validateAnimationOptions` (everything the engine checks when it
 * loads a file). They are not meant to say the same thing. This table fixes where they agree and where they
 * differ on purpose, so a change that moves one of them without the other shows up here.
 */

type Verdict = 'accepts' | 'rejects'

const SCENES = fileURLToPath(new URL('../testSupport/scenes/', import.meta.url))

const ajv = new Ajv({ allErrors: true })
const validateWithSchema = ajv.compile(buildAnimationSchema())

type Scene = Record<string, any>

/** A small valid scene, changed by `change`. */
const scene = (change: (scene: Scene) => void = () => undefined): Scene => {
    const copy = JSON.parse(readFileSync(`${SCENES}runtime-play-burst.perseon-runtime.json`, 'utf8')) as Scene
    change(copy)
    return copy
}

const rectangle = { center: { x: 0, y: 0 }, width: 10, height: 10 }

interface Case {
    readonly name: string
    readonly file: Scene
    readonly schema: Verdict
    readonly validator: Verdict
}

const cases: Case[] = [
    // Both refuse.
    {
        name: 'another formatVersion',
        file: scene((s) => (s.formatVersion = 2)),
        schema: 'rejects',
        validator: 'rejects',
    },
    { name: 'no emitter', file: scene((s) => (s.emitters = [])), schema: 'rejects', validator: 'rejects' },
    {
        name: 'an unknown blend mode',
        file: scene((s) => (s.emitters[0].particles.blendMode = 'glow')),
        schema: 'rejects',
        validator: 'rejects',
    },
    {
        name: 'text where a number goes',
        file: scene((s) => (s.emitters[0].particles.lifetime = '0.5')),
        schema: 'rejects',
        validator: 'rejects',
    },
    {
        name: 'a required field missing',
        file: scene((s) => delete s.emitters[0].particles),
        schema: 'rejects',
        validator: 'rejects',
    },
    {
        name: 'a layer with the region of format 2',
        file: scene((s) => (s.emitters[0].particles.region = { id: 'area', behavior: 'inside' })),
        schema: 'rejects',
        validator: 'rejects',
    },
    // Only the validator refuses: it needs a number range, a cross reference or a count of what is there.
    {
        name: 'a number outside its domain',
        file: scene((s) => (s.emitters[0].particles.lifetime = -1)),
        schema: 'accepts',
        validator: 'rejects',
    },
    {
        name: 'kill naming a region that is not declared',
        file: scene((s) => (s.emitters[0].particles.kill = { regionId: 'nowhere', behavior: 'inside' })),
        schema: 'accepts',
        validator: 'rejects',
    },
    {
        name: 'two regions with the same id',
        file: scene(
            (s) =>
                (s.regions = [
                    { id: 'a', area: rectangle },
                    { id: 'a', area: rectangle },
                ]),
        ),
        schema: 'accepts',
        validator: 'rejects',
    },
    {
        name: 'a random list with no entries',
        file: scene((s) => (s.emitters[0].particles.lifetime = { values: [], selectionMode: 'random' })),
        schema: 'accepts',
        validator: 'rejects',
    },
    // Only the schema refuses: the engine ignores keys it does not know.
    {
        name: 'an unknown key (a typo)',
        file: scene((s) => (s.emitters[0].particles.lifeTime = 1)),
        schema: 'rejects',
        validator: 'accepts',
    },
    // Both accept.
    { name: 'a valid scene', file: scene(), schema: 'accepts', validator: 'accepts' },
    {
        name: 'kill naming a declared region',
        file: scene((s) => {
            s.regions = [{ id: 'floor', area: rectangle }]
            s.emitters[0].particles.kill = { regionId: 'floor', behavior: 'inside' }
        }),
        schema: 'accepts',
        validator: 'accepts',
    },
    {
        name: 'an alpha with only its velocity (the value is the default)',
        file: scene((s) => (s.emitters[0].particles.alpha = { velocity: -1 })),
        schema: 'accepts',
        validator: 'accepts',
    },
]

describe('the JSON Schema and the validator', () => {
    it.each(cases)('$name: schema $schema, validator $validator', ({ file, schema, validator }) => {
        const bySchema: Verdict = validateWithSchema(file) ? 'accepts' : 'rejects'
        const byValidator: Verdict = validateAnimationOptions(file).ok ? 'accepts' : 'rejects'
        expect({ schema: bySchema, validator: byValidator }).toEqual({ schema, validator })
    })

    const scenes = readdirSync(SCENES).filter((file) => file.endsWith('.perseon-runtime.json'))

    it('finds the seven test scenes', () => {
        expect(scenes).toHaveLength(7)
    })

    it.each(scenes)('both accept the test scene %s', (file) => {
        const text = readFileSync(`${SCENES}${file}`, 'utf8')
        expect(validateWithSchema(JSON.parse(text))).toBe(true)
        expect(validateAnimationOptions(text).ok).toBe(true)
    })
})
