import * as authoring from '../authoring'
import { ANIMATION_FORMAT_VERSION } from '../core/types/formatVersion'
import type { SchemaNode } from './animationSchema'

/*
 * Writes `skills/perseon/references/format.md`, the reference of the animation format the agent skill of the
 * package reads: every definition of the JSON Schema with its fields, their types, their comments and the values
 * of each `enum`, then the ranges of `/authoring` (`*_DOMAINS`), the paths of `OPTION_PATH_CATALOG` and the
 * sources a Linked value can follow. `formatReference.test.ts` writes the file from this function and fails when
 * the two differ. Runs at development time only: nothing in `dist` imports it.
 */

/** A numeric domain as `/authoring` writes it. */
interface NumericDomain {
    readonly min: number
    readonly max: number
    readonly step?: number
}

/** What each table of ranges covers, where its name alone does not say it. */
const DOMAIN_NOTES: Readonly<Record<string, string>> = {
    COMMON_NUMERIC_DOMAINS: 'Ranges the engine uses where a field has none of its own.',
    CUSTOM_PARAMETER_DOMAINS: 'The numbers of a local or global parameter, by its `type`.',
    PARTICLE_PARAMETER_DOMAINS:
        'The numbers of a layer, by the value they bound: `velocityMagnitude` and `velocityAngle` are `kinetics.velocity`, `accelerationMagnitude` is `kinetics.acceleration.magnitude`, `scaleX` and `scaleY` are `scale.value`, `rotationVelocity` is `rotation.velocity`, `alphaVelocity` is `alpha.velocity`, and so on. The same names are what a Linked value of a layer reads. Angles and rotations are radians.',
    PARTICLE_OPTION_DOMAINS: 'The `lifetime` of a layer and its external force factors.',
    POINT_FORCE_DOMAINS: 'The numbers of a point force.',
    EMITTER_PARAMETER_DOMAINS:
        'The external forces of the animation and the emission numbers of an emitter (`spawnRate` is `emission.rate`, `spawnCount` is `emission.count`, `spawnDuration` is `emission.duration`).',
    EMITTER_OPTION_DOMAINS:
        'The capacity, cycle, warm-up and performance numbers of an emitter (`repeatInterval` is `playback.interval`). A `repeat` at its maximum repeats forever.',
    PARAMETER_OPTION_DOMAINS: 'The parts of a value: list weights, curve points and bends, color stops, areas.',
    MODIFIER_DOMAINS: 'The `strength` of a modifier.',
    MODULATOR_DOMAINS: 'The numbers of a modulator (a waveform).',
    SPRITE_ANIMATION_DOMAINS: 'The numbers of a sprite animation.',
}

const isNode = (value: unknown): value is SchemaNode =>
    value !== null && typeof value === 'object' && !Array.isArray(value)

const referenced = (node: SchemaNode): string | undefined =>
    typeof node.$ref === 'string' ? node.$ref.replace('#/definitions/', '') : undefined

/** The anchor a Markdown renderer gives a heading made of one word. */
const anchor = (name: string): string => name.toLowerCase()

const code = (value: unknown): string => `\`${String(value)}\``

/** A comment as one table cell: paragraphs joined by `<br>`, pipes escaped. */
const cell = (text: unknown): string =>
    typeof text !== 'string'
        ? ''
        : text
              .replace(/\r/g, '')
              .trim()
              .replace(/\n\s*\n/g, '<br>')
              .replace(/\n\s*/g, ' ')
              .replace(/\|/g, '\\|')

/** A paragraph of prose from a comment. */
const prose = (text: unknown): string => (typeof text === 'string' ? text.replace(/\r/g, '').trim() : '')

/** The type of a schema node, short, with a link to each definition it names. */
const typeOf = (node: unknown): string => {
    if (!isNode(node)) return ''
    const ref = referenced(node)
    if (ref !== undefined) return `[${ref}](#${anchor(ref)})`
    if ('const' in node) return code(JSON.stringify(node.const))
    if (Array.isArray(node.enum)) return node.enum.map((value) => code(value)).join(' or ')
    if (Array.isArray(node.anyOf)) return node.anyOf.map(typeOf).join(' or ')
    if (node.type === 'array') {
        if (Array.isArray(node.items)) return `[${node.items.map(typeOf).join(', ')}]`
        return `list of ${typeOf(node.items)}`
    }
    if (node.type === 'object' && isNode(node.properties)) {
        const required = new Set(Array.isArray(node.required) ? node.required.map(String) : [])
        const fields = Object.entries(node.properties).map(
            ([name, property]) => `${name}${required.has(name) ? '' : '?'}: ${typeOf(property)}`,
        )
        return `{ ${fields.join(', ')} }`
    }
    if (node.type === 'object' && isNode(node.additionalProperties)) {
        return `map of name to ${typeOf(node.additionalProperties)}`
    }
    if (Array.isArray(node.type)) return node.type.map(String).join(' or ')
    return typeof node.type === 'string' ? node.type : ''
}

