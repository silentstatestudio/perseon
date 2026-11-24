import { afterEach, describe, expect, test, vi } from 'vitest'
import * as pixi from 'pixi.js'
import { Assets, Texture } from 'pixi.js'
import { PARTICLE_ATLAS_CACHE_KEY, PixiV7ParticleAtlas } from './PixiV7ParticleAtlas'
import { textureFromSource } from './textureLoader'
import type { ITextureRef } from '../core/rendering'

/**
 * The atlas against a **real v7 `Spritesheet` and a real `Assets` cache** — see
 * `vitest.workspace.ts` for the remap that puts them behind these imports.
 *
 * Mocking Pixi here would assert that this class calls the methods it calls.
 * What is worth pinning is the contract those calls exist for: after `load`, an
 * id a scene names resolves through `textureFromSource`; after `destroy`, it
 * does not. That answer comes from v7's two caches, and only v7 can give it.
 *
 * Only the network is faked. `Assets.load` is what a URL branch would fetch,
 * and the ownership rules — who releases the image, and who must not — are the
 * reason this class exists at all.
 */

/**
 * v7-only names, reached through one cast: `tsc` resolves `pixi.js` to the
 * installed v8, which has no `Texture.fromBuffer`.
 */
const v7 = pixi as unknown as {
    Texture: { fromBuffer(buffer: Uint8Array, width: number, height: number): ITextureRef }
}

/** A real v7 texture to hand the atlas as its image. */
const atlasImage = () => v7.Texture.fromBuffer(new Uint8Array(4 * 4 * 4), 4, 4) as never

const atlasData = (...frameIds: string[]) =>
    ({
        frames: Object.fromEntries(frameIds.map((id) => [id, { frame: { x: 0, y: 0, w: 2, h: 2 } }])),
        meta: { scale: 1 },
    }) as never

const IMAGE_URL = 'data:image/png;base64,AAAA'
const OTHER_URL = 'data:image/png;base64,BBBB'

/** Keys the tests put into `Assets.cache` themselves, removed after each test. */
const SLOW_URL = 'data:image/png;base64,SLOW'
const FAST_URL = 'data:image/png;base64,FAST'

/** Every URL a test loads: the module-level holds must be gone for all of them. */
const TEST_URLS = [IMAGE_URL, OTHER_URL, SLOW_URL, FAST_URL]
const HOST_KEYS = [...TEST_URLS, 'host-only', 'spark', 'smoke', 'ember', 'probe-frame']

/** Live atlases, torn down after each test so no frame id survives into the next. */
const opened: PixiV7ParticleAtlas[] = []

const openAtlas = (cacheKey?: string) => {
    const atlas = new PixiV7ParticleAtlas(cacheKey)
    opened.push(atlas)
    return atlas
}

/** `Assets.load` without the network: it hands back a real v7 texture. */
const stubAssetsLoad = () => vi.spyOn(Assets, 'load').mockImplementation(async () => atlasImage())

/** `Assets.load` as Pixi does it: the texture ends up cached under its URL. */
const stubCachingAssetsLoad = () =>
    vi.spyOn(Assets, 'load').mockImplementation(async (url: unknown) => {
        const key = url as string
        if (!Assets.cache.has(key)) Assets.cache.set(key, atlasImage())
        return Assets.cache.get(key)
    })

const stubAssetsUnload = () => vi.spyOn(Assets, 'unload').mockImplementation(async () => undefined)

/** `Assets.unload` as Pixi does it: the entry is gone from the cache when it settles. */
const stubRemovingAssetsUnload = (gate?: Promise<void>) =>
    vi.spyOn(Assets, 'unload').mockImplementation(async (url: unknown) => {
        await gate
        if (Assets.cache.has(url as string)) Assets.cache.remove(url as string)
    })

afterEach(async () => {
    for (const atlas of opened.splice(0)) await atlas.destroy()
    vi.restoreAllMocks()
    for (const key of [...HOST_KEYS, PARTICLE_ATLAS_CACHE_KEY, 'game:effects-atlas']) {
        if (Assets.cache.has(key)) Assets.cache.remove(key)
    }

    // The holds on a URL live in module state shared by every test. One left
    // behind would stop a later atlas from ever unloading that image, so a fresh
    // atlas must still be the one that unloads each URL.
    const unload = stubRemovingAssetsUnload()
    stubCachingAssetsLoad()
    for (const url of TEST_URLS) {
        const probe = new PixiV7ParticleAtlas('probe')
        await probe.load(url, atlasData('probe-frame'))
        await probe.destroy()
        expect(unload).toHaveBeenCalledWith(url)
    }
    vi.restoreAllMocks()
})

