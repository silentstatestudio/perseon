import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * What makes `@silentstatestudio/perseon/webgl` a published entry point: it is listed where the other entries
 * are (the table of names, the `exports` of the manifest, the build), it asks the host for nothing (no peer
 * dependency, since it draws with WebGL itself), and it can be imported where there is no browser: no
 * `window`, no `document`, no canvas.
 *
 * That last part is the design of the adapter, not a convenience: it imports no package. It draws on a canvas
 * the page gives it and describes everything it uses of the browser by what it is handed, so the declarations it
 * publishes resolve with nothing installed and `sideEffects: false` stays true. This project is the Node one (no
 * `window`), so the import below is exactly what a build tool or a server that never draws does with the entry.
 *
 * The behavior of the entry against a WebGL context is tested in `src/webgl/`.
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
    dependencies?: Record<string, string>
}

describe('the webgl entry point in the package', () => {
    it('is in the table of names, with the names the other adapters export', () => {
        const names = json<Record<string, string[]>>('./entryPoints.json')

        expect(names.webgl).toBeDefined()
        expect([...(names.webgl ?? [])].sort()).toEqual([...(names['pixi-v8'] ?? [])].sort())
    })

    it('is in the exports of the manifest, with the same conditions as the pixi-v8 entry', () => {
        const { exports } = json<Manifest>('../../package.json')
        const v8 = JSON.stringify(exports['./pixi-v8'])

        expect(exports['./webgl']).toBeDefined()
        expect(JSON.stringify(exports['./webgl'])).toBe(v8.replaceAll('pixi-v8', 'webgl'))
    })

    it('is built as its own entry', () => {
        expect(read('../../tsup.config.ts')).toContain("'webgl/index': 'src/webgl/index.ts'")
    })

    // It draws with the WebGL of the browser, so there is nothing to install: the peers are the ones of the other entries, and no more.
    it('adds no peer dependency and no dependency', () => {
        const { peerDependencies, peerDependenciesMeta, dependencies } = json<Manifest>('../../package.json')

        expect(Object.keys(peerDependencies).sort()).toEqual(['phaser', 'pixi.js'])
        expect(Object.keys(peerDependenciesMeta).sort()).toEqual(['phaser', 'pixi.js'])
        expect(peerDependenciesMeta['pixi.js']).toEqual({ optional: true })
        expect(peerDependenciesMeta.phaser).toEqual({ optional: true })
        expect(dependencies ?? {}).toEqual({})
    })

    it('is still free of side effects, which an adapter that imports nothing keeps true', () => {
        expect(json<Manifest>('../../package.json').sideEffects).toBe(false)
    })

    it('is named in what the package says it supports', () => {
        const { description, keywords } = json<Manifest>('../../package.json')

        expect(description).toMatch(/WebGL/)
        expect(keywords).toContain('webgl')
        expect(keywords).toContain('canvas')
    })
})

describe('the webgl entry point imported where there is no browser', () => {
    it('is the Node project: there is no window, no document and no canvas here', () => {
        expect(typeof window).toBe('undefined')
        expect(typeof document).toBe('undefined')
        expect(typeof HTMLCanvasElement).toBe('undefined')
        expect(typeof requestAnimationFrame).toBe('undefined')
    })

    it('imports without throwing, and has the names the table lists', async () => {
        const webgl = await import('../webgl')
        const names = json<Record<string, string[]>>('./entryPoints.json').webgl ?? []

        for (const name of names) expect(webgl, name).toHaveProperty(name)
        expect(typeof webgl.Perseon).toBe('function')
        expect(typeof webgl.WebGLParticleAtlas).toBe('function')
        expect(typeof webgl.WebGLStage).toBe('function')
    })

    it('has the WebGL names for its own classes, and no PixiJS or Phaser name', async () => {
        const exported = Object.keys(await import('../webgl'))

        for (const name of [
            'WebGLParticleRenderer',
            'WebGLRenderNode',
            'WebGLParticleGroup',
            'WebGLStage',
            'WebGLRendererCapabilities',
            'WebGLTextureRef',
            'WebGLParticleAtlas',
            'AnimationFrameTicker',
        ]) {
            expect(exported, name).toContain(name)
        }
        expect(exported.filter((name) => /^(Pixi|Phaser)/.test(name))).toEqual([])
    })

    it('makes a Perseon and compiles an animation in Node, which asks nothing of a browser', async () => {
        const { Perseon } = await import('../webgl')

        const perseon = new Perseon()
        const animation = perseon.createAnimation({
            formatVersion: 3,
            emitters: [{ id: 'a', emission: { count: 1 }, particles: { texture: 'spark', lifetime: 1 } }],
        })

        expect(perseon.animations).toEqual([animation])
        perseon.destroy()
    })
})

/*
 * The source of the adapter, checked on the page rather than by running it: no file that ships imports a package,
 * a PixiJS or Phaser adapter, or what exists only for the tests. The files that exist only for the tests are the
 * ones allowed to import vitest.
 */
describe('the source of the adapter', () => {
    const TEST_ONLY = new Set(['webglTestSupport.ts', 'webglFixtures.ts'])
    const shipped = (): string[] =>
        readdirSync(here('../webgl'))
            .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !TEST_ONLY.has(file))
            .sort()

    const importsOf = (source: string): string[] =>
        [...source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)(['"])([^'"]+)\1/gm)].map(
            (match) => match[2],
        )

    it('has an index, and files besides it', () => {
        expect(shipped()).toContain('index.ts')
        expect(shipped().length).toBeGreaterThan(3)
    })

    it('imports no package: not pixi.js, not phaser, not even as a type', () => {
        const reached = shipped().flatMap((file) =>
            importsOf(read(`../webgl/${file}`))
                .filter((specifier) => !specifier.startsWith('.'))
                .map((specifier) => `${file}: ${specifier}`),
        )

        expect(reached).toEqual([])
    })

    it('imports nothing from the PixiJS or Phaser adapters', () => {
        const reached = shipped().flatMap((file) =>
            importsOf(read(`../webgl/${file}`))
                .filter((specifier) => /pixi-v\d|\/pixi|\/phaser/.test(specifier))
                .map((specifier) => `${file}: ${specifier}`),
        )

        expect(reached).toEqual([])
    })

    it('imports nothing that exists only for the tests, and nothing of the bench', () => {
        const reached = shipped().flatMap((file) =>
            importsOf(read(`../webgl/${file}`))
                .filter((specifier) => /webglTestSupport|webglFixtures|testSupport|\/bench|vitest/.test(specifier))
                .map((specifier) => `${file}: ${specifier}`),
        )

        expect(reached).toEqual([])
    })

    it('leaves the browser alone when it is imported: no global is touched at the top level', () => {
        // A top-level `window.`, `document.` or `navigator` would throw where there is none. Inside a function it is fine.
        const touching = shipped().filter((file) =>
            /^(?:const|let|var|export const)\s[^=]*=\s*(?:window|document|navigator)\b/m.test(read(`../webgl/${file}`)),
        )

        expect(touching).toEqual([])
    })
})
