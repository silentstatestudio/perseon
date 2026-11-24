import { afterEach, describe, expect, test } from 'vitest'
import { createStage, WORLD, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'

/** E4 · Dust on running. The dust is emitted where the feet are, and only while running. */

let stage: Stage
afterEach(() => stage.destroy())

describe('E4: the dust while running', () => {
    test('the transform follows the feet and the spawn follows the state: each puff is born where the player stood', () => {
        stage = createStage(
            animation({
                emitters: [emitter({ id: 'dust', emission: { rate: 50 }, particles: layer({ id: 'puff' }) })],
            }),
        )
        const runDust = stage.animation
        const world = WORLD
        const app = { ticker: stage.ticker }
        const listeners: Array<() => void> = []
        const player = {
            feet: { x: 30, y: 40 },
            grounded: true,
            vx: 0,
            onStateChange: (listener: () => void) => listeners.push(listener),
            change: (state: { grounded?: boolean; vx?: number }) => {
                Object.assign(player, state)
                listeners.forEach((listener) => listener())
            },
        }

        // ── the scenario code ──
        const run = runDust.play({ parent: world, emit: false })
        app.ticker.add(() => {
            run.transform.x = player.feet.x
            run.transform.y = player.feet.y
        })
        player.onStateChange(() => {
            const on = player.grounded && Math.abs(player.vx) > 10
            run.emitters.forEach((e) => (e.spawn = on))
        })
        // ── end ──

        stage.pump(20, 3)
        expect(stage.snapshot().particles).toHaveLength(0)

        player.change({ vx: 100 })
        const firstStep = stage.pump(20, 3).particles
        player.change({ vx: 0 })
        player.feet.x = 90
        const idle = stage.pump(20, 3).particles
        player.change({ vx: 100 })
        const secondStep = stage.pump(20, 3).particles

        expect(firstStep.length).toBeGreaterThan(0)
        expect(firstStep.every((particle) => particle.x === 30 && particle.y === 40)).toBe(true)
        expect(idle).toHaveLength(firstStep.length)
        const known = new Set(firstStep.map((particle) => particle.id))
        const added = secondStep.filter((particle) => !known.has(particle.id))
        expect(added.length).toBeGreaterThan(0)
        expect(added.every((particle) => particle.x === 90 && particle.y === 40)).toBe(true)
        expect(secondStep.filter((particle) => known.has(particle.id)).every((particle) => particle.x === 30)).toBe(
            true,
        )
    })
})
