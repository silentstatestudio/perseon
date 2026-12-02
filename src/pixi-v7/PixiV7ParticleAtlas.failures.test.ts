import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import * as pixi from 'pixi.js'
import { Assets, Spritesheet, Texture } from 'pixi.js'
import { PARTICLE_ATLAS_CACHE_KEY, PixiV7ParticleAtlas } from './PixiV7ParticleAtlas'
import { textureFromSource } from './textureLoader'
import type { ITextureRef } from '../core/rendering'

/**
 * The atlas when things go wrong halfway, when two loads overlap, and next to the *other*
 * cache Pixi 7 has: the global texture cache `Texture.from` reads, which `Spritesheet.parse`
 * also writes to and `Spritesheet.destroy` also deletes from. The engine reads
 * `Assets.cache` only, so a scene keeps drawing whatever happens to the global one; a host
 * that calls `Texture.from(id)` does not.
 *
 * The one test marked `test.fails` states something the atlas cannot do on Pixi 7: it
 * passes while that is so, and turns red if it ever becomes possible.
 */

const v7 = pixi as unknown as {
    Texture: {
        fromBuffer(buffer: Uint8Array, width: number, height: number): ITextureRef
        addToCache(texture: unknown, id: string): void
    }
    utils: { TextureCache: Record<string, { destroyed?: boolean } | undefined> }
}

const globalTextureCache = () => v7.utils.TextureCache
const atlasImage = () => v7.Texture.fromBuffer(new Uint8Array(4 * 4 * 4), 4, 4) as never

const atlasData = (...frameIds: string[]) =>
    ({
        frames: Object.fromEntries(frameIds.map((id) => [id, { frame: { x: 0, y: 0, w: 2, h: 2 } }])),
        meta: { scale: 1 },
    }) as never

/** Data whose second frame cannot be read: the parse fails after the first one was made. */
const halfReadableData = () =>
    ({
        frames: { 'half-good': { frame: { x: 0, y: 0, w: 2, h: 2 } }, 'half-bad': null },
        meta: { scale: 1 },
    }) as never

const URL_A = 'data:image/png;base64,FAILA'
const URL_B = 'data:image/png;base64,FAILB'
const URL_SLOW = 'data:image/png;base64,FAILSLOW'
const URL_FAST = 'data:image/png;base64,FAILFAST'
const URL_SHARED = 'data:image/png;base64,FAILSHARED'
const TEST_URLS = [URL_A, URL_B, URL_SLOW, URL_FAST, URL_SHARED]
const FRAME_IDS = ['a', 'b', 'spark', 'ember', 'half-good', 'half-bad', 'host-frame', 'shared-frame', 'taken', 'race']
const KEYS = ['failures:one', 'failures:two']

/** More frames than Pixi parses in one batch (`Spritesheet.BATCH_SIZE`, 1000). */
const LARGE_IDS = Array.from({ length: 1001 }, (_, index) => `large-${index}`)

/** The large sheet, plus `extra` frames; `bad` names one that cannot be read, after the first batch. */
const largeData = (extra: string[] = [], bad?: string) =>
    ({
        frames: {
            ...Object.fromEntries([...LARGE_IDS, ...extra].map((id) => [id, { frame: { x: 0, y: 0, w: 2, h: 2 } }])),
            ...(bad === undefined ? {} : { [bad]: null }),
        },
        meta: { scale: 1 },
    }) as never

const opened: PixiV7ParticleAtlas[] = []

const openAtlas = (cacheKey: string = PARTICLE_ATLAS_CACHE_KEY) => {
    const atlas = new PixiV7ParticleAtlas(cacheKey)
    opened.push(atlas)
    return atlas
}

/** `Assets.load` without the network, caching the texture under its URL as Pixi does. */
const stubCachingAssetsLoad = () =>
    vi.spyOn(Assets, 'load').mockImplementation(async (url: unknown) => {
        const key = url as string
        if (!Assets.cache.has(key)) Assets.cache.set(key, atlasImage())
        return Assets.cache.get(key)
    })

