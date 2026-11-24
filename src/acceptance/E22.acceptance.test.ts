import { afterEach, describe, expect, test } from 'vitest'
import { createStage, WORLD, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'

/**
 * E22 · Buff. `emission.duration` Fixed is read at the tick:
 * `fx.getEmitter('aura')!.spawnDuration = buff.total` lengthens the cycle in progress.
 */

let stage: Stage
afterEach(() => stage.destroy())

describe('E22: the buff', () => {
    test('raising spawnDuration in the middle of the cycle makes the aura emit for longer', () => {
        stage = createStage(
            animation({
                emitters: [
                    emitter({
                        id: 'aura',
                        emission: { rate: 50, duration: 1 },
                        particles: layer({ lifetime: 100 }),
                    }),
                ],
            }),
        )
        const fx = stage.animation.play({ parent: WORLD })
        stage.animation.play({ parent: WORLD }) // the control: no buff
        const buff = { total: 3 }
        const aliveOf = (root: number) => stage.snapshot().particles.filter((particle) => particle.root === root).length

        stage.pump(20, 25) // 0.5 s into the cycle of both
        // ── the scenario code ──
        fx.getEmitter('aura')!.spawnDuration = buff.total
        // ── end ──
        stage.pump(20, 50) // 1.5 s
        const buffed = aliveOf(0)
        const plain = aliveOf(1)
        stage.pump(20, 50) // 2.5 s

        // The control has stopped at 1 s (50 births); the buffed one keeps emitting, up to 3 s.
        expect(plain).toBeGreaterThanOrEqual(49)
        expect(plain).toBeLessThanOrEqual(51)
        expect(buffed).toBeGreaterThan(plain + 20)
        expect(aliveOf(1)).toBe(plain)
        expect(aliveOf(0)).toBeGreaterThan(buffed)
        expect(fx.getEmitter('aura')!.spawnDuration).toBe(3)

        stage.pump(20, 50) // 3.5 s: the longer cycle has ended too
        const ended = aliveOf(0)
        stage.pump(20, 10)
        expect(aliveOf(0)).toBe(ended)
        expect(ended).toBeLessThanOrEqual(151)
    })
})
