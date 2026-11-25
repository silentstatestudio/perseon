import { readdirSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { expect, it } from 'vitest'
import { describeDist, distPath as dist } from './distSupport'

/*
 * The package installs no dependency: a host brings `pixi.js` (an optional peer) and nothing else. The
 * tools that write and check the JSON Schema are development dependencies, so no built file may reach
 * them, or any other package. The command line (`dist/cli`) also uses the built-in modules of Node, which
 * every other file must stay free of: the rest of the package runs in a browser. Reads `dist`, so it runs
 * only under `pnpm test:dist`.
 */

/** The only package a built file may load. */
const ALLOWED = new Set(['pixi.js'])

/** The modules Node itself provides, with and without the `node:` prefix. */
const NODE_MODULES = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]))

/** The built files of the command line, which run in Node. */
const isCommandLine = (file: string): boolean => /^cli[/\\]/.test(file)

/** Every built JavaScript file of `dist`, relative to it. */
const scripts = (): string[] =>
    (readdirSync(dist('.'), { recursive: true }) as string[]).filter((file) => /\.c?js$/.test(file))

/** The specifier of every static import or export, `require` and dynamic `import` of `code`. */
const specifiers = (code: string): string[] =>
    [...code.matchAll(/(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*|^\s*import\s+)(['"])([^'"]+)\1/gm)].map(
        (match) => match[2],
    )

describeDist('dependencies of the built files', {}, () => {
    it('finds the built files', () => {
        expect(scripts().length).toBeGreaterThan(0)
    })

    it('loads no package but pixi.js', () => {
        const reached = scripts().flatMap((file) =>
            specifiers(readFileSync(dist(file), 'utf8'))
                .filter((specifier) => !specifier.startsWith('.'))
                .filter((specifier) => !ALLOWED.has(specifier))
                .filter((specifier) => !(isCommandLine(file) && NODE_MODULES.has(specifier)))
                .map((specifier) => `${file}: ${specifier}`),
        )
        expect(reached).toEqual([])
    })
})
