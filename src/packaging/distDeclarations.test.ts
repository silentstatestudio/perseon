import { createRequire } from 'node:module'
import { readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { describeDist, distPath as dist } from './distSupport'

/*
 * What a built `.d.ts` declares as a value must exist in the built JavaScript. A class re-exported with
 * `export type` reaches the declarations as a value (the declaration bundler drops the `type`) while the
 * JavaScript leaves it out: the consumer compiles `x instanceof PerseonPlayback` and it fails when it runs.
 *
 * Reads `dist`, so it runs only under `pnpm test:dist`.
 */

const ENTRIES = ['.', 'core', 'pixi-v8', 'pixi-v7', 'pixi-v6', 'phaser', 'webgl', 'dom', 'authoring', 'testing']

const stem = (entry: string): string => (entry === '.' ? 'index' : `${entry}/index`)

/** The names a declaration file exports with a value meaning (class, function, const), aliases resolved. */
const declaredValues = (declarationFile: string): string[] => {
    const program = ts.createProgram([declarationFile], {
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        target: ts.ScriptTarget.ES2022,
        skipLibCheck: true,
        noEmit: true,
        types: [],
    })
    const checker = program.getTypeChecker()
    const source = program.getSourceFile(declarationFile)
    if (source === undefined) throw new Error(`cannot read ${declarationFile}`)
    const moduleSymbol = checker.getSymbolAtLocation(source)
    if (moduleSymbol === undefined) throw new Error(`${declarationFile} is not a module`)
    return checker
        .getExportsOfModule(moduleSymbol)
        .filter((symbol) => {
            const resolved = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
            return (resolved.flags & ts.SymbolFlags.Value) !== 0
        })
        .map((symbol) => symbol.name)
        .filter((name) => name !== 'default')
        .sort()
}

const runtimeNames = (module: Record<string, unknown>): string[] =>
    Object.keys(module)
        .filter((name) => name !== 'default' && name !== '__esModule')
        .sort()

describeDist('built declarations match the built JavaScript', { timeout: 60_000 }, () => {
    const require = createRequire(import.meta.url)

    for (const entry of ENTRIES) {
        const label = `perseon${entry === '.' ? '' : `/${entry}`}`

        it(`${label}: the values of index.d.ts are the exports of index.js`, async () => {
            const module = (await import(/* @vite-ignore */ pathToFileURL(dist(`${stem(entry)}.js`)).href)) as Record<
                string,
                unknown
            >
            expect(declaredValues(dist(`${stem(entry)}.d.ts`))).toEqual(runtimeNames(module))
        })

        it(`${label}: the values of index.d.cts are the exports of index.cjs`, () => {
            const module = require(dist(`${stem(entry)}.cjs`)) as Record<string, unknown>
            expect(declaredValues(dist(`${stem(entry)}.d.cts`))).toEqual(runtimeNames(module))
        })
    }

    it('a class exported by the root and by an adapter is the same class, in ESM and in CJS', async () => {
        const load = async (entry: string): Promise<Record<string, unknown>> =>
            (await import(/* @vite-ignore */ pathToFileURL(dist(`${stem(entry)}.js`)).href)) as Record<string, unknown>
        const classes = ['PerseonAnimation', 'PerseonPlayback', 'Emitter', 'ParticleLayer', 'ParticleItem']
        const handles = ['ParameterHandle', 'LocalDefaultHandle', 'LocalParameterHandle']
        const root = await load('.')
        const core = await load('core')
        for (const adapter of ['pixi-v8', 'pixi-v7', 'pixi-v6', 'phaser', 'webgl', 'dom']) {
            const esm = await load(adapter)
            const cjs = require(dist(`${stem(adapter)}.cjs`)) as Record<string, unknown>
            const rootCjs = require(dist(`${stem('.')}.cjs`)) as Record<string, unknown>
            for (const name of [...classes, ...handles]) {
                expect(esm[name], `${adapter} ${name}`).toBeDefined()
                expect(cjs[name], `${adapter} ${name} (cjs)`).toBeDefined()
                if (name in root) expect(esm[name], `${adapter} ${name} is the root's`).toBe(root[name])
                if (name in rootCjs) expect(cjs[name], `${adapter} ${name} is the root's (cjs)`).toBe(rootCjs[name])
                if (name in core) expect(esm[name], `${adapter} ${name} is core's`).toBe(core[name])
            }
        }
    })
})

/*
 * The pixi-v6 declarations are built against the PixiJS 8 types, like every other entry, and read by a game
 * against its own PixiJS 6. Every name they take from `pixi.js` must therefore exist in PixiJS 6. The consumer
 * check cannot say so: PixiJS 6.5's own declarations do not compile against a current DOM library
 * (`@pixi/text` declares `letterSpacing` as a number), so it runs with `skipLibCheck`, which also silences
 * the errors of these files. Here they are compiled against the two PixiJS 6 copies of the workspace, the latest
 * and the oldest the peer range admits, and only their own errors count.
 */
describeDist('built pixi-v6 declarations against PixiJS 6', { timeout: 60_000 }, () => {
    const packageRoot = fileURLToPath(new URL('../../', import.meta.url))

    // The latest PixiJS 6 and the oldest the peer range admits, by the aliases they are installed under.
    for (const file of ['pixi-v6/index.d.ts', 'pixi-v6/index.d.cts']) {
        for (const alias of ['pixi-v6', 'pixi-v6-min']) {
            it(`${file} names only what PixiJS 6 exports (${alias})`, () => {
                // Where pnpm put that copy, and the `@pixi/*` packages it depends on next to it. They are
                // pinned there because some of their declarations import a sibling they do not depend on,
                // which would otherwise resolve to whichever PixiJS 6 pnpm hoisted.
                const pixi = realpathSync(join(packageRoot, 'node_modules', alias))
                const { version } = JSON.parse(readFileSync(join(pixi, 'package.json'), 'utf8')) as { version: string }
                const program = ts.createProgram([dist(file)], {
                    module: ts.ModuleKind.ESNext,
                    moduleResolution: ts.ModuleResolutionKind.Bundler,
                    target: ts.ScriptTarget.ES2022,
                    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
                    strict: true,
                    noEmit: true,
                    types: [],
                    paths: { 'pixi.js': [pixi], '@pixi/*': [join(dirname(pixi), '@pixi', '*')] },
                })
                // Only that copy: against the PixiJS 8 the workspace installs every name would be found,
                // and with two PixiJS 6 copies mixed the types would not match. The version of each file
                // is read from the package it belongs to (pnpm shortens the folder names of its store).
                const packageOf = (fileName: string): string | undefined =>
                    /^(.*\/node_modules\/(?:pixi\.js|@pixi\/[a-z-]+))\//.exec(fileName)?.[1]
                const versions = new Set(
                    program
                        .getSourceFiles()
                        .map((source) => packageOf(source.fileName))
                        .filter((folder) => folder !== undefined)
                        .map(
                            (folder) =>
                                (JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as { version: string })
                                    .version,
                        ),
                )
                expect([...versions]).toEqual([version])
                const distFolder = resolve(dirname(dist('index.js')))
                const errors = ts
                    .getPreEmitDiagnostics(program)
                    .filter((diagnostic) => diagnostic.file && resolve(diagnostic.file.fileName).startsWith(distFolder))
                    .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '))
                expect(errors).toEqual([])
            })
        }
    }
})
