import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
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

const ENTRIES = ['.', 'core', 'pixi-v8', 'pixi-v7', 'authoring', 'testing']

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
        for (const adapter of ['pixi-v8', 'pixi-v7']) {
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
