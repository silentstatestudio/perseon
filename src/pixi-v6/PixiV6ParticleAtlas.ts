import { Spritesheet } from 'pixi.js'
import type { Texture } from 'pixi.js'
import { parseInOneTurn } from '../pixi-v7/parseInOneTurn'
import type { PixiV7SpritesheetData } from '../pixi-v7/spritesheetData'
import { addToCache, baseTextureCache, loadTextureFromUrl, removeFromCache, textureCache } from './pixi6'

/**
 * The atlas `.json` a `PixiV6ParticleAtlas` loads: Pixi's spritesheet format, the same shape
 * on every PixiJS major. `meta.scale` may be a number or a numeric string.
 */
export type PixiV6SpritesheetData = PixiV7SpritesheetData

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/**
 * How many times atlases hold each URL they loaded (the published atlas, plus every load
 * still in flight), and the texture they loaded from it, which is what is destroyed once no
 * atlas holds the URL any more. It is the one PixiJS 6 filed under the URL when the first load
 * started, so it is known even when that load fails.
 *
 * A count rather than a flag, because two loads can name the **same** URL — a host
 * re-picking a file, or reloading after an edit to the `.json`. PixiJS 6 hands both of them
 * the same texture and destroying it is absolute, so the one that loses the race would
 * otherwise destroy the image the winner is about to publish its frames from. It is shared
 * by every atlas because the same goes for two atlases built on one image: the first one
 * destroyed must not release what the other still draws from.
 *
 * A URL missing here was never taken by an atlas. When the texture cache already had it
 * before a load, it belongs to the host and is never released.
 */
const urlHolders = new Map<string, { holders: number; texture?: Texture }>()

/**
 * Every frame texture any atlas has published: the one rule of ownership for the frame ids an
 * atlas writes in the texture cache. An entry in this set came from an atlas, so a later atlas
 * may take it over (a scene that moves a frame from one sheet to another does) and an atlas
 * may remove it. Anything else under a frame id belongs to the host and is never overwritten
 * or removed. Weak, so a destroyed texture goes.
 */
const publishedFrames = new WeakSet<object>()

/**
 * Make the frames of `sheet` without leaving anything in the texture cache.
 * `Spritesheet.parse` adds every frame there as it makes it, overwriting what the id held
 * (with a console warning) and leaving behind the frames of a parse that fails halfway. So
 * what those ids hold is set aside while it runs, the frames come out again whatever the
 * outcome, and what was set aside goes back, all in the same turn, before any other code
 * (another atlas's parse included) can see the cache. The frames reach the cache only when
 * `publishFrames` puts them there.
 *
 * What is set aside is always a frame an atlas published: the load checked, in this same
 * turn, that no id of the sheet is the host's. It goes out and back through Pixi's own
 * `Texture.removeFromCache` and `Texture.addToCache`.
 */
const parseOffTheGlobalCache = async (sheet: Spritesheet) => {
    const globalCache = textureCache()
    const setAside = new Map<string, Texture>()
    for (const id of Object.keys(sheet.data.frames)) {
        const held = globalCache[id]
        if (held === undefined) continue
        setAside.set(id, held)
        removeFromCache(id)
    }

    const parsing = parseInOneTurn(sheet)
    for (const frame of Object.values(sheet.textures)) removeFromCache(frame)
    for (const [id, held] of setAside) addToCache(held, id)
    await parsing
}

/**
 * Publish the frames of `sheet` in the texture cache, taking over the ids other atlases
 * published. The load checked that no id is the host's, but it awaited its parse since: an id
 * a host filed meanwhile keeps the host's texture.
 */
const publishFrames = (sheet: Spritesheet) => {
    const globalCache = textureCache()
    for (const [id, frame] of Object.entries(sheet.textures)) {
        publishedFrames.add(frame)
        const held = globalCache[id]
        if (held !== undefined && !publishedFrames.has(held)) continue
        // Dropped before the frame is added, so the id changes hands without Pixi's warning.
        if (held !== undefined) removeFromCache(id)
        addToCache(frame, id)
    }
}

