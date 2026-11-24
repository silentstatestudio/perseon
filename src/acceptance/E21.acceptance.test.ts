import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'
import type { PerseonPlayback } from '../core/simulation/PerseonPlayback'

/**
 * E21 · Chained shield. `flashDone` is bound to `onEmitStop`: the flash chains the
 * ripples, and the glow of the idle effect comes back when the ripples end. A second hit releases the first
 * flash, and with it its listeners.
 */

let warn: MockInstance
let stage: Stage
beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    warn.mockRestore()
    stage.destroy()
})

describe('E21: chained shield', () => {
    test('hitting twice releases the first flash: only the second one chains the ripples, once, and the glow comes back', async () => {
        stage = createStage(
            animation({
                emitters: [emitter({ id: 'glow', emission: { rate: 20 }, particles: layer({ lifetime: 100 }) })],
            }),
        )
        const idleFx = stage.animation
        const shieldFlash = stage.perseon.createAnimation(
            animation({
                events: ['flashDone'],
                emitters: [
                    emitter({
                        id: 'flash',
                        emission: { rate: 10, duration: 1 },
                        eventBindings: { flashDone: { emitterTrigger: 'onEmitStop' } },
                        particles: layer({ lifetime: 0.1 }),
                    }),
                ],
            }),
        )
        const shieldRipples = stage.perseon.createAnimation(
            animation({ emitters: [emitter({ id: 'ripple', particles: layer({ lifetime: 0.1 }) })] }),
        )
        const shield = { name: 'shield' }
        const idle = idleFx.play({ parent: shield })
        const chained: number[] = []
        const settled: Promise<unknown>[] = []
        let hits = 0
        let onHitHandler: () => void = () => undefined
        const onHit = (handler: () => void) => (onHitHandler = handler)

        // ── the scenario code ──
        let flash: PerseonPlayback | undefined
        onHit(() => {
            const hit = ++hits
            if (flash?.alive) flash.release()
            idle.getEmitter('glow')!.spawn = false
            flash = shieldFlash.play({ parent: shield })
            flash.on('flashDone', () => {
                chained.push(hit)
                settled.push(
                    shieldRipples.play({ parent: shield }).finished.then(() => (idle.getEmitter('glow')!.spawn = true)),
                )
            })
        })
        // ── end ──

        onHitHandler()
        const first = flash!
        stage.pump(20, 10)
        onHitHandler()
        stage.pump(20, 10)
        const secondFlash = flash!
        stage.pump(20, 100)
        await Promise.all(settled)

        expect(first.alive).toBe(false)
        expect(secondFlash).not.toBe(first)
        // Without the discard, the listener of the first hit would hear the second flash too.
        expect(chained).toEqual([2])
        expect(idle.getEmitter('glow')!.spawn).toBe(true)
        expect(warn).not.toHaveBeenCalled()
    })
})
