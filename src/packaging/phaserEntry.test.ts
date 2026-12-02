import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * What makes `@silentstatestudio/perseon/phaser` a published entry point: it is listed where the other entries
 * are (the table of names, the `exports` of the manifest, the build), `phaser` is an optional peer that names the
 * versions that are tested, and the entry can be imported where there is no Phaser, and no `window` either.
 *
 * That last part is the design of the adapter, not a convenience: it does not import `phaser`. Everything it
 * needs it takes from the scene the game hands it, and describes with interfaces of its own, so the same files
 * serve Phaser 3 and 4, the declarations it publishes resolve without Phaser installed, and `sideEffects: false`
 * stays true. This project is the Node one (no `window`), so the import below is exactly what a build tool or a
 * server that never runs a game does with the entry.
 *
 * The behavior of the entry against real Phaser, in both versions, is tested in `src/phaser/`.
 */
const here = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url))
const read = (relative: string): string => readFileSync(here(relative), 'utf8')
const json = <T>(relative: string): T => JSON.parse(read(relative)) as T

interface Manifest {
    description: string
    keywords: string[]
    sideEffects: boolean | string[]
    exports: Record<string, unknown>
    peerDependencies: Record<string, string>
    peerDependenciesMeta: Record<string, { optional?: boolean }>
}

describe('the phaser entry point in the package', () => {
    it('is in the table of names, with the names the other adapters export', () => {
        const names = json<Record<string, string[]>>('./entryPoints.json')

        expect(names.phaser).toBeDefined()
        expect([...(names.phaser ?? [])].sort()).toEqual([...(names['pixi-v7'] ?? [])].sort())
    })

    it('is in the exports of the manifest, with the same conditions as the pixi-v7 entry', () => {
        const { exports } = json<Manifest>('../../package.json')
        const v7 = JSON.stringify(exports['./pixi-v7'])

        expect(exports['./phaser']).toBeDefined()
        expect(JSON.stringify(exports['./phaser'])).toBe(v7.replaceAll('pixi-v7', 'phaser'))
    })

    it('is built as its own entry', () => {
        expect(read('../../tsup.config.ts')).toContain("'phaser/index': 'src/phaser/index.ts'")
    })

    // The peer is optional, like PixiJS: a host that does not use the entry installs nothing. It names what is tested.
    it('names phaser as an optional peer, for the versions that are tested', () => {
        const { peerDependencies, peerDependenciesMeta } = json<Manifest>('../../package.json')

        expect(peerDependencies.phaser).toBe('^3.90.0 || ^4.2.1')
        expect(peerDependenciesMeta.phaser).toEqual({ optional: true })
    })

    it('leaves the PixiJS peer as it was', () => {
        const { peerDependencies, peerDependenciesMeta } = json<Manifest>('../../package.json')

        expect(peerDependencies['pixi.js']).toBe('^6.5.0 || ^7.4.3 || ^8.5.2')
        expect(peerDependenciesMeta['pixi.js']).toEqual({ optional: true })
    })

    it('is still free of side effects, which an adapter that imports nothing keeps true', () => {
        expect(json<Manifest>('../../package.json').sideEffects).toBe(false)
    })

    it('is named in what the package says it supports', () => {
        const { description, keywords } = json<Manifest>('../../package.json')

        expect(description).toMatch(/Phaser/)
        expect(keywords).toContain('phaser')
    })
})

describe('the phaser entry point imported where there is no Phaser and no window', () => {
    it('is the Node project: there is no window here', () => {
        expect(typeof window).toBe('undefined')
    })

    it('imports without throwing, and has the names the table lists', async () => {
        const phaser = await import('../phaser')
        const names = json<Record<string, string[]>>('./entryPoints.json').phaser ?? []

        for (const name of names) expect(phaser, name).toHaveProperty(name)
        expect(typeof phaser.Perseon).toBe('function')
        expect(typeof phaser.PhaserParticleAtlas).toBe('function')
    })

    it('has the Phaser names for its own classes, and no PixiJS name', async () => {
        const exported = Object.keys(await import('../phaser'))

        for (const name of [
            'PhaserRenderer',
            'PhaserRenderNode',
            'PhaserParticleGroup',
            'PhaserTickerAdapter',
            'PhaserRendererCapabilities',
            'PhaserTextureRef',
            'PhaserParticleAtlas',
            'PARTICLE_ATLAS_TEXTURE_KEY',
        ]) {
            expect(exported, name).toContain(name)
        }
        expect(exported.filter((name) => /^Pixi/.test(name))).toEqual([])
    })
})

/*
 * The source of the adapter, checked on the page rather than by running it: no file that ships imports Phaser,
 * a type of it, or a PixiJS adapter. The files that exist only for the tests are the ones allowed to.
 */
describe('the source of the adapter', () => {
    const TEST_ONLY = new Set(['phaserTestSupport.ts', 'phaserSetup.ts', 'phaserWorld.ts'])
    const shipped = (): string[] =>
        readdirSync(here('../phaser'))
            .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !TEST_ONLY.has(file))
            .sort()

    const importsOf = (source: string): string[] =>
        [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)(['"])([^'"]+)\1/gm)].map(
            (match) => match[2],
        )

    it('has the files the design names', () => {
        for (const file of [
            'phaserTypes.ts',
            'blendModes.ts',
            'PhaserRendererCapabilities.ts',
            'PhaserTickerAdapter.ts',
            'PhaserParticleGroup.ts',
            'PhaserRenderNode.ts',
            'frameRegistry.ts',
            'PhaserTextureRef.ts',
            'PhaserParticleAtlas.ts',
            'PhaserRenderer.ts',
            'Perseon.ts',
            'index.ts',
        ]) {
            expect(shipped(), file).toContain(file)
        }
    })

    it('imports no package: not phaser, not pixi.js, not even as a type', () => {
        const reached = shipped().flatMap((file) =>
            importsOf(read(`../phaser/${file}`))
                .filter((specifier) => !specifier.startsWith('.'))
                .map((specifier) => `${file}: ${specifier}`),
        )

        expect(reached).toEqual([])
    })

    it('imports nothing from the PixiJS adapters', () => {
        const reached = shipped().flatMap((file) =>
            importsOf(read(`../phaser/${file}`))
                .filter((specifier) => /pixi-v\d|\/pixi/.test(specifier))
                .map((specifier) => `${file}: ${specifier}`),
        )

        expect(reached).toEqual([])
    })
})
