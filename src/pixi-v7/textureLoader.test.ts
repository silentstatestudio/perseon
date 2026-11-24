import { afterEach, describe, expect, test } from 'vitest'
import * as pixi from 'pixi.js'
import { Assets, Texture } from 'pixi.js'
import { textureFromSource } from './textureLoader'
import type { ITextureRef } from '../core/rendering'

/**
 * The loader against a **real v7 `Assets` cache** — see `vitest.workspace.ts`
 * for the remap. Worth its own file per adapter, because the rule under test is
 * exactly the one the two majors used to disagree on.
 */

/**
 * v7-only names, reached through one cast: `tsc` resolves `pixi.js` to the
 * installed v8, which has no `Texture.fromBuffer`.
 */
const v7 = pixi as unknown as {
    Texture: { fromBuffer(buffer: Uint8Array, width: number, height: number): ITextureRef }
}

const FRAME_ID = '__loader_test_frame__'
const IMAGE_URL = 'https://example.test/spark.png'
const SHEET_ID = '__loader_test_sheet__'
const DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const aTexture = () => v7.Texture.fromBuffer(new Uint8Array(4 * 4 * 4), 4, 4) as never

const publish = (id: string, value: unknown) => {
    if (Assets.cache.has(id)) Assets.cache.remove(id)
    Assets.cache.set(id, value)
}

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

    // The divergence this contract closes. v7's `Texture.from` takes a string it
    // does not know for an image path, so a URL used to resolve here — starting
    // a request from inside the spawn path, and answering the same scene file
    // differently than v8, where it resolved to `undefined`.
    test.each([
        ['an http URL', IMAGE_URL],
        ['a data URL', DATA_URL],
    ])('%s that was never loaded is an empty texture, not a fetch', (_case, source) => {
        expect(textureFromSource(source)).toBe(Texture.EMPTY)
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
})
