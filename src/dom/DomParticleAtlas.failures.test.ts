import { describe, expect, test } from 'vitest'
import { EMPTY_TEXTURE_REF } from '../core/rendering'
import { atlasData, flush, trackAtlas, trackRenderer, useDom } from './domTestSupport'

/**
 * What `DomParticleAtlas.load` does when something is wrong, and when two loads overlap. A load that fails
 * publishes nothing: what the atlas had stays published, the `blob:` URL made for the call is revoked, and the
 * promise rejects with what failed. Data that fail the check are refused before the image is asked for, so they
 * do not cancel a load already in flight. A load overtaken by a later `load` or by `destroy` publishes nothing.
 */
const env = useDom()

const data = (...ids: string[]) =>
    atlasData(Object.fromEntries(ids.map((id) => [id, [0, 0, 8, 8] as [number, number, number, number]])))
const resolved = (id: string) => trackRenderer().resolveTexture(id)

describe('data that are not an atlas', () => {
    test.each([
        ['nothing', undefined, /frames.*meta/],
        ['a string', 'atlas', /frames.*meta/],
        ['no frames', { meta: {} }, /frames.*meta/],
        ['no meta', { frames: {} }, /frames.*meta/],
        ['frames that are a list', { frames: [], meta: {} }, /frames.*meta/],
        ['a frame that is not an object', { frames: { a: 3 }, meta: {} }, /"a" is not an object/],
        [
            'a rotated frame',
            { frames: { a: { frame: { x: 0, y: 0, w: 1, h: 1 }, rotated: true } }, meta: {} },
            /"a" is rotated/,
        ],
        [
            'a trimmed frame',
            { frames: { a: { frame: { x: 0, y: 0, w: 1, h: 1 }, trimmed: true } }, meta: {} },
            /"a" is trimmed/,
        ],
        ['a frame with no rectangle', { frames: { a: {} }, meta: {} }, /"a" needs a "frame"/],
        [
            'a negative corner',
            { frames: { a: { frame: { x: -1, y: 0, w: 1, h: 1 } } }, meta: {} },
            /"a" needs a "frame"/,
        ],
        [
            'an empty rectangle',
            { frames: { a: { frame: { x: 0, y: 0, w: 0, h: 1 } } }, meta: {} },
            /"a" needs a "frame"/,
        ],
        [
            'a rectangle with no number',
            { frames: { a: { frame: { x: 0, y: 0, w: 'x', h: 1 } } }, meta: {} },
            /"a" needs a "frame"/,
        ],
        ['a scale of zero', { frames: {}, meta: { scale: 0 } }, /meta\.scale must be a positive number/],
        [
            'a scale that is not a number',
            { frames: {}, meta: { scale: 'big' } },
            /meta\.scale must be a positive number/,
        ],
    ])('%s is refused with the name of what fails, before the image is asked for', async (_name, bad, message) => {
        const atlas = trackAtlas()

        await expect(atlas.load('/fx/atlas.png', bad as never)).rejects.toThrow(message)
        await expect(atlas.load(env.blob(), bad as never)).rejects.toThrow(/^Perseon - /)

        expect(env.fetch).not.toHaveBeenCalled()
        expect(env.createObjectURL).not.toHaveBeenCalled()
        expect(atlas.frameIds).toEqual([])
    })

    test('data that fail do not cancel a load in flight that is fine', async () => {
        let release!: () => void
        env.serve('/slow.png', { gate: new Promise<void>((resolve) => (release = resolve)) })
        const atlas = trackAtlas()
        const loading = atlas.load('/slow.png', data('spark'))

        await expect(atlas.load('/other.png', { frames: 3, meta: {} } as never)).rejects.toThrow(/^Perseon - /)
        release()
        await loading

        expect(atlas.frameIds).toEqual(['spark'])
    })

    test('a frame that falls outside the image names the frame and both sizes, and publishes nothing of the call', async () => {
        const atlas = trackAtlas()
        await atlas.load(env.blob(16, 16), data('ok'))

        await expect(
            atlas.load(env.blob(16, 16), atlasData({ fine: [0, 0, 8, 8], big: [0, 0, 32, 16] })),
        ).rejects.toThrow(/"big" \(0, 0, 32 by 16\) falls outside the image of 16 by 16 pixels/)

        // What the atlas had stays published, and the URL made for the failed call is revoked.
        expect(atlas.frameIds).toEqual(['ok'])
        expect(resolved('fine')).toBe(EMPTY_TEXTURE_REF)
        expect(env.revokedUrls).toEqual([env.objectUrls[1]])
    })
})