/** Report a release that failed while it was only the cleanup of a `load`, which settles as it would have. */
const reportFailedRelease = (error: unknown) =>
    console.warn(
        `Perseon - The atlas could not release an image it no longer uses (${error instanceof Error ? error.message : String(error)}). The load is not affected; the image may still be in the PixiJS texture cache.`,
    )

/**
 * Host-side loader for the atlas a scene's texture ids point at, on PixiJS 6: the same API
 * and the same ownership rules as `PixiV7ParticleAtlas` and `PixiV8ParticleAtlas`, without a
 * cache key.
 *
 * A serialized scene carries texture **ids**, not images: every `texture.source` names a
 * frame the host is expected to have registered beforehand, which is what lets one atlas
 * serve every particle in the scene instead of embedding the same image once per use. This
 * class is the other half of that contract — give it the `.png` + `.json` pair that Perseon
 * Particle Studio exports, or any Pixi spritesheet, and the ids in the scene file resolve.
 *
 * What `textureFromSource` reads is PixiJS 6's texture cache (`utils.TextureCache`), so
 * adding the frames there is what publishes them. PixiJS 6 has nowhere to file a whole sheet
 * by name, so there is no cache key: the sheet is reached through `spritesheet`.
 *
 * Ownership is explicit, because PixiJS 6 does not count references: an image handed in as a
 * `Texture` belongs to the caller and is never destroyed. One loaded here from a URL (with
 * `Texture.fromURL`) is destroyed once no atlas holds it any more, which also takes it out of
 * the texture cache. An image the texture cache already held under that URL before the load,
 * loaded or still loading, stays the host's and is never destroyed. An image the host asks
 * for by the same URL *after* an atlas loaded it is the atlas's texture, and goes with the
 * atlas.
 *
 * Frame ids are global: each one becomes an unprefixed key in the texture cache. Loading
 * throws, before publishing anything, when an id is already cached by something no atlas
 * published, so a host's own entries are never overwritten or deleted. Between atlases the
 * last one to publish an id wins it, and destroying an atlas gives back only the ids it still
 * owns.
 *
 * Note on URLs: pass an `http(s):` or `data:` URL. A `blob:` URL is not one Pixi's texture
 * loaders are guaranteed to recognize, so an object URL should be read into a data URL (or a
 * `Texture`) first.
 */
export class PixiV6ParticleAtlas {
    /** The sheet published by the last successful `load`; cleared by `destroy`. */
    protected _spritesheet?: Spritesheet
    /** URL this instance loaded and holds, so it releases exactly what it took. */
    protected _loadedImageUrl?: string
    /**
     * Generation counter. A host can call `load` again before the previous one settles (a user
     * picking files quickly); without this the loser would publish its sheet over the winner's
     * and leak the winner's.
     */
    protected _loadToken = 0

    /** The spritesheet published by the last successful `load`, or `undefined` before one or after `destroy`. */
    public get spritesheet(): Spritesheet | undefined {
        return this._spritesheet
    }

    /**
     * Frame ids of this atlas's sheet — the values a scene's `texture.source` may name. Another
     * atlas may have published the same id since, and wins it.
     */
    public get frameIds(): string[] {
        return Object.keys(this._spritesheet?.textures ?? {})
    }

    /** Whether `frameId` is one of this atlas's frames (a later atlas may have published the same id since). */
    public hasFrame(frameId: string): boolean {
        return this._spritesheet?.textures[frameId] !== undefined
    }

