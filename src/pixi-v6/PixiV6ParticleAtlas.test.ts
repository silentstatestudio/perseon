import { afterEach, describe, expect, test, vi } from 'vitest'
import { Texture } from 'pixi.js'
import { PixiV6ParticleAtlas } from './PixiV6ParticleAtlas'
import { textureFromSource } from './textureLoader'
import {
    anImage,
    atlasData,
    baseTextureCache,
    fetched,
    filedUnderUrl,
    forgetId,
    isLive,
    loadInto,
    stubFromUrl,
    stubSlowFirstFromUrl,
    textureCache,
    v6,
} from './pixi6TestSupport'

/**
 * The atlas against the **real PixiJS 6 `Spritesheet` and texture cache** — see
 * `vitest.workspace.ts` for the remap that puts them behind these imports.
 *
 * What is worth pinning is the contract the calls exist for: after `load`, an id a scene names
 * resolves through `textureFromSource`; after `destroy`, it does not. PixiJS 6 has one cache
 * for that (`utils.TextureCache`), where `Spritesheet.parse` publishes each frame itself, so
 * the ownership rules are about what the atlas may take over, restore and remove there.
 *
 * Only the network is faked: `Texture.fromURL` is what a URL branch would fetch with. An
 * image an atlas loaded is released by destroying its texture, which also takes it out of the
 * cache; PixiJS 6 does not count references, so the atlas does.
 */

const IMAGE_URL = 'data:image/png;base64,AAAA'
const OTHER_URL = 'data:image/png;base64,BBBB'
const SLOW_URL = 'data:image/png;base64,SLOW'
const FAST_URL = 'data:image/png;base64,FAST'

/** Every URL a test loads: the module-level holds must be gone for all of them. */
const TEST_URLS = [IMAGE_URL, OTHER_URL, SLOW_URL, FAST_URL]
const HOST_KEYS = [...TEST_URLS, 'host-only', 'spark', 'smoke', 'ember', 'probe-frame']

/** Live atlases, torn down after each test so no frame id survives into the next. */
const opened: PixiV6ParticleAtlas[] = []

const openAtlas = () => {
    const atlas = new PixiV6ParticleAtlas()
    opened.push(atlas)
    return atlas
}

const forget = forgetId

/** What the host does when it puts its own texture under an id. */
const hostPublishes = (id: string) => {
    forget(id)
    const texture = anImage()
    v6.Texture.addToCache(texture, id)
    return texture
}

afterEach(async () => {
    for (const atlas of opened.splice(0)) await atlas.destroy()
    vi.restoreAllMocks()
    for (const key of HOST_KEYS) forget(key)
    fetched.length = 0

    // The holds on a URL live in module state shared by every test. One left behind would stop
    // a later atlas from ever releasing that image, so a fresh atlas must still be the one that
    // releases each URL.
    stubFromUrl()
    for (const url of TEST_URLS) {
        const probe = new PixiV6ParticleAtlas()
        await probe.load(url, atlasData('probe-frame'))
        const image = fetched.at(-1)
        await probe.destroy()
        expect(isLive(image), url).toBe(false)
    }
    vi.restoreAllMocks()
    for (const key of HOST_KEYS) forget(key)
    fetched.length = 0
})

