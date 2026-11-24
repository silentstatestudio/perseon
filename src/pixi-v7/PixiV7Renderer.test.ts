import { afterEach, describe, expect, test } from 'vitest'
import * as pixi from 'pixi.js'
import { Assets, Container, Texture } from 'pixi.js'
import { PixiV7Renderer } from './PixiV7Renderer'
import { textureFromSource } from './textureLoader'
import type { ITextureRef } from '../core/rendering'

/**
 * Texture resolution and node bookkeeping on v7 — see `vitest.workspace.ts` for
 * the remap that puts a real v7 `Assets` cache behind these calls.
 *
 * The logic mirrors the v8 renderer's, which is exactly why it is worth running
 * here: what differs is the Pixi cache underneath, and v7's is a different
 * object with different clean-up rules.
 */
const CACHE_ID = '__v7_renderer_test_frame__'

/**
 * v7-only names, reached through one cast: `tsc` resolves `pixi.js` to the
 * installed v8, which has neither `Texture.fromBuffer` nor `BaseTexture` at all.
 */
const v7 = pixi as unknown as {
    Texture: {
        fromBuffer(buffer: Uint8Array, width: number, height: number): ITextureRef
        removeFromCache(id: string): unknown
    }
    BaseTexture: { removeFromCache(id: string): unknown }
}

/** A texture identifiable by its size, standing in for one frame of an atlas. */
const atlasFrame = (width: number): ITextureRef => v7.Texture.fromBuffer(new Uint8Array(width * 4 * 4), width, 4)

const forgetFrame = () => {
    if (Assets.cache.has(CACHE_ID)) Assets.cache.remove(CACHE_ID)
    // v7's `Assets.cache.remove` leaves the global texture caches populated, and
    // the next `set` under the same id warns about it. Publishing a second atlas
    // over one id is the whole point of the test below, so clear those too.
    v7.Texture.removeFromCache(CACHE_ID)
    v7.BaseTexture.removeFromCache(CACHE_ID)
}

const publishFrame = (texture: ITextureRef) => {
    forgetFrame()
    Assets.cache.set(CACHE_ID, texture)
}

afterEach(forgetFrame)

describe('PixiV7Renderer resolves textures through the v7 asset cache', () => {
    // Same silent failure the v8 renderer guards against: one renderer serves
    // the whole app, so it outlives the atlas it memoized ids from.
    test('a source is memoized, and clearing is what lets a republished atlas be seen', () => {
        publishFrame(atlasFrame(8))
        const renderer = new PixiV7Renderer()

        expect(renderer.resolveTexture(CACHE_ID).width).toBe(8)

        publishFrame(atlasFrame(16))
        expect(renderer.resolveTexture(CACHE_ID).width).toBe(8)

        renderer.clearTextureCache()
        expect(renderer.resolveTexture(CACHE_ID).width).toBe(16)

        renderer.destroy()
    })

    // A bare id is an atlas frame the host was supposed to publish. Letting
    // `Texture.from` build one anyway would hand back a texture that never
    // loads, so an unpublished id draws nothing instead.
    test('an id the host never published resolves to nothing, not to a pending texture', () => {
        expect(textureFromSource(CACHE_ID)).toBe(Texture.EMPTY)
        expect(textureFromSource('   ')).toBe(Texture.EMPTY)
        expect(textureFromSource(42)).toBe(Texture.EMPTY)
    })

    test('a published id resolves to the texture behind it', () => {
        const frame = atlasFrame(8)
        publishFrame(frame)

        expect(textureFromSource(CACHE_ID)).toBe(frame)
        expect(textureFromSource(` ${CACHE_ID} `)).toBe(frame)
    })
})

/**
 * The roots the renderer is still holding. Reached through a cast because the
 * list has no public surface and no behavioral one either: `destroy` is
 * idempotent, so a renderer that never let go of a destroyed root would still
 * tear down cleanly — while growing an array for the life of the app, one
 * entry per playback ever created. The leak is only visible as this state.
 */
const trackedRoots = (renderer: PixiV7Renderer): unknown[] => (renderer as unknown as { _nodes: unknown[] })._nodes

describe('PixiV7Renderer tracks the nodes it hands out', () => {
    test('destroying the renderer destroys the roots it created', () => {
        const world = new Container()
        const renderer = new PixiV7Renderer()
        const first = renderer.createRootNode()
        const second = renderer.createRootNode()
        first.mount(world)
        second.mount(world)

        expect(trackedRoots(renderer)).toHaveLength(2)

        renderer.destroy()

        expect(world.children).toHaveLength(0)
        expect(trackedRoots(renderer)).toHaveLength(0)
    })

    // The engine destroys its own root when a playback is discarded, and one
    // renderer serves the whole app: a root it kept after that would never be
    // collected.
    test('a root the engine destroyed is let go of', () => {
        const renderer = new PixiV7Renderer()
        const discarded = renderer.createRootNode()
        const kept = renderer.createRootNode()

        discarded.destroy()

        expect(trackedRoots(renderer)).toEqual([kept])
        expect(() => renderer.destroy()).not.toThrow()
    })

    // Only roots are the renderer's to track. An emitter's node releases into
    // its own root's list, so a playback with emitters is still one entry here.
    test('the child nodes of a root are not tracked as roots', () => {
        const renderer = new PixiV7Renderer()
        const root = renderer.createRootNode()
        root.createChildNode()
        root.createChildNode()

        expect(trackedRoots(renderer)).toEqual([root])

        renderer.destroy()
    })
})
