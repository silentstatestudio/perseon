import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// Pins the publish-facing fields of `package.json` so a careless edit cannot change what ships.
const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    version: string
    files: string[]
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

it('ships exactly dist and the docs', () => {
    expect(manifest.files).toEqual(['dist', 'README.md', 'CHANGELOG.md', 'LICENSE.md'])
})

it('is version 0.1.1', () => {
    expect(manifest.version).toBe('0.1.1')
})

it('has a changelog whose first version entry is the package version, with no Unreleased section', () => {
    const changelog = readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8')
    const headings = [...changelog.matchAll(/^## \[([^\]]+)\]/gm)].map((match) => match[1])
    expect(headings[0]).toBe(manifest.version)
    expect(headings).not.toContain('Unreleased')
})
