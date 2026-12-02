import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Assets, Spritesheet, Texture, TextureSource } from 'pixi.js'
import { PARTICLE_ATLAS_CACHE_KEY, PixiV8ParticleAtlas } from './PixiV8ParticleAtlas'
import { textureFromSource } from './textureLoader'

/**
 * The atlas when things go wrong halfway, when two loads overlap, and when a frame id moves
 * from one atlas to another. As in the main suite, the `Spritesheet` and `Assets.cache` are
 * real; only the network is faked.
 */

const aTexture = () => new Texture({ source: new TextureSource({ width: 4, height: 4 }) })

/** What a faked `Assets.load` resolves to: the typings of `load` only admit records. */
const loaded = () => aTexture() as never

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
const TEST_URLS = [URL_A, URL_B, URL_SLOW, URL_FAST]
const FRAME_IDS = ['a', 'b', 'spark', 'half-good', 'half-bad', 'taken', 'race', 'probe-frame']
const KEYS = ['failures:one', 'failures:two', 'probe']

/** More frames than Pixi parses in one batch (`Spritesheet.BATCH_SIZE`, 1000). */
const LARGE_IDS = Array.from({ length: 1001 }, (_, index) => `large-${index}`)

/** The large sheet; `bad` names one more frame that cannot be read, after the first batch. */
const largeData = (bad?: string) =>
    ({
        frames: {
            ...Object.fromEntries(LARGE_IDS.map((id) => [id, { frame: { x: 0, y: 0, w: 2, h: 2 } }])),
            ...(bad === undefined ? {} : { [bad]: null }),
        },
        meta: { scale: 1 },
    }) as never

const opened: PixiV8ParticleAtlas[] = []

const openAtlas = (cacheKey: string = PARTICLE_ATLAS_CACHE_KEY) => {
    const atlas = new PixiV8ParticleAtlas(cacheKey)
    opened.push(atlas)
    return atlas
}

/** `Assets.load` without the network, caching the texture under its URL as Pixi does. */
const stubCachingAssetsLoad = () =>
    vi.spyOn(Assets, 'load').mockImplementation(async (url: unknown) => {
        const key = url as string
        if (!Assets.cache.has(key)) Assets.cache.set(key, aTexture())
        return Assets.cache.get(key)
    })

/** `Assets.unload` as Pixi does it: the entry is gone from the cache when it settles. */
const stubRemovingAssetsUnload = () =>
    vi.spyOn(Assets, 'unload').mockImplementation(async (url: unknown) => {
        if (Assets.cache.has(url as string)) Assets.cache.remove(url as string)
    })

const rejectUnload = () => vi.spyOn(Assets, 'unload').mockRejectedValue(new Error('unload failed'))

/** Every warning, Pixi's own included (they go through `console.warn`). */
const watchWarnings = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined)

/** Whether `promise` has settled once pending timers had the chance to run, and how. */
const settleWithinTimers = (promise: Promise<unknown>) =>
    Promise.race([
        promise.then(
            () => 'resolved',
            (error: unknown) => error,
        ),
        new Promise((resolve) => setTimeout(() => resolve('pending'), 50)),
    ])

beforeEach(() => {
    watchWarnings()
})

afterEach(async () => {
    // Destroying may reject when a test made `Assets.unload` reject: the state is what matters here.
    stubRemovingAssetsUnload()
    for (const atlas of opened.splice(0)) await atlas.destroy().catch(() => undefined)
    vi.restoreAllMocks()
    for (const key of [...TEST_URLS, ...FRAME_IDS, ...LARGE_IDS, ...KEYS, PARTICLE_ATLAS_CACHE_KEY]) {
        if (Assets.cache.has(key)) Assets.cache.remove(key)
    }

    // No test may leave a hold on a URL behind: a fresh atlas must still be the one that unloads it.
    const unload = stubRemovingAssetsUnload()
    stubCachingAssetsLoad()
    for (const url of TEST_URLS) {
        const probe = new PixiV8ParticleAtlas('probe')
        await probe.load(url, atlasData('probe-frame'))
        await probe.destroy()
        expect(unload).toHaveBeenCalledWith(url)
    }
    vi.restoreAllMocks()
})

