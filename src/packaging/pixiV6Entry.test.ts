import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import * as pixiV6 from '../pixi-v6'

/*
 * What makes `@silentstatestudio/perseon/pixi-v6` a published entry point: it is listed where the
 * other entries are (the table of names, the `exports` of the manifest, the build) and it can be
 * imported while PixiJS 8 is the installed `pixi.js`. This project resolves `pixi.js` to v8, so
 * the import below is exactly what a bundler that keeps every entry in one program (the editor's)
 * does: it must not touch anything PixiJS 6 has and PixiJS 8 lacks until a function is called.
 *
 * The behavior of the entry against real PixiJS 6 is tested in `src/pixi-v6/`.
 */
const here = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url))
const read = (relative: string): string => readFileSync(here(relative), 'utf8')
const json = <T>(relative: string): T => JSON.parse(read(relative)) as T

describe('the pixi-v6 entry point in the package', () => {
    it('is in the table of names, with the names the other adapters export', () => {
        const names = json<Record<string, string[]>>('./entryPoints.json')

        expect(names['pixi-v6']).toBeDefined()
        expect([...(names['pixi-v6'] ?? [])].sort()).toEqual([...(names['pixi-v7'] ?? [])].sort())
    })

    it('is in the exports of the manifest, with the same conditions as the pixi-v7 entry', () => {
        const { exports } = json<{ exports: Record<string, unknown> }>('../../package.json')
        const v7 = JSON.stringify(exports['./pixi-v7'])

        expect(exports['./pixi-v6']).toBeDefined()
        expect(JSON.stringify(exports['./pixi-v6'])).toBe(v7.replaceAll('pixi-v7', 'pixi-v6'))
    })

    it('is built as its own entry', () => {
        expect(read('../../tsup.config.ts')).toContain("'pixi-v6/index': 'src/pixi-v6/index.ts'")
    })

    // `Spritesheet.parse()` answers with a promise from 6.5.0 on, and the adapter needs it.
    it('admits PixiJS 6 from 6.5.0, next to the ranges it already admitted', () => {
        const { peerDependencies } = json<{ peerDependencies: Record<string, string> }>('../../package.json')
        const range = peerDependencies['pixi.js'] ?? ''

        expect(range).toContain('^6.5.0')
        expect(range).toContain('^7.4.3')
        expect(range).toContain('^8.5.2')
    })

    it('is named in what the package says it supports', () => {
        const { description } = json<{ description: string }>('../../package.json')

        expect(description).toMatch(/v6/)
    })
})

/*
 * The tsconfig files that typecheck against each PixiJS 6 pin `@pixi/*` next to the copy they name:
 * when none of their candidate folders exists, TypeScript says nothing and falls back to whichever
 * PixiJS 6 pnpm hoisted, which mixes the types of two copies. So one candidate must be the folder the
 * alias of that copy really lives in, here and in the public repository, where the store sits in
 * this folder (the first candidate) instead of one up (the second).
 */
describe('the tsconfig files that typecheck against PixiJS 6', () => {
    const libraryRoot = here('../../')

    for (const [file, alias] of [
        ['tsconfig.pixi6.json', 'pixi-v6'],
        ['tsconfig.pixi6-min.json', 'pixi-v6-min'],
    ]) {
        it(`${file} resolves @pixi/* next to ${alias}`, () => {
            const config = ts.readConfigFile(join(libraryRoot, file), ts.sys.readFile)
            const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, libraryRoot)
            const candidates = (parsed.options.paths?.['@pixi/*'] ?? []).map((path) =>
                resolve(libraryRoot, path.replace('*', 'core')),
            )
            const pixiFolder = dirname(realpathSync(join(libraryRoot, 'node_modules', alias)))

            const expected = join(pixiFolder, '@pixi', 'core')
            // Where the store is, from this folder: every candidate names that same copy.
            const inStore = (path: string): string => path.slice(path.lastIndexOf('.pnpm'))

            expect(candidates.filter((candidate) => existsSync(candidate))).toEqual([expected])
            for (const candidate of candidates) expect(inStore(candidate)).toBe(inStore(expected))
        })
    }
})

describe('the pixi-v6 entry point imported while PixiJS 8 is installed', () => {
    it('imports without throwing, and has the names the table lists', () => {
        const names = json<Record<string, string[]>>('./entryPoints.json')['pixi-v6'] ?? []

        for (const name of names) expect(pixiV6, name).toHaveProperty(name)
        expect(typeof pixiV6.Perseon).toBe('function')
        expect(typeof pixiV6.PixiV6ParticleAtlas).toBe('function')
    })

    it('has the PixiJS 6 names for what it shares with PixiJS 7, and no PixiJS 7 or 8 name', () => {
        const exported = Object.keys(pixiV6)

        for (const name of [
            'PixiV6Renderer',
            'PixiV6RenderNode',
            'PixiV6ParticleGroup',
            'PixiV6TickerAdapter',
            'PixiV6RendererCapabilities',
            'PixiV6ParticleAtlas',
            'textureFromSource',
        ]) {
            expect(exported, name).toContain(name)
        }
        expect(exported.filter((name) => /^PixiV[78]/.test(name))).toEqual([])
        for (const name of ['PARTICLE_ATLAS_CACHE_KEY', 'createPixiApplication', 'resolveRendererBackend']) {
            expect(exported, name).not.toContain(name)
        }
    })

    // Once used, it says which PixiJS it is for, rather than failing on a name PixiJS 8 lacks.
    it('says it is the adapter for PixiJS 6 when it is used', async () => {
        const message =
            /^Perseon - @silentstatestudio\/perseon\/pixi-v6 is the adapter for PixiJS 6, and the pixi\.js installed is 8\./

        expect(() => pixiV6.textureFromSource('spark')).toThrow(message)
        await expect(
            new pixiV6.PixiV6ParticleAtlas().load('atlas.png', { frames: {}, meta: { scale: 1 } }),
        ).rejects.toThrow(message)
    })
})
