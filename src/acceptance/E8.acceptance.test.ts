import { afterEach, describe, expect, test } from 'vitest'
import { createStage, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'
import { continuous } from './support'

/**
 * E8 · Cascade. The color depends on the local `kind`, which the gradient samples. Each
 * `play()` costs one handle and one write.
 */

const RED = 0xff0000
const GREEN = 0x00ff00
const BLUE = 0x0000ff
const KIND_POSITION = { ruby: 0, emerald: 0.5, sapphire: 1 }

let stage: Stage
afterEach(() => stage.destroy())

describe('E8: the cascade', () => {
    test('one burst per gem, each one with the color of its kind and at the gem position', () => {
        stage = createStage(
            animation({
                globalParameters: [continuous('kind', 1, 0)],
                emitters: [
                    emitter({
                        id: 'sparks',
                        emission: { count: 3 },
                        particles: layer({
                            color: {
                                value: {
                                    sourceParameterId: 'kind',
                                    stops: [
                                        [0, RED],
                                        [0.5, GREEN],
                                        [1, BLUE],
                                    ],
                                },
                            },
                        }),
                    }),
                ],
            }),
        )
        const burst = stage.animation
        const board = { name: 'board' }
        const gems = [
            { x: 10, y: 20, type: 'ruby' as const },
            { x: 30, y: 40, type: 'sapphire' as const },
            { x: 50, y: 60, type: 'emerald' as const },
            { x: 70, y: 80, type: 'ruby' as const },
        ]

        // ── the scenario code, once per gem of the cascade ──
        for (const g of gems) {
            burst.play({ parent: board, x: g.x, y: g.y, params: { kind: KIND_POSITION[g.type] } })
        }
        // ── end ──

        const particles = stage.pump(20, 1).particles
        const tintsOf = (root: number) => particles.filter((particle) => particle.root === root).map((p) => p.tint)
        expect(particles).toHaveLength(12)
        expect(tintsOf(0)).toEqual([RED, RED, RED])
        expect(tintsOf(1)).toEqual([BLUE, BLUE, BLUE])
        expect(tintsOf(2)).toEqual([GREEN, GREEN, GREEN])
        expect(tintsOf(3)).toEqual([RED, RED, RED])
        expect(stage.renderer.nodes.map((node) => [node.x, node.y])).toEqual(gems.map((g) => [g.x, g.y]))
        expect(stage.renderer.nodes.every((node) => node.parent === board)).toBe(true)
    })

    test('the cascade reuses the instances of the previous one', () => {
        stage = createStage(
            animation({
                globalParameters: [continuous('kind', 1, 0)],
                emitters: [emitter({ id: 'sparks', emission: { count: 1 }, particles: layer({ lifetime: 0.1 }) })],
            }),
        )
        const burst = stage.animation
        const board = { name: 'board' }

        burst.play({ parent: board, x: 1, y: 1, params: { kind: 0 } })
        stage.pump(20, 10)
        const nodes = stage.renderer.nodes.length
        burst.play({ parent: board, x: 2, y: 2, params: { kind: 1 } })

        expect(stage.renderer.nodes).toHaveLength(nodes)
        expect(stage.renderer.nodes[0].x).toBe(2)
    })
})
