import * as pixi from 'pixi.js'
import { Assets, Spritesheet } from 'pixi.js'
import type { Texture } from 'pixi.js'
import { parseInOneTurn } from './parseInOneTurn'
import type { PixiV7SpritesheetData } from './spritesheetData'

export type { PixiV7SpritesheetData } from './spritesheetData'

/** Key the atlas is registered under in `Assets.cache` when none is given. */
export const PARTICLE_ATLAS_CACHE_KEY = 'perseon:particle-atlas'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/**
 * How many times atlases hold each URL they took from `Assets`: the published
 * atlas, plus every load still in flight.
 *
 * A count rather than a flag, because two loads can name the **same** URL — a
 * host re-picking a file, or reloading after an edit to the `.json`. Pixi hands
 * both of them the same texture and `Assets.unload` is absolute, so the one that
 * loses the race would otherwise destroy the base image the winner is about to
 * publish its frames from. It is shared by every atlas because the same goes for
 * two atlases built on one image: the first one destroyed must not unload what
 * the other still draws from.
 *
 * A URL missing here was never taken by an atlas. When `Assets` already had it
 * before a load, it belongs to the host and is never unloaded.
 */
const urlHolders = new Map<string, number>()

/**
 * Every frame texture any atlas has published: the one rule of ownership for
 * the frame ids an atlas writes, in `Assets.cache` as in the global texture
 * cache `Texture.from` reads. An entry in this set came from an atlas, so a
 * later atlas may take it over (a scene that moves a frame from one sheet to
 * another does) and an atlas may remove it. Anything else under a frame id
 * belongs to the host and is never overwritten or removed. Weak, so a destroyed
 * texture goes.
 */
const publishedFrames = new WeakSet<object>()

/** The v7-only parts of Pixi used here; this adapter is type-checked against v8, which has none of them. */
const v7 = pixi as unknown as {
    Texture: {
        addToCache(texture: Texture, id: string): void
        removeFromCache(texture: Texture | string): Texture | null
    }
    utils: { TextureCache: Record<string, Texture | undefined> }
}

/**
 * The map behind `Assets.cache`, when it is one. Pixi 7 files a sheet and all
 * its frames as one group, so the public methods can only add or remove a whole
 * sheet, and they warn whenever a key changes hands. Moving a single frame id
 * from one atlas to another, which is a supported flow, needs the map itself.
 * Without it, the public methods are used and Pixi's warnings are let through.
 *
 * An id written here has no group of its own, exactly like any frame of any
 * sheet in Pixi's cache: `has` and `get` find it, and only removing the sheet
 * that holds it removes it.
 */
const assetsCacheMap = (): Map<string, object> | undefined => {
    const map: unknown = (Assets.cache as unknown as { _cache?: unknown })._cache
    return map instanceof Map ? (map as Map<string, object>) : undefined
}

/**
 * The `cachePrefix` a sheet is parsed with. `Spritesheet.parse` adds every frame to the
 * global texture cache as it makes it, under this prefix and its id, so it never lands on an
 * id the host or another atlas holds there.
 */
const PARSING_PREFIX = 'perseon:parsing:'

/**
 * Make the frames of `sheet`, built with `PARSING_PREFIX`, without leaving anything in the
 * global texture cache. The parse files each frame under the prefixed id, where nothing else
 * is, and the frames come out again whatever the outcome (a parse that fails halfway leaves
 * the frames it made), all in the same turn. The prefix is then dropped, so `Assets.cache`
 * files the frames under their own ids. The frames reach the global cache under those ids
 * only when `publishFrames` puts them there.
 */
const parseOffTheGlobalCache = async (sheet: Spritesheet) => {
    const parsing = parseInOneTurn(sheet)
    for (const frame of Object.values(sheet.textures)) v7.Texture.removeFromCache(frame)
    // Read-only in Pixi's types; this sheet is the atlas's own, built for this load.
    ;(sheet as unknown as { cachePrefix: string }).cachePrefix = ''
    await parsing
}

/**
 * Publish the frames of `sheet` in both caches and the sheet under `cacheKey`,
 * taking over the ids other atlases published. In `Assets.cache` no id is the
 * host's by now (the load checked); in the global texture cache an id the host
 * holds keeps the host's texture.
 */
