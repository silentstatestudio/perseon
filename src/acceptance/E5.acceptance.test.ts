import { afterEach, describe, expect, test } from 'vitest'
import { createStage, WORLD, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'
import { bornAfter, continuous, lastIdOf, linkTo } from './support'

/**
 * E5 · Charged spell. The charge level is a local and the glow radius is the birth area
 * of the layer (the area is set whole). Releasing the charge casts the projectile, whose impact plays
 * the explosion with the same level.
 */

const MAX_CHARGE = 2000
const ORIGIN = { x: 0, y: 0 }

let stage: Stage
afterEach(() => stage.destroy())

describe('E5: the charged spell', () => {
    test('the level and the radius follow the hold; on release the charge goes and the blast plays at the impact with the same level', async () => {
        stage = createStage(
            animation({
                globalParameters: [continuous('charge', 1, 0)],
                emitters: [
                    emitter({
                        id: 'core',
                        emission: { rate: 500 },
                        particles: layer({
                            id: 'glow',
                            alpha: { value: linkTo('charge') },
                            kinetics: { position: { center: ORIGIN, radius: 8 } },
                        }),
                    }),
                ],
            }),
        )
        const chargeFx = stage.animation
        const boom = stage.perseon.createAnimation(
            animation({
                globalParameters: [continuous('power', 1, 0)],
                emitters: [emitter({ id: 'blast', emission: { count: linkTo('power', 1, 10) } })],
            }),
        )
        const world = WORLD
        const hero = { hand: { name: 'hand' } }
        const spawnProjectile = (_k: number) => ({ impact: Promise.resolve({ x: 300, y: 120 }) })
        let hold: (t: number) => void = () => undefined
        let release: (t: number) => Promise<void> = () => Promise.resolve()
        const onHold = (callback: (t: number) => void) => (hold = callback)
        const onRelease = (callback: (t: number) => Promise<void>) => (release = callback)

        // ── the scenario code ──
        const charge = chargeFx.play({ parent: hero.hand })
        const level = charge.param('charge')
        const area = charge.getEmitter('core')!.getLayer('glow')!.option('kinetics.position')
        onHold((t) => {
            const k = t / MAX_CHARGE
            level.set(k)
            area.set({ center: ORIGIN, radius: 8 + 40 * k }) // CircleArea, forma actual
        })
        onRelease(async (t) => {
            const k = t / MAX_CHARGE
            charge.release()
            const at = await spawnProjectile(k).impact
            boom.play({ parent: world, x: at.x, y: at.y, params: { power: k } })
        })
        // ── end ──

        hold(MAX_CHARGE * 0.1)
        const early = stage.pump(20, 5).particles
        expect(level.current).toBeCloseTo(0.1, 9)
        expect(early.length).toBeGreaterThan(0)
        expect(early.every((particle) => Math.hypot(particle.x, particle.y) <= 8 + 40 * 0.1 + 1e-6)).toBe(true)
        expect(early.every((particle) => Math.abs(particle.alpha - 0.1) < 1e-6)).toBe(true)

        // Fully charged: the glow is born in a wider disc and shows the new level.
        const lastId = lastIdOf(early)
        hold(MAX_CHARGE)
        const late = bornAfter(stage.pump(20, 10).particles, lastId)
        expect(late.length).toBeGreaterThan(early.length)
        expect(late.every((particle) => Math.hypot(particle.x, particle.y) <= 48 + 1e-6)).toBe(true)
        expect(late.some((particle) => Math.hypot(particle.x, particle.y) > 12)).toBe(true)
        expect(late.every((particle) => Math.abs(particle.alpha - 1) < 1e-6)).toBe(true)

        // Released at half the charge: the charge returns to the pool and the blast arrives with that level.
        await release(MAX_CHARGE / 2)
        expect(charge.alive).toBe(false)
        expect(stage.snapshot().particles.filter((particle) => particle.root === 0)).toHaveLength(0)
        const blast = stage.pump(20, 1).particles.filter((particle) => particle.root === 1)
        expect(blast).toHaveLength(5)
        expect(stage.renderer.nodes[1].x).toBe(300)
        expect(stage.renderer.nodes[1].y).toBe(120)
        expect(stage.renderer.nodes[1].parent).toBe(world)
    })
})
