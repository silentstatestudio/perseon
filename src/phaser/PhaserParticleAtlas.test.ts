import { describe, expect, test } from 'vitest'
import { PARTICLE_ATLAS_TEXTURE_KEY, PhaserParticleAtlas } from './PhaserParticleAtlas'
import { PhaserRenderer } from './PhaserRenderer'
import { PhaserTextureRef } from './PhaserTextureRef'
import { addGameTexture, atlasJson, bootHeadless, loadedImage, particleOf } from './phaserTestSupport'
import { aGroup, bootWorld } from './phaserWorld'

/**
 * The atlas against real Phaser textures: after `load`, an id the scene names resolves through the renderer to
 * a frame of the atlas's texture, and after `destroy` it does not. Everything is synchronous, since Phaser has
 * no URL to fetch: the image is one the host already loaded, or the key of one the game's loader holds.
 *
 * The ownership rule is the one of the PixiJS atlases: what the atlas did not register belongs to the game and
 * is not touched. Phaser textures are compared by name and through booleans, since a failed matcher on a
 * Phaser object prints the whole game.
 */
const SPARKS = atlasJson({ spark: [16, 16], ember: [8, 8] })

describe('PhaserParticleAtlas publishes the frames of an atlas', () => {
    test('has no texture and no frames before it is loaded', async () => {
        const { scene } = await bootHeadless()
        const atlas = new PhaserParticleAtlas(scene)

        expect(atlas.textureKey).toBeUndefined()
        expect(atlas.frameIds).toEqual([])
        expect(atlas.hasFrame('spark')).toBe(false)
        expect(scene.sys.textures.exists(PARTICLE_ATLAS_TEXTURE_KEY)).toBe(false)
    })

    test('the default texture key is the one the package names', () => {
        expect(PARTICLE_ATLAS_TEXTURE_KEY).toBe('perseon:particle-atlas')
    })

    test('load is synchronous: the ids resolve the moment it returns', async () => {
        const { scene } = await bootHeadless()
        const renderer = new PhaserRenderer({ scene })
        const atlas = new PhaserParticleAtlas(scene)

        const result: unknown = atlas.load(loadedImage(32, 16), SPARKS)

        expect(result).toBeUndefined()
        expect(atlas.textureKey).toBe(PARTICLE_ATLAS_TEXTURE_KEY)
        expect(atlas.frameIds.sort()).toEqual(['ember', 'spark'])
        expect(atlas.hasFrame('spark')).toBe(true)
        expect(atlas.hasFrame('missing')).toBe(false)
        const spark = renderer.resolveTexture('spark')
        expect(spark).toBeInstanceOf(PhaserTextureRef)
        expect([spark.width, spark.height]).toEqual([16, 16])
        const ember = renderer.resolveTexture('ember')
        expect([ember.width, ember.height]).toEqual([8, 8])
    })

    test('the frames it publishes are the frames of its own texture, in the texture manager of the game', async () => {
        const { scene } = await bootHeadless()
        const renderer = new PhaserRenderer({ scene })
        const atlas = new PhaserParticleAtlas(scene)

        atlas.load(loadedImage(32, 16), SPARKS)

        const frame = (renderer.resolveTexture('spark') as PhaserTextureRef).frame
        expect(frame.texture?.key).toBe(PARTICLE_ATLAS_TEXTURE_KEY)
        expect(frame.name).toBe('spark')
        expect(scene.sys.textures.exists(PARTICLE_ATLAS_TEXTURE_KEY)).toBe(true)
        expect(scene.sys.textures.getFrame(PARTICLE_ATLAS_TEXTURE_KEY, 'ember') === undefined).toBe(false)
    })

    test('a texture key of its own can be given', async () => {
        const { scene } = await bootHeadless()
        const atlas = new PhaserParticleAtlas(scene, 'my-atlas')

        atlas.load(loadedImage(32, 16), SPARKS)

        expect(atlas.textureKey).toBe('my-atlas')
        expect(scene.sys.textures.exists('my-atlas')).toBe(true)
        expect(scene.sys.textures.exists(PARTICLE_ATLAS_TEXTURE_KEY)).toBe(false)
    })

    test('takes as its image the one the game already loaded, by key, and leaves the game its own texture', async () => {
        const { scene } = await bootHeadless()
        const renderer = new PhaserRenderer({ scene })
        addGameTexture(scene, 'sheet', 32, 16)
        const atlas = new PhaserParticleAtlas(scene)

        atlas.load('sheet', SPARKS)

        const textures = scene.sys.textures
        expect(renderer.resolveTexture('ember').width).toBe(8)
        expect(
            textures.get(PARTICLE_ATLAS_TEXTURE_KEY).getSourceImage() === textures.get('sheet').getSourceImage(),
        ).toBe(true)
        atlas.destroy()
        expect(textures.exists('sheet')).toBe(true)
        expect(textures.getFrame('sheet') === undefined).toBe(false)
    })

    test('a frame that was trimmed when packed keeps the size it had before', async () => {
        const { scene } = await bootHeadless()
        const renderer = new PhaserRenderer({ scene })
        const atlas = new PhaserParticleAtlas(scene)

        atlas.load(
            loadedImage(32, 16),
            atlasJson(
                { spark: [8, 8] },
                {
                    frames: {
                        spark: {
                            frame: { x: 0, y: 0, w: 8, h: 8 },
                            trimmed: true,
                            sourceSize: { w: 16, h: 16 },
                            spriteSourceSize: { x: 4, y: 4, w: 8, h: 8 },
                        },
                    },
                },
            ),
        )

        const ref = renderer.resolveTexture('spark')
        expect([ref.width, ref.height]).toEqual([16, 16])
    })

    test('loading again replaces the frames: the old ids go, the new ones come, and only one texture is left', async () => {
        const { scene } = await bootHeadless()
        const renderer = new PhaserRenderer({ scene })
        const atlas = new PhaserParticleAtlas(scene)
        atlas.load(loadedImage(32, 16), SPARKS)
        const keysBefore = Object.keys(scene.sys.textures.list).sort()

        atlas.load(loadedImage(64, 16), atlasJson({ star: [32, 16] }))
        renderer.clearTextureCache()

        expect(atlas.frameIds).toEqual(['star'])
        expect(atlas.hasFrame('spark')).toBe(false)
        expect(renderer.resolveTexture('star').width).toBe(32)
        expect(renderer.resolveTexture('spark').width).toBe(1)
        expect(atlas.textureKey).toBe(PARTICLE_ATLAS_TEXTURE_KEY)
        expect(Object.keys(scene.sys.textures.list).sort()).toEqual(keysBefore)
    })

    test('destroy unpublishes the ids, removes its texture and can be called again', async () => {
        const { scene } = await bootHeadless()
        const renderer = new PhaserRenderer({ scene })
        const atlas = new PhaserParticleAtlas(scene)
        atlas.load(loadedImage(32, 16), SPARKS)

        atlas.destroy()
        atlas.destroy()
        renderer.clearTextureCache()

        expect(atlas.textureKey).toBeUndefined()
        expect(atlas.frameIds).toEqual([])
        expect(atlas.hasFrame('spark')).toBe(false)
        expect(scene.sys.textures.exists(PARTICLE_ATLAS_TEXTURE_KEY)).toBe(false)
        expect(renderer.resolveTexture('spark').width).toBe(1)
    })

    test('destroy of an atlas that was never loaded does nothing', async () => {
        const { scene } = await bootHeadless()
        const atlas = new PhaserParticleAtlas(scene)

        expect(() => atlas.destroy()).not.toThrow()
    })
})

