import { Texture } from 'pixi.js'
import { textureCache } from './pixi6'

/**
 * Resolve the texture a scene names, on PixiJS 6.
 *
 * Every string source is a **cache id**, with no exceptions: an animation names resources the
 * host registered beforehand, so a source resolves against PixiJS 6's texture cache
 * (`utils.TextureCache`) and against nothing else. That is where `Spritesheet.parse` puts each
 * frame, where `Texture.from` and `Texture.fromURL` file an image under its URL, and where
 * `PixiV6ParticleAtlas` publishes its frames. An id the cache does not know becomes
 * `Texture.EMPTY`: one particle type pointing at a frame that is no longer published must not
 * take an animation down.
 *
 * A URL is not a special case: a lookup never starts a request. That is why `Texture.from` is
 * never called here, since it takes a string it does not know for an image path, creates a
 * texture for it and fetches it. A host loads the image first (`await Texture.fromURL(url)`),
 * after which the URL *is* a cache id and resolves like every other source.
 *
 * A source that is not a string is not an id, so it resolves to nothing.
 */
export const textureFromSource = (source: unknown): Texture => {
    if (typeof source !== 'string') {
        return Texture.EMPTY
    }

    const textureSource = source.trim()
    if (!textureSource) {
        return Texture.EMPTY
    }

    // The cache only ever holds textures, but two copies of pixi.js in one bundle would each
    // have their own `Texture` class: what this copy cannot draw resolves to nothing.
    const cached: unknown = textureCache()[textureSource]
    return cached instanceof Texture ? cached : Texture.EMPTY
}
