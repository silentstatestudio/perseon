import { afterEach, describe, expect, test } from 'vitest'
import { createStage, WORLD, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'
import type { PerseonEvent, PointForceConfig } from '../core/types'
import { continuous, linkTo } from './support'

/**
 * E9 · Coins to the scoreboard. The animation is in the HUD with the node at (0, 0) and the
 * origin of emission is the pickup. The attractor and the region are two nodes the game keeps in sync.
 */

const TO_COUNTER: PointForceConfig = {
    id: 'toCounter',
    name: 'To counter',
    position: { x: 0, y: -5000 },
    mode: 'attract',
    strength: 2000,
    radius: 5000,
    falloff: 'none',
    enabled: true,
}

let stage: Stage
afterEach(() => stage.destroy())

describe('E9: the coins fly to the counter', () => {
    test('born at the pickup, pulled to the counter, each arrival reported once, and the session ends', async () => {
        stage = createStage(
            animation({
                events: ['arrived'],
                globalParameters: [continuous('coins', 100, 1)],
                pointForces: [TO_COUNTER],
                regions: [{ id: 'counter', area: { center: { x: 0, y: -5000 }, radius: 16 } }],
                emitters: [
                    emitter({
                        id: 'coins',
                        emission: { count: linkTo('coins', 100) },
                        particles: layer({
                            lifetime: 100,
                            externalForces: { pointForceFactors: { toCounter: 1 } },
                            region: { regionId: 'counter', behavior: 'killInside' },
                            events: { arrived: { particleTrigger: 'onRegionEnter' } },
                        }),
                    }),
                ],
            }),
        )
        const coinFly = stage.animation
        const hud = WORLD
        const pickup = { x: 100, y: 40 }
        const counter = { position: { x: 300, y: 0 }, pop: () => undefined }
        const score = { total: 0, add: (n: number) => (score.total += n) }
        const coins = 3
        const arrivals: PerseonEvent[] = []

        // ── the scenario code ──
        const pb = coinFly.prepare({ parent: hud, transform: { x: pickup.x, y: pickup.y }, params: { coins } })
        pb.option('pointForces.toCounter.position').set(counter.position)
        pb.option('regions.counter.area').set({ center: counter.position, radius: 16 })
        pb.on('arrived', (event) => {
            arrivals.push(event)
            score.add(1)
            counter.pop()
        })
        pb.start()
        const done = pb.finished
        // ── end ──

        const first = stage.pump(20, 1).particles
        const midway = stage.pump(20, 10).particles
        stage.pump(20, 200)

        expect(first).toHaveLength(3)
        // The coins are born at the pickup (the transform), not at the node, which stays at 0, 0.
        expect(first.every((particle) => particle.x > 90 && particle.x < 130)).toBe(true)
        expect(first.every((particle) => particle.y > 20 && particle.y <= 40)).toBe(true)
        expect(stage.renderer.nodes[0].x).toBe(0)
        expect(stage.renderer.nodes[0].y).toBe(0)
        // On the way to the counter they leave the pickup.
        expect(midway.length).toBeGreaterThan(0)
        expect(Math.max(...midway.map((particle) => particle.x))).toBeGreaterThan(110)
        expect(stage.snapshot().particles).toHaveLength(0)
        await expect(done).resolves.toMatchObject({ reason: 'completed' })
        // One arrival per coin, each in the region of the counter.
        expect(score.total).toBe(3)
        expect(arrivals.every((event) => event.name === 'arrived' && event.regionId === 'counter')).toBe(true)
        expect(arrivals.every((event) => event.target === pb)).toBe(true)
        expect(arrivals.every((event) => Math.abs((event.particle?.parentX ?? 0) - 300) <= 20)).toBe(true)
    })
})