describe('PixiV7ParticleAtlas publishes what a scene`s texture ids name', () => {
    test('an id in the atlas resolves through the v7 texture loader', async () => {
        const atlas = openAtlas()

        await atlas.load(atlasImage(), atlasData('spark', 'smoke'))

        expect(atlas.frameIds).toEqual(['spark', 'smoke'])
        expect(atlas.hasFrame('spark')).toBe(true)
        expect(atlas.hasFrame('absent')).toBe(false)
        // The end of the contract: what a scene file carries is this id, and
        // `Emitter` resolves it through exactly this call.
        expect(textureFromSource('spark')).toBe(atlas.spritesheet?.textures.spark)
    })

    test('honors a custom cache key', async () => {
        const atlas = openAtlas('game:effects-atlas')

        await atlas.load(atlasImage(), atlasData('ember'))

        expect(Assets.cache.has('game:effects-atlas')).toBe(true)
        expect(Assets.cache.has(PARTICLE_ATLAS_CACHE_KEY)).toBe(false)
        expect(textureFromSource('ember')).toBe(atlas.spritesheet?.textures.ember)
    })

    test('an id no atlas published still resolves to nothing', async () => {
        const atlas = openAtlas()
        await atlas.load(atlasImage(), atlasData('spark'))

        expect(textureFromSource('never-published')).toBe(Texture.EMPTY)
    })
})

describe('PixiV7ParticleAtlas owns exactly what it loaded', () => {
    // The editor → game loop is "pick new files, see the change", so replacing
    // an atlas has to leave nothing of the previous one behind.
    test('releases the previous atlas when a new one is loaded', async () => {
        stubAssetsLoad()
        const unload = stubAssetsUnload()
        const atlas = openAtlas()

        await atlas.load(IMAGE_URL, atlasData('spark'))
        await atlas.load('data:image/png;base64,BBBB', atlasData('ember'))

        expect(unload).toHaveBeenCalledWith(IMAGE_URL)
        expect(atlas.frameIds).toEqual(['ember'])
        expect(textureFromSource('spark')).toBe(Texture.EMPTY)
        expect(textureFromSource('ember')).toBe(atlas.spritesheet?.textures.ember)
    })

    test('unpublishes and releases what it acquired on destroy', async () => {
        stubAssetsLoad()
        const unload = stubAssetsUnload()
        const atlas = openAtlas()
        await atlas.load(IMAGE_URL, atlasData('spark'))

        await atlas.destroy()

        expect(Assets.cache.has(PARTICLE_ATLAS_CACHE_KEY)).toBe(false)
        expect(unload).toHaveBeenCalledWith(IMAGE_URL)
        expect(atlas.spritesheet).toBeUndefined()
        expect(atlas.frameIds).toEqual([])
        expect(textureFromSource('spark')).toBe(Texture.EMPTY)
    })

    // A texture handed in belongs to the caller: the atlas must neither load it
    // nor release it, or it destroys an image the host is still drawing with.
    test('never releases a texture supplied by the caller', async () => {
        const load = stubAssetsLoad()
        const unload = stubAssetsUnload()
        const atlas = openAtlas()
        const callerTexture = atlasImage()

        await atlas.load(callerTexture, atlasData('spark'))
        await atlas.destroy()

        expect(load).not.toHaveBeenCalled()
        expect(unload).not.toHaveBeenCalled()
        expect((callerTexture as unknown as { baseTexture: { destroyed: boolean } }).baseTexture.destroyed).toBe(false)
    })

    // Replacement has to be atomic: the ids must never go unresolvable in the
    // middle of a swap, and a new atlas that fails to load must not take the
    // working one with it.
    test('keeps the previous atlas published until the new one is ready', async () => {
        stubAssetsUnload()
        const atlas = openAtlas()
        await atlas.load(atlasImage(), atlasData('spark'))

        let publishedDuringLoad: ITextureRef | undefined
        vi.spyOn(Assets, 'load').mockImplementation(async () => {
            publishedDuringLoad = textureFromSource('spark')
            return atlasImage()
        })
        await atlas.load(IMAGE_URL, atlasData('ember'))

        expect(publishedDuringLoad).not.toBe(Texture.EMPTY)
        expect(textureFromSource('ember')).toBe(atlas.spritesheet?.textures.ember)
    })

    // A host can let the user pick twice in quick succession; the loser must not
    // publish over the winner, nor leave its own sheet behind.
    test('a superseded load neither publishes nor leaks', async () => {
        stubAssetsUnload()
        const atlas = openAtlas()

        let releaseFirst: (() => void) | undefined
        vi.spyOn(Assets, 'load')
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        releaseFirst = () => resolve(atlasImage())
                    }),
            )
            .mockImplementation(async () => atlasImage())

        const slow = atlas.load('data:image/png;base64,SLOW', atlasData('spark'))
        await atlas.load('data:image/png;base64,FAST', atlasData('ember'))

        const winner = atlas.spritesheet
        releaseFirst?.()
        await slow

        expect(atlas.spritesheet).toBe(winner)
        expect(atlas.frameIds).toEqual(['ember'])
        expect(Assets.cache.get(PARTICLE_ATLAS_CACHE_KEY)).toBe(winner)
        expect(textureFromSource('spark')).toBe(Texture.EMPTY)
    })

    // The same URL is what a host reloading after an edit to the `.json` sends,
    // and Pixi hands both calls the same texture. Releasing it on the loser's
    // way out would destroy the base image the winner publishes its frames
    // from — every id resolving to nothing, with the atlas apparently loaded.
    test('two loads of the same URL do not release it from under each other', async () => {
        const unload = stubAssetsUnload()
        const atlas = openAtlas()

        let releaseFirst: (() => void) | undefined
        vi.spyOn(Assets, 'load')
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        releaseFirst = () => resolve(atlasImage())
                    }),
            )
            .mockImplementation(async () => atlasImage())

        const slow = atlas.load(IMAGE_URL, atlasData('spark'))
        await atlas.load(IMAGE_URL, atlasData('ember'))

        const winner = atlas.spritesheet
        releaseFirst?.()
        await slow

        expect(unload).not.toHaveBeenCalled()
        expect(atlas.spritesheet).toBe(winner)
        expect(atlas.frameIds).toEqual(['ember'])
        // The point of not unloading it: the winner's frames still resolve.
        expect(textureFromSource('ember')).not.toBe(Texture.EMPTY)

        // And the count is a count, not a leak: the one hold that is left goes
        // when the atlas does.
        await atlas.destroy()
        expect(unload).toHaveBeenCalledTimes(1)
        expect(unload).toHaveBeenCalledWith(IMAGE_URL)
    })

    test('destroy is safe before any load and when repeated', async () => {
        stubAssetsLoad()
        const unload = stubAssetsUnload()
        const atlas = openAtlas()

        await atlas.destroy()
        await atlas.load(IMAGE_URL, atlasData('spark'))
        await atlas.destroy()
        await atlas.destroy()

        expect(unload).toHaveBeenCalledTimes(1)
    })
})