/** `Assets.unload` as Pixi does it: the entry is gone from the cache when it settles. */
const stubRemovingAssetsUnload = () =>
    vi.spyOn(Assets, 'unload').mockImplementation(async (url: unknown) => {
        if (Assets.cache.has(url as string)) Assets.cache.remove(url as string)
    })

/** Pixi warns whenever an id is cached twice, which several of these cases do on purpose. */
const silenceWarnings = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined)

beforeEach(() => {
    silenceWarnings()
})

afterEach(async () => {
    // Destroying may reject when a test made `Assets.unload` reject: the state is what matters here.
    stubRemovingAssetsUnload()
    for (const atlas of opened.splice(0)) await atlas.destroy().catch(() => undefined)
    vi.restoreAllMocks()
    for (const key of [...TEST_URLS, ...FRAME_IDS, ...LARGE_IDS, ...KEYS, PARTICLE_ATLAS_CACHE_KEY]) {
        if (Assets.cache.has(key)) Assets.cache.remove(key)
        delete globalTextureCache()[key]
    }
})

describe('PixiV7ParticleAtlas when Assets.unload rejects', () => {
    const rejectUnload = () => vi.spyOn(Assets, 'unload').mockRejectedValue(new Error('unload failed'))

    test('replacing an atlas: the new atlas is published and usable, and the failed release is reported', async () => {
        stubCachingAssetsLoad()
        const atlas = openAtlas()
        await atlas.load(URL_A, atlasData('a'))
        const unload = rejectUnload()
        const warn = vi.mocked(console.warn)
        warn.mockClear()

        await atlas.load(URL_B, atlasData('b'))

        expect(unload).toHaveBeenCalledWith(URL_A)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0]?.[0])).toMatch(/^Perseon - .*unload failed/)
        expect(atlas.frameIds).toEqual(['b'])
        expect(textureFromSource('b')).toBe(atlas.spritesheet?.textures.b)
        expect(textureFromSource('a')).toBe(Texture.EMPTY)
        expect(Assets.cache.get(PARTICLE_ATLAS_CACHE_KEY)).toBe(atlas.spritesheet)
    })

    // The atlas the caller asked for is already live when the old image fails to unload.
    test('replacing an atlas: load resolves when only the release of the previous image failed', async () => {
        stubCachingAssetsLoad()
        const atlas = openAtlas()
        await atlas.load(URL_A, atlasData('a'))
        rejectUnload()

        const sheet = await atlas.load(URL_B, atlasData('b'))

        expect(sheet).toBe(atlas.spritesheet)
        expect(atlas.frameIds).toEqual(['b'])
    })

    test('destroy rejects but has already unpublished everything, and the atlas can be used again', async () => {
        stubCachingAssetsLoad()
        const atlas = openAtlas()
        await atlas.load(URL_A, atlasData('a'))
        rejectUnload()

        await expect(atlas.destroy()).rejects.toThrow('unload failed')

        expect(atlas.spritesheet).toBeUndefined()
        expect(atlas.frameIds).toEqual([])
        expect(Assets.cache.has(PARTICLE_ATLAS_CACHE_KEY)).toBe(false)
        expect(Assets.cache.has('a')).toBe(false)

        // The failed unload left nothing stuck: the same URL loads again, and a second destroy is a no-op.
        vi.restoreAllMocks()
        stubCachingAssetsLoad()
        const unload = stubRemovingAssetsUnload()
        await atlas.load(URL_A, atlasData('a'))
        expect(textureFromSource('a')).toBe(atlas.spritesheet?.textures.a)
        await atlas.destroy()
        await atlas.destroy()
        // The image the failed unload left in `Assets.cache` now looks like the host's, so it stays
        // loaded. That is a small, known leak on a rare failure path, and the safer side: an atlas
        // never unloads an image the host may have loaded meanwhile.
        expect(unload).not.toHaveBeenCalled()
        expect(Assets.cache.has(URL_A)).toBe(true)
    })

    test('a load that fails on its data and then fails to unload still publishes nothing', async () => {
        stubCachingAssetsLoad()
        const unload = rejectUnload()
        const atlas = openAtlas()

        await expect(atlas.load(URL_A, { frames: {} } as never)).rejects.toThrow()

        expect(unload).toHaveBeenCalledWith(URL_A)
        expect(atlas.spritesheet).toBeUndefined()
        expect(Assets.cache.has(PARTICLE_ATLAS_CACHE_KEY)).toBe(false)
    })

    // The caller has to learn why its data was refused, not that a cleanup that follows failed.
    test('a load that fails on its data reports the data error, not the unload one', async () => {
        stubCachingAssetsLoad()
        rejectUnload()
        const atlas = openAtlas()

        await expect(atlas.load(URL_A, { frames: {} } as never)).rejects.toThrow('"frames" and "meta"')
    })
})

