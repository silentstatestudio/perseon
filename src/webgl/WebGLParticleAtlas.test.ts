import { describe, expect, test } from 'vitest'
import { EMPTY_TEXTURE_REF } from '../core/rendering'
import { WebGLParticleRenderer } from './index'
import type { WebGLTextureRef } from './index'
import { DYNAMIC, atlasData, makeWorld, particle, trackAtlas, useWebGL } from './webglFixtures'
import { FakeCanvas, FakeGLTexture, FakeImage } from './webglTestSupport'

/**
 * `WebGLParticleAtlas`: how the frames an animation names by id get to the page. The page loads an image and
 * the JSON the editor writes next to it, and every id in the JSON resolves from then on, for every `Perseon`
 * and every canvas of the page: the registry of ids is one for the whole module, as PixiJS has its asset cache.
 *
 * Ownership is explicit. An image the page gave as an element or a canvas is the page's, and is never closed. A
 * `fetch`ed image becomes an `ImageBitmap` made here, premultiplied by the decoder, and the atlas closes it when
 * it is replaced or destroyed. Between atlases the last to publish an id wins it, and `destroy` gives back only
 * the ids the atlas still owns.
 */
const env = useWebGL()

const SPARKS = { spark: [16, 8, 16, 8], ember: [0, 0, 8, 8] } as const
const frames = (...ids: Array<keyof typeof SPARKS>) => Object.fromEntries(ids.map((id) => [id, [...SPARKS[id]]]))
const data = (...ids: Array<keyof typeof SPARKS>) => atlasData(frames(...ids) as never)
const image = (width = 64, height = 32) => new FakeImage(width, height).asElement()

/** Puts a particle with the frame `id` on a canvas and draws it: what was uploaded to the GPU, and with what. */
async function draw(id: string): Promise<FakeGLTexture> {
    const { renderer, root, gl } = makeWorld(env)
    const group = root.createParticleGroup(DYNAMIC)
    group.addParticle(particle(renderer.resolveTexture(id)), 0)
    group.syncFrame()
    await env.settle()
    return gl.objects.find((object): object is FakeGLTexture => object.kind === 'texture')!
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
        const spark = new WebGLParticleRenderer().resolveTexture('spark')
        expect([spark.width, spark.height]).toEqual([16, 8])
    })

    test('a reference carries the frame in texture coordinates, worked out from the pixels of the image', async () => {
        await trackAtlas().load(image(64, 32), data('spark', 'ember'))
        const renderer = new WebGLParticleRenderer()

        const spark = renderer.resolveTexture('spark') as WebGLTextureRef
        const ember = renderer.resolveTexture('ember') as WebGLTextureRef

        // (16, 8) to (32, 16) of 64 by 32, and (0, 0) to (8, 8).
        expect([spark.u0, spark.v0, spark.u1, spark.v1]).toEqual([0.25, 0.25, 0.5, 0.5])
        expect([ember.u0, ember.v0, ember.u1, ember.v1]).toEqual([0, 0, 0.125, 0.25])
    })

    test('the size of a frame is its pixels divided by the scale of the atlas', async () => {
        await trackAtlas().load(image(64, 32), atlasData({ half: [0, 0, 32, 16] }, 2))
        await trackAtlas().load(image(64, 32), {
            ...atlasData({ text: [0, 0, 20, 10] }),
            meta: { scale: '2' },
        } as never)
        const renderer = new WebGLParticleRenderer()

        const half = renderer.resolveTexture('half') as WebGLTextureRef
        const text = renderer.resolveTexture('text')

        expect([half.width, half.height]).toEqual([16, 8])
        expect([half.u1, half.v1]).toEqual([0.5, 0.5])
        expect([text.width, text.height]).toEqual([10, 5])
    })

    test('a meta with no scale is a scale of 1', async () => {
        await trackAtlas().load(image(), { frames: { dot: { frame: { x: 0, y: 0, w: 6, h: 4 } } }, meta: {} } as never)

        const dot = new WebGLParticleRenderer().resolveTexture('dot')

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
        expect(new WebGLParticleRenderer().resolveTexture('graphic.circle|64|1|0|100').width).toBe(30)
    })
})

