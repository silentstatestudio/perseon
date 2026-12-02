import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { Spritesheet, Texture } from 'pixi.js'
import { PixiV6ParticleAtlas } from './PixiV6ParticleAtlas'
import { textureFromSource } from './textureLoader'
import {
    anImage,
    atlasData,
    baseTextureCache,
    fetched,
    forgetId,
    halfReadableData,
    isLive,
    stubFailingFromUrl,
    stubFromUrl,
    loadInto as loadIntoCache,
    stubSlowFirstFromUrl,
    textureCache,
    v6,
} from './pixi6TestSupport'
import type { V6Texture } from './pixi6TestSupport'

/**
 * The atlas when things go wrong halfway and when two loads overlap, on real PixiJS 6.
 *
 * `Spritesheet.parse` publishes each frame in `utils.TextureCache` as it makes it, over what
 * the id held, and warns in the console when it does. So a parse that fails leaves frames
 * nobody owns, and a parse that replaces an id overwrites it. The atlas sets aside what its
 * ids hold, parses, and puts back what it set aside whenever the load does not publish.
 */

const URL_A = 'data:image/png;base64,FAILA'
const URL_B = 'data:image/png;base64,FAILB'
const URL_SLOW = 'data:image/png;base64,FAILSLOW'
const URL_FAST = 'data:image/png;base64,FAILFAST'
const URL_SHARED = 'data:image/png;base64,FAILSHARED'
const TEST_URLS = [URL_A, URL_B, URL_SLOW, URL_FAST, URL_SHARED]
const FRAME_IDS = ['a', 'b', 'spark', 'ember', 'half-good', 'half-bad', 'taken', 'race', 'kept']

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

const opened: PixiV6ParticleAtlas[] = []

const openAtlas = () => {
    const atlas = new PixiV6ParticleAtlas()
    opened.push(atlas)
    return atlas
}

