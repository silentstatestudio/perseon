import { describe, expect, test } from 'vitest'
import { EMPTY_TEXTURE_REF } from '../core/rendering'
import { WebGLParticleRenderer } from './index'
import type { WebGLParticleAtlas, WebGLParticleAtlasData } from './index'
import { atlasData, trackAtlas, useWebGL } from './webglFixtures'
import { FakeImage, FakeImageBitmap } from './webglTestSupport'

/**
 * What an atlas refuses. Every refusal comes before anything is published, so a bad file leaves the page as it
 * was: the previous atlas of the same instance stays loaded and its ids still resolve, the image taken for the
 * failed call is released, and the promise rejects. The files an atlas accepts are those the editor writes:
 * frames that are not rotated and not trimmed.
 */
const env = useWebGL()

const image = (width = 64, height = 32) => new FakeImage(width, height).asElement()
const good = (): WebGLParticleAtlasData => atlasData({ spark: [0, 0, 16, 8] })

/** An atlas with `spark` loaded, which a failed load must leave as it is. */
async function loaded(): Promise<WebGLParticleAtlas> {
    const atlas = trackAtlas()
    await atlas.load(image(), good())
    return atlas
}

const stillThere = (atlas: WebGLParticleAtlas): void => {
    expect(atlas.frameIds).toEqual(['spark'])
    expect(new WebGLParticleRenderer().resolveTexture('spark')).not.toBe(EMPTY_TEXTURE_REF)
}

/** The data of an atlas with one change. */
const withFrame = (change: Record<string, unknown>): WebGLParticleAtlasData => {
    const base = good()
    return { ...base, frames: { spark: { ...base.frames.spark, ...change } } } as WebGLParticleAtlasData
}

describe('data an atlas refuses', () => {
    test.each([
        ['null', null],
        ['undefined', undefined],
        ['a string', '{"frames":{}}'],
        ['no frames', { meta: {} }],
        ['no meta', { frames: {} }],
        ['frames that are not an object', { frames: 3, meta: {} }],
        ['a meta that is not an object', { frames: {}, meta: 'scale' }],
        ['a meta that is null', { frames: {}, meta: null }],
    ])('%s', async (_name, bad) => {
        const atlas = await loaded()

        await expect(atlas.load(image(), bad as never)).rejects.toThrow()

        stillThere(atlas)
    })

    test.each([
        ['a rotated frame', { rotated: true }],
        ['a trimmed frame', { trimmed: true }],
        ['a frame with no rectangle', { frame: undefined }],
        ['a frame that starts left of the image', { frame: { x: -1, y: 0, w: 8, h: 8 } }],
        ['a frame that starts above the image', { frame: { x: 0, y: -1, w: 8, h: 8 } }],
        ['a frame that ends right of the image', { frame: { x: 60, y: 0, w: 8, h: 8 } }],
        ['a frame that ends below the image', { frame: { x: 0, y: 28, w: 8, h: 8 } }],
        ['a frame that is not made of numbers', { frame: { x: 'a', y: 0, w: 8, h: 8 } }],
    ])('%s', async (_name, change) => {
        const atlas = await loaded()

        await expect(atlas.load(image(64, 32), withFrame(change))).rejects.toThrow()

        stillThere(atlas)
    })

    test.each([
        ['a rotated frame', /rotat/i],
        ['a trimmed frame', /trim/i],
    ])('%s is refused with a message that says why', async (name, why) => {
        const change = name.includes('rotated') ? { rotated: true } : { trimmed: true }

        await expect(trackAtlas().load(image(), withFrame(change))).rejects.toThrow(why)
    })

    test.each([
        ['a frame that says it is not rotated', { rotated: false }],
        ['a frame that says it is not trimmed', { trimmed: false }],
        ['a frame that fills the image to its edge', { frame: { x: 48, y: 24, w: 16, h: 8 } }],
    ])('but accepts %s', async (_name, change) => {
        const atlas = trackAtlas()

        await atlas.load(image(64, 32), withFrame(change))

        expect(atlas.frameIds).toEqual(['spark'])
    })

    test.each([
        ['zero', 0],
        ['negative', -1],
        ['not a number', 'big'],
        ['NaN', Number.NaN],
        ['infinite', Number.POSITIVE_INFINITY],
        ['an object', {}],
    ])('a scale that is %s', async (_name, scale) => {
        const atlas = await loaded()

        await expect(atlas.load(image(), { ...good(), meta: { scale } } as never)).rejects.toThrow()

        stillThere(atlas)
    })
})

