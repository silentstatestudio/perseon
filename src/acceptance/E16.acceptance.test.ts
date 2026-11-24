import { afterEach, describe, expect, test } from 'vitest'
import { createStage, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'

/**
 * E16 · Muzzle flash. The game mounts the effect in a container at the tip of the weapon, rotated
 * to the aim: the effect knows nothing of it and is born at the origin of that container.
 */

let stage: Stage
afterEach(() => stage.destroy())

describe('E16: the muzzle flash', () => {
    test('the flash is born at the tip of the weapon and the instance goes back to the pool by itself', () => {
        stage = createStage(
            animation({
                emitters: [emitter({ id: 'flash', emission: { count: 4 }, particles: layer({ lifetime: 0.1 }) })],
            }),
        )
        const muzzle = stage.animation
        const gunTip = { name: 'gunTip' }

        // ── the scenario code ──
        muzzle.play({ parent: gunTip })
        // ── end ──

        const born = stage.pump(20, 1).particles
        expect(stage.renderer.nodes[0].parent).toBe(gunTip)
        expect(born).toHaveLength(4)
        expect(born.every((particle) => particle.x === 0 && particle.y === 0)).toBe(true)

        stage.pump(20, 10)
        expect(stage.snapshot().particles).toHaveLength(0)
        expect(muzzle.idleCount).toBe(1)
        expect(stage.renderer.nodes[0].parent).toBeUndefined()

        // The next shot reuses the instance, mounted on the tip again.
        muzzle.play({ parent: gunTip })
        expect(stage.renderer.nodes).toHaveLength(1)
        expect(stage.renderer.nodes[0].parent).toBe(gunTip)
    })
})
