import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import Ajv from 'ajv'
import { describe, expect, it } from 'vitest'
import { ANIMATION_FORMAT_VERSION } from '../core/types/formatVersion'
import { ANIMATION_SCHEMA_DRAFT, ANIMATION_SCHEMA_ID, buildAnimationSchema, type SchemaNode } from './animationSchema'

/*
 * The JSON Schema the package ships (`schema/perseon-animation.schema.json`) is written by this test from
 * the types of the format. When a type or its comment changes and the file does not, the test fails;
 * `vitest run src/schema -u` writes the file again.
 */

const SCHEMA_FILE = '../../schema/perseon-animation.schema.json'
const SCENES = fileURLToPath(new URL('../testSupport/scenes/', import.meta.url))

const schema = buildAnimationSchema()
const ajv = new Ajv({ allErrors: true })
const validate = ajv.compile(schema)

const readScene = (file: string): Record<string, unknown> =>
    JSON.parse(readFileSync(`${SCENES}${file}`, 'utf8')) as Record<string, unknown>

/** Every `[path, node]` of the schema, depth first. */
const walk = (node: unknown, path = '#'): [string, SchemaNode][] => {
    if (Array.isArray(node)) return node.flatMap((item, index) => walk(item, `${path}/${index}`))
    if (node === null || typeof node !== 'object') return []
    return [
        [path, node as SchemaNode],
        ...Object.entries(node).flatMap(([key, value]) => walk(value, `${path}/${key}`)),
    ]
}

/** `[path, property schema]` of every property any object of the schema declares. */
const properties = (): [string, SchemaNode][] =>
    walk(schema).flatMap(([path, node]) =>
        node.properties !== null && typeof node.properties === 'object'
            ? Object.entries(node.properties as Record<string, SchemaNode>).map(
                  ([name, property]) => [`${path}/properties/${name}`, property] as [string, SchemaNode],
              )
            : [],
    )

