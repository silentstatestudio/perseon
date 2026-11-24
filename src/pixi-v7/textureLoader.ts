import { Assets, Texture } from 'pixi.js'

/**
 * Resolve the texture a scene names.
 *
 * Every string source is a **cache id**, with no exceptions: an animation names
 * resources the host registered beforehand — `ParticleAnimationOptions` says as
 * much, and this is where it holds — so a source resolves against `Assets.cache`
 * and against nothing else. (`Assets` is part of PixiJS from 7.0 on, which is
 * the whole of this adapter's peer range.) An id the cache does not know becomes
 * `Texture.EMPTY`: one particle type pointing at a frame that is no longer
 * published must not take an animation down, and a host that wants to report it
 * asks ahead of time against the same cache.
 *
 * A URL is not a special case, and used to be treated as one. In v7 that did
 * resolve — `Texture.from` takes a string it does not know for an image path —
 * which is worse than it sounds: it starts a network request from inside the
 * spawn path and hands back a texture that is not there yet. It also made the
 * same scene file behave differently on each adapter, since v8's `Texture.from`
 * reads the cache alone. What a host does instead is `await Assets.load(url)`,
 * after which the URL *is* a cache id and resolves here like every other source.
 *
 * A source that is not a string is not an id, so it resolves to nothing.
 */
export const textureFromSource = (source: unknown): Texture => {
    if (typeof source !== 'string') {
        return Texture.EMPTY
    }

    const textureSource = source.trim()

    if (!textureSource || !Assets.cache.has(textureSource)) {
        return Texture.EMPTY
    }

    // Read straight out of the cache the id was published to, rather than
    // through `Texture.from`, which asks a different question in each major: v7
    // reads its own legacy texture cache and takes a string it does not find
    // there for an image path — fabricating a texture that fetches nothing —
    // and v8 reads this cache but answers `undefined` instead of a texture.
    //
    // The type check is the other half: the cache is keyed by id and not by
    // type, so an atlas published under one of its own would otherwise take a
    // `Spritesheet` through a signature promising a `Texture`.
    const cached: unknown = Assets.cache.get(textureSource)
    return cached instanceof Texture ? cached : Texture.EMPTY
}
