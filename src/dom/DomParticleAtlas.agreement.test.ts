import { describe, expect, test } from 'vitest'
import { WebGLParticleAtlas } from '../webgl/WebGLParticleAtlas'
import { DomParticleAtlas } from './index'

/**
 * `DomParticleAtlas` and `WebGLParticleAtlas` read the same JSON, so a page that moves from one adapter to the
 * other must hear the same thing about data that are wrong. The two readers are separate code, so this test
 * hands the same bad data to both and requires the same message from each: if one changes, the other must.
 *
 * Only what is refused before the image is asked for can be compared here: it needs no image.
 */
const BAD_DATA: Array<[string, unknown]> = [
    ['no data', undefined],
    ['data that are not an object', 'atlas'],
    ['no frames', { meta: {} }],
    ['no meta', { frames: {} }],
    ['frames that are a list', { frames: [], meta: {} }],
    ['a frame that is not an object', { frames: { a: 3 }, meta: {} }],
    ['a rotated frame', { frames: { a: { frame: { x: 0, y: 0, w: 1, h: 1 }, rotated: true } }, meta: {} }],
    ['a trimmed frame', { frames: { a: { frame: { x: 0, y: 0, w: 1, h: 1 }, trimmed: true } }, meta: {} }],
    ['a frame with no rectangle', { frames: { a: {} }, meta: {} }],
    ['a negative corner', { frames: { a: { frame: { x: -1, y: 0, w: 1, h: 1 } } }, meta: {} }],
    ['an empty rectangle', { frames: { a: { frame: { x: 0, y: 0, w: 1, h: 0 } } }, meta: {} }],
    [
        'a rectangle that is not made of numbers',
        { frames: { a: { frame: { x: 0, y: 0, w: Infinity, h: 1 } } }, meta: {} },
    ],
    ['a scale of zero', { frames: {}, meta: { scale: 0 } }],
    ['a negative scale', { frames: {}, meta: { scale: -2 } }],
    ['a scale that is not a number', { frames: {}, meta: { scale: 'big' } }],
]

async function messageOf(load: () => Promise<void>): Promise<string> {
    try {
        await load()
    } catch (error) {
        return (error as Error).message
    }
    return 'it did not fail'
}

describe('the data of an atlas, read by the DOM atlas and by the WebGL one', () => {
    test.each(BAD_DATA)('%s: both refuse it with the same message', async (_name, bad) => {
        const dom = new DomParticleAtlas()
        const webgl = new WebGLParticleAtlas()

        const fromDom = await messageOf(() => dom.load('/fx/atlas.png', bad as never))
        const fromWebgl = await messageOf(() => webgl.load('/fx/atlas.png', bad as never))

        expect(fromWebgl).toMatch(/^Perseon - /)
        expect(fromDom).toBe(fromWebgl)
    })
})
