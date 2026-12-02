import type Phaser from 'phaser'
import { describe, expect, test } from 'vitest'
import type {
    PhaserContainerLike,
    PhaserEventsLike,
    PhaserFrameLike,
    PhaserLayerLike,
    PhaserParent,
    PhaserSceneLike,
    PhaserTextureManagerLike,
} from './phaserTypes'
import { addGameTexture, bootHeadless } from './phaserTestSupport'

/**
 * The adapter names no Phaser type: it describes what it uses of a scene, a container and a texture manager with
 * interfaces of its own, so that the declarations it publishes resolve without Phaser installed, and one set of
 * declarations serves Phaser 3 and 4, whose own typings cannot coexist in a program.
 *
 * The check is that a real `Phaser.Scene`, `Container`, `Layer`, `TextureManager` and `Frame` fit those
 * interfaces **without a cast**. That is a check of the compiler: `pnpm typecheck` fails on the assignments below
 * if Phaser's typings stop fitting (the project also compiles against Phaser 3, see `tsconfig.phaser3.json`).
 * The runtime half of the test makes sure the objects that were assigned are the real ones.
 */
describe('real Phaser objects fit the interfaces the adapter describes them with', () => {
    test('a Scene, a Container and a Layer fit, with no cast', async () => {
        const { scene } = await bootHeadless()
        const container = scene.add.container(0, 0)
        const layer = scene.add.layer()

        const asScene: PhaserSceneLike = scene
        const asContainer: PhaserContainerLike = container
        const asLayer: PhaserLayerLike = layer
        const parents: PhaserParent[] = [scene, container, layer]

        expect(asScene.sys.textures === scene.sys.textures).toBe(true)
        expect(asContainer.list === container.list).toBe(true)
        expect(asLayer.list === layer.list).toBe(true)
        expect(parents.length).toBe(3)
    })

    test('the event emitter and the texture manager of the scene fit', async () => {
        const { scene } = await bootHeadless()
        addGameTexture(scene, 'spark', 16, 16)

        const events: PhaserEventsLike = scene.sys.events
        const textures: PhaserTextureManagerLike = scene.sys.textures
        const frame: PhaserFrameLike = scene.sys.textures.getFrame('spark')

        expect(typeof events.on).toBe('function')
        expect(textures.exists('spark')).toBe(true)
        expect([frame.realWidth, frame.realHeight]).toEqual([16, 16])
    })

    test('the objects the scene makes, which the adapter creates, fit what it expects of a container', async () => {
        const { scene } = await bootHeadless()

        const made: PhaserContainerLike = scene.make.container({}, false)
        const image: Phaser.GameObjects.Image = scene.make.image({}, false)

        expect(made.visible).toBe(true)
        expect(image.type).toBe('Image')
    })
})
