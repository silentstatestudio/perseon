import Phaser from 'phaser'
import { describe, expect, test } from 'vitest'
import { PhaserParticleAtlas } from './PhaserParticleAtlas'
import { PhaserRenderer } from './PhaserRenderer'
import { PhaserRendererCapabilities } from './PhaserRendererCapabilities'
import { PhaserTextureRef } from './PhaserTextureRef'
import { PhaserTickerAdapter } from './PhaserTickerAdapter'
import { addGameTexture, atlasJson, bootHeadless, loadedImage, particleOf } from './phaserTestSupport'
import { aGroup, bootWorld, mountRoot } from './phaserWorld'

/**
 * The renderer, against a real Phaser scene: the clock, the capabilities of the renderer the game runs, the
 * roots it hands out, and how a texture id turns into a frame, which is where Phaser and Pixi differ most (Phaser
 * files a frame under a texture key; an id of the engine is either one published by `PhaserParticleAtlas` or the
 * key of a texture the game loaded).
 */
const EMPTY_KEY = '__DEFAULT'

describe('PhaserRenderer is the host of one scene', () => {
    test('its ticker is the scene clock', async () => {
        const { scene } = await bootHeadless()

        expect(new PhaserRenderer({ scene }).ticker).toBeInstanceOf(PhaserTickerAdapter)
    })

    test('has no capabilities on a game that does not draw', async () => {
        const { scene } = await bootHeadless()

        expect(scene.sys.renderer).toBeNull()
        expect(new PhaserRenderer({ scene }).capabilities).toBeUndefined()
    })

    test('has the capabilities of the Canvas renderer when the game runs on Canvas', async () => {
        const { scene } = await bootHeadless({ config: { type: Phaser.CANVAS } })

        const { capabilities } = new PhaserRenderer({ scene })

        expect(capabilities).toBeInstanceOf(PhaserRendererCapabilities)
        expect(capabilities?.blendModeSupport('add')).toBe('fixed-function')
    })

    test('has the capabilities of WebGL when the scene renderer says it is WebGL', async () => {
        const { scene } = await bootHeadless()
        Object.assign(scene.sys, { renderer: { type: Phaser.WEBGL } })

        const { capabilities } = new PhaserRenderer({ scene })

        expect(capabilities).toBeInstanceOf(PhaserRendererCapabilities)
        expect(capabilities?.blendModeSupport('screen')).toBe('fixed-function')
        expect(capabilities?.blendModeSupport('overlay')).toBe('unsupported')
    })

    test('does not tie itself to the life of the scene: that is what the host that built it decides', async () => {
        const { scene } = await bootHeadless()
        const shutdown = scene.sys.events.listenerCount('shutdown')
        const destroy = scene.sys.events.listenerCount('destroy')

        const renderer = new PhaserRenderer({ scene })
        renderer.ticker?.add(() => undefined)

        expect(scene.sys.events.listenerCount('shutdown')).toBe(shutdown)
        expect(scene.sys.events.listenerCount('destroy')).toBe(destroy)
    })
})

describe('PhaserRenderer.createRootNode', () => {
    test('hands out a root that is on no list: not the scene display list, not a container', async () => {
        const world = await bootWorld()
        const onScene = world.scene.sys.displayList.length
        const inHost = world.host.list.length

        world.renderer.createRootNode()

        expect(world.scene.sys.displayList.length).toBe(onScene)
        expect(world.host.list.length).toBe(inHost)
    })

    test('hands out a new one each time', async () => {
        const world = await bootWorld()

        expect(world.renderer.createRootNode()).not.toBe(world.renderer.createRootNode())
    })
})

describe('PhaserRenderer.resolveTexture', () => {
    test('a key of a texture the game loaded gives that texture, whole, at its pixel size', async () => {
        const world = await bootWorld()
        addGameTexture(world.scene, 'spark', 16, 8)

        const ref = world.renderer.resolveTexture('spark')

        expect(ref).toBeInstanceOf(PhaserTextureRef)
        expect([ref.width, ref.height]).toEqual([16, 8])
        expect((ref as PhaserTextureRef).frame === world.scene.sys.textures.getFrame('spark')).toBe(true)
    })

    test('answers the same object for the same source until the cache is cleared', async () => {
        const world = await bootWorld()
        addGameTexture(world.scene, 'spark')

        const first = world.renderer.resolveTexture('spark')

        expect(world.renderer.resolveTexture('spark')).toBe(first)
        world.renderer.clearTextureCache()
        const again = world.renderer.resolveTexture('spark')
        expect(again).not.toBe(first)
        expect(again.width).toBe(first.width)
    })

    test('an id the atlas published is found before a key of the game', async () => {
        const world = await bootWorld()
        new PhaserParticleAtlas(world.scene).load(loadedImage(32, 16), atlasJson({ ember: [8, 8] }))

        const ref = world.renderer.resolveTexture('ember') as PhaserTextureRef

        expect(ref.frame.name).toBe('ember')
        expect(ref.frame.texture?.key).not.toBe('ember')
    })

    test('a source that is not a string, or is empty, or only blanks, is the empty texture', async () => {
        const world = await bootWorld()
        const empty = world.renderer.resolveTexture('')

        for (const source of [undefined, null, 7, {}, '', '   ', '\t']) {
            const ref = world.renderer.resolveTexture(source) as PhaserTextureRef
            expect([ref.width, ref.height], String(source)).toEqual([1, 1])
            expect(ref.frame.texture?.key).toBe(EMPTY_KEY)
        }
        expect(empty).toBeInstanceOf(PhaserTextureRef)
    })

    test('an unknown id is the empty texture, without an error and without a request', async () => {
        const world = await bootWorld()

        const ref = world.renderer.resolveTexture('nobody-published-this') as PhaserTextureRef

        expect([ref.width, ref.height]).toEqual([1, 1])
        expect(ref.frame.texture?.key).toBe(EMPTY_KEY)
    })

    // The memo is the host's to clear: what it asked about before the texture was added stays empty until then.
    test('an id memoized as empty stays empty until the cache is cleared, then finds the texture the game added since', async () => {
        const world = await bootWorld()
        expect(world.renderer.resolveTexture('late').width).toBe(1)

        addGameTexture(world.scene, 'late', 24, 24)
        expect(world.renderer.resolveTexture('late').width).toBe(1)

        world.renderer.clearTextureCache()
        expect(world.renderer.resolveTexture('late').width).toBe(24)
    })
})

