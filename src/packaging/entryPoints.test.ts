import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/*
 * `entryPoints.json` is the one list of what each entry point of the package must export by name.
 * `distEntryPoints.test.ts` and the check that installs the real tarball in a clean consumer both
 * read it, so the two lists cannot drift apart.
 *
 * Shape fixed here: `{ "<key>": ["Name", ...] }`, where `<key>` is the same key `distEntryPoints.test.ts`
 * used in its `NAMES` table (`.` for `@silentstatestudio/perseon`, `core` for `@silentstatestudio/perseon/core`, ...). The file is internal:
 * `package.json#files` only ships `dist`.
 */
const here = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url))
const read = (relative: string): string => readFileSync(here(relative), 'utf8')

// The lists `distEntryPoints.test.ts` carried as `NAMES` before the table moved to `entryPoints.json`, plus the classes that now also exist at runtime.
const HANDLES = ['ParameterHandle', 'LocalDefaultHandle', 'LocalParameterHandle']
const ENGINE = [
    'PerseonIntegration',
    'PerseonPlayback',
    'PerseonAnimation',
    'PerseonConfigError',
    'parseAnimationOptions',
]
const ADAPTER = [
    'Perseon',
    'PerseonConfigError',
    'parseAnimationOptions',
    'PerseonAnimation',
    'PerseonPlayback',
    'Emitter',
    'ParticleLayer',
    'ParticleItem',
    ...HANDLES,
]
const TODAY: Record<string, string[]> = {
    '.': [...ENGINE, ...HANDLES],
    core: [...ENGINE, ...HANDLES],
    'pixi-v8': ADAPTER,
    'pixi-v7': ADAPTER,
    'pixi-v6': ADAPTER,
    phaser: ADAPTER,
    webgl: ADAPTER,
    dom: ADAPTER,
    authoring: [
        'MAX_PARAMETER_VALUE',
        'NAME_MAX_LENGTH',
        'PARTICLE_PARAMETER_DOMAINS',
        'LINKED_SOURCE_CATALOG',
        'PROBABILITY_CURVE_PRESETS',
        'BLEND_MODE_CATALOG',
        'PARTICLE_EVENT_TRIGGERS',
        'sanitizeName',
        'collectTextureSources',
        'ParameterTypeChecker',
        'validateAnimationOptions',
    ],
    testing: ['FakeRenderer', 'FakeTicker', 'FakeRenderNode', 'FakeParticleGroup'],
}

describe('entryPoints.json', () => {
    const load = (): Record<string, string[]> => JSON.parse(read('./entryPoints.json')) as Record<string, string[]>

    // Specification (written before the file existed; it now holds).
    it('exists and is a plain object of name lists', () => {
        const entryPoints = load()
        expect(Object.keys(entryPoints).length).toBeGreaterThan(0)
        for (const [key, names] of Object.entries(entryPoints)) {
            expect(Array.isArray(names), key).toBe(true)
            for (const name of names) expect(typeof name, `${key}: ${String(name)}`).toBe('string')
        }
    })

    it('has exactly the ten entry points that package.json#exports publishes', () => {
        const pkg = JSON.parse(read('../../package.json')) as { exports: Record<string, unknown> }
        // A JSON file the package exports (its manifest, the schema) is data, not a module that exports names.
        const published = Object.keys(pkg.exports)
            .filter((key) => !key.endsWith('.json'))
            .map((key) => (key === '.' ? '.' : key.replace(/^\.\//, '')))
            .sort()
        expect(Object.keys(load()).sort()).toEqual(published)
        expect(published).toHaveLength(10)
    })

    it('keeps the names that distEntryPoints.test.ts checked before the move', () => {
        expect(load()).toEqual(TODAY)
    })

    it('lists the doubles of perseon/testing exactly, with the parts they build', () => {
        expect([...load().testing].sort()).toEqual([
            'FakeParticleGroup',
            'FakeRenderNode',
            'FakeRenderer',
            'FakeTicker',
        ])
    })

    it('repeats no name inside an entry point', () => {
        for (const [key, names] of Object.entries(load())) {
            expect(new Set(names).size, key).toBe(names.length)
        }
    })
})

describe('distEntryPoints.test.ts, once the table lives in entryPoints.json', () => {
    // Text test, on purpose: the point is that the table lives in one place.
    it('reads entryPoints.json instead of carrying its own NAMES table', () => {
        const source = read('./distEntryPoints.test.ts')
        expect(source).toContain('entryPoints.json')
        expect(source).not.toMatch(/const\s+NAMES\b/)
    })
})