describe('PixiV6ParticleAtlas publishes what a scene`s texture ids name', () => {
    test('an id in the atlas resolves through the Pixi 6 texture loader', async () => {
        const atlas = openAtlas()

        await atlas.load(anImage() as never, atlasData('spark', 'smoke'))

        expect(atlas.frameIds).toEqual(['spark', 'smoke'])
        expect(atlas.hasFrame('spark')).toBe(true)
        expect(atlas.hasFrame('absent')).toBe(false)
        // The end of the contract: what a scene file carries is this id, and
        // `Emitter` resolves it through exactly this call.
        expect(textureFromSource('spark')).toBe(atlas.spritesheet?.textures.spark)
    })

    // Pixi 6 has nowhere to file a sheet by name, so the sheet is reached through the atlas.
    test('has no cache key: it takes no argument and the sheet is reached through the atlas', async () => {
        expect(PixiV6ParticleAtlas.length).toBe(0)
        const atlas = openAtlas()

        const sheet = await atlas.load(anImage() as never, atlasData('ember'))

        expect(atlas.spritesheet).toBe(sheet)
        expect(textureFromSource('ember')).toBe(sheet.textures.ember)
    })

    test('an id no atlas published still resolves to nothing', async () => {
        const atlas = openAtlas()
        await atlas.load(anImage() as never, atlasData('spark'))

        expect(textureFromSource('never-published')).toBe(Texture.EMPTY)
    })

    test('a sheet with more than a thousand frames is fully published once load settles', async () => {
        const atlas = openAtlas()
        const ids = Array.from({ length: 1001 }, (_, index) => `f${index}`)

        await atlas.load(anImage() as never, atlasData(...ids))

        expect(atlas.frameIds).toHaveLength(1001)
        expect(textureFromSource('f0')).toBe(atlas.spritesheet?.textures.f0)
        expect(textureFromSource('f1000')).toBe(atlas.spritesheet?.textures.f1000)
        await atlas.destroy()
        expect(textureCache().f1000).toBeUndefined()
    })

    test.each([
        ['a number', 2],
        ['a string', '2'],
    ])('meta.scale as %s is read', async (_case, scale) => {
        const atlas = openAtlas()
        const data = { frames: { spark: { frame: { x: 0, y: 0, w: 2, h: 2 } } }, meta: { scale } }

        await atlas.load(anImage() as never, data as never)

        expect(atlas.spritesheet?.resolution).toBe(2)
        expect(atlas.hasFrame('spark')).toBe(true)
    })
})

