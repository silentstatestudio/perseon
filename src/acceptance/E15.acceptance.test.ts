import { afterEach, describe, expect, test } from 'vitest'
import { createStage, WORLD, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'

/** E15 · Bullet time, without groups: the enemies' effects slow down, the rest does not. */

let stage: Stage
afterEach(() => stage.destroy())

describe('E15: bullet time', () => {
    test('enemyFx.forEach((pb) => (pb.timeScale = 0.2)) slows the enemies and leaves the rest alone', () => {
        stage = createStage(
            animation({
                performance: { maxUpdateRate: 1000 },
                externalForces: { gravity: 500 },
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        particles: layer({ lifetime: 100, externalForces: { gravityFactor: 1 } }),
                    }),
                ],
            }),
        )
        const fx = stage.animation
        const enemyFx = [fx.play({ parent: WORLD }), fx.play({ parent: WORLD }), fx.play({ parent: WORLD })]
        const hero = fx.play({ parent: WORLD })
        stage.pump(20, 10)

        // ── the scenario code ──
        enemyFx.forEach((pb) => (pb.timeScale = 0.2))
        // ── end ──
        stage.pump(20, 10)

        enemyFx.forEach((pb) => expect(pb.elapsedTotal).toBeCloseTo(0.2 + 0.04, 9))
        expect(hero.elapsedTotal).toBeCloseTo(0.4, 9)
        const heroFall = Math.max(
            ...stage
                .snapshot()
                .particles.filter((p) => p.root === 3)
                .map((p) => p.y),
        )
        const enemyFall = Math.max(
            ...stage
                .snapshot()
                .particles.filter((p) => p.root === 0)
                .map((p) => p.y),
        )
        expect(heroFall).toBeGreaterThan(enemyFall)

        enemyFx.forEach((pb) => (pb.timeScale = 1))
        stage.pump(20, 10)

        expect(enemyFx[0].elapsedTotal).toBeCloseTo(0.44, 9)
        expect(hero.elapsedTotal).toBeCloseTo(0.6, 9)
    })
})