describe('what the atlas did not register is the game', () => {
    test('a texture the game owns is still there, frame for frame, after the atlas loads, reloads and is destroyed', async () => {
        const { scene } = await bootHeadless()
        addGameTexture(scene, 'spark-game', 16, 16)
        addGameTexture(scene, 'ui', 64, 64)
        const textures = scene.sys.textures
        const before = Object.fromEntries(['spark-game', 'ui'].map((key) => [key, textures.get(key)]))
        const atlas = new PhaserParticleAtlas(scene)

        atlas.load(loadedImage(32, 16), SPARKS)
        atlas.load(loadedImage(32, 16), atlasJson({ star: [16, 16] }))
        atlas.destroy()

        for (const key of Object.keys(before)) expect(textures.get(key) === before[key], key).toBe(true)
        expect(textures.exists('__DEFAULT')).toBe(true)
    })

    test('two atlases on one game publish their own ids, and each destroy takes away only its own', async () => {
        const { scene } = await bootHeadless()
        const renderer = new PhaserRenderer({ scene })
        const first = new PhaserParticleAtlas(scene, 'first')
        const second = new PhaserParticleAtlas(scene, 'second')

        first.load(loadedImage(32, 16), atlasJson({ a: [16, 16] }))
        second.load(loadedImage(32, 16), atlasJson({ b: [8, 8] }))
        expect([renderer.resolveTexture('a').width, renderer.resolveTexture('b').width]).toEqual([16, 8])

        first.destroy()
        renderer.clearTextureCache()

        expect([renderer.resolveTexture('a').width, renderer.resolveTexture('b').width]).toEqual([1, 8])
        expect(scene.sys.textures.exists('second')).toBe(true)
    })

    test('when two atlases publish one id, the last to publish wins, and the first one leaving does not unpublish it', async () => {
        const { scene } = await bootHeadless()
        const renderer = new PhaserRenderer({ scene })
        const first = new PhaserParticleAtlas(scene, 'first')
        const second = new PhaserParticleAtlas(scene, 'second')
        first.load(loadedImage(32, 16), atlasJson({ x: [16, 16], y: [8, 8] }))
        second.load(loadedImage(32, 16), atlasJson({ x: [4, 4] }))

        expect(renderer.resolveTexture('x').width).toBe(4)

        first.destroy()
        renderer.clearTextureCache()
        expect(renderer.resolveTexture('x').width).toBe(4)
        expect(renderer.resolveTexture('y').width).toBe(1)

        second.destroy()
        renderer.clearTextureCache()
        expect(renderer.resolveTexture('x').width).toBe(1)
    })

    test('the ids of a game are shared by the scenes of that game, which share its texture manager', async () => {
        const { scene, game, step } = await bootHeadless()
        game.scene.add('second', { key: 'second' }, true)
        step(1)
        const other = game.scene.getScene('second')
        new PhaserParticleAtlas(scene).load(loadedImage(32, 16), SPARKS)

        expect(new PhaserRenderer({ scene: other }).resolveTexture('spark').width).toBe(16)
    })

    test('the ids of one game do not reach another game', async () => {
        const first = await bootHeadless()
        const second = await bootHeadless()
        new PhaserParticleAtlas(first.scene).load(loadedImage(32, 16), SPARKS)

        expect(new PhaserRenderer({ scene: second.scene }).resolveTexture('spark').width).toBe(1)
    })
})

