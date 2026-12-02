import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { describeDist, distPath as dist } from './distSupport'

/*
 * The built `dist/dom` against what the design of the adapter promises: it loads no package, so a page, a build
 * tool, a server or a test that never draws can import it with nothing installed, and its declarations name no
 * type of a library, so they compile with `skipLibCheck: false` and only the `DOM` types of the compiler. The
 * engine it shares with the other entries is a chunk next to it, and is checked by `distDependencies.test.ts`.
 *
 * The file name starts with `dist` so that `pnpm test:dist`, which runs `src/packaging/dist*`, picks it up.
 * Reads `dist`, so it runs only under that script (see `distSupport.ts`).
 */
const files = (): string[] =>
    (readdirSync(dist('dom'), { recursive: true }) as string[]).filter((file) => /\.(?:c?js|d\.c?ts)$/.test(file))

/** The specifier of every static import or export, `require` and dynamic `import` of `code`. */
const specifiers = (code: string): string[] =>
    [...code.matchAll(/(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*|^\s*import\s+)(['"])([^'"]+)\1/gm)].map(
        (match) => match[2],
    )

describeDist('dist/dom', { timeout: 30_000 }, () => {
    it('is built, as ESM and CJS with their declarations', () => {
        for (const name of ['index.js', 'index.cjs', 'index.d.ts', 'index.d.cts']) {
            expect(existsSync(join(dist('dom'), name)), name).toBe(true)
        }
    })

    it('loads no package', () => {
        const reached = files().flatMap((file) =>
            specifiers(readFileSync(dist(`dom/${file}`), 'utf8'))
                .filter((specifier) => !specifier.startsWith('.'))
                .map((specifier) => `${file}: ${specifier}`),
        )

        expect(reached).toEqual([])
    })

    it('has declarations that import no package and name no PixiJS or Phaser type', () => {
        for (const file of files().filter((name) => /\.d\.c?ts$/.test(name))) {
            const declarations = readFileSync(dist(`dom/${file}`), 'utf8')

            expect(
                specifiers(declarations).filter((specifier) => !specifier.startsWith('.')),
                file,
            ).toEqual([])
            expect(declarations, file).not.toMatch(/\b(?:PIXI|Phaser)\.[A-Z]/)
        }
    })

    it('has declarations that name the element the page gives, a DOM type of the compiler', () => {
        const declarations = files()
            .filter((name) => /\.d\.ts$/.test(name))
            .map((file) => readFileSync(dist(`dom/${file}`), 'utf8'))
            .join('\n')

        expect(declarations).toMatch(/HTMLElement/)
    })

    it('does not ship what exists only for the tests', () => {
        const names = files().join('\n')
        const code = files()
            .map((file) => readFileSync(dist(`dom/${file}`), 'utf8'))
            .join('\n')

        expect(names).not.toMatch(/domTestSupport/)
        expect(code).not.toMatch(/DomEnvironment|StyleWrites|domTestSupport|from ['"]vitest['"]/)
    })

    it('imports in Node, where there is no window, and has the integration', async () => {
        expect(typeof (globalThis as { window?: unknown }).window).toBe('undefined')

        const module = (await import(/* @vite-ignore */ pathToFileURL(dist('dom/index.js')).href)) as Record<
            string,
            unknown
        >

        expect(typeof module.Perseon).toBe('function')
        expect(typeof module.DomParticleAtlas).toBe('function')
        expect(typeof module.DomStage).toBe('function')
    })

    it('can be required as CommonJS, and makes a Perseon there too', () => {
        const module = createRequire(import.meta.url)(dist('dom/index.cjs')) as {
            Perseon: new () => { destroy(): void }
        }

        const perseon = new module.Perseon()

        expect(typeof module.Perseon).toBe('function')
        perseon.destroy()
    })
})