describe('an image that does not arrive', () => {
    test('a fetch that answers with an error status rejects with the status, and publishes nothing', async () => {
        env.serve('/fx/missing.png', { status: 404 })
        const atlas = trackAtlas()

        await expect(atlas.load('/fx/missing.png', data('spark'))).rejects.toThrow(/^Perseon - .*404/)

        expect(atlas.frameIds).toEqual([])
        expect(resolved('spark')).toBe(EMPTY_TEXTURE_REF)
        expect(env.createObjectURL).not.toHaveBeenCalled()
    })

    test('a fetch that fails keeps what the atlas had', async () => {
        const atlas = trackAtlas()
        await atlas.load(env.blob(), data('spark'))
        env.serve('/fx/broken.png', { status: 500 })

        await expect(atlas.load('/fx/broken.png', data('ember'))).rejects.toThrow(/500/)

        expect(atlas.frameIds).toEqual(['spark'])
        expect(env.revokedUrls).toEqual([])
    })

    test('bytes that do not decode reject, revoke the URL made for them, and publish nothing', async () => {
        env.serve('/fx/bad.png', { undecodable: true })
        const atlas = trackAtlas()

        await expect(atlas.load('/fx/bad.png', data('spark'))).rejects.toThrow()

        expect(atlas.frameIds).toEqual([])
        expect(env.revokedUrls).toEqual(env.objectUrls)
        expect(env.objectUrls).toHaveLength(1)
    })

    test('a failed load leaves the atlas able to load again', async () => {
        env.serve('/fx/bad.png', { undecodable: true })
        const atlas = trackAtlas()
        await atlas.load('/fx/bad.png', data('spark')).catch(() => undefined)

        await atlas.load(env.blob(), data('ember'))

        expect(atlas.frameIds).toEqual(['ember'])
    })
})

describe('loads that overlap', () => {
    test('a load that is superseded publishes nothing and revokes its URL, even when it ends after the one that replaced it', async () => {
        let release!: () => void
        env.serve('/slow.png', { gate: new Promise<void>((resolve) => (release = resolve)) })
        const atlas = trackAtlas()

        const slow = atlas.load('/slow.png', data('spark'))
        await atlas.load(env.blob(), data('ember'))
        release()
        await slow.catch(() => undefined)

        expect(atlas.frameIds).toEqual(['ember'])
        expect(resolved('spark')).toBe(EMPTY_TEXTURE_REF)
        expect(env.objectUrls).toHaveLength(2)
        // The URL of the slow load is the second one handed out, and the only one revoked: the other is in use.
        expect(env.revokedUrls).toEqual([env.objectUrls[1]])
    })

    test('destroying the atlas during a load: the load publishes nothing, resolves, and revokes its URL', async () => {
        let release!: () => void
        env.serve('/slow.png', { gate: new Promise<void>((resolve) => (release = resolve)) })
        const atlas = trackAtlas()

        const loading = atlas.load('/slow.png', data('spark'))
        atlas.destroy()
        release()

        await expect(loading).resolves.toBeUndefined()
        expect(atlas.frameIds).toEqual([])
        expect(resolved('spark')).toBe(EMPTY_TEXTURE_REF)
        expect(env.objectUrls).toHaveLength(1)
        expect(env.revokedUrls).toEqual(env.objectUrls)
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
        await flush()
        expect(atlas.frameIds).toEqual([])

        releaseLate()
        await late

        expect(atlas.frameIds).toEqual(['spark'])
    })
})
