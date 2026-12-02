import { describe, expect, test } from 'vitest'
import { EMPTY_TEXTURE_REF } from '../core/rendering'
import { DomTextureRef } from './index'
import { addGroup, atlasData, makeWorld, particle, trackAtlas, trackRenderer, useDom } from './domTestSupport'

/**
 * `DomParticleAtlas`: how the frames an animation names by id get to the page. The page loads an image and the
 * JSON the editor writes next to it, and every id in the JSON resolves from then on, for every `Perseon` of the
 * page: the registry of ids is one for the whole module, as PixiJS has its asset cache.
 *
 * The image is always turned into a `blob:` URL the atlas owns, so it is of the same origin as the page whatever
 * it came from: the atlas revokes that URL when the image is replaced or destroyed, and never touches anything of
 * the page's.
 */
const env = useDom()

const SPARKS = { spark: [16, 8, 16, 8], ember: [0, 0, 8, 8] } as const
const frames = (...ids: Array<keyof typeof SPARKS>) => Object.fromEntries(ids.map((id) => [id, [...SPARKS[id]]]))
const data = (...ids: Array<keyof typeof SPARKS>) => atlasData(frames(...ids) as never)
const image = (width = 64, height = 32) => env.blob(width, height)

/** Puts a particle with the frame `id` in a group of a world and returns the element that draws it. */
function drawn(id: string): HTMLElement {
    const world = makeWorld(env)
    const { group, div } = addGroup(world)
    group.addParticle(particle(world.renderer.resolveTexture(id)), 0)
    group.syncFrame()
    return div.firstElementChild as HTMLElement
}

describe('publishing the frames of an atlas', () => {
    test('has nothing before it is loaded', () => {
        const atlas = trackAtlas()

        expect(atlas.frameIds).toEqual([])
        expect(atlas.hasFrame('spark')).toBe(false)
    })

    test('load answers with a promise that resolves to nothing, and the ids resolve when it does', async () => {
        const atlas = trackAtlas()

        const loading = atlas.load(image(), data('spark', 'ember'))

        expect(loading).toBeInstanceOf(Promise)
        expect(await loading).toBeUndefined()
        expect(atlas.frameIds.sort()).toEqual(['ember', 'spark'])
        expect(atlas.hasFrame('spark')).toBe(true)
        expect(atlas.hasFrame('missing')).toBe(false)
        const spark = trackRenderer().resolveTexture('spark')
        expect(spark).toBeInstanceOf(DomTextureRef)
        expect([spark.width, spark.height]).toEqual([16, 8])
    })

    test('the size of a frame is its pixels divided by the scale of the atlas', async () => {
        await trackAtlas().load(image(64, 32), atlasData({ half: [0, 0, 32, 16] }, 2))
        await trackAtlas().load(image(64, 32), {
            ...atlasData({ text: [0, 0, 20, 10] }),
            meta: { scale: '2' },
        } as never)
        const renderer = trackRenderer()

        const half = renderer.resolveTexture('half')
        const text = renderer.resolveTexture('text')

        expect([half.width, half.height]).toEqual([16, 8])
        expect([text.width, text.height]).toEqual([10, 5])
    })

    test('a meta with no scale is a scale of 1', async () => {
        await trackAtlas().load(image(), { frames: { dot: { frame: { x: 0, y: 0, w: 6, h: 4 } } }, meta: {} } as never)

        const dot = trackRenderer().resolveTexture('dot')

        expect([dot.width, dot.height]).toEqual([6, 4])
    })

    test('accepts the JSON the editor writes, ids with bars and all', async () => {
        const exported = {
            frames: {
                'graphic.circle|64|1|0|100': {
                    frame: { x: 1, y: 1, w: 30, h: 30 },
                    trimmed: false,
                    sourceSize: { w: 30, h: 30 },
                    spriteSourceSize: { x: 0, y: 0, w: 30, h: 30 },
                },
            },
            meta: {
                app: 'Perseon Particle Studio',
                version: '1.0',
                image: 'perseon-particle-atlas.png',
                format: 'RGBA8888',
                size: { w: 64, h: 32 },
                scale: '1',
            },
        }
        const atlas = trackAtlas()

        await atlas.load(image(), exported as never)

        expect(atlas.frameIds).toEqual(['graphic.circle|64|1|0|100'])
        expect(trackRenderer().resolveTexture('graphic.circle|64|1|0|100').width).toBe(30)
    })
})

