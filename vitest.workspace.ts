import { configDefaults, defineWorkspace } from 'vitest/config'

/**
 * One project per major of PixiJS that lives in this workspace.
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
 *
 * `pixi-v6` does the same for PixiJS 6, and `pixi-v6-min` and `pixi-v8-min` run the
 * v6 and v8 adapters against the oldest PixiJS 6 and 8 the package admits.
 */
/** The PixiJS 6 adapter's tests, and those of the draw-path files it shares with the PixiJS 7 one, which run against PixiJS 6 too. */
const PIXI_V6_TESTS = [
    'src/pixi-v6/**/*.test.ts',
    'src/pixi-v7/PixiV7ParticleGroup*.test.ts',
    'src/pixi-v7/PixiV7RenderNode.test.ts',
    'src/pixi-v7/PixiV7TickerAdapter.test.ts',
    'src/pixi-v7/PixiV7RendererCapabilities.test.ts',
]

/** The Phaser adapter's tests: they import real Phaser, which needs a DOM, so they run on jsdom, in their own projects, and not in the core one. */
const PHASER_TESTS = ['src/phaser/**/*.test.ts']
const PHASER_SETUP = 'src/phaser/phaserSetup.ts'

export default defineWorkspace([
    {
        test: {
            name: 'core',
            include: ['src/**/*.test.ts'],
            exclude: [...configDefaults.exclude, 'src/pixi-v7/**', 'src/pixi-v6/**', 'src/phaser/**', 'src/dom/**'],
        },
    },
    {
        test: {
            // The adapter that draws each particle as an element of the page: it builds elements and writes their
            // inline styles, so it runs on jsdom, with the doubles of `domTestSupport.ts` for what jsdom lacks.
            name: 'dom',
            include: ['src/dom/**/*.test.ts'],
            environment: 'jsdom',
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
            alias: { 'pixi.js': 'pixi-v6' },
        },
        test: {
            name: 'pixi-v6',
            include: PIXI_V6_TESTS,
        },
    },
    {
        resolve: {
            alias: { 'pixi.js': 'pixi-v6-min' },
        },
        // The same tests against the oldest PixiJS 6 the peer range admits.
        test: {
            name: 'pixi-v6-min',
            include: PIXI_V6_TESTS,
        },
    },
    {
        resolve: {
            // `phaser-v3` is the bundled build: its `main` is the unbundled source, which asks for a debugging module.
            alias: { phaser: 'phaser-v3/dist/phaser.js' },
        },
        test: {
            // The Phaser adapter against real Phaser 3 and 4, headless on jsdom (the setup file installs the DOM doubles Phaser needs to boot).
            name: 'phaser-v3',
            include: PHASER_TESTS,
            environment: 'jsdom',
            setupFiles: [PHASER_SETUP],
        },
    },
    {
        test: {
            // Phaser 4, the version `phaser` resolves to.
            name: 'phaser',
            include: PHASER_TESTS,
            environment: 'jsdom',
            setupFiles: [PHASER_SETUP],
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