describe('PixiV8ParticleAtlas when Assets.unload rejects', () => {
    test('replacing an atlas: the new atlas is published and usable, and the failed release is reported', async () => {
        stubCachingAssetsLoad()
        const atlas = openAtlas()
        await atlas.load(URL_A, atlasData('a'))
        const unload = rejectUnload()
        const warn = vi.mocked(console.warn)
        warn.mockClear()

        const sheet = await atlas.load(URL_B, atlasData('b'))

        expect(sheet).toBe(atlas.spritesheet)
        expect(unload).toHaveBeenCalledWith(URL_A)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0]?.[0])).toMatch(/^Perseon - .*unload failed/)
        expect(atlas.frameIds).toEqual(['b'])
        expect(textureFromSource('b')).toBe(atlas.spritesheet?.textures.b)
        expect(textureFromSource('a')).toBe(Texture.EMPTY)
        expect(Assets.cache.get(PARTICLE_ATLAS_CACHE_KEY)).toBe(atlas.spritesheet)
    })

    test('destroy rejects but has already unpublished everything, and the atlas can be used again', async () => {
        stubCachingAssetsLoad()
        const atlas = openAtlas()
        await atlas.load(URL_A, atlasData('a'))
        rejectUnload()

        await expect(atlas.destroy()).rejects.toThrow('unload failed')

        expect(atlas.spritesheet).toBeUndefined()
        expect(Assets.cache.has(PARTICLE_ATLAS_CACHE_KEY)).toBe(false)
        expect(Assets.cache.has('a')).toBe(false)

        vi.restoreAllMocks()
        stubCachingAssetsLoad()
        stubRemovingAssetsUnload()
        await atlas.load(URL_A, atlasData('a'))
        expect(textureFromSource('a')).toBe(atlas.spritesheet?.textures.a)
    })

    // The caller has to learn why its data was refused, not that a cleanup that follows failed.
    test('a load that fails on its data reports the data error, not the unload one, and publishes nothing', async () => {
        stubCachingAssetsLoad()
        const unload = rejectUnload()
        const atlas = openAtlas()

        await expect(atlas.load(URL_A, { frames: {} } as never)).rejects.toThrow('"frames" and "meta"')

        expect(unload).toHaveBeenCalledWith(URL_A)
        expect(atlas.spritesheet).toBeUndefined()
        expect(Assets.cache.has(PARTICLE_ATLAS_CACHE_KEY)).toBe(false)
    })

    test('a superseded load whose image fails to unload still settles without an error', async () => {
        let releaseSlow: () => void = () => undefined
        vi.spyOn(Assets, 'load')
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        releaseSlow = () => resolve(loaded())
                    }),
            )
            .mockImplementation(async () => loaded())
        const atlas = openAtlas()

        const slow = atlas.load(URL_SLOW, atlasData('spark'))
        await atlas.load(URL_FAST, atlasData('spark'))
        rejectUnload()
        releaseSlow()

        await expect(slow).resolves.toBeDefined()
        expect(textureFromSource('spark')).toBe(atlas.spritesheet?.textures.spark)
    })
})

describe('PixiV8ParticleAtlas when Spritesheet.parse fails after making some frames', () => {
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
        expect(Assets.cache.has('half-good')).toBe(false)
        expect(unload).toHaveBeenCalledTimes(1)
        expect(unload).toHaveBeenCalledWith(URL_B)
    })

    // Each frame made before the failure is a texture on the image's source; left alive, it stays
    // attached to an image the caller keeps. The image itself is the caller's and stays.
    test('the frames made before the failure are destroyed, and the image the caller supplied is not', async () => {
        const destroy = vi.spyOn(Spritesheet.prototype, 'destroy')
        const image = aTexture()
        const atlas = openAtlas()

        await expect(atlas.load(image, halfReadableData())).rejects.toThrow(TypeError)

        expect(destroy).toHaveBeenCalledTimes(1)
        expect(destroy).toHaveBeenCalledWith(false)
        expect(image.destroyed).toBe(false)
        expect(image.source.destroyed).toBe(false)
    })
})

describe('PixiV8ParticleAtlas when a frame id moves between atlases', () => {
    // Taking an id from another atlas is a supported flow (a scene that moves a frame between sheets).
    test('taking a frame id from another atlas does not warn in the console', async () => {
        const first = openAtlas(KEYS[0])
        const second = openAtlas(KEYS[1])
        await first.load(aTexture(), atlasData('taken'))
        const warn = vi.mocked(console.warn)
        warn.mockClear()

        await second.load(aTexture(), atlasData('taken'))

        expect(textureFromSource('taken')).toBe(second.spritesheet?.textures.taken)
        expect(warn).not.toHaveBeenCalled()
    })

    test('taking the id back, by reloading the atlas that lost it, does not warn either', async () => {
        const first = openAtlas(KEYS[0])
        const second = openAtlas(KEYS[1])
        await first.load(aTexture(), atlasData('taken'))
        await second.load(aTexture(), atlasData('taken'))
        const warn = vi.mocked(console.warn)
        warn.mockClear()

        await first.load(aTexture(), atlasData('taken', 'a'))

        expect(textureFromSource('taken')).toBe(first.spritesheet?.textures.taken)
        expect(warn).not.toHaveBeenCalled()

        // The atlas that lost it gives back nothing that is not its own.
        await second.destroy()
        expect(textureFromSource('taken')).toBe(first.spritesheet?.textures.taken)
        expect(warn).not.toHaveBeenCalled()
    })
})

