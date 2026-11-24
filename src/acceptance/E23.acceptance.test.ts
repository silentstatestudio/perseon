import { afterEach, describe, expect, test } from 'vitest'
import { createStage, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'

/**
 * E23 · Scaled stomp. The game scales the container: the engine does not
 * scale the effect and the container does, so the trajectory the engine computes does not change.
 */

let stage: Stage
afterEach(() => stage.destroy())

describe('E23: the stomp at scale', () => {
    test('the effect is mounted in the scaled layer and the engine computes the same trajectory as in an unscaled one', () => {
        stage = createStage(
            animation({
                externalForces: { gravity: 300 },
                emitters: [
                    emitter({
                        id: 'dust',
                        emission: { count: 6 },
                        particles: layer({
                            kinetics: { velocity: { angle: 0, magnitude: 100 } },
                            scale: { value: { x: 1, y: 1 } },
                        }),
                    }),
                ],
            }),
        )
        const stomp = stage.animation
        const scaledLayer = { name: 'scaledLayer', scale: 2 }
        const plainLayer = { name: 'plainLayer', scale: 1 }
        const x = 40
        const y = 70

        // ── the scenario code ──
        stomp.play({ parent: scaledLayer, x, y })
        // ── end ──
        stomp.play({ parent: plainLayer, x, y })

        const frames = stage.pump(20, 15).particles
        const scaled = frames.filter((particle) => particle.root === 0)
        const plain = frames.filter((particle) => particle.root === 1)
        expect(stage.renderer.nodes[0].parent).toBe(scaledLayer)
        expect([stage.renderer.nodes[0].x, stage.renderer.nodes[0].y]).toEqual([x, y])
        expect(scaled).toHaveLength(6)
        // The engine applies no scale of its own: the container is what scales (here, as the host would compose it).
        expect(scaled.map((p) => [p.x, p.y, p.scaleX, p.scaleY])).toEqual(
            plain.map((p) => [p.x, p.y, p.scaleX, p.scaleY]),
        )
        expect(scaled.every((particle) => particle.scaleX === 1)).toBe(true)
    })
})
