import { configDefaults, defineWorkspace } from 'vitest/config'

/**
 * Two projects, because two majors of PixiJS live in this workspace.
 *
 * `pixi.js` resolves to v8 everywhere — the version the editor runs —
 * so the v8 adapter and the whole renderer-agnostic core are tested against it
 * as they always were. The `pixi-v7` project is the exception: everything under
 * `src/pixi-v7/` runs with `pixi.js` remapped to the v7 copy installed under the
 * `pixi-v7` alias, so that adapter is exercised against the major it was written
 * for instead of against the one that happens to be installed.
 *
 * That remap is the whole point. The two adapters share every line above the
 * renderer, so they cannot diverge in logic — only in the concrete call each
 * major wants (`ParticleContainer`'s constructor, `Sprite` children, numeric
 * blend modes, `removeChild` over `removeFromParent`), which is exactly what a
 * v8-only workspace could not run.
 */
export default defineWorkspace([
    {
        test: {
            name: 'core',
            include: ['src/**/*.test.ts'],
            exclude: [...configDefaults.exclude, 'src/pixi-v7/**'],
        },
    },
    {
        resolve: {
            alias: { 'pixi.js': 'pixi-v7' },
        },
        test: {
            name: 'pixi-v7',
            include: ['src/pixi-v7/**/*.test.ts'],
        },
    },
    {
        resolve: {
            alias: { 'pixi.js': 'pixi-v8-min' },
        },
        test: {
            // Runs the v8 adapter against the oldest PixiJS 8 its peer range admits.
            // The visibility tests are left out: they drive the render group through
            // internals that were renamed in Pixi 8.10, and say nothing about the floor.
            name: 'pixi-v8-min',
            include: ['src/pixi-v8/**/*.test.ts'],
            exclude: [...configDefaults.exclude, 'src/pixi-v8/**/*.visible.test.ts'],
        },
    },
])
