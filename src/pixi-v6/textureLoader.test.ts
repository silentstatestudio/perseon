import { afterEach, describe, expect, test, vi } from 'vitest'
import * as pixi from 'pixi.js'
import { Texture } from 'pixi.js'
import { textureFromSource } from './textureLoader'
import type { ITextureRef } from '../core/rendering'

/**
 * The loader against the **real PixiJS 6 texture cache** — see `vitest.workspace.ts` for the
 * remap that puts it behind these imports. Only the names PixiJS 6 has and PixiJS 8 does not
 * are reached through one cast, because `tsc` resolves `pixi.js` to the installed v8.
 *
 * The rule under test: an id is looked up in `utils.TextureCache` and nowhere else, and a
 * lookup never starts a request. `Texture.from` would do both, which is why it is never called.
 */
const v6 = pixi as unknown as {
    Texture: {
        fromBuffer(buffer: Uint8Array, width: number, height: number): ITextureRef
        addToCache(texture: unknown, id: string): void
        from(source: unknown): unknown
        fromURL(url: string): Promise<unknown>
    }
    utils: { TextureCache: Record<string, unknown> }
}

const FRAME_ID = '__loader_test_frame__'
const IMAGE_URL = 'https://example.test/spark.png'
const SHEET_ID = '__loader_test_sheet__'
const DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const aTexture = () => v6.Texture.fromBuffer(new Uint8Array(4 * 4 * 4), 4, 4) as never

const publish = (id: string, texture: unknown) => {
    delete v6.utils.TextureCache[id]
    v6.Texture.addToCache(texture, id)
}

afterEach(() => {
    vi.restoreAllMocks()
    for (const id of [FRAME_ID, SHEET_ID, IMAGE_URL, DATA_URL]) delete v6.utils.TextureCache[id]
})

describe('textureFromSource on PixiJS 6', () => {
    test('a published id resolves to its texture', () => {
        const frame = aTexture()
        publish(FRAME_ID, frame)

        expect(textureFromSource(FRAME_ID)).toBe(frame)
    })

    test('an id nothing published is an empty texture, not a failure', () => {
        expect(textureFromSource('never-published')).toBe(Texture.EMPTY)
    })

    // `Texture.from` takes a string it does not know for an image path, so a URL would start a
    // request from inside the spawn path. A lookup must not: it answers the same scene file the
    // same way on every PixiJS major.
    test.each([
        ['an http URL', IMAGE_URL],
        ['a data URL', DATA_URL],
    ])('%s that was never loaded is an empty texture, not a fetch', (_case, source) => {
        const from = vi.spyOn(v6.Texture, 'from')
        const fromURL = vi.spyOn(v6.Texture, 'fromURL')

        expect(textureFromSource(source)).toBe(Texture.EMPTY)

        expect(from).not.toHaveBeenCalled()
        expect(fromURL).not.toHaveBeenCalled()
        expect(v6.utils.TextureCache[source]).toBeUndefined()
    })

    test('a URL the host loaded first resolves like any other id', () => {
        const loaded = aTexture()
        publish(IMAGE_URL, loaded)

        expect(textureFromSource(IMAGE_URL)).toBe(loaded)
    })

    test('an id holding something that is not a texture is refused', () => {
        v6.utils.TextureCache[SHEET_ID] = { frames: {}, textures: {} }

        expect(textureFromSource(SHEET_ID)).toBe(Texture.EMPTY)
    })

    test.each([
        ['an empty source', ''],
        ['a source of spaces', '   '],
        ['a number', 42],
        ['undefined', undefined],
        ['null', null],
        ['an object', { id: FRAME_ID }],
    ])('%s is an empty texture', (_case, source) => {
        expect(textureFromSource(source)).toBe(Texture.EMPTY)
    })

    test('the spaces around an id are ignored', () => {
        const frame = aTexture()
        publish(FRAME_ID, frame)

        expect(textureFromSource(` ${FRAME_ID} `)).toBe(frame)
    })
})