beforeEach(() => {
    // Pixi warns whenever an id is cached twice. Tests that assert on it install their own spy.
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(async () => {
    for (const atlas of opened.splice(0)) await atlas.destroy().catch(() => undefined)
    vi.restoreAllMocks()
    for (const key of [...TEST_URLS, ...FRAME_IDS, ...LARGE_IDS]) forgetId(key)
    fetched.length = 0
})

describe('PixiV6ParticleAtlas when Spritesheet.parse fails after making some frames', () => {
    test('load rejects, the previous atlas stays published and the image of the failed load is released', async () => {
        stubFromUrl()
        const atlas = openAtlas()
        await atlas.load(URL_A, atlasData('a'))
        const previous = atlas.spritesheet

        await expect(atlas.load(URL_B, halfReadableData('half-good', 'half-bad'))).rejects.toThrow(TypeError)

        expect(atlas.spritesheet).toBe(previous)
        expect(textureFromSource('a')).toBe(previous?.textures.a)
        expect(isLive(previous?.textures.a)).toBe(true)
        // Nothing of the failed load stays in the cache the engine reads.
        expect(textureCache()['half-good']).toBeUndefined()
        expect(textureCache()['half-bad']).toBeUndefined()
        expect(textureFromSource('half-good')).toBe(Texture.EMPTY)
        // Its image is let go, and the one of the atlas that stays is not.
        expect(isLive(fetched[1])).toBe(false)
        expect(textureCache()[URL_B]).toBeUndefined()
        expect(isLive(fetched[0])).toBe(true)
        expect(textureCache()[URL_A]).toBe(fetched[0])
    })

    test('a first load that fails leaves the atlas empty and its ids free', async () => {
        stubFromUrl()
        const atlas = openAtlas()

        await expect(atlas.load(URL_A, halfReadableData('half-good', 'half-bad'))).rejects.toThrow(TypeError)

        expect(atlas.spritesheet).toBeUndefined()
        expect(atlas.frameIds).toEqual([])
        expect(textureFromSource('half-good')).toBe(Texture.EMPTY)

        await atlas.load(URL_A, atlasData('a'))
        expect(textureFromSource('a')).toBe(atlas.spritesheet?.textures.a)
    })

    // The frame made before the failure has to go, and the frame an earlier atlas published under
    // the same id has to come back: the failed parse overwrote it on its way.
    test('the ids the failed load had overwritten go back to the atlas that owned them', async () => {
        const atlas = openAtlas()
        await atlas.load(anImage() as never, atlasData('kept'))
        const previous = atlas.spritesheet?.textures.kept
        const other = openAtlas()

        await expect(other.load(anImage() as never, halfReadableData('kept', 'half-bad'))).rejects.toThrow(TypeError)

        expect(textureCache().kept).toBe(previous)
        expect(textureFromSource('kept')).toBe(previous)
        expect(isLive(previous)).toBe(true)
        expect(textureCache()['half-bad']).toBeUndefined()

        await atlas.destroy()
        expect(textureCache().kept).toBeUndefined()
    })

    test('a failed load does not warn about ids it overwrote and put back', async () => {
        const atlas = openAtlas()
        await atlas.load(anImage() as never, atlasData('kept'))
        const other = openAtlas()
        const warn = vi.mocked(console.warn)
        warn.mockClear()

        await expect(other.load(anImage() as never, halfReadableData('kept', 'half-bad'))).rejects.toThrow(TypeError)

        expect(warn).not.toHaveBeenCalled()
    })
})

describe('PixiV6ParticleAtlas when two loads overlap', () => {
    /** A slow load of `spark` that a faster one of the same id overtakes. */
    const supersededLoad = async () => {
        const atlas = openAtlas()
        const { release } = stubSlowFirstFromUrl()

        const slow = atlas.load(URL_SLOW, atlasData('spark'))
        await atlas.load(URL_FAST, atlasData('spark'))
        const winner = atlas.spritesheet?.textures.spark
        release()
        await slow
        return { atlas, winner }
    }

    test('a superseded load on the same frame id leaves the winning frame alive and published for the engine', async () => {
        const { atlas, winner } = await supersededLoad()

        expect(winner).toBeDefined()
        expect(atlas.spritesheet?.textures.spark).toBe(winner)
        expect(textureFromSource('spark')).toBe(winner)
        expect(isLive(winner)).toBe(true)
    })

    // The superseded sheet must neither parse over the winner's entry nor delete it when it is
    // destroyed, and it must not warn that it overwrote it.
    test('a superseded load on the same frame id leaves the winning frame in the texture cache, quietly', async () => {
        const warn = vi.mocked(console.warn)
        warn.mockClear()

        const { winner } = await supersededLoad()

        expect(textureCache().spark).toBe(winner)
        expect(warn).not.toHaveBeenCalled()
    })

    test('an atlas superseded in the same turn leaves the live winning frame in the texture cache', async () => {
        const atlas = openAtlas()

        const superseded = atlas.load(anImage() as never, atlasData('race'))
        await atlas.load(anImage() as never, atlasData('race'))
        await superseded

        expect(textureCache().race).toBe(atlas.spritesheet?.textures.race)
        expect(isLive(textureCache().race)).toBe(true)
    })

    test('two atlases loading the same id in the same turn leave one live frame, the one the engine resolves', async () => {
        const first = openAtlas()
        const second = openAtlas()

        await Promise.all([
            first.load(anImage() as never, atlasData('race')),
            second.load(anImage() as never, atlasData('race')),
        ])

        const resolved = textureFromSource('race')
        expect([first.spritesheet?.textures.race, second.spritesheet?.textures.race]).toContain(resolved)
        expect(textureCache().race).toBe(resolved)
        expect(isLive(resolved as never)).toBe(true)
    })
})

describe('PixiV6ParticleAtlas does not write in the console when ids change hands', () => {
    // Pixi warns on every overwrite. Reloading a sheet and moving a frame to another sheet are
    // ordinary flows, so the atlas takes the id out of the cache first.
    test('reloading the same sheet does not warn', async () => {
        const warn = vi.mocked(console.warn)
        const atlas = openAtlas()
        await atlas.load(anImage() as never, atlasData('spark', 'taken'))
        warn.mockClear()

        await atlas.load(anImage() as never, atlasData('spark', 'taken'))

        expect(textureFromSource('spark')).toBe(atlas.spritesheet?.textures.spark)
        expect(warn).not.toHaveBeenCalled()
    })

    test('taking a frame id from another atlas does not warn', async () => {
        const warn = vi.mocked(console.warn)
        const first = openAtlas()
        const second = openAtlas()
        await first.load(anImage() as never, atlasData('taken'))
        warn.mockClear()

        await second.load(anImage() as never, atlasData('taken'))

        expect(textureFromSource('taken')).toBe(second.spritesheet?.textures.taken)
        expect(warn).not.toHaveBeenCalled()
    })

    test('destroying the atlas that lost an id does not warn either', async () => {
        const warn = vi.mocked(console.warn)
        const first = openAtlas()
        const second = openAtlas()
        await first.load(anImage() as never, atlasData('taken'))
        await second.load(anImage() as never, atlasData('taken'))
        warn.mockClear()

        await first.destroy()

        expect(textureFromSource('taken')).toBe(second.spritesheet?.textures.taken)
        expect(warn).not.toHaveBeenCalled()
    })
})

describe('PixiV6ParticleAtlas and an image that does not load', () => {
    test('the failure is the error the caller gets, and the entry Pixi left behind is removed', async () => {
        stubFailingFromUrl(new Error('network down'))
        const atlas = openAtlas()

        await expect(atlas.load(URL_A, atlasData('a'))).rejects.toThrow('network down')

        expect(textureCache()[URL_A]).toBeUndefined()
        expect(baseTextureCache()[URL_A]).toBeUndefined()
        expect(isLive(fetched[0])).toBe(false)
        expect(atlas.spritesheet).toBeUndefined()
        expect(textureFromSource('a')).toBe(Texture.EMPTY)
    })

    test('a failed load while replacing keeps the atlas that was published', async () => {
        stubFromUrl()
        const atlas = openAtlas()
        await atlas.load(URL_A, atlasData('a'))
        const previous = atlas.spritesheet
        vi.restoreAllMocks()
        vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        stubFailingFromUrl()

        await expect(atlas.load(URL_B, atlasData('b'))).rejects.toThrow('network')

        expect(atlas.spritesheet).toBe(previous)
        expect(textureFromSource('a')).toBe(previous?.textures.a)
        expect(isLive(fetched[0])).toBe(true)
        expect(textureCache()[URL_A]).toBe(fetched[0])
        expect(textureCache()[URL_B]).toBeUndefined()
    })

    // Another atlas's image under the same URL must survive one atlas's failed load of it: the
    // failed one only removes an entry it made itself.
    test('a failed load of a URL another atlas holds does not remove that atlas`s image', async () => {
        stubFromUrl()
        const first = openAtlas()
        await first.load(URL_SHARED, atlasData('a'))
        const image = fetched[0]
        vi.restoreAllMocks()
        vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        vi.spyOn(v6.Texture, 'fromURL').mockRejectedValue(new Error('network'))
        const second = openAtlas()

        await expect(second.load(URL_SHARED, atlasData('b'))).rejects.toThrow('network')

        expect(textureCache()[URL_SHARED]).toBe(image)
        expect(baseTextureCache()[URL_SHARED]).toBe(image.baseTexture)
        expect(isLive(image)).toBe(true)
        expect(textureFromSource('a')).toBe(first.spritesheet?.textures.a)
    })
})

describe('PixiV6ParticleAtlas with a sheet larger than one batch of Spritesheet.parse', () => {
    // Pixi parses such a sheet over several timer ticks; the atlas makes it parse in one go, so no
    // code ever sees the texture cache halfway through it.
    test('loads in the same turn, without waiting for a timer', async () => {
        const atlas = openAtlas()
        let timerRan = false
        setTimeout(() => (timerRan = true), 0)

        await atlas.load(anImage() as never, largeData())

        expect(timerRan).toBe(false)
        expect(atlas.frameIds).toHaveLength(LARGE_IDS.length)
        expect(textureFromSource(LARGE_IDS.at(-1))).toBe(atlas.spritesheet?.textures[LARGE_IDS.at(-1) ?? ''])
    })

    // Parsed in batches, the invalid frame would throw from a timer and the load would never settle.
    test('an invalid frame after the first batch makes load reject, leaving nothing behind and the ids it set aside back', async () => {
        const atlas = openAtlas()
        await atlas.load(anImage() as never, atlasData('kept'))
        const previous = atlas.spritesheet?.textures.kept
        const other = openAtlas()

        await expect(other.load(anImage() as never, largeData(['kept'], 'half-bad'))).rejects.toThrow(TypeError)

        expect(textureCache().kept).toBe(previous)
        expect(isLive(previous)).toBe(true)
        for (const id of LARGE_IDS) expect(textureCache()[id], id).toBeUndefined()
        expect(other.spritesheet).toBeUndefined()
    })

    test('Spritesheet.BATCH_SIZE is what it was after a load, and after one that throws', async () => {
        const batchSize = Spritesheet.BATCH_SIZE
        const atlas = openAtlas()

        await atlas.load(anImage() as never, largeData())
        expect(Spritesheet.BATCH_SIZE).toBe(batchSize)

        await expect(atlas.load(anImage() as never, largeData([], 'half-bad'))).rejects.toThrow(TypeError)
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
            await atlas.load(anImage() as never, largeData())
            expect(atlas.frameIds).toHaveLength(LARGE_IDS.length)
            await expect(atlas.load(anImage() as never, largeData([], 'half-bad'))).rejects.toThrow(TypeError)
        } finally {
            if (descriptor !== undefined) Object.defineProperty(Spritesheet, 'BATCH_SIZE', descriptor)
        }
    })
})

describe('PixiV6ParticleAtlas and the sheet it parses', () => {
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
                await openAtlas().load(anImage() as never, atlasData('a'))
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
            await openAtlas().load(anImage() as never, atlasData('a'))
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

        await atlas.load(anImage() as never, largeData())
        await expect(atlas.load(anImage() as never, largeData([], 'half-bad'))).rejects.toThrow(TypeError)

        expect(during).toEqual([true, true])
        expect(sheets.map(hasOwnNextBatch)).toEqual([false, false])
    })
})

