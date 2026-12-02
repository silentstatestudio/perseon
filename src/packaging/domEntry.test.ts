import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * What makes `@silentstatestudio/perseon/dom` a published entry point: it is listed where the other entries are
 * (the table of names, the `exports` of the manifest, the build), it asks the host for nothing (no peer
 * dependency, since it draws with the elements of the page), and it can be imported where there is no browser:
 * no `window`, no `document`.
 *
 * That last part is the design of the adapter: it imports no package, touches no global when it is loaded, and
 * makes no element until a stage is made or an effect plays, so a page rendered on a server, a build tool or a
 * test that never draws can import it, make a `Perseon`, compile animations and define elements. This project is
 * the Node one (no `window`), so the imports below are exactly what such a tool does with the entry.
 *
 * The behavior of the entry in a page is tested in `src/dom/`, on jsdom.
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

describe('the dom entry point in the package', () => {
    it('is in the table of names, with the names the other adapters export', () => {
        const names = json<Record<string, string[]>>('./entryPoints.json')

        expect(names.dom).toBeDefined()
        expect([...(names.dom ?? [])].sort()).toEqual([...(names['pixi-v8'] ?? [])].sort())
    })

    it('is in the exports of the manifest, with the same conditions as the pixi-v8 entry', () => {
        const { exports } = json<Manifest>('../../package.json')
        const v8 = JSON.stringify(exports['./pixi-v8'])

        expect(exports['./dom']).toBeDefined()
        expect(JSON.stringify(exports['./dom'])).toBe(v8.replaceAll('pixi-v8', 'dom'))
    })

    it('is built as its own entry', () => {
        expect(read('../../tsup.config.ts')).toContain("'dom/index': 'src/dom/index.ts'")
    })

    // It draws with the elements of the page, so there is nothing to install: the peers are the ones of the other entries, and no more.
    it('adds no peer dependency and no dependency', () => {
        const { peerDependencies, peerDependenciesMeta, dependencies } = json<Manifest>('../../package.json')

        expect(Object.keys(peerDependencies).sort()).toEqual(['phaser', 'pixi.js'])
        expect(Object.keys(peerDependenciesMeta).sort()).toEqual(['phaser', 'pixi.js'])
        expect(dependencies ?? {}).toEqual({})
    })

    it('is still free of side effects, which an adapter that imports nothing keeps true', () => {
        expect(json<Manifest>('../../package.json').sideEffects).toBe(false)
    })

    it('is named in what the package says it supports', () => {
        const { description, keywords } = json<Manifest>('../../package.json')

        expect(description).toMatch(/DOM/)
        expect(keywords).toContain('dom')
    })
})

describe('the dom entry point imported where there is no browser', () => {
    it('is the Node project: there is no window, no document and no element here', () => {
        expect(typeof window).toBe('undefined')
        expect(typeof document).toBe('undefined')
        expect(typeof HTMLElement).toBe('undefined')
        expect(typeof requestAnimationFrame).toBe('undefined')
    })

    it('imports without throwing, and has the names the table lists', async () => {
        const dom = await import('../dom')
        const names = json<Record<string, string[]>>('./entryPoints.json').dom ?? []

        for (const name of names) expect(dom, name).toHaveProperty(name)
        expect(typeof dom.Perseon).toBe('function')
        expect(typeof dom.DomParticleAtlas).toBe('function')
        expect(typeof dom.DomStage).toBe('function')
    })

    it('has the DOM names for its own classes, and no PixiJS, Phaser or WebGL name', async () => {
        const exported = Object.keys(await import('../dom'))

        for (const name of [
            'DomParticleRenderer',
            'DomRenderNode',
            'DomParticleGroup',
            'DomStage',
            'DomRendererCapabilities',
            'DomTextureRef',
            'DomParticleAtlas',
            'AnimationFrameTicker',
        ]) {
            expect(exported, name).toContain(name)
        }
        expect(exported.filter((name) => /^(Pixi|Phaser|WebGL)/.test(name))).toEqual([])
    })

    it('makes a Perseon, compiles an animation and defines elements in Node, which asks nothing of a browser', async () => {
        const { Perseon } = await import('../dom')

        const perseon = new Perseon()
        perseon.defineElement('party', '🎉', { width: 28, height: 28 })
        perseon.defineElement('made', () => ({}) as Element, { width: 8, height: 8 })
        const animation = perseon.createAnimation({
            formatVersion: 3,
            emitters: [{ id: 'a', emission: { count: 1 }, particles: { texture: 'party', lifetime: 1 } }],
        })

        expect(perseon.animations).toEqual([animation])
        expect(perseon.renderer.resolveTexture('party').width).toBe(28)
        expect(perseon.renderer.capabilities.blendModeSupport('add')).toBe('filter-pass')
        perseon.destroy()
    })
})

/*
 * The source of the adapter, checked on the page rather than by running it: no file that ships imports a package,
 * a PixiJS or Phaser adapter, or what exists only for the tests. The files that exist only for the tests are the
 * ones allowed to import vitest.
 */
describe('the source of the adapter', () => {
    const TEST_ONLY = new Set(['domTestSupport.ts'])
    const shipped = (): string[] =>
        readdirSync(here('../dom'))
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
            importsOf(read(`../dom/${file}`))
                .filter((specifier) => !specifier.startsWith('.'))
                .map((specifier) => `${file}: ${specifier}`),
        )

        expect(reached).toEqual([])
    })

    it('imports nothing from the PixiJS or Phaser adapters', () => {
        const reached = shipped().flatMap((file) =>
            importsOf(read(`../dom/${file}`))
                .filter((specifier) => /pixi-v\d|\/pixi|\/phaser/.test(specifier))
                .map((specifier) => `${file}: ${specifier}`),
        )

        expect(reached).toEqual([])
    })

    it('imports nothing that exists only for the tests, and nothing of the bench', () => {
        const reached = shipped().flatMap((file) =>
            importsOf(read(`../dom/${file}`))
                .filter((specifier) => /TestSupport|webglFixtures|testSupport|\/bench|vitest/.test(specifier))
                .map((specifier) => `${file}: ${specifier}`),
        )

        expect(reached).toEqual([])
    })

    it('leaves the browser alone when it is imported: no global is touched at the top level', () => {
        // A top-level `window.`, `document.` or `navigator` would throw where there is none. Inside a function it is fine.
        const touching = shipped().filter((file) =>
            /^(?:const|let|var|export const)\s[^=]*=\s*(?:window|document|navigator|CSS)\b/m.test(
                read(`../dom/${file}`),
            ),
        )

        expect(touching).toEqual([])
    })
})