describe('animation JSON Schema', () => {
    it('is the file the package ships', async () => {
        await expect(`${JSON.stringify(schema, null, 4)}\n`).toMatchFileSnapshot(SCHEMA_FILE)
    })

    it('is draft-07, with its address, a title and a description', () => {
        expect(schema.$schema).toBe(ANIMATION_SCHEMA_DRAFT)
        expect(schema.$id).toBe(`https://perseon.dev/schema/perseon-animation-v${ANIMATION_FORMAT_VERSION}.schema.json`)
        expect(ANIMATION_SCHEMA_ID).toBe(schema.$id)
        expect(schema.title).toBe('Perseon animation')
        expect(schema.description).toContain(`format ${ANIMATION_FORMAT_VERSION}`)
        expect(schema.description).toContain('validateAnimationOptions')
        expect(schema.$ref).toBeUndefined()
    })

    it('fixes formatVersion to the version this engine reads', () => {
        const root = schema.properties as Record<string, SchemaNode>
        expect(root.formatVersion.const).toBe(ANIMATION_FORMAT_VERSION)
        expect(schema.required).toEqual(expect.arrayContaining(['formatVersion', 'emitters']))
    })

    it('gives every property a description', () => {
        const missing = properties()
            .filter(([, property]) => typeof property.description !== 'string' || property.description.trim() === '')
            .map(([path]) => path)
        expect(missing).toEqual([])
    })

    it('closes every object it declares: an unknown key is an error', () => {
        const open = walk(schema)
            .filter(([, node]) => node.properties !== undefined && node.additionalProperties !== false)
            .map(([path]) => path)
        expect(open).toEqual([])
    })

    it('names its definitions without characters a reference has to escape', () => {
        const names = Object.keys(schema.definitions as object)
        expect(names.filter((name) => !/^[A-Za-z0-9]+$/.test(name))).toEqual([])
        const references = walk(schema)
            .map(([, node]) => node.$ref)
            .filter((ref): ref is string => typeof ref === 'string')
        expect(references.filter((ref) => !names.includes(ref.replace('#/definitions/', '')))).toEqual([])
    })

    it('leaves out what only code can hold', () => {
        const definitions = schema.definitions as Record<string, SchemaNode>
        expect(Object.keys(definitions.EmitterOptions.properties as object)).not.toContain('ParticleClass')
        expect(Object.keys(definitions.ParticleLayerOptions.properties as object)).not.toContain('onInit')
        expect(Object.keys(definitions.ParticleLayerOptions.properties as object)).not.toContain('onUpdate')
    })

    const scenes = readdirSync(SCENES).filter((file) => file.endsWith('.perseon-runtime.json'))

    it('finds the seven test scenes', () => {
        expect(scenes).toHaveLength(7)
    })

    it.each(scenes)('accepts the test scene %s', (file) => {
        expect(validate(readScene(file)), JSON.stringify(validate.errors, null, 2)).toBe(true)
    })

    it('accepts a $schema key at the root', () => {
        expect(
            validate({ $schema: ANIMATION_SCHEMA_ID, ...readScene('runtime-play-burst.perseon-runtime.json') }),
        ).toBe(true)
    })

    it('accepts a scale, rotation, alpha or color without its value, as the engine reads it', () => {
        const scene = readScene('runtime-play-burst.perseon-runtime.json') as Record<string, any>
        const layer = scene.emitters[0].particles
        layer.scale = { velocity: { x: 0.5, y: 0.5 } }
        layer.rotation = { velocity: 1 }
        layer.alpha = { velocity: -1 }
        layer.color = {}
        expect(validate(scene), JSON.stringify(validate.errors, null, 2)).toBe(true)
    })

    /** A small valid scene, changed by `change`. */
    const broken = (change: (scene: Record<string, any>) => void): Record<string, unknown> => {
        const scene = readScene('runtime-play-burst.perseon-runtime.json')
        change(scene)
        return scene
    }

    /** Each broken scene, and one error Ajv must report for it (where, which keyword, and the key it names). */
    it.each([
        ['another formatVersion', (scene: Record<string, any>) => (scene.formatVersion = 2), '/formatVersion', 'const'],
        ['no formatVersion', (scene: Record<string, any>) => delete scene.formatVersion, '', 'required'],
        ['no emitter', (scene: Record<string, any>) => (scene.emitters = []), '/emitters', 'minItems'],
        [
            'an unknown blend mode',
            (scene: Record<string, any>) => (scene.emitters[0].particles.blendMode = 'glow'),
            '/emitters/0/particles/blendMode',
            'enum',
        ],
        [
            'text where a number goes',
            (scene: Record<string, any>) => (scene.emitters[0].particles.lifetime = '0.5'),
            '/emitters/0/particles/lifetime',
            'type',
        ],
        [
            'a required field missing',
            (scene: Record<string, any>) => delete scene.emitters[0].particles,
            '/emitters/0',
            'required',
        ],
        [
            'an unknown key (a typo)',
            (scene: Record<string, any>) => {
                const layer = scene.emitters[0].particles
                layer.lifeTime = layer.lifetime
                delete layer.lifetime
            },
            '/emitters/0/particles',
            'additionalProperties',
            'lifeTime',
        ],
        [
            'a layer with the region of format 2',
            (scene: Record<string, any>) => (scene.emitters[0].particles.region = { id: 'area', behavior: 'inside' }),
            '/emitters/0/particles',
            'additionalProperties',
            'region',
        ],
    ])('refuses %s', (_name, change, instancePath, keyword, key?: string) => {
        expect(validate(broken(change))).toBe(false)
        const reported = (validate.errors ?? []).map((error) => ({
            instancePath: error.instancePath,
            keyword: error.keyword,
            key: (error.params as { additionalProperty?: string }).additionalProperty,
        }))
        expect(reported).toContainEqual({ instancePath, keyword, key })
    })
})