describe('PixiV6ParticleAtlas owns exactly what it loaded', () => {
    // The editor -> game loop is "pick new files, see the change", so replacing
    // an atlas has to leave nothing of the previous one behind.
    test('releases the previous atlas when a new one is loaded', async () => {
        stubFromUrl()
        const atlas = openAtlas()

        await atlas.load(IMAGE_URL, atlasData('spark'))
        const first = fetched[0]
        await atlas.load(OTHER_URL, atlasData('ember'))

        expect(isLive(first)).toBe(false)
        expect(textureCache()[IMAGE_URL]).toBeUndefined()
        expect(atlas.frameIds).toEqual(['ember'])
        expect(textureFromSource('spark')).toBe(Texture.EMPTY)
        expect(textureFromSource('ember')).toBe(atlas.spritesheet?.textures.ember)
    })

    test('unpublishes and releases what it acquired on destroy', async () => {
        stubFromUrl()
        const atlas = openAtlas()
        await atlas.load(IMAGE_URL, atlasData('spark'))
        const image = fetched[0]

        await atlas.destroy()

        expect(textureCache().spark).toBeUndefined()
        expect(textureCache()[IMAGE_URL]).toBeUndefined()
        expect(isLive(image)).toBe(false)
        expect(atlas.spritesheet).toBeUndefined()
        expect(atlas.frameIds).toEqual([])
        expect(textureFromSource('spark')).toBe(Texture.EMPTY)
    })

    // A texture handed in belongs to the caller: the atlas must neither load it
    // nor release it, or it destroys an image the host is still drawing with.
    test('never releases a texture supplied by the caller', async () => {
        const fromURL = stubFromUrl()
        const atlas = openAtlas()
        const callerTexture = anImage()

        await atlas.load(callerTexture as never, atlasData('spark'))
        await atlas.destroy()

        expect(fromURL).not.toHaveBeenCalled()
        expect(isLive(callerTexture)).toBe(true)
    })

    // Replacement has to be atomic: the ids must never go unresolvable in the
    // middle of a swap, and a new atlas that fails to load must not take the
    // working one with it.
    test('keeps the previous atlas published until the new one is ready', async () => {
        const atlas = openAtlas()
        await atlas.load(anImage() as never, atlasData('spark'))

        let publishedDuringLoad: unknown
        vi.spyOn(v6.Texture, 'fromURL').mockImplementation(async (url) => {
            publishedDuringLoad = textureFromSource('spark')
            return loadInto(url)
        })
        await atlas.load(IMAGE_URL, atlasData('ember'))

        expect(publishedDuringLoad).not.toBe(Texture.EMPTY)
        expect(textureFromSource('ember')).toBe(atlas.spritesheet?.textures.ember)
    })

    // A host can let the user pick twice in quick succession; the loser must not
    // publish over the winner, nor leave its own sheet behind.
    test('a superseded load neither publishes nor leaks', async () => {
        const { release } = stubSlowFirstFromUrl()
        const atlas = openAtlas()

        const slow = atlas.load(SLOW_URL, atlasData('spark'))
        await atlas.load(FAST_URL, atlasData('ember'))

        const winner = atlas.spritesheet
        release()
        await slow

        expect(atlas.spritesheet).toBe(winner)
        expect(atlas.frameIds).toEqual(['ember'])
        expect(textureFromSource('spark')).toBe(Texture.EMPTY)
        expect(textureCache().spark).toBeUndefined()
        // Its image is released: nothing of the loser stays in the cache or in memory.
        expect(isLive(fetched[0])).toBe(false)
        expect(textureCache()[SLOW_URL]).toBeUndefined()
        expect(isLive(fetched[1])).toBe(true)
    })

    // The same URL is what a host reloading after an edit to the `.json` sends,
    // and Pixi hands both calls the same texture. Releasing it on the loser's
    // way out would destroy the base image the winner publishes its frames
    // from, with the atlas apparently loaded.
    test('two loads of the same URL do not release it from under each other', async () => {
        const { release } = stubSlowFirstFromUrl()
        const atlas = openAtlas()

        const slow = atlas.load(IMAGE_URL, atlasData('spark'))
        await atlas.load(IMAGE_URL, atlasData('ember'))

        const winner = atlas.spritesheet
        release()
        await slow
        const image = fetched[0]

        expect(fetched).toHaveLength(1)
        expect(isLive(image)).toBe(true)
        expect(atlas.spritesheet).toBe(winner)
        expect(atlas.frameIds).toEqual(['ember'])
        // The point of not releasing it: the winner's frames still resolve.
        expect(textureFromSource('ember')).not.toBe(Texture.EMPTY)
        expect(isLive(textureFromSource('ember') as never)).toBe(true)

        // And the count is a count, not a leak: the one hold that is left goes when the atlas does.
        await atlas.destroy()
        expect(isLive(image)).toBe(false)
        expect(textureCache()[IMAGE_URL]).toBeUndefined()
    })

    test('destroy is safe before any load and when repeated', async () => {
        const fromURL = stubFromUrl()
        const atlas = openAtlas()

        await atlas.destroy()
        await atlas.load(IMAGE_URL, atlasData('spark'))
        const image = fetched[0]
        await atlas.destroy()
        await atlas.destroy()

        expect(fromURL).toHaveBeenCalledTimes(1)
        expect(isLive(image)).toBe(false)
    })

    test('destroy resolves, as it does on PixiJS 7 and 8', async () => {
        const atlas = openAtlas()
        await atlas.load(anImage() as never, atlasData('spark'))

        const result = atlas.destroy()

        expect(result).toBeInstanceOf(Promise)
        await expect(result).resolves.toBeUndefined()
    })
})