describe('PixiV6ParticleAtlas sets ids aside through Pixi`s own cache functions', () => {
    // The texture cache is Pixi's table: the frame another atlas published leaves it and comes
    // back through `Texture.removeFromCache` and `Texture.addToCache`, never by writing the table.
    test('a frame another atlas published goes out and back through removeFromCache and addToCache', async () => {
        const atlas = openAtlas()
        await atlas.load(anImage() as never, atlasData('kept'))
        const previous = atlas.spritesheet?.textures.kept
        const remove = vi.spyOn(v6.Texture, 'removeFromCache')
        const add = vi.spyOn(v6.Texture, 'addToCache')
        const other = openAtlas()

        await expect(other.load(anImage() as never, halfReadableData('kept', 'half-bad'))).rejects.toThrow(TypeError)

        expect(remove).toHaveBeenCalledWith('kept')
        expect(add).toHaveBeenLastCalledWith(previous, 'kept')
        expect(textureCache().kept).toBe(previous)
        expect((previous as unknown as V6Texture | undefined)?.textureCacheIds).toEqual(['kept'])
    })
})

describe('PixiV6ParticleAtlas when releasing its image fails', () => {
    /** Make destroying `image` throw, as a release that fails would. */
    const failingRelease = (image: { destroy(destroyBase?: boolean): void }) =>
        vi.spyOn(image, 'destroy').mockImplementation(() => {
            throw new Error('release failed')
        })

    test('replacing an atlas: load resolves with the new atlas published, and the failed release is reported', async () => {
        stubFromUrl()
        const atlas = openAtlas()
        await atlas.load(URL_A, atlasData('a'))
        failingRelease(fetched[0])
        const warn = vi.mocked(console.warn)
        warn.mockClear()

        const sheet = await atlas.load(URL_B, atlasData('b'))

        expect(sheet).toBe(atlas.spritesheet)
        expect(atlas.frameIds).toEqual(['b'])
        expect(textureFromSource('b')).toBe(atlas.spritesheet?.textures.b)
        expect(textureFromSource('a')).toBe(Texture.EMPTY)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0]?.[0])).toMatch(/^Perseon - .*release failed/)
    })

    test('destroy rejects, with the frames already unpublished, and the atlas can be used again', async () => {
        stubFromUrl()
        const atlas = openAtlas()
        await atlas.load(URL_A, atlasData('a'))
        failingRelease(fetched[0])

        await expect(atlas.destroy()).rejects.toThrow('release failed')

        expect(atlas.spritesheet).toBeUndefined()
        expect(textureCache().a).toBeUndefined()
        await atlas.load(anImage() as never, atlasData('a'))
        expect(textureFromSource('a')).toBe(atlas.spritesheet?.textures.a)
    })

    // The caller has to learn why its data was refused, not that a cleanup that follows failed.
    test('a load that fails on its data reports the data error, not the release one', async () => {
        vi.spyOn(v6.Texture, 'fromURL').mockImplementation(async (url) => {
            const image = loadIntoCache(url)
            failingRelease(image)
            return image
        })
        const atlas = openAtlas()

        await expect(atlas.load(URL_A, { frames: {} } as never)).rejects.toThrow('"frames" and "meta"')
        expect(atlas.spritesheet).toBeUndefined()
    })
})