describe('PixiV7ParticleAtlas next to what the host keeps in Assets.cache', () => {
    // Frames are published as global, unprefixed keys. Overwriting the host's
    // `spark` — and then deleting it with the atlas — is silent corruption, so a
    // clash has to stop the load before anything is published.
    test('a frame id the host already uses makes load throw and leaves the host entry alone', async () => {
        const atlas = openAtlas()
        const hostSpark = atlasImage()
        Assets.cache.set('spark', hostSpark)

        await expect(atlas.load(atlasImage(), atlasData('smoke', 'spark'))).rejects.toThrow(
            'Cannot publish the atlas frame "spark": Assets.cache already has an entry with that id that no atlas published. Rename the frame or the entry.',
        )

        expect(Assets.cache.get('spark')).toBe(hostSpark)
        expect(Assets.cache.has('smoke')).toBe(false)
        expect(Assets.cache.has(PARTICLE_ATLAS_CACHE_KEY)).toBe(false)
        expect(textureFromSource('smoke')).toBe(Texture.EMPTY)
        expect(atlas.spritesheet).toBeUndefined()
        expect(atlas.frameIds).toEqual([])
    })

    test('a clash lets go of the image it had just acquired', async () => {
        stubCachingAssetsLoad()
        const unload = stubAssetsUnload()
        const atlas = openAtlas()
        Assets.cache.set('spark', atlasImage())

        await expect(atlas.load(IMAGE_URL, atlasData('spark'))).rejects.toThrow('"spark"')

        expect(unload).toHaveBeenCalledWith(IMAGE_URL)
    })

    test('a clash while replacing keeps the atlas that was already published', async () => {
        const atlas = openAtlas()
        await atlas.load(atlasImage(), atlasData('smoke'))
        const first = atlas.spritesheet
        const hostSpark = atlasImage()
        Assets.cache.set('spark', hostSpark)

        await expect(atlas.load(atlasImage(), atlasData('spark'))).rejects.toThrow('"spark"')

        expect(atlas.spritesheet).toBe(first)
        expect(Assets.cache.get(PARTICLE_ATLAS_CACHE_KEY)).toBe(first)
        expect(textureFromSource('smoke')).toBe(first?.textures.smoke)
        expect(Assets.cache.get('spark')).toBe(hostSpark)
    })

    // Scenes move a frame from one sheet to another, and their atlases reload in
    // parallel, so one atlas taking an id from another is the ordinary case.
    test('a second atlas takes over a frame id the first one published', async () => {
        const first = openAtlas()
        const second = openAtlas('game:effects-atlas')
        await first.load(atlasImage(), atlasData('spark', 'smoke'))

        await second.load(atlasImage(), atlasData('spark'))

        expect(textureFromSource('spark')).toBe(second.spritesheet?.textures.spark)
        expect(textureFromSource('smoke')).toBe(first.spritesheet?.textures.smoke)
    })

    test('the atlas that lost an id does not delete it when it is replaced or destroyed', async () => {
        const first = openAtlas()
        const second = openAtlas('game:effects-atlas')
        await first.load(atlasImage(), atlasData('spark', 'smoke'))
        await second.load(atlasImage(), atlasData('spark'))

        await first.load(atlasImage(), atlasData('smoke'))
        expect(textureFromSource('spark')).toBe(second.spritesheet?.textures.spark)

        await first.destroy()
        expect(textureFromSource('spark')).toBe(second.spritesheet?.textures.spark)
        expect(Assets.cache.has('smoke')).toBe(false)

        await second.destroy()
        expect(Assets.cache.has('spark')).toBe(false)
    })

    test('an entry the host owns still stops a second atlas', async () => {
        const first = openAtlas()
        const second = openAtlas('game:effects-atlas')
        const hostSmoke = atlasImage()
        await first.load(atlasImage(), atlasData('spark'))
        Assets.cache.set('smoke', hostSmoke)

        await expect(second.load(atlasImage(), atlasData('spark', 'smoke'))).rejects.toThrow('"smoke"')

        expect(Assets.cache.get('smoke')).toBe(hostSmoke)
        expect(textureFromSource('spark')).toBe(first.spritesheet?.textures.spark)
    })

    test('destroy leaves the host`s own entries in the cache', async () => {
        const atlas = openAtlas()
        const hostEntry = atlasImage()
        Assets.cache.set('host-only', hostEntry)
        await atlas.load(atlasImage(), atlasData('spark'))

        await atlas.destroy()

        expect(Assets.cache.get('host-only')).toBe(hostEntry)
        expect(Assets.cache.has('spark')).toBe(false)
    })

    test('reloading the same sheet, and loading another one, replace the published frames', async () => {
        const atlas = openAtlas()
        await atlas.load(atlasImage(), atlasData('spark', 'smoke'))

        await atlas.load(atlasImage(), atlasData('spark', 'smoke'))
        expect(atlas.frameIds).toEqual(['spark', 'smoke'])
        expect(textureFromSource('spark')).toBe(atlas.spritesheet?.textures.spark)

        await atlas.load(atlasImage(), atlasData('ember'))
        expect(atlas.frameIds).toEqual(['ember'])
        expect(textureFromSource('spark')).toBe(Texture.EMPTY)
        expect(textureFromSource('ember')).toBe(atlas.spritesheet?.textures.ember)
    })

    test('reloading the same URL keeps working and unloads it once, at destroy', async () => {
        stubCachingAssetsLoad()
        const unload = stubAssetsUnload()
        const atlas = openAtlas()

        await atlas.load(IMAGE_URL, atlasData('spark'))
        await atlas.load(IMAGE_URL, atlasData('spark', 'smoke'))
        expect(atlas.frameIds).toEqual(['spark', 'smoke'])
        expect(unload).not.toHaveBeenCalled()

        await atlas.destroy()
        expect(unload).toHaveBeenCalledTimes(1)
        expect(unload).toHaveBeenCalledWith(IMAGE_URL)
    })
})