describe('PixiV6ParticleAtlas next to what the host keeps in the texture cache', () => {
    // Frames are published as global, unprefixed keys. Overwriting the host's
    // `spark` — and then deleting it with the atlas — is silent corruption, so a
    // clash has to stop the load before anything is published.
    test('a frame id the host already uses makes load throw and leaves the host entry alone', async () => {
        const atlas = openAtlas()
        const hostSpark = hostPublishes('spark')

        await expect(atlas.load(anImage() as never, atlasData('smoke', 'spark'))).rejects.toThrow('"spark"')

        expect(textureCache().spark).toBe(hostSpark)
        expect(isLive(hostSpark)).toBe(true)
        expect(textureCache().smoke).toBeUndefined()
        expect(textureFromSource('smoke')).toBe(Texture.EMPTY)
        expect(atlas.spritesheet).toBeUndefined()
        expect(atlas.frameIds).toEqual([])
    })

    test('a clash lets go of the image it had just acquired', async () => {
        stubFromUrl()
        const atlas = openAtlas()
        hostPublishes('spark')

        await expect(atlas.load(IMAGE_URL, atlasData('spark'))).rejects.toThrow('"spark"')

        expect(isLive(fetched[0])).toBe(false)
        expect(textureCache()[IMAGE_URL]).toBeUndefined()
    })

    test('a clash while replacing keeps the atlas that was already published', async () => {
        const atlas = openAtlas()
        await atlas.load(anImage() as never, atlasData('smoke'))
        const first = atlas.spritesheet
        const hostSpark = hostPublishes('spark')

        await expect(atlas.load(anImage() as never, atlasData('spark'))).rejects.toThrow('"spark"')

        expect(atlas.spritesheet).toBe(first)
        expect(textureFromSource('smoke')).toBe(first?.textures.smoke)
        expect(isLive(first?.textures.smoke)).toBe(true)
        expect(textureCache().spark).toBe(hostSpark)
    })

    // Scenes move a frame from one sheet to another, and their atlases reload in
    // parallel, so one atlas taking an id from another is the ordinary case.
    test('a second atlas takes over a frame id the first one published', async () => {
        const first = openAtlas()
        const second = openAtlas()
        await first.load(anImage() as never, atlasData('spark', 'smoke'))

        await second.load(anImage() as never, atlasData('spark'))

        expect(textureFromSource('spark')).toBe(second.spritesheet?.textures.spark)
        expect(textureFromSource('smoke')).toBe(first.spritesheet?.textures.smoke)
    })

    test('the atlas that lost an id does not delete it when it is replaced or destroyed', async () => {
        const first = openAtlas()
        const second = openAtlas()
        await first.load(anImage() as never, atlasData('spark', 'smoke'))
        await second.load(anImage() as never, atlasData('spark'))

        await first.load(anImage() as never, atlasData('smoke'))
        expect(textureFromSource('spark')).toBe(second.spritesheet?.textures.spark)

        await first.destroy()
        expect(textureFromSource('spark')).toBe(second.spritesheet?.textures.spark)
        expect(isLive(textureFromSource('spark') as never)).toBe(true)
        expect(textureCache().smoke).toBeUndefined()

        await second.destroy()
        expect(textureCache().spark).toBeUndefined()
    })

    test('an entry the host owns still stops a second atlas', async () => {
        const first = openAtlas()
        const second = openAtlas()
        await first.load(anImage() as never, atlasData('spark'))
        const hostSmoke = hostPublishes('smoke')

        await expect(second.load(anImage() as never, atlasData('spark', 'smoke'))).rejects.toThrow('"smoke"')

        expect(textureCache().smoke).toBe(hostSmoke)
        expect(textureFromSource('spark')).toBe(first.spritesheet?.textures.spark)
    })

    test('destroy leaves the host`s own entries in the cache', async () => {
        const atlas = openAtlas()
        const hostEntry = hostPublishes('host-only')
        await atlas.load(anImage() as never, atlasData('spark'))

        await atlas.destroy()

        expect(textureCache()['host-only']).toBe(hostEntry)
        expect(isLive(hostEntry)).toBe(true)
        expect(textureCache().spark).toBeUndefined()
    })

    test('reloading the same sheet, and loading another one, replace the published frames', async () => {
        const atlas = openAtlas()
        await atlas.load(anImage() as never, atlasData('spark', 'smoke'))

        await atlas.load(anImage() as never, atlasData('spark', 'smoke'))
        expect(atlas.frameIds).toEqual(['spark', 'smoke'])
        expect(textureFromSource('spark')).toBe(atlas.spritesheet?.textures.spark)
        expect(isLive(textureFromSource('spark') as never)).toBe(true)

        await atlas.load(anImage() as never, atlasData('ember'))
        expect(atlas.frameIds).toEqual(['ember'])
        expect(textureFromSource('spark')).toBe(Texture.EMPTY)
        expect(textureFromSource('ember')).toBe(atlas.spritesheet?.textures.ember)
    })

    test('reloading the same URL keeps working and releases it once, at destroy', async () => {
        stubFromUrl()
        const atlas = openAtlas()

        await atlas.load(IMAGE_URL, atlasData('spark'))
        await atlas.load(IMAGE_URL, atlasData('spark', 'smoke'))
        const image = fetched[0]
        expect(atlas.frameIds).toEqual(['spark', 'smoke'])
        expect(isLive(image)).toBe(true)

        await atlas.destroy()
        expect(isLive(image)).toBe(false)
        expect(fetched).toHaveLength(1)
    })
})