describe('what a frame draws', () => {
    test('the image of the atlas as the background, placed so that only the frame shows, in CSS pixels', async () => {
        await trackAtlas().load(image(64, 32), data('spark'))

        const element = drawn('spark')

        expect(element.style.backgroundImage).toContain(env.objectUrls[0])
        expect(element.style.backgroundSize).toBe('64px 32px')
        expect(element.style.backgroundPosition).toBe('-16px -8px')
        expect(element.style.width).toBe('16px')
        expect(element.style.height).toBe('8px')
        expect(element.style.getPropertyValue('background-repeat')).toBe('no-repeat')
    })

    test('with a scale of 2 the image and the offset are halved, as the frame is', async () => {
        await trackAtlas().load(image(64, 32), atlasData({ spark: [16, 8, 16, 8] }, 2))

        const element = drawn('spark')

        expect(element.style.backgroundSize).toBe('32px 16px')
        expect(element.style.backgroundPosition).toBe('-8px -4px')
        expect(element.style.width).toBe('8px')
        expect(element.style.height).toBe('4px')
    })

    test('the size of the image is the decoded one, not the one the JSON says', async () => {
        await trackAtlas().load(image(128, 64), {
            ...data('spark'),
            meta: { scale: 1, size: { w: 64, h: 32 } },
        } as never)

        expect(drawn('spark').style.backgroundSize).toBe('128px 64px')
    })
})

describe('the image of an atlas', () => {
    test.each([
        ['a string', '/fx/atlas.png'],
        ['a URL', new URL('https://example.com/fx/atlas.png')],
    ])('%s is fetched, and what came back is given to the page as a blob: URL of its own', async (_name, url) => {
        env.serve(String(url), { width: 128, height: 64 })

        await trackAtlas().load(url, data('spark'))

        expect(env.fetch).toHaveBeenCalledTimes(1)
        expect(String(env.fetch.mock.calls[0][0])).toBe(String(url))
        expect(env.createObjectURL).toHaveBeenCalledTimes(1)
        expect(env.createObjectURL.mock.calls[0][0]).toBeInstanceOf(Blob)
        expect(env.objectUrls[0]).toMatch(/^blob:/)
        expect(env.decodes).toEqual([env.objectUrls[0]])
        // The size is the decoded image's, not the one the URL says: (16, 8) in 128 by 64.
        expect(drawn('spark').style.backgroundSize).toBe('128px 64px')
    })

    test('a Blob, such as a file the user picked, is used without being fetched, and also becomes a blob: URL', async () => {
        const blob = image(64, 32)

        await trackAtlas().load(blob, data('spark'))

        expect(env.fetch).not.toHaveBeenCalled()
        expect(env.createObjectURL).toHaveBeenCalledTimes(1)
        expect(env.createObjectURL.mock.calls[0][0]).toBe(blob)
        expect(env.decodes).toEqual([env.objectUrls[0]])
    })

    test('the frames can be drawn as soon as load resolves: the image was decoded before', async () => {
        await trackAtlas().load(image(), data('spark'))

        expect(env.decodes).toHaveLength(1)
        expect(drawn('spark').style.backgroundImage).not.toBe('')
    })

    test.each([
        ['an <img>', () => document.createElement('img')],
        ['a <canvas>', () => document.createElement('canvas')],
        ['null', () => null],
        ['a number', () => 7],
        ['a plain object', () => ({ src: '/atlas.png' })],
    ])('%s is not an image the atlas accepts: it is refused, and nothing is published', async (_name, make) => {
        const atlas = trackAtlas()

        await expect(atlas.load(make() as never, data('spark'))).rejects.toThrow(/^Perseon - /)

        expect(atlas.frameIds).toEqual([])
        expect(trackRenderer().resolveTexture('spark')).toBe(EMPTY_TEXTURE_REF)
        expect(env.createObjectURL).not.toHaveBeenCalled()
    })
})

