import { afterEach, describe, expect, test } from 'vitest'
import { createStage, WORLD, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'
import { bornAfter, lastIdOf } from './support'

/**
 * E11 · Confetti. The birth strip and the screen region are fitted to the screen before
 * `start()` and again on every resize.
 */

let stage: Stage
afterEach(() => stage.destroy())

describe('E11: the confetti', () => {
    test('the confetti is born across the width of the screen, and a resize narrows both the birth and the screen', () => {
        // The screen region reaches above the screen, where the
        // confetti is born (y = -20), so `killOutside` does not kill it at birth.
        stage = createStage(
            animation({
                regions: [{ id: 'screen', area: { center: { x: 400, y: 280 }, width: 800, height: 640 } }],
                emitters: [
                    emitter({
                        id: 'main',
                        emission: { rate: 500 },
                        particles: layer({
                            id: 'paper',
                            kinetics: { position: { center: { x: 400, y: -20 }, width: 800, height: 10 } },
                            region: { regionId: 'screen', behavior: 'killOutside' },
                        }),
                    }),
                ],
            }),
        )
        const confettiFx = stage.animation
        const overlay = WORLD
        const app = { screen: { width: 800, height: 600 } }
        const resizeHandlers: Array<() => void> = []
        const window = { addEventListener: (_: 'resize', handler: () => void) => resizeHandlers.push(handler) }

        // ── the scenario code ──
        const confetti = confettiFx.prepare({ parent: overlay })
        const area = confetti.getEmitter('main')!.getLayer('paper')!.option('kinetics.position')
        const screen = confetti.option('regions.screen.area')
        const fit = () => {
            const { width: w, height: h } = app.screen
            area.set({ center: { x: w / 2, y: -20 }, width: w, height: 10 })
            // The region reaches above the screen: the confetti is born at y = -20 and `killOutside` would kill it there.
            screen.set({ center: { x: w / 2, y: (h - 40) / 2 }, width: w, height: h + 40 })
        }
        fit()
        confetti.start()
        window.addEventListener('resize', fit)
        // ── end ──

        const wide = stage.pump(20, 5).particles
        expect(wide.length).toBeGreaterThan(20)
        expect(wide.every((particle) => particle.x >= -1e-6 && particle.x <= 800 + 1e-6)).toBe(true)
        expect(wide.some((particle) => particle.x > 450)).toBe(true)

        const lastId = lastIdOf(wide)
        app.screen = { width: 400, height: 300 }
        resizeHandlers.forEach((handler) => handler())
        const narrow = stage.pump(20, 2).particles

        // What lived beyond the new screen is gone, what lived inside it stays.
        expect(narrow.some((particle) => particle.id <= lastId && particle.x > 450)).toBe(false)
        expect(narrow.some((particle) => particle.id <= lastId && particle.x < 350)).toBe(true)
        expect(bornAfter(narrow, lastId).length).toBeGreaterThan(0)
        expect(bornAfter(narrow, lastId).every((particle) => particle.x >= -1e-6 && particle.x <= 400 + 1e-6)).toBe(
            true,
        )
    })
})