describe('PixiV6ParticleAtlas next to images the host loaded', () => {
    // PixiJS 6 does not count references: destroying an image the game loaded
    // on its own would pull it from under the game.
    test('an image the host loaded first is not released on destroy', async () => {
        stubFromUrl()
        const hostImage = await v6.Texture.fromURL(IMAGE_URL)
        const atlas = openAtlas()

        await atlas.load(IMAGE_URL, atlasData('spark'))
        await atlas.destroy()

        expect(isLive(hostImage)).toBe(true)
        expect(textureCache()[IMAGE_URL]).toBe(hostImage)
    })

    test('an image the host loaded first is not released when the atlas is replaced', async () => {
        stubFromUrl()
        const hostImage = await v6.Texture.fromURL(IMAGE_URL)
        const atlas = openAtlas()

        await atlas.load(IMAGE_URL, atlasData('spark'))
        await atlas.load(OTHER_URL, atlasData('ember'))

        expect(isLive(hostImage)).toBe(true)
        const own = fetched[1]
        expect(isLive(own)).toBe(true)
        await atlas.destroy()
        expect(isLive(hostImage)).toBe(true)
        expect(isLive(own)).toBe(false)
    })

    // While the game's own `Texture.fromURL` of the URL is still in flight, PixiJS 6 already has
    // the texture in the cache, which is what tells the atlas the image is not its own.
    test('an image the host is still loading is not released when the atlas is destroyed', async () => {
        let open: () => void = () => undefined
        const gate = new Promise<void>((resolve) => (open = resolve))
        vi.spyOn(v6.Texture, 'fromURL').mockImplementation(async (url) => {
            const texture = loadInto(url)
            await gate
            return texture
        })
        const atlas = openAtlas()

        const hostLoad = v6.Texture.fromURL(IMAGE_URL)
        const atlasLoad = atlas.load(IMAGE_URL, atlasData('spark'))
        open()
        const [hostImage] = await Promise.all([hostLoad, atlasLoad])
        await atlas.destroy()

        expect(isLive(hostImage)).toBe(true)
        expect(textureCache()[IMAGE_URL]).toBe(hostImage)
    })

    test('an image the atlas loaded itself is released on destroy', async () => {
        stubFromUrl()
        const atlas = openAtlas()

        await atlas.load(IMAGE_URL, atlasData('spark'))
        const image = fetched[0]
        expect(textureCache()[IMAGE_URL]).toBe(image)
        expect(baseTextureCache()[IMAGE_URL]).toBe(image.baseTexture)
        await atlas.destroy()

        expect(isLive(image)).toBe(false)
        expect(textureCache()[IMAGE_URL]).toBeUndefined()
        expect(baseTextureCache()[IMAGE_URL]).toBeUndefined()
    })

    // Two atlases on one image share it: the first to go must not release what
    // the other still draws from, and the last to go must.
    test('two atlases on the same URL release it only when the last one goes', async () => {
        stubFromUrl()
        const first = openAtlas()
        const second = openAtlas()

        await first.load(IMAGE_URL, atlasData('spark'))
        await second.load(IMAGE_URL, atlasData('ember'))
        const image = fetched[0]

        await first.destroy()
        expect(isLive(image)).toBe(true)
        expect(isLive(textureFromSource('ember') as never)).toBe(true)
        await second.destroy()
        expect(isLive(image)).toBe(false)
    })

    // What the atlas destroys is the texture it loaded, not whatever the URL holds by then. A game
    // that replaces what Pixi holds under the URL leaves the atlas's base texture with the URL as its
    // `cacheId`, so destroying it would take the game's entries out of both caches.
    test('an entry the host filed under the URL after the atlas loaded it is left exactly as it was', async () => {
        stubFromUrl()
        const atlas = openAtlas()
        await atlas.load(IMAGE_URL, atlasData('spark'))
        const atlasImage = fetched[0]
        v6.Texture.removeFromCache(IMAGE_URL)
        v6.BaseTexture.removeFromCache(IMAGE_URL)
        const hostImage = filedUnderUrl(IMAGE_URL)
        const hostBase = hostImage.baseTexture

        await atlas.destroy()

        expect(isLive(atlasImage)).toBe(false)
        expect(isLive(hostImage)).toBe(true)
        expect(textureCache()[IMAGE_URL]).toBe(hostImage)
        expect(baseTextureCache()[IMAGE_URL]).toBe(hostBase)
        expect(hostImage.textureCacheIds).toEqual([IMAGE_URL])
        expect(hostBase?.textureCacheIds).toEqual([IMAGE_URL])

        // And the host can still release it the way Pixi does, leaving no dead entry behind.
        hostImage.destroy(true)
        expect(textureCache()[IMAGE_URL]).toBeUndefined()
        expect(baseTextureCache()[IMAGE_URL]).toBeUndefined()
    })

    // Known limit, the same as with `Assets` on PixiJS 7: the count lives in the atlases, so
    // a game that asks for the atlas's image later shares it, and loses it with the atlas.
    test('an image the game asked for after the atlas did goes with the atlas', async () => {
        stubFromUrl()
        const atlas = openAtlas()
        await atlas.load(IMAGE_URL, atlasData('spark'))

        const gameImage = await v6.Texture.fromURL(IMAGE_URL)
        await atlas.destroy()

        expect(gameImage).toBe(fetched[0])
        expect(isLive(gameImage)).toBe(false)
    })
})

