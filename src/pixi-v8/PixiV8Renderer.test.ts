import { afterEach, describe, expect, test } from 'vitest'
import { Assets, Texture, TextureSource } from 'pixi.js'
import { PixiV8Renderer } from './PixiV8Renderer'

const CACHE_ID = '__renderer_test_frame__'

/** A texture identifiable by its size, standing in for one frame of an atlas. */
const atlasFrame = (width: number) => new Texture({ source: new TextureSource({ width, height: 4 }) })

const publishFrame = (texture: Texture) => {
    if (Assets.cache.has(CACHE_ID)) Assets.cache.remove(CACHE_ID)
    Assets.cache.set(CACHE_ID, texture)
}

afterEach(() => {
    if (Assets.cache.has(CACHE_ID)) Assets.cache.remove(CACHE_ID)
})

describe('PixiV8Renderer texture memoization', () => {
    // The silent failure this exists for: one renderer serves the whole app, so
    // it outlives the atlas. Republish one and every memoized id still points at
    // a texture that has been destroyed — the animation runs and draws nothing.
    //
    // Both halves in one test on purpose: that a source is memoized at all is
    // only observable through the stale answer after a republish, since Pixi's
    // own cache hands back one Texture per id either way.
    test('a source is memoized, and clearing is what lets a republished atlas be seen', () => {
        publishFrame(atlasFrame(8))
        const renderer = new PixiV8Renderer()

        expect(renderer.resolveTexture(CACHE_ID).width).toBe(8)

        publishFrame(atlasFrame(16))
        expect(renderer.resolveTexture(CACHE_ID).width).toBe(8)

        renderer.clearTextureCache()
        expect(renderer.resolveTexture(CACHE_ID).width).toBe(16)

        renderer.destroy()
    })
})