    /**
     * Load an atlas and publish its frames. Replaces whatever this instance had loaded before,
     * so a host can swap atlases as the user picks new files.
     *
     * @param image - The sheet image: a `Texture` the caller owns, or the URL to load it from.
     * @param data - The atlas `.json`, already parsed.
     * @returns The parsed spritesheet. When a later `load` or `destroy` superseded this call
     * before it finished, nothing was published and the sheet returned is one that never was
     * and is already destroyed.
     * @throws When the image does not load; when the data lacks `frames` or `meta` or cannot be
     * parsed; or when a frame id is already cached by something no atlas published. Nothing is
     * published, the previous atlas stays loaded, and the image taken for this call is released.
     */
    public async load(image: string | Texture, data: PixiV6SpritesheetData): Promise<Spritesheet> {
        const token = ++this._loadToken

        // The previous atlas is kept live until the new one is ready. Releasing it first would
        // leave every id unresolvable for the duration of the load, and would throw the old
        // frames away for good if the new atlas turned out to be unreadable.
        const previousSheet = this._spritesheet
        const previousImageUrl = this._loadedImageUrl

        let texture: Texture
        let loadedImageUrl: string | undefined

        if (typeof image === 'string') {
            // An image the texture cache already had (PixiJS 6 files it there as soon as a load
            // starts) belongs to the host, so it is not taken here and `destroy` leaves it.
            // One an atlas already holds is not the host's, even though it is cached by now.
            // Nothing awaits between the check and the hold: while the image loads, the hold is
            // what keeps another atlas's destroy from releasing it. The hold is taken once the
            // load has started, when PixiJS 6 has filed the texture it is loading.
            const hostOwned = !urlHolders.has(image) && textureCache()[image] !== undefined
            if (!hostOwned) loadedImageUrl = image
            const loading = loadTextureFromUrl(image)
            if (loadedImageUrl !== undefined) this._acquireUrl(loadedImageUrl)
            try {
                texture = await loading
            } catch (error) {
                // PixiJS 6 filed the texture under the URL before it failed, and would hand that
                // broken texture to the next load of the URL. Releasing the hold destroys it,
                // unless another atlas still holds the URL.
                this._releaseUrlAfterLoad(loadedImageUrl)
                throw error
            }
            // In case nothing was filed under the URL when the load started.
            const held = loadedImageUrl === undefined ? undefined : urlHolders.get(loadedImageUrl)
            if (held !== undefined) held.texture ??= texture
        } else {
            texture = image
        }

        let spritesheet: Spritesheet | undefined
        try {
            if (!isRecord(data) || !isRecord(data.frames) || !isRecord(data.meta)) {
                throw new Error('The atlas data needs "frames" and "meta", as the .json an atlas export writes has.')
            }
            this._assertFrameIdsFree(data)
            // PixiJS 6 types `meta.scale` as a string, and reads it with `parseFloat`: a number works too.
            spritesheet = new Spritesheet(texture, data as never)
            await parseOffTheGlobalCache(spritesheet)
        } catch (error) {
            // Unreadable data, or an atlas whose ids clash with the host's, publishes nothing,
            // so what this call built and its hold on the image are all it would leave behind.
            // The error the caller gets is this one, whatever the release does.
            spritesheet?.destroy(false)
            this._releaseUrlAfterLoad(loadedImageUrl)
            throw error
        }

        // Superseded while loading: drop what this call built instead of publishing it over the newer atlas.
        if (token !== this._loadToken) {
            spritesheet.destroy(false)
            this._releaseUrlAfterLoad(loadedImageUrl)
            return spritesheet
        }

        publishFrames(spritesheet)

        this._spritesheet = spritesheet
        this._loadedImageUrl = loadedImageUrl

        // Now that the new atlas is published, release the old one. Destroying a sheet removes
        // each of its frames from the ids that still hold it, so the ids the new atlas has just
        // taken over stay with it. Reloading the same URL is the ordinary case rather than the
        // exotic one, and the count is what keeps that release from destroying the image this
        // call just published. The new atlas is live by then, so a failure here is reported
        // rather than turned into a failed load.
        previousSheet?.destroy(false)
        this._releaseUrlAfterLoad(previousImageUrl)

        return spritesheet
    }