describe('PixiV6ParticleAtlas with data it cannot read', () => {
    const frame = { frame: { x: 0, y: 0, w: 2, h: 2 } }

    // The holds on a URL are shared by every atlas, so one leaked here would keep
    // that image loaded for the rest of the app.
    test.each([
        ['meta', { frames: { spark: frame } }],
        ['frames', { meta: { scale: 1 } }],
    ])('data without %s is refused and its image is let go', async (_missing, data) => {
        stubFromUrl()
        const atlas = openAtlas()

        await expect(atlas.load(IMAGE_URL, data as never)).rejects.toThrow('"frames" and "meta"')

        expect(isLive(fetched[0])).toBe(false)
        expect(textureCache()[IMAGE_URL]).toBeUndefined()
        expect(atlas.spritesheet).toBeUndefined()

        // Nothing is still holding the URL: the next atlas on it is the one that releases it.
        const next = openAtlas()
        await next.load(IMAGE_URL, atlasData('spark'))
        expect(fetched).toHaveLength(2)
        expect(isLive(fetched[1])).toBe(true)
        await next.destroy()
        expect(isLive(fetched[1])).toBe(false)
    })
})

describe('PixiV6ParticleAtlas while its image is still loading', () => {
    // The hold on a URL has to exist from the moment a load starts: an atlas
    // destroyed while another one is still fetching the same image must not be
    // the last holder, or it releases the texture the newcomer is about to use.
    test('destroying the atlas that holds a URL does not release it from a load still in flight', async () => {
        stubFromUrl()
        const first = openAtlas()
        const second = openAtlas()
        await first.load(IMAGE_URL, atlasData('spark'))
        const image = fetched[0]

        let open: () => void = () => undefined
        const gate = new Promise<void>((resolve) => (open = resolve))
        vi.spyOn(v6.Texture, 'fromURL').mockImplementation(async (url) => {
            await gate
            return loadInto(url)
        })
        const loading = second.load(IMAGE_URL, atlasData('ember'))
        await first.destroy()
        open()
        await loading

        expect(isLive(image)).toBe(true)
        expect(textureCache()[IMAGE_URL]).toBe(image)
        expect(second.frameIds).toEqual(['ember'])

        await second.destroy()
        expect(isLive(image)).toBe(false)
    })

    // PixiJS 6 puts the texture in the cache before the image has loaded, so a failed load leaves
    // a broken entry under the URL. The atlas made it, so the atlas removes it: otherwise the
    // next load of that URL would be handed the broken texture.
    test('an image that fails to load leaves nothing in the cache and gives its hold back', async () => {
        vi.spyOn(v6.Texture, 'fromURL').mockImplementation(async (url) => {
            loadInto(url)
            throw new Error('network')
        })
        const atlas = openAtlas()

        await expect(atlas.load(IMAGE_URL, atlasData('spark'))).rejects.toThrow('network')

        const broken = fetched[0]
        expect(textureCache()[IMAGE_URL]).toBeUndefined()
        expect(isLive(broken)).toBe(false)
        expect(atlas.spritesheet).toBeUndefined()

        // Nothing is left holding the URL: the next atlas on it gets a fresh image and releases it.
        vi.restoreAllMocks()
        stubFromUrl()
        const next = openAtlas()
        await next.load(IMAGE_URL, atlasData('spark'))
        const fresh = fetched[1]
        expect(fresh).not.toBe(broken)
        expect(isLive(fresh)).toBe(true)
        await next.destroy()
        expect(isLive(fresh)).toBe(false)
    })

    test('an atlas can be destroyed and its ids used again', async () => {
        const first = openAtlas()
        await first.load(anImage() as never, atlasData('spark'))
        await first.destroy()

        const second = openAtlas()
        await second.load(anImage() as never, atlasData('spark'))

        expect(textureFromSource('spark')).toBe(second.spritesheet?.textures.spark)
    })
})