describe('a texture removed while particles are alive', () => {
    test('the images that showed it, and what was memoized for it, go to the empty frame and nothing fails', async () => {
        const world = await bootWorld()
        addGameTexture(world.scene, 'spark', 16, 16)
        const ref = world.renderer.resolveTexture('spark')
        const { group, images } = aGroup(world)
        group.addParticle(particleOf(ref), 0)
        const image = images()[0]
        expect(image.frame.texture.key).toBe('spark')

        world.scene.sys.textures.remove('spark')

        expect(image.frame.source === null).toBe(false)
        expect(image.frame.texture.key).toBe(EMPTY_KEY)
        expect((world.renderer.resolveTexture('spark') as PhaserTextureRef).frame.source === null).toBe(false)
        expect(() => group.syncFrame()).not.toThrow()
        world.step(2)
    })

    test('a texture the particles do not use being removed touches nothing', async () => {
        const world = await bootWorld()
        addGameTexture(world.scene, 'spark', 16, 16)
        addGameTexture(world.scene, 'other', 8, 8)
        const ref = world.renderer.resolveTexture('spark')
        const { group, images } = aGroup(world)
        group.addParticle(particleOf(ref), 0)

        world.scene.sys.textures.remove('other')

        expect(images()[0].frame.texture.key).toBe('spark')
        expect(world.renderer.resolveTexture('spark')).toBe(ref)
    })

    test('after the host clears the cache and adds the texture again, the id finds the new one', async () => {
        const world = await bootWorld()
        addGameTexture(world.scene, 'spark', 16, 16)
        world.renderer.resolveTexture('spark')
        world.scene.sys.textures.remove('spark')

        addGameTexture(world.scene, 'spark', 32, 32)
        world.renderer.clearTextureCache()

        expect(world.renderer.resolveTexture('spark').width).toBe(32)
    })
})

describe('PhaserRenderer.destroy', () => {
    test('destroys the roots it made that are alive, mounted or not, and says so through hostDestroyed', async () => {
        const world = await bootWorld()
        const mounted = mountRoot(world)
        const detached = world.renderer.createRootNode()

        world.renderer.destroy()

        expect(mounted.root.hostDestroyed).toBe(true)
        expect(mounted.container.scene === undefined).toBe(true)
        expect(world.host.list.length).toBe(0)
        expect(detached.hostDestroyed).toBe(true)
    })

    test('forgets what it resolved, and lets go of the texture listener of the game', async () => {
        const world = await bootWorld()
        const listeners = world.scene.sys.textures.listenerCount('removetexture')
        const other = new PhaserRenderer({ scene: world.scene })
        addGameTexture(world.scene, 'spark')
        const ref = other.resolveTexture('spark')

        other.destroy()

        expect(world.scene.sys.textures.listenerCount('removetexture')).toBe(listeners)
        expect(other.resolveTexture('spark')).not.toBe(ref)
    })

    test('is safe to call twice, and after the roots were destroyed one by one', async () => {
        const world = await bootWorld()
        const { root } = mountRoot(world)
        root.destroy()

        expect(() => world.renderer.destroy()).not.toThrow()
        expect(() => world.renderer.destroy()).not.toThrow()
    })

    test('does not touch the roots of another renderer on the same scene', async () => {
        const world = await bootWorld()
        const other = new PhaserRenderer({ scene: world.scene })
        const theirs = other.createRootNode()
        theirs.mount(world.host)

        world.renderer.destroy()

        expect(theirs.hostDestroyed).toBe(false)
        other.destroy()
    })

    test('a root destroyed by itself is no longer for the renderer to destroy', async () => {
        const world = await bootWorld()
        const { root } = mountRoot(world)

        root.destroy()

        expect(() => world.renderer.destroy()).not.toThrow()
        expect(root.hostDestroyed).toBe(true)
    })
})
