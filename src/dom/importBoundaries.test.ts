import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

/**
 * Where the files of this folder may import from. The adapter is built to be loaded with no other library, so
 * its sources import the engine core and nothing else, with two exceptions that are allowed by name: the clock
 * on animation frames of the WebGL adapter, which is shared and not copied, and the type of the JSON of an atlas,
 * which both adapters read. A third import of the WebGL folder, or of any package, would move the adapter's
 * weight into every page that loads it, and would change what the built entry depends on.
 */
const folder = __dirname
const sources = readdirSync(folder).filter(
    (name) => name.endsWith('.ts') && !/\.test\.ts$/.test(name) && name !== 'domTestSupport.ts',
)

/** The specifier of every `import` and `export ... from` of a source, and whether it is a type-only one. */
function importsOf(source: string): Array<{ specifier: string; typeOnly: boolean }> {
    const found: Array<{ specifier: string; typeOnly: boolean }> = []
    const pattern = /^\s*(?:import|export)\s+(type\s+)?(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm
    for (const match of source.matchAll(pattern)) found.push({ specifier: match[2], typeOnly: match[1] !== undefined })
    return found
}

describe('what the sources of the DOM adapter import', () => {
    test('has the entry the package builds from', () => {
        expect(sources).toContain('index.ts')
    })

    test.each(sources)('%s imports only this folder, the engine core and the shared clock and atlas type', (name) => {
        const text = readFileSync(join(folder, name), 'utf8')

        for (const { specifier, typeOnly } of importsOf(text)) {
            if (specifier.startsWith('./')) continue
            if (specifier.startsWith('../core/')) continue
            if (specifier === '../webgl/AnimationFrameTicker') continue
            if (typeOnly && specifier.startsWith('../webgl/')) continue
            expect.fail(`${name} imports ${specifier}`)
        }
    })
})