describe('what a refusal says', () => {
    test('it names the frame and the size of the image when a frame falls outside it', async () => {
        await expect(
            trackAtlas().load(image(64, 32), withFrame({ frame: { x: 60, y: 0, w: 8, h: 8 } })),
        ).rejects.toThrow(/^Perseon - .*"spark".*64 by 32/)
    })

    test('it names the scale it was given', async () => {
        await expect(trackAtlas().load(image(), { ...good(), meta: { scale: 'big' } } as never)).rejects.toThrow(
            /^Perseon - .*scale.*"big"/,
        )
    })

    test('an <img> that failed to load is named as such, not as a frame outside an empty image', async () => {
        await expect(trackAtlas().load(new FakeImage(0, 0).asElement(), good())).rejects.toThrow(
            /^Perseon - The <img> .*failed to load/,
        )
    })

    test('a load refused for its data does not cancel a good load in flight', async () => {
        let release!: () => void
        env.serve('/slow.png', { gate: new Promise<void>((resolve) => (release = resolve)) })
        const atlas = trackAtlas()

        const slow = atlas.load('/slow.png', good())
        await expect(atlas.load(image(), withFrame({ rotated: true }))).rejects.toThrow(/rotat/)
        release()
        await slow

        expect(atlas.frameIds).toEqual(['spark'])
    })

    test('the data are checked before the image is asked for', async () => {
        await expect(trackAtlas().load('/atlas.png', withFrame({ rotated: true }))).rejects.toThrow(/rotat/)

        expect(env.fetch).not.toHaveBeenCalled()
    })
})

describe('images an atlas refuses', () => {
    test.each([
        ['a number', 7],
        ['null', null],
        ['undefined', undefined],
        ['an object that is not an image', { width: 64, height: 32 }],
    ])('%s', async (_name, bad) => {
        const atlas = await loaded()

        await expect(atlas.load(bad as never, good())).rejects.toThrow()

        stillThere(atlas)
    })

    test('an ImageBitmap of the page: WebGL would not premultiply it on upload, and the edges would come out dark', async () => {
        const atlas = await loaded()

        await expect(atlas.load(new FakeImageBitmap(64, 32) as never, good())).rejects.toThrow()

        stillThere(atlas)
    })

    test('a URL that answers with an error status names the status, and nothing is published', async () => {
        env.serve('/missing.png', { status: 404 })
        const atlas = await loaded()

        await expect(atlas.load('/missing.png', good())).rejects.toThrow(/404/)

        stillThere(atlas)
        expect(env.createImageBitmap).not.toHaveBeenCalled()
    })

    test('a URL that cannot be fetched at all rejects with what fetch threw', async () => {
        env.fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'))
        const atlas = await loaded()

        await expect(atlas.load('/offline.png', good())).rejects.toThrow('Failed to fetch')

        stillThere(atlas)
    })

    test('bytes that do not decode reject, and leave the atlas as it was', async () => {
        env.serve('/broken.png', { undecodable: true })
        const atlas = await loaded()

        await expect(atlas.load('/broken.png', good())).rejects.toThrow()

        stillThere(atlas)
        expect(env.bitmaps).toHaveLength(0)
    })

    test('an element that fails to decode rejects', async () => {
        const element = new FakeImage(64, 32, { complete: false })
        element.decode.mockRejectedValueOnce(new DOMException('The image is broken', 'EncodingError'))
        const atlas = await loaded()

        await expect(atlas.load(element.asElement(), good())).rejects.toThrow()

        stillThere(atlas)
    })
})

describe('what a failed load gives back', () => {
    test('the bitmap it decoded is closed when the data turn out to be invalid', async () => {
        const atlas = trackAtlas()

        await expect(atlas.load('/atlas.png', withFrame({ rotated: true }))).rejects.toThrow()

        // Whether the data are checked before or after the image is decoded, no bitmap is left open.
        for (const bitmap of env.bitmaps) expect(bitmap.close).toHaveBeenCalledTimes(1)
        expect(atlas.frameIds).toEqual([])
    })

    test('the bitmap is closed when a frame falls outside it, whose size only the decoded image knows', async () => {
        env.serve('/small.png', { width: 8, height: 8 })
        const atlas = trackAtlas()

        await expect(atlas.load('/small.png', good())).rejects.toThrow()

        expect(env.bitmaps[0].close).toHaveBeenCalledTimes(1)
        expect(atlas.frameIds).toEqual([])
    })

    test('the bitmap of the atlas that was already loaded is not closed by a load that failed', async () => {
        const atlas = trackAtlas()
        await atlas.load('/a.png', good())
        const first = env.bitmaps[0]

        await expect(atlas.load('/b.png', withFrame({ trimmed: true }))).rejects.toThrow()

        expect(first.close).not.toHaveBeenCalled()
        for (const bitmap of env.bitmaps.slice(1)) expect(bitmap.close).toHaveBeenCalledTimes(1)
        stillThere(atlas)
    })

    test('an atlas that never loaded anything has nothing published after a failure', async () => {
        const atlas = trackAtlas()

        await expect(atlas.load(image(), { frames: {} } as never)).rejects.toThrow()

        expect(atlas.frameIds).toEqual([])
        expect(atlas.hasFrame('spark')).toBe(false)
    })
})