describe('PixiV7ParticleAtlas when Spritesheet.parse fails after making some frames', () => {
    test('load rejects, the previous atlas stays published and the image of the failed load is released', async () => {
        stubCachingAssetsLoad()
        const unload = stubRemovingAssetsUnload()
        const atlas = openAtlas()
        await atlas.load(URL_A, atlasData('a'))
        const previous = atlas.spritesheet

        await expect(atlas.load(URL_B, halfReadableData())).rejects.toThrow(TypeError)

        expect(atlas.spritesheet).toBe(previous)
        expect(Assets.cache.get(PARTICLE_ATLAS_CACHE_KEY)).toBe(previous)
        expect(textureFromSource('a')).toBe(previous?.textures.a)
        // Nothing of the failed load reached the cache the engine reads.
        expect(Assets.cache.has('half-good')).toBe(false)
        expect(Assets.cache.has('half-bad')).toBe(false)
        expect(unload).toHaveBeenCalledTimes(1)
        expect(unload).toHaveBeenCalledWith(URL_B)
        expect(Assets.cache.has(URL_A)).toBe(true)
    })

    test('a first load that fails leaves the atlas empty and its key free', async () => {
        stubCachingAssetsLoad()
        stubRemovingAssetsUnload()
        const atlas = openAtlas()

        await expect(atlas.load(URL_A, halfReadableData())).rejects.toThrow(TypeError)

        expect(atlas.spritesheet).toBeUndefined()
        expect(atlas.frameIds).toEqual([])
        expect(Assets.cache.has(PARTICLE_ATLAS_CACHE_KEY)).toBe(false)
        expect(textureFromSource('half-good')).toBe(Texture.EMPTY)

        await atlas.load(URL_A, atlasData('a'))
        expect(textureFromSource('a')).toBe(atlas.spritesheet?.textures.a)
    })

    // `Spritesheet.parse` registers each frame in the global texture cache as it makes it, so the
    // frame made before the failure must not stay there, owned by nobody.
    test('the global texture cache keeps nothing from the load that failed', async () => {
        stubCachingAssetsLoad()
        stubRemovingAssetsUnload()
        const atlas = openAtlas()

        await expect(atlas.load(URL_A, halfReadableData())).rejects.toThrow(TypeError)

        expect(globalTextureCache()['half-good']).toBeUndefined()
    })
})