describe('a texture removed while particles are alive', () => {
    test('the atlas destroyed with a group showing its frames leaves the particles on the empty frame, not on a dead one', async () => {
        const world = await bootWorld()
        const atlas = new PhaserParticleAtlas(world.scene)
        atlas.load(loadedImage(32, 16), SPARKS)
        const { group, images } = aGroup(world)
        const ref = world.renderer.resolveTexture('spark')
        group.addParticle(particleOf(ref), 0)
        const image = images()[0]
        expect(image.frame.name).toBe('spark')

        atlas.destroy()

        // `frame.source` is `null` on a frame whose texture was removed, and drawing it is what fails.
        expect(image.frame.source === null).toBe(false)
        expect(image.frame.texture.key).toBe('__DEFAULT')
        expect(() => group.syncFrame()).not.toThrow()
        world.step(2)
    })
})

describe('an atlas that loads under the key another atlas holds', () => {
    test('replaces that texture: the earlier atlas has no texture and no ids, and only one texture is left', async () => {
        const { scene } = await bootHeadless()
        const renderer = new PhaserRenderer({ scene })
        const first = new PhaserParticleAtlas(scene)
        first.load(loadedImage(32, 16), atlasJson({ a: [16, 16], shared: [8, 8] }))
        const keys = Object.keys(scene.sys.textures.list).sort()
        const second = new PhaserParticleAtlas(scene)

        second.load(loadedImage(32, 16), atlasJson({ b: [4, 4], shared: [2, 2] }))
        renderer.clearTextureCache()

        expect(first.textureKey).toBeUndefined()
        expect(first.frameIds).toEqual([])
        expect(first.hasFrame('a')).toBe(false)
        expect(second.textureKey).toBe(PARTICLE_ATLAS_TEXTURE_KEY)
        expect(Object.keys(scene.sys.textures.list).sort()).toEqual(keys)
        expect([renderer.resolveTexture('a').width, renderer.resolveTexture('b').width]).toEqual([1, 4])
        expect(renderer.resolveTexture('shared').width).toBe(2)
    })

    test('the earlier atlas destroyed or loaded again afterwards takes nothing from the one that replaced it', async () => {
        const { scene } = await bootHeadless()
        const renderer = new PhaserRenderer({ scene })
        const first = new PhaserParticleAtlas(scene)
        first.load(loadedImage(32, 16), atlasJson({ a: [16, 16] }))
        const second = new PhaserParticleAtlas(scene)
        second.load(loadedImage(32, 16), atlasJson({ b: [4, 4] }))

        first.destroy()
        renderer.clearTextureCache()

        expect(scene.sys.textures.exists(PARTICLE_ATLAS_TEXTURE_KEY)).toBe(true)
        expect(renderer.resolveTexture('b').width).toBe(4)

        // Loading again takes the key back, and the other is the one left without it.
        first.load(loadedImage(32, 16), atlasJson({ c: [8, 8] }))
        renderer.clearTextureCache()
        expect(second.textureKey).toBeUndefined()
        expect([renderer.resolveTexture('b').width, renderer.resolveTexture('c').width]).toEqual([1, 8])
        second.destroy()
        expect(renderer.resolveTexture('c').width).toBe(8)
    })

    test('a free key is built under its own name: the game hears addtexture with that key', async () => {
        const { scene } = await bootHeadless()
        const heard: string[] = []
        scene.sys.textures.on('addtexture', (key: string) => heard.push(key))

        new PhaserParticleAtlas(scene).load(loadedImage(32, 16), SPARKS)

        expect(heard).toEqual([PARTICLE_ATLAS_TEXTURE_KEY])
    })
})

