import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { describeDist, distPath as dist } from './distSupport'

/*
 * The built `dist/phaser` against what the design of the adapter promises: it loads no package, so a host without
 * Phaser can import it (a build tool, a server, a test that never starts a game), and its declarations name no
 * Phaser type, so they compile with `skipLibCheck: false` and no Phaser installed. The engine it shares with the
 * other entries is a chunk next to it, and is checked by `distDependencies.test.ts`.
 *
 * Reads `dist`, so it runs only under `pnpm test:dist` (see `distSupport.ts`).
 */
const files = (): string[] =>
    (readdirSync(dist('phaser'), { recursive: true }) as string[]).filter((file) => /\.(?:c?js|d\.c?ts)$/.test(file))

/** The specifier of every static import or export, `require` and dynamic `import` of `code`. */
const specifiers = (code: string): string[] =>
    [...code.matchAll(/(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*|^\s*import\s+)(['"])([^'"]+)\1/gm)].map(
        (match) => match[2],
    )

describeDist('dist/phaser', { timeout: 30_000 }, () => {
    it('is built, as ESM and CJS with their declarations', () => {
        for (const name of ['index.js', 'index.cjs', 'index.d.ts', 'index.d.cts']) {
            expect(existsSync(join(dist('phaser'), name)), name).toBe(true)
        }
    })

    it('loads no package', () => {
        const reached = files().flatMap((file) =>
            specifiers(readFileSync(dist(`phaser/${file}`), 'utf8'))
                .filter((specifier) => !specifier.startsWith('.'))
                .map((specifier) => `${file}: ${specifier}`),
        )

        expect(reached).toEqual([])
    })

    it('has declarations that name no Phaser type', () => {
        for (const file of files().filter((name) => /\.d\.c?ts$/.test(name))) {
            const declarations = readFileSync(dist(`phaser/${file}`), 'utf8')

            expect(
                specifiers(declarations).filter((specifier) => !specifier.startsWith('.')),
                file,
            ).toEqual([])
            expect(declarations, file).not.toMatch(/\bPhaser\.[A-Z]/)
        }
    })

    it('imports in Node, where there is no window, and has the integration', async () => {
        expect(typeof (globalThis as { window?: unknown }).window).toBe('undefined')

        const module = (await import(/* @vite-ignore */ pathToFileURL(dist('phaser/index.js')).href)) as Record<
            string,
            unknown
        >

        expect(typeof module.Perseon).toBe('function')
        expect(typeof module.PhaserParticleAtlas).toBe('function')
    })
})