describe('PixiV7ParticleAtlas and the global texture cache Texture.from reads', () => {
    /** A slow load of `spark` that a faster one of the same id overtakes. */
    const supersededLoad = async () => {
        const atlas = openAtlas()
        let releaseSlow: () => void = () => undefined
        vi.spyOn(Assets, 'load')
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        releaseSlow = () => resolve(atlasImage())
                    }),
            )
            .mockImplementation(async () => atlasImage())
        stubRemovingAssetsUnload()

        const slow = atlas.load(URL_SLOW, atlasData('spark'))
        await atlas.load(URL_FAST, atlasData('spark'))
        const winner = atlas.spritesheet?.textures.spark
        releaseSlow()
        await slow
        return { atlas, winner }
    }

    test('a superseded load on the same frame id leaves the winning frame alive and published for the engine', async () => {
        const { atlas, winner } = await supersededLoad()

        expect(winner).toBeDefined()
        expect(atlas.spritesheet?.textures.spark).toBe(winner)
        expect(textureFromSource('spark')).toBe(winner)
        expect((winner as unknown as { destroyed: boolean }).destroyed).toBe(false)
    })

    // The superseded sheet must neither parse over the winner's entry in the global cache nor
    // delete it when it is destroyed.
    test('a superseded load on the same frame id leaves the winning frame in the global texture cache', async () => {
        const { winner } = await supersededLoad()

        expect(globalTextureCache().spark).toBe(winner)
    })

    test('a frame id the host cached only in the global texture cache does not stop the load, and the engine resolves the atlas frame', async () => {
        const host = atlasImage()
        v7.Texture.addToCache(host, 'host-frame')
        const atlas = openAtlas()

        await atlas.load(atlasImage(), atlasData('host-frame'))

        expect(textureFromSource('host-frame')).toBe(atlas.spritesheet?.textures['host-frame'])
    })

    // Unlike an entry in `Assets.cache`, which makes `load` throw, this one lets the load go on:
    // the engine resolves the atlas frame, and `Texture.from` keeps the host's texture.
    test('a frame id the host cached in the global texture cache is left alone by load and destroy', async () => {
        const host = atlasImage()
        v7.Texture.addToCache(host, 'host-frame')
        const atlas = openAtlas()

        await atlas.load(atlasImage(), atlasData('host-frame')).catch(() => undefined)
        expect(globalTextureCache()['host-frame']).toBe(host)

        await atlas.destroy()
        expect(globalTextureCache()['host-frame']).toBe(host)
    })

    // Taking an id from another atlas is a supported flow (a scene that moves a frame between sheets).
    test('taking a frame id from another atlas does not warn in the console', async () => {
        const warn = vi.mocked(console.warn)
        warn.mockClear()
        const first = openAtlas()
        const second = openAtlas(KEYS[1])
        await first.load(atlasImage(), atlasData('taken'))

        await second.load(atlasImage(), atlasData('taken'))

        expect(textureFromSource('taken')).toBe(second.spritesheet?.textures.taken)
        expect(warn).not.toHaveBeenCalled()
    })
})

describe('PixiV7ParticleAtlas with two loads started in the same turn', () => {
    // Each parse sets aside what the global cache holds for its ids. The second parse must not
    // take the first one's provisional frame for the host's entry.
    test('two atlases on an id the host holds only in the global texture cache leave the host entry there', async () => {
        const host = atlasImage()
        v7.Texture.addToCache(host, 'race')
        const first = openAtlas(KEYS[0])
        const second = openAtlas(KEYS[1])

        await Promise.all([first.load(atlasImage(), atlasData('race')), second.load(atlasImage(), atlasData('race'))])

        expect(globalTextureCache().race).toBe(host)
        expect(textureFromSource('race')).toBe(second.spritesheet?.textures.race)
    })

    test('an atlas superseded in the same turn leaves the live winning frame in the global texture cache', async () => {
        const atlas = openAtlas()

        const superseded = atlas.load(atlasImage(), atlasData('race'))
        await atlas.load(atlasImage(), atlasData('race'))
        await superseded

        expect(globalTextureCache().race).toBe(atlas.spritesheet?.textures.race)
        expect(globalTextureCache().race?.destroyed).toBe(false)
    })
})

describe('PixiV7ParticleAtlas and an image the host is loading at the same time', () => {
    // While the host's own `Assets.load` of the URL is still in flight, `Assets.cache` does not have
    // it yet, so the atlas cannot tell the image will be the host's and takes it as its own.
    test.fails('an image the host also requested is not unloaded when the atlas is destroyed', async () => {
        let open: () => void = () => undefined
        const gate = new Promise<void>((resolve) => (open = resolve))
        vi.spyOn(Assets, 'load').mockImplementation(async (url: unknown) => {
            await gate
            const key = url as string
            if (!Assets.cache.has(key)) Assets.cache.set(key, atlasImage())
            return Assets.cache.get(key)
        })
        const unload = stubRemovingAssetsUnload()
        const atlas = openAtlas()

        const hostLoad = Assets.load(URL_SHARED)
        const atlasLoad = atlas.load(URL_SHARED, atlasData('shared-frame'))
        open()
        await Promise.all([hostLoad, atlasLoad])
        await atlas.destroy()

        expect(unload).not.toHaveBeenCalled()
        expect(Assets.cache.has(URL_SHARED)).toBe(true)
    })
})

