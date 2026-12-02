import * as pixi from 'pixi.js'
import type { Texture } from 'pixi.js'

/**
 * The parts of PixiJS 6 this adapter uses that PixiJS 8 does not have. The library is
 * type-checked against PixiJS 8, so they are written out here, once, and reached through
 * one cast.
 */
interface Pixi6Statics {
    Texture: {
        fromURL(url: string): Promise<Texture>
        addToCache(texture: Texture, id: string): void
        removeFromCache(texture: Texture | string): Texture | null
    }
    utils: {
        TextureCache: Record<string, Texture | undefined>
        BaseTextureCache: Record<string, Texture['baseTexture'] | undefined>
    }
}

/** The statics, once the installed `pixi.js` has been found to be PixiJS 6. */
let checked: Pixi6Statics | undefined

/**
 * Read when called, never when this module is imported: importing the entry while another
 * PixiJS major is installed (an editor that bundles every entry does) must not fail. The
 * first call checks the major once, so using the entry with PixiJS 7 or 8 says so instead of
 * failing on a missing name, or working on a cache nothing publishes to.
 */
const pixi6 = (): Pixi6Statics => {
    if (checked !== undefined) return checked
    if (!String(pixi.VERSION).startsWith('6.')) {
        throw new Error(
            `Perseon - @silentstatestudio/perseon/pixi-v6 is the adapter for PixiJS 6, and the pixi.js installed is ${String(pixi.VERSION)}. Import the entry of your PixiJS major: @silentstatestudio/perseon/pixi-v7 or @silentstatestudio/perseon/pixi-v8.`,
        )
    }
    checked = pixi as unknown as Pixi6Statics
    return checked
}

/**
 * PixiJS 6's global texture cache, `utils.TextureCache`: what `Texture.from` reads, where
 * `Spritesheet.parse` adds each frame it makes and where `Texture.fromURL` files an image
 * under its URL. It has no prototype, so any id can be looked up in it.
 */
export const textureCache = (): Record<string, Texture | undefined> => pixi6().utils.TextureCache

/**
 * PixiJS 6's global base texture cache, `utils.BaseTextureCache`: where `Texture.from` and
 * `Texture.fromURL` file the base texture of an image under its URL. No prototype either.
 */
export const baseTextureCache = (): Record<string, Texture['baseTexture'] | undefined> => pixi6().utils.BaseTextureCache

/**
 * Load an image with `Texture.fromURL`. PixiJS 6 puts the texture in the cache under the URL
 * as soon as the call is made, before the image has loaded, and leaves it there if it fails.
 */
export const loadTextureFromUrl = (url: string): Promise<Texture> => pixi6().Texture.fromURL(url)

/** `Texture.addToCache`: file `texture` under `id`, warning in the console if the id held something. */
export const addToCache = (texture: Texture, id: string): void => pixi6().Texture.addToCache(texture, id)

/**
 * `Texture.removeFromCache`. Given an id, removes whatever it holds. Given a texture, removes
 * it from the ids that still hold it and from no other.
 */
export const removeFromCache = (texture: Texture | string): void => {
    pixi6().Texture.removeFromCache(texture)
}
