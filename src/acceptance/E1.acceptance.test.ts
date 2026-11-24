import { afterEach, describe, expect, test } from 'vitest'
import { createStage, WORLD, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'
import type { ParticleAnimationOptions } from '../core/types'
import { continuous, linkTo } from './support'

/**
 * E1 · Impact by material. Without selecting a layer by label, the texture and
 * the color of the instance are replaced between `prepare` and `start`.
 */

const MATERIAL = {
    wood: { texture: 'wood', tint: 0xff0000 },
    stone: { texture: 'stone', tint: 0x888888 },
}

const impactConfig = (): ParticleAnimationOptions =>
    animation({
        globalParameters: [continuous('damage', 100, 1)],
        emitters: [
            emitter({
                id: 'debris',
                emission: { count: linkTo('damage', 100) },
                particles: layer({ id: 'chunk', texture: 'rock', lifetime: 100 }),
            }),
        ],
    })

let stages: Stage[] = []
afterEach(() => {
    stages.forEach((stage) => stage.destroy())
    stages = []
})
const stageOf = (config: ParticleAnimationOptions) => {
    const stage = createStage(config)
    stages.push(stage)
    return stage
}

describe('E1: the impact according to the material', () => {
    const world = WORLD
    const weapon = { damage: 4 }

    test('texture and color of the chunk layer and the damage as a param are what the particles show', () => {
        const stage = stageOf(impactConfig())
        const impact = stage.animation
        const hit = { x: 40, y: 50, material: 'wood' as keyof typeof MATERIAL }

        // ── the scenario code ──
        const pb = impact.prepare({ parent: world, x: hit.x, y: hit.y, params: { damage: weapon.damage } })
        const chunk = pb.getEmitter('debris')!.getLayer('chunk')!
        chunk.option('texture').set(MATERIAL[hit.material].texture)
        chunk.option('color.value').set(MATERIAL[hit.material].tint)
        pb.start()
        // ── end ──

        const particles = stage.pump(20, 1).particles
        expect(particles).toHaveLength(4)
        expect(particles.every((particle) => particle.texture === 'wood')).toBe(true)
        expect(particles.every((particle) => particle.tint === 0xff0000)).toBe(true)
        expect(stage.renderer.nodes[0].x).toBe(40)
        expect(stage.renderer.nodes[0].y).toBe(50)
    })

    test('a second impact of another material does not inherit the first one', () => {
        const stage = stageOf(impactConfig())
        const impact = stage.animation
        const first = impact.prepare({ parent: world, params: { damage: 1 } })
        first.getEmitter('debris')!.getLayer('chunk')!.option('texture').set(MATERIAL.wood.texture)
        first.start()
        stage.pump(20, 1)

        const second = impact.prepare({ parent: world, params: { damage: 2 } })
        second.getEmitter('debris')!.getLayer('chunk')!.option('texture').set(MATERIAL.stone.texture)
        second.start()
        const ofSecond = stage.pump(20, 1).particles.filter((particle) => particle.root === 1)

        expect(ofSecond.map((particle) => particle.texture)).toEqual(['stone', 'stone'])
        expect(
            stage
                .snapshot()
                .particles.filter((particle) => particle.root === 0)
                .map((p) => p.texture),
        ).toEqual(['wood'])
    })
})