/** The names of the definitions a node points at, in the order they appear. */
const referencesOf = (node: unknown): string[] => {
    if (Array.isArray(node)) return node.flatMap(referencesOf)
    if (!isNode(node)) return []
    const own = referenced(node)
    return [...(own === undefined ? [] : [own]), ...Object.values(node).flatMap(referencesOf)]
}

/** The definitions in the order a reader meets them from the root, depth first; any left over at the end. */
const definitionOrder = (schema: SchemaNode, definitions: Record<string, SchemaNode>): string[] => {
    const seen = new Set<string>()
    const visit = (name: string): void => {
        if (seen.has(name) || definitions[name] === undefined) return
        seen.add(name)
        for (const next of referencesOf(definitions[name])) visit(next)
    }
    for (const name of referencesOf(schema.properties)) visit(name)
    for (const name of Object.keys(definitions).sort()) visit(name)
    return [...seen]
}

/** The fields table of an object node. */
const fieldsTable = (node: SchemaNode): string[] => {
    const properties = isNode(node.properties) ? (node.properties as Record<string, SchemaNode>) : {}
    const required = new Set(Array.isArray(node.required) ? node.required.map(String) : [])
    return [
        '| Field | Type | Required | What it is |',
        '|---|---|---|---|',
        ...Object.entries(properties).map(
            ([name, property]) =>
                `| ${code(name)} | ${typeOf(property)} | ${required.has(name) ? 'yes' : ''} | ${cell(property.description)} |`,
        ),
    ]
}

/** One definition: its comment, and its fields, its values or the shapes it can take. */
const definitionSection = (name: string, node: SchemaNode): string[] => {
    const lines = [`### ${name}`, '']
    const description = prose(node.description)
    if (description !== '') lines.push(description, '')
    if (isNode(node.properties)) {
        lines.push(...fieldsTable(node))
    } else if (Array.isArray(node.enum)) {
        lines.push(`One of: ${node.enum.map((value) => code(value)).join(', ')}.`)
    } else if (Array.isArray(node.anyOf)) {
        lines.push('One of:', '', ...node.anyOf.map((option) => `- ${typeOf(option)}`))
    } else {
        lines.push(`Type: ${typeOf(node)}.`)
    }
    lines.push('')
    return lines
}

const isNumericDomain = (value: unknown): value is NumericDomain =>
    isNode(value) && typeof value.min === 'number' && typeof value.max === 'number'

/** A number of a domain as the engine compares it: exact, so a full turn reads 6.283185307179586. */
const exact = (value: number | undefined): string => (value === undefined ? '' : String(value))

const domainTable = (name: string, domains: Record<string, unknown>): string[] => {
    const rows = Object.entries(domains).filter((entry): entry is [string, NumericDomain] => isNumericDomain(entry[1]))
    const note = DOMAIN_NOTES[name]
    return [
        `### ${name}`,
        '',
        ...(note === undefined ? [] : [note, '']),
        '| Name | Minimum | Maximum | Step |',
        '|---|---|---|---|',
        ...rows.map(([key, d]) => `| ${code(key)} | ${exact(d.min)} | ${exact(d.max)} | ${exact(d.step)} |`),
        '',
    ]
}

const rangeOf = (entry: authoring.OptionPathEntry): string => {
    const range = (d: NumericDomain): string => `${exact(d.min)} to ${exact(d.max)}`
    if (entry.numberDomain !== undefined) return range(entry.numberDomain)
    if (entry.pairDomains !== undefined) {
        return Object.entries(entry.pairDomains)
            .map(([key, d]) => `${key}: ${range(d as NumericDomain)}`)
            .join('<br>')
    }
    return ''
}

