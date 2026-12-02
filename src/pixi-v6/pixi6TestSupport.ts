import * as pixi from 'pixi.js'
import { vi } from 'vitest'
import type { ITextureRef } from '../core/rendering'

/**
 * What the PixiJS 6 tests share: the names PixiJS 6 has and PixiJS 8 does not, reached through
 * one cast because `tsc` resolves `pixi.js` to the installed v8, and the one stand-in for the
 * network. Everything else in these tests is the real PixiJS 6.
 */

/** A PixiJS 6 texture, as far as these tests look at it. */
export interface V6Texture extends ITextureRef {
    baseTexture: V6BaseTexture | null
    textureCacheIds: string[] | null
    destroy(destroyBase?: boolean): void
}

/** A PixiJS 6 base texture, as far as these tests look at it. */
export interface V6BaseTexture {
    destroyed: boolean
    cacheId: string | null
    textureCacheIds: string[] | null
    resource: { url?: string } | null
}

export const v6 = pixi as unknown as {
    Texture: {
        fromBuffer(buffer: Uint8Array, width: number, height: number): V6Texture
        addToCache(texture: unknown, id: string): void
        removeFromCache(texture: unknown): unknown
        fromURL(url: string): Promise<V6Texture>
        from(source: unknown): unknown
    }
    BaseTexture: {
        addToCache(baseTexture: unknown, id: string): void
        removeFromCache(baseTexture: unknown): unknown
    }
    Spritesheet: new (
        texture: unknown,
        data: unknown,
    ) => {
        parse(): Promise<unknown>
        destroy(destroyBase?: boolean): void
        textures: Record<string, V6Texture>
        resolution: number
    }
    utils: {
        TextureCache: Record<string, V6Texture | undefined>
        BaseTextureCache: Record<string, V6BaseTexture | undefined>
    }
}

export const textureCache = () => v6.utils.TextureCache
export const baseTextureCache = () => v6.utils.BaseTextureCache

/** Take `id` out of both caches, as a test cleans up after itself. */
export const forgetId = (id: string) => {
    delete textureCache()[id]
    delete baseTextureCache()[id]
}

/** A real PixiJS 6 texture with no image behind it, as `Texture.fromBuffer` makes it. */
export const anImage = (): V6Texture => v6.Texture.fromBuffer(new Uint8Array(4 * 4 * 4), 4, 4)

/**
 * Whether a texture can still be drawn from. PixiJS 6 has no `destroyed` flag on a `Texture`:
 * destroying one drops its base texture reference, and destroying the image destroys the base.
 */
export const isLive = (texture: object | undefined): boolean => {
    const base = (texture as { baseTexture?: { destroyed: boolean } | null } | undefined)?.baseTexture
    return base !== undefined && base !== null && !base.destroyed
}

/** Spritesheet data with one 2x2 frame per id. */
export const atlasData = (...frameIds: string[]) =>
    ({
        frames: Object.fromEntries(frameIds.map((id) => [id, { frame: { x: 0, y: 0, w: 2, h: 2 } }])),
        meta: { scale: 1 },
    }) as never

/** Data whose second frame cannot be read: the parse fails after the first one was made. */
export const halfReadableData = (firstId: string, secondId: string) =>
    ({
        frames: { [firstId]: { frame: { x: 0, y: 0, w: 2, h: 2 } }, [secondId]: null },
        meta: { scale: 1 },
    }) as never

/**
 * A texture filed under `url` exactly as `Texture.from(url)` files the one it makes: its base texture
 * has the URL as `cacheId` and as `resource.url`, and both are in their caches under it. Only the
 * pixels are missing.
 */
export const filedUnderUrl = (url: string): V6Texture => {
    const texture = anImage()
    const base = texture.baseTexture as V6BaseTexture
    base.cacheId = url
    ;(base.resource as { url?: string }).url = url
    v6.BaseTexture.addToCache(base, url)
    v6.Texture.addToCache(texture, url)
    return texture
}

/** Every image a stubbed `Texture.fromURL` made, in order. */
export const fetched: V6Texture[] = []

/**
 * `Texture.fromURL` as PixiJS 6 does it, minus the network: the texture is put in the cache
 * under its URL **when the call is made**, before the image has loaded, and a second call for
 * the same URL gets the same texture.
 */
export const loadInto = (url: string): V6Texture => {
    const held = textureCache()[url]
    if (held !== undefined) return held
    const texture = filedUnderUrl(url)
    fetched.push(texture)
    return texture
}

/** `Texture.fromURL` resolving at once with the cached texture of the URL. */
export const stubFromUrl = () => vi.spyOn(v6.Texture, 'fromURL').mockImplementation(async (url) => loadInto(url))

/** `Texture.fromURL` failing the way PixiJS 6 does: the broken texture is already in the cache. */
export const stubFailingFromUrl = (error: Error = new Error('network')) =>
    vi.spyOn(v6.Texture, 'fromURL').mockImplementation(async (url) => {
        loadInto(url)
        throw error
    })

/**
 * `Texture.fromURL` whose **first** call stays pending until `release()`, and whose later
 * calls resolve at once. The first call puts its texture in the cache straight away.
 */
export const stubSlowFirstFromUrl = () => {
    let release: () => void = () => undefined
    const spy = vi.spyOn(v6.Texture, 'fromURL')
    spy.mockImplementationOnce((url) => {
        const texture = loadInto(url)
        return new Promise((resolve) => {
            release = () => resolve(texture)
        })
    }).mockImplementation(async (url) => loadInto(url))
    return { spy, release: () => release() }
}
