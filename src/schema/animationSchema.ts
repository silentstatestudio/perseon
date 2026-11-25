import { fileURLToPath } from 'node:url'
import { createGenerator } from 'ts-json-schema-generator'
import { ANIMATION_FORMAT_VERSION } from '../core/types/formatVersion'

/*
 * Builds the JSON Schema of an animation file from the types of the format and their comments.
 * The schema ships in the package (`schema/perseon-animation.schema.json`, exported as
 * `@silentstatestudio/perseon/schema.json`); `animationSchema.test.ts` writes that file from this
 * function and fails when the two differ. Runs at development time only: nothing in `dist` imports it.
 */

/** A JSON Schema node, as loose as the generator writes it. */
export type SchemaNode = { [keyword: string]: unknown }

/** Where the schema is published. The format version is part of the name, and a published one is never removed. */
export const ANIMATION_SCHEMA_ID = `https://perseon.dev/schema/perseon-animation-v${ANIMATION_FORMAT_VERSION}.schema.json`

/** The draft the schema is written in: the generator's, Ajv's default and the one code editors read. */
export const ANIMATION_SCHEMA_DRAFT = 'http://json-schema.org/draft-07/schema#'

const ROOT = 'ParticleAnimationOptions'

/**
 * Members that only exist for code that builds an animation by hand (a class, two callbacks). A file
 * cannot hold them. Functions are already left out by the generator; this list makes sure of it.
 */
const CODE_ONLY: Readonly<Record<string, readonly string[]>> = {
    EmitterOptions: ['ParticleClass'],
    ParticleLayerOptions: ['onInit', 'onUpdate'],
}

/**
 * Fields the types require and a file may leave out. The engine reads a scale, rotation, alpha or color
 * without its `value` as the default value, so a file can hold only the `velocity` of one of them (the
 * editor writes such a file when the value is off and its velocity on). The types stay as they are: code
 * that builds an animation by hand still gives the value.
 */
const OPTIONAL_IN_A_FILE: Readonly<Record<string, readonly string[]>> = {
    ScaleOptions: ['value'],
    NumberOptions: ['value'],
    ColorOptions: ['value'],
}

/** Takes `members` out of the fields `definition` requires, and the keyword with them when none is left. */
const unrequire = (definition: SchemaNode, members: readonly string[]): void => {
    const required = definition.required
    if (!Array.isArray(required)) return
    const left = required.filter((name) => !members.includes(name))
    if (left.length > 0) definition.required = left
    else delete definition.required
}

const DESCRIPTION =
    `Shape of a Perseon animation file (format ${ANIMATION_FORMAT_VERSION}). A file that passes this schema can ` +
    'still be refused when it loads: number ranges, unique ids, name rules and references between parts ' +
    '(regions named by `kill`, events, linked sources, parameter ids) are checked by `validateAnimationOptions` ' +
    'from `@silentstatestudio/perseon/authoring`, or by `npx @silentstatestudio/perseon validate`.'

const typesFile = fileURLToPath(new URL('../core/types/animation.ts', import.meta.url))
const tsconfig = fileURLToPath(new URL('../../tsconfig.json', import.meta.url))

/** `RandomValueList<number>` → `RandomValueListOfNumber`: a definition name that needs no escaping in a `$ref`. */
const readableName = (name: string): string =>
    name.replace(/<([^<>]+)>/g, (_match, argument: string) =>
        argument
            .split(',')
            .map((part) => part.trim())
            .map((part) => `Of${part.charAt(0).toUpperCase()}${part.slice(1)}`)
            .join(''),
    )

/** A copy of `node` with every `$ref` pointing at the renamed definition. */
const renameReferences = (node: unknown, rename: (name: string) => string): unknown => {
    if (Array.isArray(node)) return node.map((item) => renameReferences(item, rename))
    if (node === null || typeof node !== 'object') return node
    return Object.fromEntries(
        Object.entries(node).map(([key, value]) => {
            if (key === '$ref' && typeof value === 'string' && value.startsWith('#/definitions/')) {
                return [key, `#/definitions/${rename(decodeURIComponent(value.slice('#/definitions/'.length)))}`]
            }
            return [key, renameReferences(value, rename)]
        }),
    )
}

const asNode = (value: unknown, what: string): SchemaNode => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`animation schema: ${what} is not an object`)
    }
    return value as SchemaNode
}

/** The JSON Schema (draft-07) of `ParticleAnimationOptions`, ready to be written as JSON. */
export const buildAnimationSchema = (): SchemaNode => {
    const generated = createGenerator({
        path: typesFile,
        tsconfig,
        type: ROOT,
        expose: 'export',
        topRef: true,
        jsDoc: 'extended',
        functions: 'hide',
        additionalProperties: false,
        skipTypeCheck: true,
    }).createSchema(ROOT)

    const names = Object.keys(asNode(generated.definitions, 'definitions'))
    const renamed = new Map(names.map((name) => [name, readableName(name)]))
    if (new Set(renamed.values()).size !== names.length) {
        throw new Error('animation schema: two definitions end up with the same readable name')
    }
    const rename = (name: string): string => {
        const target = renamed.get(name)
        if (target === undefined) throw new Error(`animation schema: a $ref points at no definition (${name})`)
        return target
    }
    const definitions = asNode(renameReferences(generated.definitions, rename), 'definitions')
    const sorted: Record<string, SchemaNode> = Object.fromEntries(
        Object.entries(definitions)
            .map(([name, definition]) => [renamed.get(name) as string, asNode(definition, name)] as const)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    )

    for (const [owner, members] of Object.entries(CODE_ONLY)) {
        const properties = asNode(sorted[owner]?.properties, `${owner}.properties`)
        for (const member of members) delete properties[member]
        unrequire(sorted[owner], members)
    }
    for (const [owner, members] of Object.entries(OPTIONAL_IN_A_FILE)) {
        const definition = sorted[owner]
        if (definition === undefined) throw new Error(`animation schema: the generator wrote no ${owner}`)
        unrequire(definition, members)
    }

    // The root is written inline, not as a `$ref`: in draft-07 a `$ref` makes its siblings (`$id`, `title`) inert.
    const { [ROOT]: root, ...shared } = sorted
    if (root === undefined) throw new Error(`animation schema: the generator wrote no ${ROOT}`)
    const rootProperties = asNode(root.properties, `${ROOT}.properties`)
    const formatVersion = asNode(rootProperties.formatVersion, `${ROOT}.formatVersion`)
    const emitters = asNode(rootProperties.emitters, `${ROOT}.emitters`)

    return {
        $schema: ANIMATION_SCHEMA_DRAFT,
        $id: ANIMATION_SCHEMA_ID,
        title: 'Perseon animation',
        description: DESCRIPTION,
        type: 'object',
        properties: {
            $schema: {
                type: 'string',
                description:
                    'The address of this schema, for editors that read it from the file. The engine ignores it.',
            },
            ...rootProperties,
            formatVersion: { const: ANIMATION_FORMAT_VERSION, description: formatVersion.description },
            // The engine refuses an animation with no emitter.
            emitters: { ...emitters, minItems: 1 },
        },
        required: root.required,
        additionalProperties: false,
        definitions: shared,
    }
}
