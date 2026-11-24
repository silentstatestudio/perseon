import { afterEach, describe, expect, test, vi } from 'vitest'
import { createStage, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'

/**
 * E18 · Embers and water. The region of the lake is set where the lake is at runtime; the ember
 * that reaches it sets off an event whose particle copy says where it touched.
 */

let stage: Stage
afterEach(() => stage.destroy())

describe('E18: embers and water', () => {
    test('the ember that reaches the lake sets off the hiss and the steam, which is born where the ember touched it', () => {
        stage = createStage(
            animation({
                events: ['hitWater'],
                // Far from where the ember goes: the lake is put where it is at runtime.
                regions: [{ id: 'water', area: { center: { x: 9000, y: 9000 }, width: 10, height: 10 } }],
                emitters: [
                    emitter({
                        id: 'embers',
                        emission: { count: 1 },
                        particles: layer({
                            id: 'ember',
                            kinetics: { velocity: { angle: 0, magnitude: 200 } },
                            region: { regionId: 'water', behavior: 'killInside' },
                            events: { hitWater: { particleTrigger: 'onRegionEnter' } },
                        }),
                    }),
                ],
            }),
        )
        const emberFx = stage.animation
        const steamFx = stage.perseon.createAnimation(
            animation({ emitters: [emitter({ emission: { count: 1 }, particles: layer({ lifetime: 100 }) })] }),
        )
        const world = { name: 'world' }
        const x = 100
        const y = 50
        const lake = { rect: () => ({ center: { x: 200, y: 50 }, width: 40, height: 40 }) }
        const sfx = { play: vi.fn() }
        const steamed: unknown[] = []
        const steam = {
            play: (options: { parent: object; x: number; y: number }) => steamed.push(steamFx.play(options)),
        }

        // ── the scenario code ──
        const embers = emberFx.prepare({ parent: world, transform: { x, y } })
        embers.option('regions.water.area').set(lake.rect())
        embers.on('hitWater', ({ particle }) => {
            sfx.play('hiss')
            steam.play({ parent: world, x: particle!.parentX, y: particle!.parentY })
        })
        embers.start()
        // ── end ──

        stage.pump(20, 80)

        expect(sfx.play).toHaveBeenCalledTimes(1)
        expect(sfx.play).toHaveBeenCalledWith('hiss')
        expect(steamed).toHaveLength(1)
        // The ember was born at the transform (100, 50) and flew to the left edge of the lake (x 180): the
        // steam is mounted where the copy of the particle says, in the space of the world.
        const steamRoot = stage.renderer.nodes[1]
        expect(steamRoot.parent).toBe(world)
        expect(steamRoot.x).toBeGreaterThan(170)
        expect(steamRoot.x).toBeLessThan(200)
        expect(steamRoot.y).toBeCloseTo(50, 6)
    })
})
