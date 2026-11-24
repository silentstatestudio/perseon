import { afterEach, describe, expect, test } from 'vitest'
import { createStage, WORLD, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'
import type { ParticleAnimationOptions } from '../core/types'
import { continuous, linkTo } from './support'

/**
 * E3 · Dust on landing. `count` and `velocity.magnitude` are Linked to the local
 * `impact`. With the composition, gravity acts on the Linked velocity (D01).
 */

const MAX_FALL = 1000
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const landDustConfig = (): ParticleAnimationOptions =>
    animation({
        externalForces: { gravity: 500 },
        globalParameters: [continuous('impact', 1, 0)],
        emitters: [
            emitter({
                id: 'dust',
                emission: { count: linkTo('impact', 1, 20) },
                particles: layer({
                    kinetics: { velocity: { angle: 0, magnitude: linkTo('impact', 1, 200) } },
                    externalForces: { gravityFactor: 1 },
                }),
            }),
        ],
    })

let stage: Stage
afterEach(() => stage.destroy())

describe('E3: the dust on landing', () => {
    test('a hard landing throws more and faster dust than a soft one, and gravity pulls it down', () => {
        stage = createStage(landDustConfig())
        const landDust = stage.animation
        const world = WORLD
        const player = { x: 100, bottom: 300, vy: 0 }

        // ── the scenario code ──
        player.vy = 500
        landDust.play({
            parent: world,
            x: player.x,
            y: player.bottom,
            params: { impact: clamp(player.vy / MAX_FALL, 0, 1) },
        })
        player.vy = 1000
        landDust.play({
            parent: world,
            x: player.x,
            y: player.bottom,
            params: { impact: clamp(player.vy / MAX_FALL, 0, 1) },
        })
        // ── end ──

        const first = stage.pump(20, 1).particles
        const soft = first.filter((particle) => particle.root === 0)
        const hard = first.filter((particle) => particle.root === 1)
        expect(soft).toHaveLength(10)
        expect(hard).toHaveLength(20)

        // Half a second: the magnitude (100 or 200) moves the dust along x, and the gravity (500) pulls it down
        // as the Linked velocity is composed with it: y = 64.58 at 100 px/s, with no loss of the fall.
        const later = stage.pump(20, 24).particles
        const softLater = later.filter((particle) => particle.root === 0)
        const hardLater = later.filter((particle) => particle.root === 1)
        expect(softLater[0].x).toBeCloseTo(50, 0)
        expect(hardLater[0].x).toBeCloseTo(100, 0)
        expect(softLater[0].y).toBeGreaterThan(55)
        expect(hardLater[0].y).toBeCloseTo(softLater[0].y, 6)
        expect(softLater[0].vy).toBeGreaterThan(200)
    })

    test('a landing with no impact throws no dust', () => {
        stage = createStage(landDustConfig())

        stage.animation.play({ parent: WORLD, params: { impact: clamp(0 / MAX_FALL, 0, 1) } })

        expect(stage.pump(20, 5).particles).toHaveLength(0)
    })
})