describe('replacing an atlas', () => {
    test('a second load of the same atlas swaps its frames: the new ones resolve, those it no longer has do not', async () => {
        const atlas = trackAtlas()
        await atlas.load(image(), data('spark', 'ember'))

        await atlas.load(image(), data('spark'))

        expect(atlas.frameIds).toEqual(['spark'])
        const renderer = trackRenderer()
        expect(renderer.resolveTexture('spark')).not.toBe(EMPTY_TEXTURE_REF)
        expect(renderer.resolveTexture('ember')).toBe(EMPTY_TEXTURE_REF)
    })

    test('revokes the URL it had when the new image is in place, and only that one', async () => {
        const atlas = trackAtlas()
        await atlas.load(image(), data('spark'))
        expect(env.revokedUrls).toEqual([])

        await atlas.load(image(), data('spark'))

        expect(env.objectUrls).toHaveLength(2)
        expect(env.revokedUrls).toEqual([env.objectUrls[0]])
    })

    test('draws the new image from then on: a particle made after the load uses the new URL', async () => {
        const atlas = trackAtlas()
        await atlas.load(image(), data('spark'))
        await atlas.load(image(), data('spark'))

        expect(drawn('spark').style.backgroundImage).toContain(env.objectUrls[1])
    })
})

describe('two atlases at once', () => {
    test('the last one to publish an id wins it, and destroying one gives back only what it still owns', async () => {
        const first = trackAtlas()
        const second = trackAtlas()
        await first.load(image(), atlasData({ spark: [0, 0, 16, 8], ember: [0, 0, 8, 8] }))
        await second.load(image(), atlasData({ spark: [0, 0, 4, 4] }))
        const size = (id: string): [number, number] => {
            const ref = trackRenderer().resolveTexture(id)
            return [ref.width, ref.height]
        }

        expect(size('spark')).toEqual([4, 4])
        expect(size('ember')).toEqual([8, 8])

        first.destroy()

        expect(size('spark')).toEqual([4, 4])
        expect(size('ember')).toEqual([0, 0])
        second.destroy()
        expect(size('spark')).toEqual([0, 0])
    })

    test('the ids of every atlas are visible to every renderer, so one atlas serves every Perseon of the page', async () => {
        await trackAtlas().load(image(), data('spark'))

        expect(trackRenderer().resolveTexture('spark')).not.toBe(EMPTY_TEXTURE_REF)
        expect(trackRenderer().resolveTexture('spark')).not.toBe(EMPTY_TEXTURE_REF)
    })
})

describe('destroying an atlas', () => {
    test('is synchronous and idempotent, and leaves it empty and able to load again', async () => {
        const atlas = trackAtlas()
        await atlas.load(image(), data('spark'))

        const result: unknown = atlas.destroy()
        expect(() => atlas.destroy()).not.toThrow()

        expect(result).toBeUndefined()
        expect(atlas.frameIds).toEqual([])
        expect(trackRenderer().resolveTexture('spark')).toBe(EMPTY_TEXTURE_REF)
        await atlas.load(image(), data('ember'))
        expect(atlas.frameIds).toEqual(['ember'])
    })

    test('an atlas that was never loaded can be destroyed', () => {
        expect(() => trackAtlas().destroy()).not.toThrow()
    })

    test('revokes its URL once, however many times it is destroyed', async () => {
        const atlas = trackAtlas()
        await atlas.load(image(), data('spark'))

        atlas.destroy()
        atlas.destroy()

        expect(env.revokedUrls).toEqual([env.objectUrls[0]])
    })

    test('an atlas that loaded nothing revokes nothing', () => {
        trackAtlas().destroy()

        expect(env.revokeObjectURL).not.toHaveBeenCalled()
    })
})
