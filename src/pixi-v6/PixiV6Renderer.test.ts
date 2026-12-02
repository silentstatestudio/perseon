import { afterEach, describe, expect, test } from 'vitest'
import { Container, Texture } from 'pixi.js'
import { PixiV6Renderer } from './PixiV6Renderer'
import { textureFromSource } from './textureLoader'
import { PixiV7RendererCapabilities } from '../pixi-v7/PixiV7RendererCapabilities'
import { textureCache, v6 } from './pixi6TestSupport'
import type { ITextureRef } from '../core/rendering'

/**
 * Texture resolution and node bookkeeping on PixiJS 6 — see `vitest.workspace.ts` for the remap
 * that puts the real v6 texture cache behind these calls.
 *
 * The logic mirrors the v7 and v8 renderers', which is why it is worth running here: what
 * differs is the cache underneath, and PixiJS 6's is `utils.TextureCache`.
 */
const CACHE_ID = '__v6_renderer_test_frame__'

/** A texture identifiable by its size, standing in for one frame of an atlas. */
const atlasFrame = (width: number): ITextureRef => v6.Texture.fromBuffer(new Uint8Array(width * 4 * 4), width, 4)

const forgetFrame = () => {
    delete textureCache()[CACHE_ID]
}

const publishFrame = (texture: ITextureRef) => {
    forgetFrame()
    v6.Texture.addToCache(texture, CACHE_ID)
}

afterEach(forgetFrame)

describe('PixiV6Renderer resolves textures through the v6 texture cache', () => {
    // The same silent failure the other renderers guard against: one renderer serves
    // the whole app, so it outlives the atlas it memoized ids from.
    test('a source is memoized, and clearing is what lets a republished atlas be seen', () => {
        publishFrame(atlasFrame(8))
        const renderer = new PixiV6Renderer()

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

    // The renderer is built over the loader of this entry, not over a lookup of another PixiJS major.
    test('the renderer resolves through the same lookup the loader exports', () => {
        const frame = atlasFrame(8)
        publishFrame(frame)
        const renderer = new PixiV6Renderer()

        expect(renderer.resolveTexture(CACHE_ID)).toBe(textureFromSource(CACHE_ID))
        expect(renderer.resolveTexture('never-published')).toBe(Texture.EMPTY)

        renderer.destroy()
    })
})

/**
 * The roots the renderer is still holding. Reached through a cast because the
 * list has no public surface and no behavioral one either: `destroy` is
 * idempotent, so a renderer that never let go of a destroyed root would still
 * tear down cleanly — while growing an array for the life of the app, one
 * entry per playback ever created. The leak is only visible as this state.
 */
const trackedRoots = (renderer: PixiV6Renderer): unknown[] => (renderer as unknown as { _nodes: unknown[] })._nodes

describe('PixiV6Renderer tracks the nodes it hands out', () => {
    test('destroying the renderer destroys the roots it created', () => {
        const world = new Container()
        const renderer = new PixiV6Renderer()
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
        const renderer = new PixiV6Renderer()
        const discarded = renderer.createRootNode()
        const kept = renderer.createRootNode()

        discarded.destroy()

        expect(trackedRoots(renderer)).toEqual([kept])
        expect(() => renderer.destroy()).not.toThrow()
    })

    // Only roots are the renderer's to track. An emitter's node releases into
    // its own root's list, so a playback with emitters is still one entry here.
    test('the child nodes of a root are not tracked as roots', () => {
        const renderer = new PixiV6Renderer()
        const root = renderer.createRootNode()
        root.createChildNode()
        root.createChildNode()

        expect(trackedRoots(renderer)).toEqual([root])

        renderer.destroy()
    })
})

describe('PixiV6Renderer declares the same limits as the PixiJS 7 one', () => {
    test('its capabilities are the shared ones: five real blend modes, the rest unsupported', () => {
        const renderer = new PixiV6Renderer()

        expect(renderer.capabilities).toBeInstanceOf(PixiV7RendererCapabilities)

        renderer.destroy()
    })
})
