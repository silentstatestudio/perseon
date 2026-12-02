import { describe, expect, test } from 'vitest'
import { PARTICLE_ATLAS_TEXTURE_KEY, PhaserParticleAtlas } from './PhaserParticleAtlas'
import { PhaserRenderer } from './PhaserRenderer'
import { addGameTexture, atlasJson, bootHeadless, loadedImage } from './phaserTestSupport'

/**
 * What a bad atlas does: it throws, before anything is published, and what was published before is still there.
 * Phaser has no resolution on a texture, and one frame of a texture is not another texture, so a few atlases that
 * Pixi accepts are refused here: the messages say what to change, and name the thing that is wrong.
 */
const SPARKS = atlasJson({ spark: [16, 16], ember: [8, 8] })
const textureKeys = (scene: { sys: { textures: { list: object } } }): string[] =>
    Object.keys(scene.sys.textures.list).sort()

describe('PhaserParticleAtlas refuses what would draw wrong', () => {
    // Phaser draws a texture at its pixel size. A `@2x` atlas would come out twice as large as in Pixi.
    test('an atlas that is not at scale 1', async () => {
        const { scene } = await bootHeadless()
        const atlas = new PhaserParticleAtlas(scene)

        expect(() => atlas.load(loadedImage(32, 16), atlasJson({ a: [16, 16] }, { meta: { scale: 2 } }))).toThrow(
            /scale/i,
        )
        expect(() => atlas.load(loadedImage(32, 16), atlasJson({ a: [16, 16] }, { meta: { scale: 0.5 } }))).toThrow(
            /scale/i,
        )
    })

    test('an atlas with no scale is at scale 1', async () => {
        const { scene } = await bootHeadless()
        const atlas = new PhaserParticleAtlas(scene)

        atlas.load(loadedImage(32, 16), { ...(SPARKS as object), meta: {} } as never)

        expect(atlas.hasFrame('spark')).toBe(true)
    })

    test('data without frames or without meta', async () => {
        const { scene } = await bootHeadless()
        const atlas = new PhaserParticleAtlas(scene)

        expect(() => atlas.load(loadedImage(32, 16), { meta: { scale: 1 } } as never)).toThrow(/frames/)
        expect(() => atlas.load(loadedImage(32, 16), { frames: {} } as never)).toThrow(/meta/)
        expect(() => atlas.load(loadedImage(32, 16), null as never)).toThrow()
        expect(textureKeys(scene)).not.toContain(PARTICLE_ATLAS_TEXTURE_KEY)
    })

    test('a frame called __BASE, which is the name Phaser gives the whole of a texture', async () => {
        const { scene } = await bootHeadless()
        const atlas = new PhaserParticleAtlas(scene)

        expect(() => atlas.load(loadedImage(32, 16), atlasJson({ __BASE: [16, 16] }))).toThrow(/__BASE/)
    })

    test('an image that is not loaded yet, or has no size', async () => {
        const { scene } = await bootHeadless()
        const atlas = new PhaserParticleAtlas(scene)

        expect(() => atlas.load(loadedImage(32, 16, false), SPARKS)).toThrow(/image/i)
        expect(() => atlas.load(loadedImage(0, 0), SPARKS)).toThrow(/image/i)
        expect(textureKeys(scene)).not.toContain(PARTICLE_ATLAS_TEXTURE_KEY)
    })

    test('the key of an image the game has not loaded', async () => {
        const { scene } = await bootHeadless()
        const atlas = new PhaserParticleAtlas(scene)

        expect(() => atlas.load('not-loaded', SPARKS)).toThrow(/not-loaded/)
        expect(textureKeys(scene)).not.toContain(PARTICLE_ATLAS_TEXTURE_KEY)
    })

    test('a texture key a texture of the game already has', async () => {
        const { scene } = await bootHeadless()
        addGameTexture(scene, 'mine', 16, 16)
        const atlas = new PhaserParticleAtlas(scene, 'mine')

        expect(() => atlas.load(loadedImage(32, 16), SPARKS)).toThrow(/mine/)
        // The game's texture is the one it was.
        expect(scene.sys.textures.getFrame('mine').realWidth).toBe(16)
    })

    // Another atlas's key is taken over instead (see `PhaserParticleAtlas.test.ts`); the game's is not.
    test('the default texture key when a texture of the game has it', async () => {
        const { scene } = await bootHeadless()
        addGameTexture(scene, PARTICLE_ATLAS_TEXTURE_KEY, 16, 16)

        expect(() => new PhaserParticleAtlas(scene).load(loadedImage(32, 16), atlasJson({ b: [16, 16] }))).toThrow(
            new RegExp(PARTICLE_ATLAS_TEXTURE_KEY),
        )
        expect(scene.sys.textures.getFrame(PARTICLE_ATLAS_TEXTURE_KEY)?.realWidth).toBe(16)
    })

    // A frame id that is also a texture key would be ambiguous: the renderer finds ids first, then keys.
    test('a frame id that is the key of a texture of the game', async () => {
        const { scene } = await bootHeadless()
        addGameTexture(scene, 'spark', 16, 16)
        const atlas = new PhaserParticleAtlas(scene)

        expect(() => atlas.load(loadedImage(32, 16), SPARKS)).toThrow(/spark/)
        expect(atlas.frameIds).toEqual([])
        expect(textureKeys(scene)).not.toContain(PARTICLE_ATLAS_TEXTURE_KEY)
    })
})

describe('a load that fails leaves things as they were', () => {
    test('what the atlas published before is still published, with its own texture', async () => {
        const { scene } = await bootHeadless()
        const renderer = new PhaserRenderer({ scene })
        const atlas = new PhaserParticleAtlas(scene)
        atlas.load(loadedImage(32, 16), SPARKS)
        const keys = textureKeys(scene)

        expect(() => atlas.load(loadedImage(32, 16), atlasJson({ star: [16, 16] }, { meta: { scale: 2 } }))).toThrow()

        renderer.clearTextureCache()
        expect(atlas.frameIds.sort()).toEqual(['ember', 'spark'])
        expect(renderer.resolveTexture('spark').width).toBe(16)
        expect(renderer.resolveTexture('star').width).toBe(1)
        expect(textureKeys(scene)).toEqual(keys)
    })

    // Phaser itself fails on a frame without a rectangle, after the atlas has started to build its texture.
    test('a frame Phaser cannot read leaves no texture behind, and the previous one stays', async () => {
        const { scene } = await bootHeadless()
        const renderer = new PhaserRenderer({ scene })
        const atlas = new PhaserParticleAtlas(scene)
        atlas.load(loadedImage(32, 16), SPARKS)
        const keys = textureKeys(scene)

        expect(() => atlas.load(loadedImage(32, 16), { frames: { broken: {} }, meta: { scale: 1 } } as never)).toThrow()

        renderer.clearTextureCache()
        expect(textureKeys(scene)).toEqual(keys)
        expect(renderer.resolveTexture('spark').width).toBe(16)
    })

    test('a first load that fails leaves no texture and no ids', async () => {
        const { scene } = await bootHeadless()
        const before = textureKeys(scene)
        const atlas = new PhaserParticleAtlas(scene)

        expect(() => atlas.load(loadedImage(32, 16), { frames: { broken: {} }, meta: { scale: 1 } } as never)).toThrow()

        expect(textureKeys(scene)).toEqual(before)
        expect(atlas.textureKey).toBeUndefined()
        expect(atlas.frameIds).toEqual([])
    })
})
