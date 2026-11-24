import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createStage, WORLD, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'
import type { ParticleAnimationOptions } from '../core/types'
import { continuous, linkTo } from './support'

/**
 * E2 · Trail. `emission.rate` is Linked to the local `thrust`. The animation lives in
 * the world and what moves is the origin of emission.
 */

const thrusterConfig = (): ParticleAnimationOptions =>
    animation({
        globalParameters: [continuous('thrust', 100, 0)],
        emitters: [
            emitter({
                id: 'trail',
                emission: { rate: linkTo('thrust', 100) },
                particles: layer({ id: 'main', lifetime: 100 }),
            }),
        ],
    })

const MAX_LIFETIME_MS = 1000

let stage: Stage
beforeEach(() => {
    vi.useFakeTimers()
    stage = createStage(thrusterConfig())
})
afterEach(() => {
    vi.useRealTimers()
    stage.destroy()
})

describe('E2: the trail follows the ship', () => {
    test('the ship position is assigned each frame: the trail is left where the ship was, and its end lets the trail dissipate and go back', () => {
        const thruster = stage.animation
        const world = WORLD
        const app = { ticker: stage.ticker }
        const input = { thrust: 0 }
        const ship = {
            x: 0,
            y: 5,
            handlers: [] as Array<() => void>,
            on: (_: 'destroyed', fn: () => void) => ship.handlers.push(fn),
        }

        // ── the scenario code ──
        const trail = thruster.play({ parent: world, params: { thrust: 0 } })
        const thrust = trail.param('thrust')
        const follow = () => {
            trail.transform.x = ship.x
            trail.transform.y = ship.y
            thrust.set(input.thrust)
        }
        app.ticker.add(follow)
        ship.on('destroyed', () => {
            app.ticker.remove(follow)
            trail.emitters.forEach((e) => (e.spawn = false)) // it fades out
            setTimeout(() => trail.release(), MAX_LIFETIME_MS) // and goes back to the pool
        })
        // ── end ──

        stage.pump(20, 3)
        expect(stage.snapshot().particles).toHaveLength(0)

        input.thrust = 100
        for (let frame = 1; frame <= 8; frame++) {
            ship.x = 10 * frame
            stage.pump(20, 1)
        }
        const ordered = [...stage.snapshot().particles].sort((a, b) => a.id - b.id)
        const xs = ordered.map((particle) => particle.x)
        expect(ordered.length).toBeGreaterThan(4)
        // The origin of each birth is the ship's position of that frame (the one before it, as the follow runs after the step).
        expect(xs.every((x) => x % 10 === 0 && x >= 10 && x <= 80)).toBe(true)
        expect(xs.every((x, i) => i === 0 || x >= xs[i - 1])).toBe(true)
        expect(new Set(xs).size).toBeGreaterThan(4)
        expect(ordered.every((particle) => particle.y === 5)).toBe(true)

        // The ship is destroyed: nothing else is born, the live ones stay where they were, and later the instance goes back.
        ship.handlers.forEach((handler) => handler())
        ship.x = 500
        stage.pump(20, 3)
        expect(stage.ticker.callbacks).not.toContain(follow)
        expect(stage.snapshot().particles.map((particle) => particle.x)).toEqual(xs)
        expect(trail.alive).toBe(true)
        vi.advanceTimersByTime(MAX_LIFETIME_MS)
        expect(trail.alive).toBe(false)
        expect(stage.snapshot().particles).toHaveLength(0)
        expect(thruster.idleCount).toBe(1)
    })

    test('the thrust is written each frame through the same handle: births follow it, and stop at 0', () => {
        const trail = stage.animation.play({ parent: WORLD, params: { thrust: 0 } })
        const thrust = trail.param('thrust')
        const bornIn = (value: number, frames: number) => {
            const seen = new Set(stage.snapshot().particles.map((particle) => particle.id))
            let count = 0
            for (let frame = 0; frame < frames; frame++) {
                thrust.set(value)
                for (const particle of stage.pump(20, 1).particles) {
                    if (seen.has(particle.id)) continue
                    seen.add(particle.id)
                    count++
                }
            }
            return count
        }

        const idle = bornIn(0, 10)
        const burning = bornIn(100, 10)
        const idleAgain = bornIn(0, 10)

        expect(idle).toBe(0)
        expect(burning).toBeGreaterThan(10)
        expect(idleAgain).toBe(0)
        expect(thrust.current).toBe(0)
    })
})
