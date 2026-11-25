import { describe, expect, it } from 'vitest'
import { buildAnimationSchema, type SchemaNode } from './animationSchema'
import { buildFormatReference } from './formatReference'

/*
 * The format reference of the agent skill (`skills/perseon/references/format.md`) is written by this test from the
 * JSON Schema and the domains of `/authoring`. When the format changes and the file does not, the test fails;
 * `vitest run src/schema -u` writes the file again.
 */

const REFERENCE_FILE = '../../skills/perseon/references/format.md'

const schema = buildAnimationSchema()
const reference = buildFormatReference(schema)

describe('format reference of the agent skill', () => {
    it('is the file the skill ships', async () => {
        await expect(reference).toMatchFileSnapshot(REFERENCE_FILE)
    })

    it('has a section for every definition of the schema, and every heading it links to', () => {
        const definitions = Object.keys(schema.definitions as Record<string, SchemaNode>)
        const headings = new Set(
            reference
                .split('\n')
                .filter((line) => line.startsWith('### '))
                .map((line) => line.slice(4)),
        )
        expect(definitions.filter((name) => !headings.has(name))).toEqual([])
        const anchors = new Set(
            reference
                .split('\n')
                .filter((line) => /^#{2,3} /.test(line))
                .map((line) => line.replace(/^#+ /, '').toLowerCase().replace(/\s+/g, '-')),
        )
        const linked = [...reference.matchAll(/\]\(#([a-z0-9]+)\)/g)].map((match) => match[1])
        expect(linked.length).toBeGreaterThan(50)
        expect(linked.filter((target) => !anchors.has(target))).toEqual([])
    })

    it('lists every field of the root and the values of an enum', () => {
        for (const field of Object.keys(schema.properties as object)) expect(reference).toContain(`| \`${field}\` |`)
        expect(reference).toContain('`inside`, `outside`')
    })

    it('gives the ranges exactly, so a rounded full turn reads as out of range', () => {
        expect(reference).toContain('6.283185307179586')
        expect(reference).toContain('### PARTICLE_PARAMETER_DOMAINS')
        expect(reference).toContain('### On a layer')
    })

    it('says the step of a range is only a suggestion: the engine checks the minimum and the maximum', () => {
        const ranges = reference.slice(reference.indexOf('## Ranges'))
        const intro = ranges.slice(0, ranges.indexOf('###'))
        expect(intro).toMatch(/Step/)
        expect(intro).toMatch(/only the minimum and the maximum/)
    })
})