const publishFrames = (sheet: Spritesheet, cacheKey: string) => {
    const map = assetsCacheMap()
    const globalCache = v7.utils.TextureCache
    for (const [id, frame] of Object.entries(sheet.textures)) {
        publishedFrames.add(frame)
        // Dropped before the sheet is set, so the id changes hands without Pixi's warning.
        const cached = map?.get(id)
        if (cached !== undefined && publishedFrames.has(cached)) map?.delete(id)
        const held = globalCache[id]
        if (held !== undefined && !publishedFrames.has(held)) continue
        if (held !== undefined) v7.Texture.removeFromCache(id)
        v7.Texture.addToCache(frame, id)
    }
    Assets.cache.set(cacheKey, sheet)
}

/** Report a release that failed while it was only the cleanup of a `load`, which still succeeds. */
const reportFailedRelease = (error: unknown) =>
    console.warn(
        `Perseon - The atlas could not unload an image it no longer uses (${error instanceof Error ? error.message : String(error)}). The atlas itself loaded and is published; the image may still be in Assets.cache.`,
    )

/**
 * URLs being handed to `Assets.unload` right now, until it settles. The entry
 * stays cached meanwhile and its texture is about to be destroyed, so a load of
 * the same URL has to wait: it would otherwise draw from a texture that is
 * going away.
 */
const unloading = new Map<string, Promise<void>>()

/**
 * Host-side loader for the atlas a scene's texture ids point at — the v7 half of
 * `PixiV8ParticleAtlas`, with the same API and the same ownership rules.
 *
 * A serialized scene carries texture **ids**, not images: every
 * `texture.source` names a frame the host is expected to have registered
 * beforehand, which is what lets one atlas serve every particle in the scene
 * instead of embedding the same image once per use. This class is the other
 * half of that contract — give it the `.png` + `.json` pair that Perseon
 * Particle Studio exports, or any Pixi spritesheet, and the ids in the scene
 * file resolve.
 *
 * What `textureFromSource` reads is `Assets.cache`, so registering the sheet
 * there is what publishes the frames. Each frame is also added to Pixi's global
 * texture cache, which `Texture.from` reads, under the same rules of ownership
 * as below; an id the host put only in that cache keeps the host's texture
 * there, and the scene still resolves the atlas frame.
 *
 * Ownership is explicit, because getting it wrong corrupts Pixi's own cache:
 * an image handed in as a `Texture` belongs to the caller, and one loaded here
 * from a URL is released through `Assets.unload` rather than destroyed behind
 * Assets' back (which would leave a dead entry for the next load of that URL).
 * An image `Assets` already held before the load stays the host's and is never
 * unloaded; one this class took is unloaded once no atlas holds it any more.
 *
 * Frame ids are global: each one becomes an unprefixed key in `Assets.cache`.
 * Loading throws, before publishing anything, when an id is already cached by
 * something no atlas published, so a host's own entries are never overwritten
 * or deleted. Between atlases the last one to publish an id wins it, and
 * destroying an atlas gives back only the ids it still owns. Each atlas needs
 * its own `cacheKey`: loading throws when the key already holds an entry that
 * is not this atlas's own sheet.
 *
 * Note on URLs: pass an `http(s):` or `data:` URL. Pixi's texture loader
 * recognizes neither the extension nor the MIME type of a `blob:` URL, so an
 * object URL must be read into a data URL (or a `Texture`) first.
 */
export class PixiV7ParticleAtlas {
    /** The key the spritesheet is published under in `Assets.cache`. */
    protected _cacheKey: string
    /** The sheet published by the last successful `load`; cleared by `destroy`. */
    protected _spritesheet?: Spritesheet
    /** URL this instance acquired through `Assets`, so it releases exactly what it took. */
    protected _loadedImageUrl?: string
    /**
     * Generation counter. A host can call `load` again before the previous one
     * settles (a user picking files quickly); without this the loser would
     * publish its sheet over the winner's and leak the winner's.
     */
    protected _loadToken = 0

    /**
     * Creates an empty atlas; nothing is published until `load`.
     *
     * @param cacheKey - The key the spritesheet is registered under in `Assets.cache`; give distinct keys to atlases that coexist.
     */
    constructor(cacheKey: string = PARTICLE_ATLAS_CACHE_KEY) {
        this._cacheKey = cacheKey
    }

    /** The spritesheet published by the last successful `load`, or `undefined` before one or after `destroy`. */
    public get spritesheet(): Spritesheet | undefined {
        return this._spritesheet
    }

