import { afterEach, describe, expect, test } from 'vitest'
import { createStage, WORLD, type Stage, type TraceFrame } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'
import type { ParticleAnimationOptions } from '../core/types'

/** E20 · Determinism: the same `seed` reproduces the same sequence of an effect. */

const boomConfig = (): ParticleAnimationOptions =>
    animation({
        emitters: [
            emitter({
                id: 'a',
                emission: { rate: 50 },
                particles: layer({ rotation: { value: { min: 0, max: 6 } } }),
            }),
        ],
    })

let stages: Stage[] = []
afterEach(() => {
    stages.forEach((stage) => stage.destroy())
    stages = []
})
const stageOf = (config: ParticleAnimationOptions): Stage => {
    const stage = createStage(config)
    stages.push(stage)
    return stage
}

/** The rotation of every particle born in `frames` frames, in order, by the playback (root) that shows it. */
const bornByRoot = (stage: Stage, frames: number): Record<number, number[]> => {
    const seen = new Set(stage.snapshot().particles.map((particle) => particle.id))
    const rotations: Record<number, number[]> = {}
    const take = (frame: TraceFrame) => {
        for (const particle of frame.particles) {
            if (seen.has(particle.id)) continue
            seen.add(particle.id)
            ;(rotations[particle.root] ??= []).push(particle.rotation)
        }
    }
    take(stage.snapshot())
    for (let frame = 0; frame < frames; frame++) take(stage.pump(20, 1))
    return rotations
}

describe('E20: boom.play({ seed: eventId }) reproduces', () => {
    const world = WORLD
    const x = 10
    const y = 20

    test('two explosions with the same event id give the same sequence, whichever their order in the animation', () => {
        const stage = stageOf(boomConfig())
        const boom = stage.animation

        // ── the scenario code ──
        boom.play({ parent: world, x, y, seed: 42 })
        boom.play({ parent: world, x, y, seed: 7 }) // another event, which moves the ordinal the default seed derives from
        boom.play({ parent: world, x, y, seed: 42 })
        // ── end ──
        const bySeedRoot = bornByRoot(stage, 6)

        expect(bySeedRoot[0].length).toBeGreaterThan(3)
        expect(bySeedRoot[2].slice(0, 4)).toEqual(bySeedRoot[0].slice(0, 4))
        expect(bySeedRoot[1].slice(0, 4)).not.toEqual(bySeedRoot[0].slice(0, 4))
    })

    test('the same event id on two animations of the same config gives the same sequence', () => {
        const first = stageOf(boomConfig())
        const second = stageOf(boomConfig())
        const eventId = 5

        first.animation.play({ parent: world, x, y, seed: eventId })
        second.animation.play({ parent: world, x, y, seed: eventId })

        expect(bornByRoot(second, 6)[0]).toEqual(bornByRoot(first, 6)[0])
    })

    test('a recycled instance with the seed gives the sequence of a new one', () => {
        const config = animation({
            emitters: [
                emitter({
                    id: 'a',
                    emission: { count: 3 },
                    particles: layer({ lifetime: 0.1, rotation: { value: { min: 0, max: 6 } } }),
                }),
            ],
        })
        const stage = stageOf(config)
        const fresh = stageOf(config)

        fresh.animation.play({ parent: world, x, y, seed: 8 })
        stage.animation.play({ parent: world, x, y, seed: 1 })
        stage.pump(20, 10) // ends and goes back to the pool
        const idle = stage.animation.idleCount
        stage.animation.play({ parent: world, x, y, seed: 8 })

        expect(idle).toBe(1)
        const recycled = Object.values(bornByRoot(stage, 2)).flat()
        expect(recycled.length).toBeGreaterThan(0)
        expect(recycled.slice(-3)).toEqual(Object.values(bornByRoot(fresh, 2)).flat().slice(-3))
    })
})