describe('the image of an atlas', () => {
    test('an element of the page that is already loaded is used as it is, with its alpha premultiplied by the upload', async () => {
        const element = new FakeImage(64, 32)
        await trackAtlas().load(element.asElement(), data('spark'))

        const texture = await draw('spark')

        expect(element.decode).not.toHaveBeenCalled()
        expect(texture.uploads).toHaveLength(1)
        expect(texture.source).toBe(element)
        expect(texture.uploads[0].premultiply).toBe(true)
        expect(texture.uploads[0].flipY).toBe(false)
    })

    test('an element still loading is decoded first, and the atlas is ready when load resolves', async () => {
        const element = new FakeImage(64, 32, { complete: false })

        await trackAtlas().load(element.asElement(), data('spark'))

        expect(element.decode).toHaveBeenCalledTimes(1)
        expect(new WebGLParticleRenderer().resolveTexture('spark')).not.toBe(EMPTY_TEXTURE_REF)
    })

    test('a canvas is used as it is', async () => {
        const source = new FakeCanvas({ width: 64, height: 32 })
        await trackAtlas().load(source.asElement(), data('spark'))

        const texture = await draw('spark')

        expect(texture.source).toBe(source)
        expect(texture.uploads[0].premultiply).toBe(true)
    })

    test.each([
        ['a string', '/fx/atlas.png'],
        ['a URL', new URL('https://example.com/fx/atlas.png')],
    ])(
        '%s is fetched and decoded to a bitmap, premultiplied by the decoder and not again on upload',
        async (_name, url) => {
            env.serve(String(url), { width: 128, height: 64 })
            await trackAtlas().load(url, data('spark'))

            expect(env.fetch).toHaveBeenCalledTimes(1)
            expect(String(env.fetch.mock.calls[0][0])).toBe(String(url))
            expect(env.createImageBitmap).toHaveBeenCalledTimes(1)
            expect(env.createImageBitmap.mock.calls[0][1]).toMatchObject({ premultiplyAlpha: 'premultiply' })
            // The size is the bitmap's: (16, 8) in 128 by 64.
            const spark = new WebGLParticleRenderer().resolveTexture('spark') as WebGLTextureRef
            expect([spark.u0, spark.v0, spark.u1, spark.v1]).toEqual([0.125, 0.125, 0.25, 0.25])
            const texture = await draw('spark')
            expect(texture.source).toBe(env.bitmaps[0])
            expect(texture.uploads[0].premultiply).toBe(false)
        },
    )

    test('a Blob, such as a file the user picked, is decoded without being fetched', async () => {
        const blob = env.blob(64, 32)

        await trackAtlas().load(blob, data('spark'))

        expect(env.fetch).not.toHaveBeenCalled()
        expect(env.createImageBitmap.mock.calls[0][0]).toBe(blob)
        expect(env.createImageBitmap.mock.calls[0][1]).toMatchObject({ premultiplyAlpha: 'premultiply' })
        expect(env.bitmaps).toHaveLength(1)
    })

    test('closes the bitmap it made when it is destroyed, once, and never touches an element of the page', async () => {
        const atlas = trackAtlas()
        await atlas.load('/fx/atlas.png', data('spark'))
        const element = new FakeImage(64, 32)
        const other = trackAtlas()
        await other.load(element.asElement(), data('ember'))

        atlas.destroy()
        atlas.destroy()
        other.destroy()

        expect(env.bitmaps).toHaveLength(1)
        expect(env.bitmaps[0].close).toHaveBeenCalledTimes(1)
        expect(element.decode).not.toHaveBeenCalled()
    })
})

describe('replacing an atlas', () => {
    test('a second load of the same atlas swaps its frames: the new ones resolve, those it no longer has do not', async () => {
        const atlas = trackAtlas()
        await atlas.load(image(), data('spark', 'ember'))

        await atlas.load(image(), data('spark'))

        expect(atlas.frameIds).toEqual(['spark'])
        const renderer = new WebGLParticleRenderer()
        expect(renderer.resolveTexture('spark')).not.toBe(EMPTY_TEXTURE_REF)
        expect(renderer.resolveTexture('ember')).toBe(EMPTY_TEXTURE_REF)
    })

    test('closes the bitmap it had when the new image is in place', async () => {
        const atlas = trackAtlas()
        await atlas.load('/a.png', data('spark'))
        const first = env.bitmaps[0]
        expect(first.close).not.toHaveBeenCalled()

        await atlas.load('/b.png', data('spark'))

        expect(first.close).toHaveBeenCalledTimes(1)
        expect(env.bitmaps[1].close).not.toHaveBeenCalled()
    })

    test('the particles that were born with the old image stop being drawn, since its bitmap is closed, and nothing breaks', async () => {
        const atlas = trackAtlas()
        await atlas.load('/a.png', data('spark'))
        const { renderer, root, gl } = makeWorld(env)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark')), 0)
        group.syncFrame()
        await env.settle()
        expect(gl.lastFlushQuads()).toHaveLength(1)

        await atlas.load('/b.png', data('spark'))
        group.syncFrame()
        await env.settle()

        expect(gl.lastFlushQuads()).toEqual([])
        expect(gl.live().textures).toBe(0)
        expect(gl.problems).toEqual([])
        expect(gl.invalidUses).toEqual([])
    })
})