describe('PixiV7ParticleAtlas with a sheet larger than one batch of Spritesheet.parse', () => {
    // Pixi parses such a sheet over several timer ticks; the atlas makes it parse in one go, so no
    // code ever sees the global texture cache halfway through it.
    test('loads in the same turn, without waiting for a timer', async () => {
        const atlas = openAtlas()
        let timerRan = false
        setTimeout(() => (timerRan = true), 0)

        await atlas.load(atlasImage(), largeData())

        expect(timerRan).toBe(false)
        expect(atlas.frameIds).toHaveLength(LARGE_IDS.length)
        const last = LARGE_IDS[LARGE_IDS.length - 1]
        expect(textureFromSource(last)).toBe(atlas.spritesheet?.textures[last])
    })

    // Parsed in batches, the invalid frame would throw from a timer and the load would never settle.
    test('an invalid frame after the first batch makes load reject, leaving nothing behind and the ids it set aside back', async () => {
        const hostFrame = atlasImage()
        v7.Texture.addToCache(hostFrame, 'host-frame')
        const atlas = openAtlas()

        await expect(atlas.load(atlasImage(), largeData(['host-frame'], 'half-bad'))).rejects.toThrow(TypeError)

        expect(globalTextureCache()['host-frame']).toBe(hostFrame)
        for (const id of LARGE_IDS) {
            expect(globalTextureCache()[id], id).toBeUndefined()
            expect(Assets.cache.has(id), id).toBe(false)
        }
        expect(Assets.cache.has(PARTICLE_ATLAS_CACHE_KEY)).toBe(false)
        expect(atlas.spritesheet).toBeUndefined()
    })

    test('Spritesheet.BATCH_SIZE is what it was after a load, and after one that throws', async () => {
        const batchSize = Spritesheet.BATCH_SIZE
        const atlas = openAtlas()

        await atlas.load(atlasImage(), largeData())
        expect(Spritesheet.BATCH_SIZE).toBe(batchSize)

        await expect(atlas.load(atlasImage(), largeData([], 'half-bad'))).rejects.toThrow(TypeError)
        expect(Spritesheet.BATCH_SIZE).toBe(batchSize)
    })

    // `BATCH_SIZE` is Pixi's, shared by every sheet the game parses: the atlas reads it and never writes it.
    test('Spritesheet.BATCH_SIZE is never written, not even for the length of a load', async () => {
        const descriptor = Object.getOwnPropertyDescriptor(Spritesheet, 'BATCH_SIZE')
        const batchSize = Spritesheet.BATCH_SIZE
        Object.defineProperty(Spritesheet, 'BATCH_SIZE', {
            configurable: true,
            get: () => batchSize,
            set: () => {
                throw new Error('Spritesheet.BATCH_SIZE was written')
            },
        })
        try {
            const atlas = openAtlas()
            await atlas.load(atlasImage(), largeData())
            expect(atlas.frameIds).toHaveLength(LARGE_IDS.length)
            await expect(atlas.load(atlasImage(), largeData([], 'half-bad'))).rejects.toThrow(TypeError)
        } finally {
            if (descriptor !== undefined) Object.defineProperty(Spritesheet, 'BATCH_SIZE', descriptor)
        }
    })
})