describe('PixiV7ParticleAtlas next to images the host loaded', () => {
    // `Assets.unload` does not count references: unloading an image the game
    // loaded on its own would pull it from under the game.
    test('an image the host loaded first is not unloaded on destroy', async () => {
        stubCachingAssetsLoad()
        const unload = stubAssetsUnload()
        await Assets.load(IMAGE_URL)
        const atlas = openAtlas()

        await atlas.load(IMAGE_URL, atlasData('spark'))
        await atlas.destroy()

        expect(unload).not.toHaveBeenCalled()
        expect(Assets.cache.has(IMAGE_URL)).toBe(true)
    })

    test('an image the host loaded first is not unloaded when the atlas is replaced', async () => {
        stubCachingAssetsLoad()
        const unload = stubAssetsUnload()
        await Assets.load(IMAGE_URL)
        const atlas = openAtlas()

        await atlas.load(IMAGE_URL, atlasData('spark'))
        await atlas.load(OTHER_URL, atlasData('ember'))

        expect(unload).not.toHaveBeenCalled()
        await atlas.destroy()
        expect(unload).toHaveBeenCalledTimes(1)
        expect(unload).toHaveBeenCalledWith(OTHER_URL)
    })

    test('an image the atlas loaded itself is unloaded on destroy', async () => {
        stubCachingAssetsLoad()
        const unload = stubAssetsUnload()
        const atlas = openAtlas()

        await atlas.load(IMAGE_URL, atlasData('spark'))
        expect(Assets.cache.has(IMAGE_URL)).toBe(true)
        await atlas.destroy()

        expect(unload).toHaveBeenCalledTimes(1)
        expect(unload).toHaveBeenCalledWith(IMAGE_URL)
    })

    // Two atlases on one image share it: the first to go must not unload what
    // the other still draws from, and the last to go must.
    test('two atlases on the same URL unload it only when the last one goes', async () => {
        stubCachingAssetsLoad()
        const unload = stubAssetsUnload()
        const first = openAtlas()
        const second = openAtlas('game:effects-atlas')

        await first.load(IMAGE_URL, atlasData('spark'))
        await second.load(IMAGE_URL, atlasData('ember'))

        await first.destroy()
        expect(unload).not.toHaveBeenCalled()
        await second.destroy()
        expect(unload).toHaveBeenCalledTimes(1)
        expect(unload).toHaveBeenCalledWith(IMAGE_URL)
    })
})