describe('PixiV8ParticleAtlas with overlapping loads', () => {
    test('two atlases loaded in the same turn on one id: the last to publish wins, and both stay usable', async () => {
        const first = openAtlas(KEYS[0])
        const second = openAtlas(KEYS[1])

        await Promise.all([first.load(aTexture(), atlasData('race')), second.load(aTexture(), atlasData('race'))])

        expect(textureFromSource('race')).toBe(second.spritesheet?.textures.race)
        expect(first.frameIds).toEqual(['race'])

        await second.destroy()
        expect(Assets.cache.has('race')).toBe(false)
        expect(Assets.cache.get(KEYS[0])).toBe(first.spritesheet)
    })

    test('an atlas superseded in the same turn leaves the winning frame live and published', async () => {
        const atlas = openAtlas()

        const superseded = atlas.load(aTexture(), atlasData('race'))
        await atlas.load(aTexture(), atlasData('race'))
        await superseded

        const winner = atlas.spritesheet?.textures.race
        expect(textureFromSource('race')).toBe(winner)
        expect(winner?.destroyed).toBe(false)
    })

    test('a slow load overtaken by a faster one on the same id leaves the winning frame live and published', async () => {
        let releaseSlow: () => void = () => undefined
        vi.spyOn(Assets, 'load')
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        releaseSlow = () => resolve(loaded())
                    }),
            )
            .mockImplementation(async () => loaded())
        stubRemovingAssetsUnload()
        const atlas = openAtlas()

        const slow = atlas.load(URL_SLOW, atlasData('spark'))
        await atlas.load(URL_FAST, atlasData('spark'))
        const winner = atlas.spritesheet?.textures.spark
        releaseSlow()
        await slow

        expect(atlas.spritesheet?.textures.spark).toBe(winner)
        expect(textureFromSource('spark')).toBe(winner)
        expect(winner?.destroyed).toBe(false)
    })
})

describe('PixiV8ParticleAtlas with a sheet larger than one batch of Spritesheet.parse', () => {
    // Pixi parses such a sheet over several timer ticks.
    test('loads without waiting for a timer', async () => {
        const atlas = openAtlas()
        let timerRan = false
        setTimeout(() => (timerRan = true), 0)

        await atlas.load(aTexture(), largeData())

        expect(timerRan).toBe(false)
        expect(atlas.frameIds).toHaveLength(LARGE_IDS.length)
        const last = LARGE_IDS[LARGE_IDS.length - 1]
        expect(textureFromSource(last)).toBe(atlas.spritesheet?.textures[last])
    })

    // Parsed in batches, the invalid frame would throw from a timer and the load would never settle.
    test('an invalid frame after the first batch makes load reject and leaves nothing behind', async () => {
        const atlas = openAtlas()

        const outcome = await settleWithinTimers(atlas.load(aTexture(), largeData('half-bad')))

        expect(outcome).toBeInstanceOf(TypeError)
        for (const id of LARGE_IDS) expect(Assets.cache.has(id), id).toBe(false)
        expect(Assets.cache.has(PARTICLE_ATLAS_CACHE_KEY)).toBe(false)
        expect(atlas.spritesheet).toBeUndefined()
    })

    test('Spritesheet.BATCH_SIZE is what it was after a load, and after one that throws', async () => {
        const batchSize = Spritesheet.BATCH_SIZE
        const atlas = openAtlas()

        await atlas.load(aTexture(), largeData())
        expect(Spritesheet.BATCH_SIZE).toBe(batchSize)

        await expect(atlas.load(aTexture(), largeData('half-bad'))).rejects.toThrow(TypeError)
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
            await atlas.load(aTexture(), largeData())
            expect(atlas.frameIds).toHaveLength(LARGE_IDS.length)
            await expect(atlas.load(aTexture(), largeData('half-bad'))).rejects.toThrow(TypeError)
        } finally {
            if (descriptor !== undefined) Object.defineProperty(Spritesheet, 'BATCH_SIZE', descriptor)
        }
    })
})

describe('PixiV8ParticleAtlas and the sheet it parses', () => {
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
                await openAtlas().load(aTexture(), atlasData('a'))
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
            await openAtlas().load(aTexture(), atlasData('a'))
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

        await atlas.load(aTexture(), largeData())
        await expect(atlas.load(aTexture(), largeData('half-bad'))).rejects.toThrow(TypeError)

        expect(during).toEqual([true, true])
        expect(sheets.map(hasOwnNextBatch)).toEqual([false, false])
    })
})