describe('a key the game took back from an atlas', () => {
    // The game removed the atlas's texture and stored one of its own under the same key: that key is the game's now.
    const takenBack = async (): Promise<{
        scene: Awaited<ReturnType<typeof bootHeadless>>['scene']
        first: PhaserParticleAtlas
    }> => {
        const { scene } = await bootHeadless()
        const first = new PhaserParticleAtlas(scene)
        first.load(loadedImage(32, 16), SPARKS)
        scene.sys.textures.remove(PARTICLE_ATLAS_TEXTURE_KEY)
        addGameTexture(scene, PARTICLE_ATLAS_TEXTURE_KEY, 24, 24)
        return { scene, first }
    }

    test('a new atlas under that key throws, and the game texture stays', async () => {
        const { scene } = await takenBack()

        expect(() => new PhaserParticleAtlas(scene).load(loadedImage(32, 16), SPARKS)).toThrow(/texture of the game/)
        expect(scene.sys.textures.getFrame(PARTICLE_ATLAS_TEXTURE_KEY)?.realWidth).toBe(24)
    })

    test('the destroy of the atlas that had it leaves the game texture', async () => {
        const { scene, first } = await takenBack()

        first.destroy()

        expect(scene.sys.textures.exists(PARTICLE_ATLAS_TEXTURE_KEY)).toBe(true)
        expect(scene.sys.textures.getFrame(PARTICLE_ATLAS_TEXTURE_KEY)?.realWidth).toBe(24)
        expect(() => new PhaserParticleAtlas(scene).load(loadedImage(32, 16), SPARKS)).toThrow(/texture of the game/)
    })

    test('the atlas that had it cannot take it back by loading again', async () => {
        const { scene, first } = await takenBack()

        expect(() => first.load(loadedImage(32, 16), SPARKS)).toThrow(/texture of the game/)
        expect(scene.sys.textures.getFrame(PARTICLE_ATLAS_TEXTURE_KEY)?.realWidth).toBe(24)
    })
})