describe('PixiV7ParticleAtlas with data it cannot read, and with an image being unloaded', () => {
    const frame = { frame: { x: 0, y: 0, w: 2, h: 2 } }

    // The holds on a URL are shared by every atlas, so one leaked here would keep
    // that image loaded for the rest of the app.
    test.each([
        ['meta', { frames: { spark: frame } }],
        ['frames', { meta: { scale: 1 } }],
    ])('data without %s is refused and its image is let go', async (_missing, data) => {
        stubCachingAssetsLoad()
        const unload = stubRemovingAssetsUnload()
        const atlas = openAtlas()

        await expect(atlas.load(IMAGE_URL, data as never)).rejects.toThrow('"frames" and "meta"')

        expect(unload).toHaveBeenCalledTimes(1)
        expect(unload).toHaveBeenCalledWith(IMAGE_URL)
        expect(atlas.spritesheet).toBeUndefined()
        expect(Assets.cache.has(PARTICLE_ATLAS_CACHE_KEY)).toBe(false)

        // Nothing is still holding the URL: the next atlas on it is the one that unloads it.
        const next = openAtlas('game:effects-atlas')
        await next.load(IMAGE_URL, atlasData('spark'))
        await next.destroy()
        expect(unload).toHaveBeenCalledTimes(2)
    })

    // `Assets.unload` settles later than it starts, and the entry is still cached
    // meanwhile. A load of that URL arriving then must not take it for the host's,
    // nor use a texture that is about to be destroyed.
    test('loading a URL while it is being unloaded waits for the unload and owns the fresh image', async () => {
        stubCachingAssetsLoad()
        let finishUnload: () => void = () => undefined
        const unload = stubRemovingAssetsUnload(new Promise<void>((resolve) => (finishUnload = resolve)))
        const atlas = openAtlas()
        await atlas.load(IMAGE_URL, atlasData('spark'))

        const replacing = atlas.load(OTHER_URL, atlasData('ember'))
        await vi.waitFor(() => expect(unload).toHaveBeenCalledWith(IMAGE_URL))
        const reloading = atlas.load(IMAGE_URL, atlasData('smoke'))

        finishUnload()
        await Promise.all([replacing, reloading])

        expect(Assets.cache.has(IMAGE_URL)).toBe(true)
        expect(atlas.frameIds).toEqual(['smoke'])
        expect(textureFromSource('smoke')).toBe(atlas.spritesheet?.textures.smoke)

        // It is the atlas's own, so destroying it unloads it again.
        await atlas.destroy()
        expect(unload).toHaveBeenCalledTimes(3)
        expect(unload).toHaveBeenLastCalledWith(IMAGE_URL)
    })
})