    /**
     * Frame ids of this atlas's sheet — the values a scene's `texture.source` may
     * name. Another atlas may have published the same id since, and wins it.
     */
    public get frameIds(): string[] {
        return Object.keys(this._spritesheet?.textures ?? {})
    }

    /** Whether `frameId` is one of this atlas's frames (a later atlas may have published the same id since). */
    public hasFrame(frameId: string): boolean {
        return this._spritesheet?.textures[frameId] !== undefined
    }

    /**
     * Load an atlas and publish its frames. Replaces whatever this instance had
     * loaded before, so a host can swap atlases as the user picks new files.
     *
     * @returns The parsed spritesheet. When a later `load` or `destroy` superseded
     * this call before it finished, nothing was published and the sheet returned
     * is one that never was and is already destroyed.
     * @throws When the data lacks `frames` or `meta`; when a frame id is already
     * cached by something no atlas published; or when this atlas's `cacheKey`
     * already holds an entry that is not its own sheet. Nothing is published, the
     * previous atlas stays loaded, and the image taken for this call is released.
     */
    public async load(image: string | Texture, data: PixiV7SpritesheetData): Promise<Spritesheet> {
        const token = ++this._loadToken

        // The previous atlas is kept live until the new one is ready. Releasing
        // it first would leave every id unresolvable for the duration of the
        // load, and would throw the old frames away for good if the new atlas
        // turned out to be unreadable.
        const previousSheet = this._spritesheet
        const previousImageUrl = this._loadedImageUrl

        let texture: Texture
        let loadedImageUrl: string | undefined

        if (typeof image === 'string') {
            // An image `Assets` already had belongs to the host, so it is not
            // taken here and `destroy` leaves it loaded. One an atlas already
            // holds is not the host's, even though it is cached by now.
            while (unloading.has(image)) await unloading.get(image)
            // Nothing awaits between the check and the hold: while the image
            // loads, the hold is what keeps another atlas's destroy from
            // unloading it, and what marks it as an atlas's rather than the host's.
            const hostOwned = !urlHolders.has(image) && Assets.cache.has(image)
            if (!hostOwned) {
                loadedImageUrl = image
                this._acquireUrl(image)
            }
            try {
                texture = await Assets.load<Texture>(image)
            } catch (error) {
                // Nothing loaded, so there is nothing to unload: just give the hold back.
                this._returnUrl(loadedImageUrl)
                throw error
            }
        } else {
            texture = image
        }

        let spritesheet: Spritesheet | undefined
        try {
            if (!isRecord(data) || !isRecord(data.frames) || !isRecord(data.meta)) {
                throw new Error('The atlas data needs "frames" and "meta", as the .json an atlas export writes has.')
            }
            this._assertCacheKeyFree()
            this._assertFrameIdsFree(data)
            spritesheet = new Spritesheet({ texture, data, cachePrefix: PARSING_PREFIX })
            await parseOffTheGlobalCache(spritesheet)
        } catch (error) {
            // Unreadable data, or an atlas whose key or ids clash with the host's,
            // publishes nothing, so what this call built and its hold on the
            // image are all it would leave behind. The error the caller gets is
            // this one, whatever the release does.
            spritesheet?.destroy(false)
            await this._releaseUrl(loadedImageUrl).catch(reportFailedRelease)
            throw error
        }

        // Superseded while loading: drop what this call built instead of
        // publishing it over the newer atlas.
        if (token !== this._loadToken) {
            spritesheet.destroy(false)
            await this._releaseUrl(loadedImageUrl).catch(reportFailedRelease)
            return spritesheet
        }

        this._unpublish(previousSheet)
        publishFrames(spritesheet, this._cacheKey)

        this._spritesheet = spritesheet
        this._loadedImageUrl = loadedImageUrl

        // Now that the new atlas is published, release the old one. Reloading
        // the same URL is the ordinary case rather than the exotic one, and the
        // count is what keeps that release from unloading the image this call
        // just published. The new atlas is live by then, so a failure here is
        // reported rather than turned into a failed load.
        previousSheet?.destroy(false)
        await this._releaseUrl(previousImageUrl).catch(reportFailedRelease)

        return spritesheet
    }

