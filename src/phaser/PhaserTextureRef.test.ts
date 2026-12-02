import { describe, expect, test } from 'vitest'
import { PhaserParticleAtlas } from './PhaserParticleAtlas'
import { PhaserTextureRef } from './PhaserTextureRef'
import { atlasJson, loadedImage, particleOf } from './phaserTestSupport'
import { aGroup, bootWorld } from './phaserWorld'

/**
 * The reference to a texture the engine keeps in each particle: the Phaser frame to draw and the size the engine
 * does its arithmetic in. That size is the frame's size **before** trimming: Phaser draws an image at the
 * untrimmed size of its frame and applies the origin to it, which is what a particle's anchor means.
 */
const trimmedAtlas = (): never =>
    atlasJson(
        { whole: [16, 16] },
        {
            frames: {
                whole: { frame: { x: 0, y: 0, w: 16, h: 16 } },
                trimmed: {
                    frame: { x: 16, y: 0, w: 8, h: 8 },
                    trimmed: true,
                    sourceSize: { w: 20, h: 12 },
                    spriteSourceSize: { x: 6, y: 2, w: 8, h: 8 },
                },
            },
        },
    )

describe('PhaserTextureRef', () => {
    test('holds the Phaser frame and the size of it as the engine reads it', async () => {
        const world = await bootWorld()
        new PhaserParticleAtlas(world.scene).load(loadedImage(32, 16), trimmedAtlas())

        const ref = world.renderer.resolveTexture('whole') as PhaserTextureRef

        expect(ref.frame.name).toBe('whole')
        expect([ref.width, ref.height]).toEqual([16, 16])
    })

    test('a trimmed frame measures what it measured before it was trimmed, not its rectangle in the sheet', async () => {
        const world = await bootWorld()
        new PhaserParticleAtlas(world.scene).load(loadedImage(32, 16), trimmedAtlas())

        const ref = world.renderer.resolveTexture('trimmed') as PhaserTextureRef

        expect(ref.frame.width).toBe(8)
        expect([ref.width, ref.height]).toEqual([20, 12])
    })

    test('an image drawn with it is as large as the reference says', async () => {
        const world = await bootWorld()
        new PhaserParticleAtlas(world.scene).load(loadedImage(32, 16), trimmedAtlas())
        const ref = world.renderer.resolveTexture('trimmed')
        const { group, images } = aGroup(world)

        group.addParticle(particleOf(ref), 0)

        expect([images()[0].width, images()[0].height]).toEqual([ref.width, ref.height])
    })
})
