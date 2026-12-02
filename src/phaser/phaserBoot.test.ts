import Phaser from 'phaser'
import { describe, expect, test } from 'vitest'
import { PHASER_MAJOR, bootHeadless } from './phaserTestSupport'

/**
 * The ground every other Phaser test stands on: real Phaser, in the version this project resolved `phaser` to,
 * boots headless on jsdom and steps. If this fails, the rest say nothing.
 */
describe('Phaser boots headless on jsdom', () => {
    test('boots a game with a scene and no renderer', async () => {
        const { scene } = await bootHeadless()

        expect(scene.sys.settings.active).toBe(true)
        expect(scene.sys.renderer).toBeNull()
        expect(scene.sys.textures.exists('__DEFAULT')).toBe(true)
    })

    test('runs the version this project is for', () => {
        expect([3, 4]).toContain(PHASER_MAJOR)
        expect(Phaser.VERSION).toMatch(/^[34]\./)
    })

    test('headlessStep runs the scene update and the postupdate listeners with the loop time and delta', async () => {
        const updates: number[] = []
        const posts: number[] = []
        const { scene, step } = await bootHeadless({
            scene: {
                update(_time: number, delta: number) {
                    updates.push(delta)
                },
            },
        })
        scene.sys.events.on('postupdate', (_time: number, delta: number) => posts.push(delta))

        step(3, 20)

        expect(updates).toEqual([20, 20, 20])
        expect(posts).toEqual([20, 20, 20])
    })

    test('makes game objects off the display list', async () => {
        const { scene } = await bootHeadless()
        const container = scene.make.container({}, false)
        const image = scene.make.image({}, false)

        expect(scene.sys.displayList.length).toBe(0)
        container.add(image)
        expect(container.list.length).toBe(1)
        expect(container.list[0] === image).toBe(true)
    })

    test('destroying the game destroys what the scene shows, and not what was left off its display list', async () => {
        const { scene, destroy } = await bootHeadless()
        const shown = scene.add.container(0, 0)
        const apart = scene.make.container({}, false)

        destroy()

        // Compared as booleans: a failed matcher on a Phaser object prints the whole game, which runs out of memory.
        expect(shown.scene === undefined).toBe(true)
        expect(apart.scene === undefined).toBe(false)
    })
})