/** The Markdown of the format reference, ready to be written as a file. */
export const buildFormatReference = (schema: SchemaNode): string => {
    const definitions = (isNode(schema.definitions) ? schema.definitions : {}) as Record<string, SchemaNode>
    const domainNames = Object.keys(authoring)
        .filter((name) => name.endsWith('_DOMAINS') && name !== 'TEXT_DOMAINS')
        .sort()
    const catalog = authoring.OPTION_PATH_CATALOG

    const lines: string[] = [
        `# Perseon animation format ${ANIMATION_FORMAT_VERSION}: reference`,
        '',
        '<!-- Generated from the JSON Schema of the package and the domains of its /authoring entry. Do not edit by hand: the tests of the package write it again. -->',
        '',
        `Every field of an animation file (\`formatVersion: ${ANIMATION_FORMAT_VERSION}\`), every shape a value can take,`,
        'and the range each number accepts. Generated from the JSON Schema the package ships',
        '(`@silentstatestudio/perseon/schema.json`) and from the domains of `@silentstatestudio/perseon/authoring`.',
        '',
        '- An object accepts only the fields listed for it: an unknown key is an error of the schema.',
        '- Angles and rotations are **radians**: 0 points along +x, and a positive angle turns toward +y, which is',
        '  down on screen. A full turn is 6.283185307179586; a rounded 6.2832 is out of range.',
        '- Distances are pixels, times are seconds, colors are `0xRRGGBB` numbers written in decimal.',
        '- The schema says the shape; the ranges below and the references between parts (a `kill.regionId`, an event',
        '  name, a `sourceParameterId`) are checked by `validateAnimationOptions` and `perseon validate`.',
        '',
        '## Contents',
        '',
        '- [The root of the file](#the-root-of-the-file)',
        '- [Definitions](#definitions)',
        '- [Ranges](#ranges)',
        '- [Option paths](#option-paths)',
        '- [Linked sources](#linked-sources)',
        '',
        '## The root of the file',
        '',
        prose(schema.description),
        '',
        ...fieldsTable(schema),
        '',
        '## Definitions',
        '',
        ...definitionOrder(schema, definitions).flatMap((name) => definitionSection(name, definitions[name])),
        '## Ranges',
        '',
        'What each number accepts, from `@silentstatestudio/perseon/authoring`. A value outside its range makes the',
        'file fail to load. The Step column is a guide for the controls of an editor (how far one nudge moves the',
        'value): the engine checks only the minimum and the maximum, so any number between them loads.',
        '',
        ...domainNames.flatMap((name) =>
            domainTable(name, (authoring as unknown as Record<string, Record<string, unknown>>)[name]),
        ),
        '### COLOR_DOMAIN',
        '',
        `A color is a number from ${authoring.COLOR_DOMAIN.min} to ${authoring.COLOR_DOMAIN.max} (\`0xFFFFFF\`).`,
        '',
        '### Names',
        '',
        `A name (an event, a parameter id) is at most ${authoring.NAME_MAX_LENGTH} characters.`,
        '',
        '## Option paths',
        '',
        'The paths a game can change on a live playback with `option(path)`, as `OPTION_PATH_CATALOG` lists them.',
        '**Takes effect** is when the engine reads the node: `immediate`, every `tick`, at the `birth` of a particle,',
        'when an emission `cycle` arms, when `start()` begins the `session`, or at `construction`. `<id>` stands for',
        'the id of a point force or a region.',
        '',
        ...(Object.keys(catalog) as (keyof typeof catalog)[]).flatMap((scope) => [
            `### On a ${scope}`,
            '',
            '| Path | Kind | Takes effect | Range |',
            '|---|---|---|---|',
            ...catalog[scope].map(
                (entry) => `| ${code(entry.path)} | ${entry.kind} | ${entry.stage} | ${rangeOf(entry)} |`,
            ),
            '',
        ]),
        '## Linked sources',
        '',
        "What the `sourceParameterId` of a Linked value can name besides the ids of the animation's locals and",
        'globals. A wider scope also sees the outer ones: a layer reads the particle, emitter and playback sources.',
        '',
        '| Scope | Built-in sources |',
        '|---|---|',
        ...Object.entries(authoring.LINKED_SOURCE_CATALOG).map(
            ([scope, sources]) => `| ${scope} | ${(sources as readonly string[]).map(code).join(', ')} |`,
        ),
        '',
    ]
    return lines.join('\n')
}
