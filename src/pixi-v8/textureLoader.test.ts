import { afterEach, describe, expect, test } from 'vitest'
import { Assets, Texture, TextureSource } from 'pixi.js'
import { textureFromSource } from './textureLoader'

const FRAME_ID = '__loader_test_frame__'
const IMAGE_URL = 'https://example.test/spark.png'
const SHEET_ID = '__loader_test_sheet__'
const DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const publish = (id: string, value: unknown) => {
    if (Assets.cache.has(id)) Assets.cache.remove(id)
    Assets.cache.set(id, value)
}

const aTexture = () => new Texture({ source: new TextureSource({ width: 4, height: 4 }) })

afterEach(() => {
    for (const id of [FRAME_ID, SHEET_ID, IMAGE_URL, DATA_URL]) {
        if (Assets.cache.has(id)) Assets.cache.remove(id)
    }
})

describe('textureFromSource', () => {
    test('a published id resolves to its texture', () => {
        const frame = aTexture()
        publish(FRAME_ID, frame)

        expect(textureFromSource(FRAME_ID)).toBe(frame)
    })

    test('an id nothing published is an empty texture, not a failure', () => {
        expect(textureFromSource('never-published')).toBe(Texture.EMPTY)
    })

    // The defect this contract exists to close: a URL used to skip the cache
    // check on the promise that the loader would fetch it. In v8 it cannot —
    // `Texture.from(string)` reads the cache alone — so the promise resolved to
    // `undefined` through a signature saying `Texture`, and that `undefined`
    // reached the render group as if it were one.
    test.each([
        ['an http URL', IMAGE_URL],
        ['a data URL', DATA_URL],
    ])('%s that was never loaded is an empty texture, never undefined', (_case, source) => {
        const resolved = textureFromSource(source)

        expect(resolved).toBe(Texture.EMPTY)
        expect(resolved).toBeDefined()
    })

    test('a URL the host loaded first resolves like any other id', () => {
        const loaded = aTexture()
        publish(IMAGE_URL, loaded)

        expect(textureFromSource(IMAGE_URL)).toBe(loaded)
    })

    test('an id holding something that is not a texture is refused', () => {
        publish(SHEET_ID, { frames: {}, textures: {} })

        expect(textureFromSource(SHEET_ID)).toBe(Texture.EMPTY)
    })

    test.each([
        ['an empty source', ''],
        ['a source of spaces', '   '],
    ])('%s is an empty texture', (_case, source) => {
        expect(textureFromSource(source)).toBe(Texture.EMPTY)
    })

    test('a source that is not a string is an empty texture', () => {
        expect(textureFromSource(new TextureSource({ width: 8, height: 8 }))).toBe(Texture.EMPTY)
        expect(textureFromSource(42)).toBe(Texture.EMPTY)
    })
})