    /**
     * Unpublish the frames and release whatever this instance owns. Asynchronous, as it is on
     * PixiJS 7 and 8, so the host's code is the same on every major.
     *
     * @throws When destroying the image this atlas loaded fails. The frames are unpublished by
     * then. If the image is still in the texture cache, it counts as the host's from then on,
     * so no atlas destroys it.
     */
    public async destroy(): Promise<void> {
        // Also cancels a load still in flight, so it cannot publish after this.
        this._loadToken += 1

        if (this._spritesheet) {
            // `false`: the base image is never the sheet's to destroy — see the class note on
            // ownership. The frame textures do go, which is what removes them from the texture
            // cache, under the ids they still hold there and no other.
            this._spritesheet.destroy(false)
            this._spritesheet = undefined
        }

        if (this._loadedImageUrl !== undefined) {
            const loadedImageUrl = this._loadedImageUrl
            this._loadedImageUrl = undefined
            this._releaseUrl(loadedImageUrl)
        }
    }

    /**
     * Every frame becomes a global, unprefixed key in the texture cache, so an id the host
     * already uses would be overwritten and then deleted along with the atlas. Throws instead,
     * before anything is published. An entry another atlas published is not the host's: the
     * last atlas to publish an id wins it.
     */
    protected _assertFrameIdsFree(data: PixiV6SpritesheetData) {
        const globalCache = textureCache()
        for (const id of Object.keys(data.frames)) {
            const held = globalCache[id]
            if (held === undefined || publishedFrames.has(held)) continue
            throw new Error(
                `Cannot publish the atlas frame "${id}": the PixiJS texture cache (utils.TextureCache) already has an entry with that id that no atlas published. Rename the frame or the entry.`,
            )
        }
    }

    /**
     * Record that an atlas now holds `url`. Called once its load has started, so the texture
     * PixiJS 6 filed under the URL for it is the one the first hold records.
     */
    protected _acquireUrl(url: string) {
        const held = urlHolders.get(url)
        if (held) held.holders += 1
        else urlHolders.set(url, { holders: 1, texture: textureCache()[url] })
    }

    /**
     * Let go of `url`, destroying the texture loaded from it only once no atlas holds it any
     * more. Destroying it also takes it out of the texture and base texture caches. Pixi does
     * that by the URL, its base texture's `cacheId`, whatever the URL holds by then, so what the
     * host may have filed there since is set aside first and put back as it was. Unknown URLs
     * are ignored, so a load still in flight when `destroy` lands releases its own hold without
     * driving the count below zero.
     */
    protected _releaseUrl(url: string | undefined) {
        if (url === undefined) return

        const held = urlHolders.get(url)
        if (held === undefined) return
        if (held.holders > 1) {
            held.holders -= 1
            return
        }

        urlHolders.delete(url)
        const texture = held.texture
        if (texture === undefined) return
        // Straight out of the maps and back, so the host's entries keep their `textureCacheIds`.
        const textures = textureCache()
        const bases = baseTextureCache()
        const hostTexture = textures[url] === texture ? undefined : textures[url]
        const hostBase = bases[url] === texture.baseTexture ? undefined : bases[url]
        if (hostTexture !== undefined) delete textures[url]
        if (hostBase !== undefined) delete bases[url]
        try {
            texture.destroy(true)
        } finally {
            if (hostTexture !== undefined) textures[url] = hostTexture
            if (hostBase !== undefined) bases[url] = hostBase
        }
    }

    /** `_releaseUrl` as the cleanup of a `load`: a failure is reported, never thrown. */
    protected _releaseUrlAfterLoad(url: string | undefined) {
        try {
            this._releaseUrl(url)
        } catch (error) {
            reportFailedRelease(error)
        }
    }
}