describe('PixiV7ParticleAtlas while its image is still loading, and with a cache key already taken', () => {
    // The hold on a URL has to exist from the moment a load starts: an atlas
    // destroyed while another one is still fetching the same image must not be
    // the last holder, or it unloads the texture the newcomer is about to use.
    test('destroying the atlas that holds a URL does not unload it from a load still in flight', async () => {
        stubCachingAssetsLoad()
        const unload = stubRemovingAssetsUnload()
        const first = openAtlas()
        const second = openAtlas('game:effects-atlas')
        await first.load(IMAGE_URL, atlasData('spark'))

        let open: () => void = () => undefined
        const gate = new Promise<void>((resolve) => (open = resolve))
        vi.spyOn(Assets, 'load').mockImplementation(async () => {
            await gate
            return Assets.cache.get(IMAGE_URL)
        })
        const loading = second.load(IMAGE_URL, atlasData('ember'))
        await first.destroy()
        open()
        await loading

        expect(unload).not.toHaveBeenCalled()
        expect(Assets.cache.has(IMAGE_URL)).toBe(true)
        expect(second.frameIds).toEqual(['ember'])

        await second.destroy()
        expect(unload).toHaveBeenCalledTimes(1)
        expect(unload).toHaveBeenCalledWith(IMAGE_URL)
    })

    test('a load whose image fails to load gives its hold back', async () => {
        const unload = stubRemovingAssetsUnload()
        vi.spyOn(Assets, 'load').mockRejectedValueOnce(new Error('network'))
        const atlas = openAtlas()

        await expect(atlas.load(IMAGE_URL, atlasData('spark'))).rejects.toThrow('network')
        expect(unload).not.toHaveBeenCalled()

        // Nothing is left holding the URL: the next atlas on it unloads it.
        stubCachingAssetsLoad()
        const next = openAtlas('game:effects-atlas')
        await next.load(IMAGE_URL, atlasData('spark'))
        await next.destroy()
        expect(unload).toHaveBeenCalledTimes(1)
    })

    // Two atlases on one key would unpublish each other's frames without either
    // knowing, so the second one is refused instead.
    test('an atlas cannot take a cache key another atlas published', async () => {
        const first = openAtlas()
        const second = openAtlas()
        await first.load(atlasImage(), atlasData('spark'))
        const sheet = first.spritesheet

        await expect(second.load(atlasImage(), atlasData('ember'))).rejects.toThrow(
            `Cannot publish the atlas under the cache key "${PARTICLE_ATLAS_CACHE_KEY}": Assets.cache already has an entry with that key that is not this atlas's. Give each atlas its own cacheKey.`,
        )

        expect(second.spritesheet).toBeUndefined()
        expect(Assets.cache.get(PARTICLE_ATLAS_CACHE_KEY)).toBe(sheet)
        expect(textureFromSource('spark')).toBe(sheet?.textures.spark)
        expect(Assets.cache.has('ember')).toBe(false)

        await second.destroy()
        expect(Assets.cache.get(PARTICLE_ATLAS_CACHE_KEY)).toBe(sheet)
        await first.destroy()
        expect(Assets.cache.has(PARTICLE_ATLAS_CACHE_KEY)).toBe(false)
        expect(Assets.cache.has('spark')).toBe(false)
    })

    test('a cache key the host uses is refused and left alone', async () => {
        const hostEntry = atlasImage()
        Assets.cache.set('game:effects-atlas', hostEntry)
        const atlas = openAtlas('game:effects-atlas')

        await expect(atlas.load(atlasImage(), atlasData('spark'))).rejects.toThrow('"game:effects-atlas"')

        expect(Assets.cache.get('game:effects-atlas')).toBe(hostEntry)
        expect(Assets.cache.has('spark')).toBe(false)
    })

    test('an atlas can be destroyed and its key used again', async () => {
        const first = openAtlas()
        await first.load(atlasImage(), atlasData('spark'))
        await first.destroy()

        const second = openAtlas()
        await second.load(atlasImage(), atlasData('spark'))

        expect(textureFromSource('spark')).toBe(second.spritesheet?.textures.spark)
    })
})
