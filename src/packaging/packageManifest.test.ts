import { existsSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// Pins the publish-facing fields of `package.json` so a careless edit cannot change what ships.
const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    version: string
    files: string[]
    bin?: Record<string, string>
    exports: Record<string, unknown>
    dependencies?: Record<string, string>
    devDependencies: Record<string, string>
    engines: { node: string }
    publishConfig: { access: string }
    repository: { url: string; directory?: string }
}

it('publishes as public', () => {
    expect(manifest.publishConfig.access).toBe('public')
})

it('declares the Node floor', () => {
    expect(manifest.engines.node).toBe('>=18')
})

it('is the root of its own public repository', () => {
    // The engine is mirrored as the root of silentstatestudio/perseon, so there is no sub-folder to declare.
    expect(manifest.repository).not.toHaveProperty('directory')
    expect(manifest.repository.url).toBe('git+https://github.com/silentstatestudio/perseon.git')
})

it('ships exactly the command line, dist, the JSON Schema, the agent skill and the docs', () => {
    expect(manifest.files).toEqual(['bin', 'dist', 'schema', 'skills', 'README.md', 'CHANGELOG.md', 'LICENSE.md'])
})

it('installs one command, perseon, and it is a file that ships', () => {
    expect(manifest.bin).toEqual({ perseon: './bin/perseon.mjs' })
    expect(existsSync(new URL('../../bin/perseon.mjs', import.meta.url))).toBe(true)
})

it('exports the JSON Schema of an animation file as ./schema.json', () => {
    expect(manifest.exports['./schema.json']).toBe('./schema/perseon-animation.schema.json')
    const schema = JSON.parse(
        readFileSync(new URL('../../schema/perseon-animation.schema.json', import.meta.url), 'utf8'),
    ) as { $id: string }
    expect(schema.$id).toMatch(/^https:\/\/perseon\.dev\/schema\/perseon-animation-v\d+\.schema\.json$/)
})

it('installs nothing with the package: the schema tools are for development only', () => {
    // A host installs only the peer dependency; the generator and the validator of the schema stay here.
    expect(manifest.dependencies).toBeUndefined()
    expect(Object.keys(manifest.devDependencies)).toEqual(expect.arrayContaining(['ajv', 'ts-json-schema-generator']))
})

it('is version 0.3.0', () => {
    expect(manifest.version).toBe('0.3.0')
})

it('has a changelog whose first version entry is the package version, with no Unreleased section', () => {
    const changelog = readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8')
    const headings = [...changelog.matchAll(/^## \[([^\]]+)\]/gm)].map((match) => match[1])
    expect(headings[0]).toBe(manifest.version)
    expect(headings).not.toContain('Unreleased')
})
