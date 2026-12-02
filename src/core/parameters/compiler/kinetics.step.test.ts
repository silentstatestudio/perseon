import { describe, expect, test } from 'vitest'
import { ParticleItem } from '../../simulation/ParticleItem'
import { createTestAnimation } from '../../testing'
import type { ParticleEnvironment, ParticleLayerOptions } from '../../types'

describe('kinetics: one integration step', () => {
    test('damping alone divides the speed by 1 + c·|v|·dt and keeps the direction', () => {
        const env: ParticleEnvironment = { gravity: 0, dampingCoefficient: 0.02, wind: { x: 0, y: 0 } }
        const particle = new ParticleItem()
        particle.dampingFactor = 1.5
        particle.velocityX = 120
        particle.velocityY = -160
        const dt = 0.05

        particle.updateEnvironment({ elapsedSec: dt, env }, false)

        // |v| = 200, so the speed is divided by 1 + 0.02 · 1.5 · 200 · 0.05 = 1.3.
        expect(Math.hypot(particle.velocityX, particle.velocityY)).toBeCloseTo(200 / 1.3, 9)
        expect(particle.velocityX / particle.velocityY).toBeCloseTo(120 / -160, 12)
    })

    test('with a constant acceleration, two steps of dt / 2 end where one step of dt does', () => {
        const position = (steps: number) => {
            const emitter = createTestAnimation({
                emission: { count: 1 },
                particles: {
                    texture: '__test_texture__',
                    lifetime: 100,
                    kinetics: {
                        velocity: { angle: 0.4, magnitude: 80 },
                        acceleration: { angle: 2, magnitude: 300 },
                    },
                } as ParticleLayerOptions,
            })
            emitter.playback.start(true)
            for (let i = 0; i < steps; i++) emitter.playback.update(1000 / steps)
            const p = emitter.particles[0]
            const state = { x: p.x, y: p.y }
            emitter.playback.destroy()
            return state
        }

        const coarse = position(10)
        const fine = position(20)

        expect(fine.x).toBeCloseTo(coarse.x, 9)
        expect(fine.y).toBeCloseTo(coarse.y, 9)
    })
})
