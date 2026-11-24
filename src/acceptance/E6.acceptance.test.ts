import { afterEach, describe, expect, test } from 'vitest'
import { createStage, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'
import { continuous } from './support'

/**
 * E6 · Status aura. The color is a gradient with `sourceParameterId: 'status'`, a
 * continuous local that is read at every tick and so also moves the live particles.
 */

const POISON = 0x00ff00
const BURN = 0xff0000
const STATUS_POSITION = { poison: 0, burn: 1 }

let stage: Stage
afterEach(() => stage.destroy())

describe('E6: the state aura', () => {
    test('the status moves the color of the aura, the live particles included, and none stops it', () => {
        stage = createStage(
            animation({
                globalParameters: [continuous('status', 1, 0)],
                emitters: [
                    emitter({
                        id: 'aura',
                        emission: { rate: 50 },
                        particles: layer({
                            color: {
                                value: {
                                    sourceParameterId: 'status',
                                    stops: [
                                        [0, POISON],
                                        [1, BURN],
                                    ],
                                },
                            },
                        }),
                    }),
                ],
            }),
        )
        const auraFx = stage.animation
        const listeners: Array<(s: 'none' | 'poison' | 'burn') => void> = []
        const character = {
            name: 'character',
            onStatusChange: (listener: (s: 'none' | 'poison' | 'burn') => void) => listeners.push(listener),
        }

        // ── the scenario code ──
        const aura = auraFx.play({ parent: character })
        const status = aura.param('status')
        character.onStatusChange((s) => (s === 'none' ? aura.stop() : status.set(STATUS_POSITION[s])))
        // ── end ──

        listeners.forEach((listener) => listener('poison'))
        const poisoned = stage.pump(20, 5).particles
        expect(poisoned.length).toBeGreaterThan(0)
        expect(poisoned.every((particle) => particle.tint === POISON)).toBe(true)

        // Burning: the particles born before change color too, and so do the new ones.
        listeners.forEach((listener) => listener('burn'))
        const burning = stage.pump(20, 2).particles
        expect(burning.length).toBeGreaterThan(poisoned.length)
        expect(burning.every((particle) => particle.tint === BURN)).toBe(true)

        // Cured: the aura stops and nothing is born anymore.
        listeners.forEach((listener) => listener('none'))
        const before = stage.snapshot().particles.length
        const after = stage.pump(20, 5).particles.length
        expect(aura.isRunning).toBe(false)
        expect(after).toBe(before)
    })
})