    /**
     * Unpublish the frames and release whatever this instance owns.
     *
     * @throws When `Assets.unload` fails for the image this atlas loaded. The
     * frames are unpublished by then. If the failed unload left the image in
     * `Assets.cache`, it counts as the host's from then on, so no atlas unloads it.
     */
    public async destroy(): Promise<void> {
        // Also cancels a load still in flight, so it cannot publish after this.
        this._loadToken += 1

        if (this._spritesheet) {
            this._unpublish(this._spritesheet)
            // `false`: the base image is never ours to destroy — see the class
            // note on ownership. The frame textures do go, which is also what
            // drops them from the global texture cache `Texture.from` reads,
            // under the ids they still hold there and no other.
            this._spritesheet.destroy(false)
            this._spritesheet = undefined
        }

        if (this._loadedImageUrl !== undefined) {
            const loadedImageUrl = this._loadedImageUrl
            this._loadedImageUrl = undefined
            await this._releaseUrl(loadedImageUrl)
        }
    }

    /**
     * Two atlases on one key would unpublish each other's frames without either
     * knowing, and a key the host uses would be deleted. Throws instead, before
     * anything is published. The sheet this instance already published is its own.
     */
    protected _assertCacheKeyFree() {
        if (!Assets.cache.has(this._cacheKey) || Assets.cache.get(this._cacheKey) === this._spritesheet) return
        throw new Error(
            `Cannot publish the atlas under the cache key "${this._cacheKey}": Assets.cache already has an entry with that key that is not this atlas's. Give each atlas its own cacheKey.`,
        )
    }

    /**
     * Every frame becomes a global, unprefixed key in `Assets.cache`, so an id
     * the host already uses would be overwritten and then deleted along with the
     * atlas. Throws instead, before anything is published. An entry another atlas
     * published is not the host's: the last atlas to publish an id wins it.
     */
    protected _assertFrameIdsFree(data: PixiV7SpritesheetData) {
        for (const id of Object.keys(data.frames)) {
            if (!Assets.cache.has(id)) continue
            if (publishedFrames.has(Assets.cache.get(id))) continue
            throw new Error(
                `Cannot publish the atlas frame "${id}": Assets.cache already has an entry with that id that no atlas published. Rename the frame or the entry.`,
            )
        }
    }

    /**
     * Remove the entry published under this atlas's key, and with it the frames
     * of `sheet`. Removing the key deletes every id the sheet published, so an id
     * another atlas has since taken over is put back: it is not this one's to drop.
     */
    protected _unpublish(sheet: Spritesheet | undefined) {
        // Only this atlas's own entry: a key someone else holds is not ours to remove.
        if (sheet === undefined || !Assets.cache.has(this._cacheKey)) return
        if (Assets.cache.get(this._cacheKey) !== sheet) return

        const takenOver = new Map<string, object>()
        for (const [id, frame] of Object.entries(sheet.textures)) {
            if (!Assets.cache.has(id)) continue
            const current = Assets.cache.get(id)
            if (current !== frame) takenOver.set(id, current)
        }

        Assets.cache.remove(this._cacheKey)
        // Straight into the map: `Assets.cache.set` would also write the id into
        // the global texture and base texture caches, where it is not ours to write.
        const map = assetsCacheMap()
        for (const [id, entry] of takenOver) {
            if (map) map.set(id, entry)
            else Assets.cache.set(id, entry)
        }
    }

    /** Record that an atlas now holds `url`. */
    protected _acquireUrl(url: string) {
        urlHolders.set(url, (urlHolders.get(url) ?? 0) + 1)
    }

    /** Give back a hold taken for a load that failed before anything was loaded. */
    protected _returnUrl(url: string | undefined) {
        if (url === undefined) return

        const holders = urlHolders.get(url)
        if (holders === undefined) return
        if (holders > 1) urlHolders.set(url, holders - 1)
        else urlHolders.delete(url)
    }

    /**
     * Let go of `url`, unloading it only once no atlas holds it any more.
     * Unknown URLs are ignored, so a load still in flight when `destroy` lands
     * releases its own acquisition without driving the count below zero.
     */
    protected async _releaseUrl(url: string | undefined): Promise<void> {
        if (url === undefined) return

        const holders = urlHolders.get(url)
        if (holders === undefined) return
        if (holders > 1) {
            urlHolders.set(url, holders - 1)
            return
        }

        urlHolders.delete(url)
        const unloaded = Promise.resolve(Assets.unload(url))
        const settled = unloaded.then(
            () => undefined,
            () => undefined,
        )
        unloading.set(url, settled)
        try {
            await unloaded
        } finally {
            if (unloading.get(url) === settled) unloading.delete(url)
        }
    }
}
