import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { singleLayer, withSeed } from '../characterization/fixtures'
import { PerseonIntegration } from '../core/simulation/PerseonIntegration'
import { FakeRenderer, FakeTicker } from '../core/testing'
import type { ParticleAnimationOptions } from '../core/types'
import { describeDist, distBuilt, distPath as dist, itDistExists } from './distSupport'

/*
 * Smoke test of the built package: every entry point of `package.json#exports`
 * loads from `dist`, in ESM and in CJS, with the names the public surface defines for it.
 * It guards what the source tests cannot: a tsup entry that was never added, a
 * chunk the CJS build resolves wrongly, an `exports` condition pointing nowhere.
 *
 * Reads `dist`, so it needs `pnpm build` first. It runs only under `pnpm test:dist`, which the gate
 * runs right after `build` (see `distSupport.ts`); under `pnpm test` it is skipped, and under `test:dist`
 * a missing `dist` is a failure.
 */

// What each entry point must export by name lives in `entryPoints.json`, which the check that installs
// the real tarball in a clean consumer reads too. `pixi-v6`, `pixi-v7`, `pixi-v8`, `phaser`, `webgl` and `dom` share names; the engine they
// pull in is the same chunk.
const NAME_LISTS = JSON.parse(readFileSync(new URL('./entryPoints.json', import.meta.url), 'utf8')) as Record<
    string,
    string[]
>

const file = (entry: string, extension: 'js' | 'cjs'): string =>
    dist(entry === '.' ? `index.${extension}` : `${entry}/index.${extension}`)

itDistExists('dist exists when the smoke test is required', () => {
    expect(distBuilt).toBe(true)
})

describeDist('built entry points', { timeout: 30_000 }, () => {
    const require = createRequire(import.meta.url)

    for (const [entry, names] of Object.entries(NAME_LISTS)) {
        it(`perseon${entry === '.' ? '' : `/${entry}`} loads as ESM`, async () => {
            const module = (await import(/* @vite-ignore */ pathToFileURL(file(entry, 'js')).href)) as Record<
                string,
                unknown
            >
            for (const name of names) expect(module[name], name).toBeDefined()
        })

        it(`perseon${entry === '.' ? '' : `/${entry}`} loads as CJS`, () => {
            const module = require(file(entry, 'cjs')) as Record<string, unknown>
            for (const name of names) expect(module[name], name).toBeDefined()
        })
    }

    it('testing exports the doubles and the parts they build, and nothing else', async () => {
        const module = (await import(/* @vite-ignore */ pathToFileURL(file('testing', 'js')).href)) as Record<
            string,
            unknown
        >
        expect(Object.keys(module).sort()).toEqual([
            'FakeParticleGroup',
            'FakeRenderNode',
            'FakeRenderer',
            'FakeTicker',
        ])
    })

    /*
     * The built runtime has the `'noise'` branch. Without it `'noise'` falls into the sine of
     * `Modulator` and every particle of a tick reads the same clock value; a `dist` built before that branch
     * existed fails here even when the source passes.
     */
    it('dist plays a Noise modulator like the source, one value per particle', async () => {
        const config = withSeed(
            singleLayer(
                {
                    kinetics: {
                        position: {
                            x: {
                                base: 0,
                                modifiers: [
                                    {
                                        source: {
                                            type: 'modulator',
                                            modulator: {
                                                shape: 'noise',
                                                frequency: 2,
                                                amplitude: 30,
                                                offset: 5,
                                                phase: 0,
                                            },
                                        },
                                        blend: 'add',
                                        strength: 1,
                                    },
                                ],
                            },
                            y: 0,
                        },
                    },
                },
                { emission: { count: 6 } },
            ),
            20261107,
        )
        type Engine = {
            PerseonIntegration: new (
                renderer: unknown,
                ticker: unknown,
            ) => {
                createAnimation(options: ParticleAnimationOptions): { play(options: { parent: unknown }): unknown }
                destroy(): void
            }
            FakeRenderer: new () => { nodes: { children: { groups: { particles: { x: number }[] }[] }[] }[] }
            FakeTicker: new () => { pump(deltaMS: number): void }
        }
        const run = (engine: Engine) => {
            const renderer = new engine.FakeRenderer()
            const ticker = new engine.FakeTicker()
            const integration = new engine.PerseonIntegration(renderer, ticker)
            integration.createAnimation(config).play({ parent: {} })
            for (let frame = 0; frame < 5; frame++) ticker.pump(20)
            const xs = renderer.nodes[0].children[0].groups[0].particles.map((particle) => particle.x)
            integration.destroy()
            return xs
        }
        const core = (await import(/* @vite-ignore */ pathToFileURL(file('.', 'js')).href)) as Record<string, unknown>
        const testing = (await import(/* @vite-ignore */ pathToFileURL(file('testing', 'js')).href)) as Record<
            string,
            unknown
        >
        const fromDist = run({ ...core, ...testing } as unknown as Engine)
        const fromSource = run({ PerseonIntegration, FakeRenderer, FakeTicker } as unknown as Engine)

        expect(fromDist).toEqual(fromSource)
        expect(new Set(fromDist).size, 'every particle reads the same value: the dist has no noise branch').toBe(6)
    })
})