/**
 * What the atlas relies on PixiJS 6 itself to do, with no atlas in the way. If a PixiJS 6
 * release changed one of these, the atlas tests above would be the ones to look at second.
 */
describe('PixiJS 6 itself, which the atlas relies on', () => {
    test('Spritesheet.parse returns a promise and publishes each frame in the texture cache itself', async () => {
        const sheet = new v6.Spritesheet(anImage(), atlasData('spark', 'smoke'))

        const parsing = sheet.parse()

        expect(parsing).toBeInstanceOf(Promise)
        expect(textureCache().spark).toBeDefined()
        await parsing
        expect(textureCache().spark).toBe(sheet.textures.spark)
        sheet.destroy(false)
        expect(textureCache().spark).toBeUndefined()
    })

    // The id another sheet won survives the destroy of the one that lost it, which is what lets
    // the atlas destroy a replaced or superseded sheet without taking ids from the winner.
    test('destroying a sheet leaves an id that another sheet has since taken', async () => {
        const image = anImage()
        const loser = new v6.Spritesheet(image, atlasData('spark', 'smoke'))
        await loser.parse()
        vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const winner = new v6.Spritesheet(image, atlasData('spark'))
        await winner.parse()

        loser.destroy(false)

        expect(textureCache().spark).toBe(winner.textures.spark)
        expect(textureCache().smoke).toBeUndefined()
        winner.destroy(false)
        expect(textureCache().spark).toBeUndefined()
    })

    // The case the atlas has to clean up after: parse fails once a frame is already in the cache.
    test('a parse that fails halfway leaves its first frame in the texture cache', async () => {
        const sheet = new v6.Spritesheet(anImage(), {
            frames: { 'half-good': { frame: { x: 0, y: 0, w: 2, h: 2 } }, 'half-bad': null },
            meta: { scale: 1 },
        })

        await expect(sheet.parse()).rejects.toThrow(TypeError)

        expect(textureCache()['half-good']).toBeDefined()
        delete textureCache()['half-good']
    })
})