describe('PixiV7ParticleAtlas never takes the host`s entries out of the global texture cache', () => {
    // An entry that cannot be deleted or overwritten: if the atlas took it out, even for an instant
    // and to put it back, the load would throw. It stays for the rest of this file, under an id
    // no other test uses.
    test('an id the host holds in the global texture cache is never touched by a load, a failed load or a destroy', async () => {
        const host = atlasImage()
        Object.defineProperty(globalTextureCache(), 'host-pinned', {
            value: host,
            enumerable: true,
            writable: false,
            configurable: false,
        })
        const atlas = openAtlas()

        await atlas.load(atlasImage(), atlasData('host-pinned'))
        expect(textureFromSource('host-pinned')).toBe(atlas.spritesheet?.textures['host-pinned'])
        await expect(atlas.load(atlasImage(), largeData(['host-pinned'], 'half-bad'))).rejects.toThrow(TypeError)
        await atlas.destroy()

        expect(globalTextureCache()['host-pinned']).toBe(host)
    })

    // The prefix a sheet is parsed under is the atlas's own: none of its keys outlives the parse.
    test('no key of the parse prefix stays in the global texture cache after a load, or after one that fails', async () => {
        const parsingKeys = () => Object.keys(globalTextureCache()).filter((key) => key.startsWith('perseon:parsing:'))
        const atlas = openAtlas()

        await atlas.load(atlasImage(), atlasData('spark'))
        expect(parsingKeys()).toEqual([])
        await expect(atlas.load(atlasImage(), halfReadableData())).rejects.toThrow(TypeError)
        expect(parsingKeys()).toEqual([])
        await expect(atlas.load(atlasImage(), largeData([], 'half-bad'))).rejects.toThrow(TypeError)
        expect(parsingKeys()).toEqual([])
    })
})

describe('PixiV7ParticleAtlas and the sheet it parses', () => {
    const hasOwnNextBatch = (sheet: object) => Object.prototype.hasOwnProperty.call(sheet, '_nextBatch')

    /** For each sheet parsed, whether it had its own `_nextBatch` while `parse` ran. The parse itself is skipped. */
    const watchParseSkipped = () => {
        const ownNextBatch: boolean[] = []
        vi.spyOn(Spritesheet.prototype, 'parse').mockImplementation(function (this: object) {
            ownNextBatch.push(hasOwnNextBatch(this))
            return Promise.resolve({})
        })
        return ownNextBatch
    }

    test.each([0, -1, 1.5, Number.NaN])(
        'with a BATCH_SIZE of %s the sheet is parsed as Pixi parses it',
        async (value) => {
            const ownNextBatch = watchParseSkipped()
            const descriptor = Object.getOwnPropertyDescriptor(Spritesheet, 'BATCH_SIZE')
            Object.defineProperty(Spritesheet, 'BATCH_SIZE', { configurable: true, get: () => value })
            try {
                await openAtlas().load(atlasImage(), atlasData('a'))
            } finally {
                if (descriptor !== undefined) Object.defineProperty(Spritesheet, 'BATCH_SIZE', descriptor)
            }

            expect(ownNextBatch).toEqual([false])
        },
    )

    // A later Pixi could rename the private methods the sheet makes its frames with.
    test('a sheet without the batching methods it expects is parsed as Pixi parses it, without an error', async () => {
        const ownNextBatch = watchParseSkipped()
        const prototype = Spritesheet.prototype as unknown as Record<string, unknown>
        const descriptor = Object.getOwnPropertyDescriptor(prototype, '_processAnimations')
        Object.defineProperty(prototype, '_processAnimations', { configurable: true, value: undefined })
        try {
            await openAtlas().load(atlasImage(), atlasData('a'))
        } finally {
            if (descriptor !== undefined) Object.defineProperty(prototype, '_processAnimations', descriptor)
        }

        expect(ownNextBatch).toEqual([false])
    })

    // The sheet published is the one Pixi made: a later `parse` of it behaves as Pixi's.
    test('the sheet has its own _nextBatch only while it parses, whether the parse works or fails', async () => {
        const parse = Spritesheet.prototype.parse
        const sheets: object[] = []
        const during: boolean[] = []
        vi.spyOn(Spritesheet.prototype, 'parse').mockImplementation(function (this: Spritesheet) {
            sheets.push(this)
            during.push(hasOwnNextBatch(this))
            return parse.call(this)
        })
        const atlas = openAtlas()

        await atlas.load(atlasImage(), largeData())
        await expect(atlas.load(atlasImage(), largeData([], 'half-bad'))).rejects.toThrow(TypeError)

        expect(during).toEqual([true, true])
        expect(sheets.map(hasOwnNextBatch)).toEqual([false, false])
    })
})