describe('two atlases at once', () => {
    test('the last one to publish an id wins it, and destroying one gives back only what it still owns', async () => {
        const first = trackAtlas()
        const second = trackAtlas()
        await first.load(image(), atlasData({ spark: [0, 0, 16, 8], ember: [0, 0, 8, 8] }))
        await second.load(image(), atlasData({ spark: [0, 0, 4, 4] }))
        const size = (id: string): [number, number] => {
            const ref = new WebGLParticleRenderer().resolveTexture(id)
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

        const [one, two] = [new WebGLParticleRenderer(), new WebGLParticleRenderer()]

        expect(one.resolveTexture('spark')).not.toBe(EMPTY_TEXTURE_REF)
        expect(two.resolveTexture('spark')).not.toBe(EMPTY_TEXTURE_REF)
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
        expect(new WebGLParticleRenderer().resolveTexture('spark')).toBe(EMPTY_TEXTURE_REF)
        await atlas.load(image(), data('ember'))
        expect(atlas.frameIds).toEqual(['ember'])
    })

    test('an atlas that was never loaded can be destroyed', () => {
        expect(() => trackAtlas().destroy()).not.toThrow()
    })

    test('the GPU texture of its image is deleted on every canvas that drew it, with no other change', async () => {
        const atlas = trackAtlas()
        await atlas.load(image(), data('spark'))
        const { renderer, root, gl } = makeWorld(env)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark')), 0)
        group.syncFrame()
        await env.settle()
        expect(gl.live().textures).toBe(1)

        atlas.destroy()
        await env.settle()

        expect(gl.live().textures).toBe(0)
        expect(gl.lastFlushQuads()).toEqual([])
    })
})

describe('loads that overlap', () => {
    test('a load that is superseded publishes nothing and closes its bitmap, even when it ends after the one that replaced it', async () => {
        let release!: () => void
        env.serve('/slow.png', { gate: new Promise<void>((resolve) => (release = resolve)) })
        const atlas = trackAtlas()

        const slow = atlas.load('/slow.png', data('spark'))
        await atlas.load(image(), data('ember'))
        release()
        await slow.catch(() => undefined)

        expect(atlas.frameIds).toEqual(['ember'])
        expect(new WebGLParticleRenderer().resolveTexture('spark')).toBe(EMPTY_TEXTURE_REF)
        expect(env.bitmaps).toHaveLength(1)
        expect(env.bitmaps[0].close).toHaveBeenCalledTimes(1)
    })

    test('destroying the atlas during a load: the load publishes nothing, resolves, and closes its bitmap', async () => {
        let release!: () => void
        env.serve('/slow.png', { gate: new Promise<void>((resolve) => (release = resolve)) })
        const atlas = trackAtlas()

        const loading = atlas.load('/slow.png', data('spark'))
        atlas.destroy()
        release()

        await expect(loading).resolves.toBeUndefined()
        expect(atlas.frameIds).toEqual([])
        expect(new WebGLParticleRenderer().resolveTexture('spark')).toBe(EMPTY_TEXTURE_REF)
        expect(env.bitmaps).toHaveLength(1)
        expect(env.bitmaps[0].close).toHaveBeenCalledTimes(1)
    })

    test('the latest call wins even if an earlier one finishes first: nothing is published until it does', async () => {
        let releaseEarly!: () => void
        let releaseLate!: () => void
        env.serve('/early.png', { gate: new Promise<void>((resolve) => (releaseEarly = resolve)) })
        env.serve('/late.png', { gate: new Promise<void>((resolve) => (releaseLate = resolve)) })
        const atlas = trackAtlas()

        const early = atlas.load('/early.png', data('ember'))
        const late = atlas.load('/late.png', data('spark'))
        releaseEarly()
        await early.catch(() => undefined)
        expect(atlas.frameIds).toEqual([])

        releaseLate()
        await late

        expect(atlas.frameIds).toEqual(['spark'])
    })
})
