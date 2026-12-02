import { forgetKey, holdKey, keyHolder, publishFrames, unpublishFrames } from './frameRegistry'
import type { PhaserFrameLike, PhaserSceneLike, PhaserTextureManagerLike } from './phaserTypes'

/** The texture key an atlas takes when none is given. */
export const PARTICLE_ATLAS_TEXTURE_KEY = 'perseon:particle-atlas'

/** The name Phaser gives the frame that is the whole of a texture. */
const BASE_FRAME = '__BASE'

/** A rectangle of the atlas data, in pixels. */
interface AtlasRectangle {
    /** Left edge. */
    x: number
    /** Top edge. */
    y: number
    /** Width. */
    w: number
    /** Height. */
    h: number
}

/** A size in the atlas data, in pixels. */
interface AtlasSize {
    /** Width. */
    w: number
    /** Height. */
    h: number
}

/** A point of a frame, as fractions of its size. */
interface AtlasPoint {
    /** Horizontal position, from 0 (left edge) to 1 (right edge). */
    x: number
    /** Vertical position, from 0 (top edge) to 1 (bottom edge). */
    y: number
}

/**
 * The data of a particle atlas: a TexturePacker "JSON hash", which is what Perseon Particle Studio exports next to
 * the atlas image. Phaser reads trimming, rotation and pivots from it.
 */
export interface PhaserParticleAtlasData {
    /** One entry per frame, by id: the id an effect names in `texture.source`. */
    frames: Record<
        string,
        {
            /** Where the frame is in the image. */
            frame: AtlasRectangle
            /** Whether the frame was packed rotated. */
            rotated?: boolean
            /** Whether transparent edges were trimmed off the frame. */
            trimmed?: boolean
            /** The size of the frame before trimming. */
            sourceSize?: AtlasSize
            /** Where the trimmed rectangle sat in the frame before trimming. */
            spriteSourceSize?: AtlasRectangle
            /** A pivot of the frame's own. The particle's anchor is drawn instead. */
            pivot?: AtlasPoint
        }
    >
    /** What the packer says of the atlas. Only `scale` is read, and it has to be 1 (or absent). */
    meta: {
        /** The scale the atlas was packed at. Phaser has no texture resolution, so only 1 draws as PixiJS would. */
        scale?: number | string
        /** The file name of the image. */
        image?: string
        /** The size of the image. */
        size?: AtlasSize
        /** Anything else the packer writes. */
        [key: string]: unknown
    }
}

/** Counts the atlases built under a temporary key, so that each such key is unique. */
let building = 0

/**
 * Publishes the frames of a particle atlas in a Phaser game, so that the ids an effect names resolve through
 * `PhaserRenderer.resolveTexture`. Synchronous: Phaser has its own loader, so the image is one already loaded, or
 * the key of one the game's loader holds, and nothing is fetched.
 *
 * ```ts
 * preload() { this.load.image('fx', 'particles.png'); this.load.json('fx-data', 'particles.json') }
 * create() { new PhaserParticleAtlas(this).load('fx', this.cache.json.get('fx-data')) }
 * ```
 *
 * The atlas makes a texture of its own under its key (`PARTICLE_ATLAS_TEXTURE_KEY` by default). What no atlas made
 * belongs to the game and is never touched: a texture whose key is the image's stays the game's, and a key that a
 * texture of the game has is refused. The texture manager belongs to the game and outlives its scenes, so the ids
 * live in the game, are shared by its scenes, and are still there when a scene restarts.
 *
 * Between atlases, the last to load under a key holds it. A scene that restarts and loads its atlas again in
 * `create`, or two scenes that load one under the same key, replace the texture the earlier atlas made; that
 * earlier atlas is left with no texture and no ids (its `textureKey` is `undefined`), and its `destroy` takes
 * nothing from the one that replaced it. Likewise, the last atlas to publish an id has it.
 *
 * A load that fails throws before anything changes, and what was published before is still published. Removing
 * the atlas (`destroy`, or `load` again) while particles show its frames moves them to the empty texture: call
 * `clearTextureCache` on the renderer and rebuild the effects afterwards.
 */
export class PhaserParticleAtlas {
    /** The game's texture manager. */
    protected readonly _textures: PhaserTextureManagerLike
    /** The key the atlas's texture is published under. */
    protected readonly _key: string
    /** Whether the atlas has a texture published now. */
    protected _loaded: boolean = false
    /** The ids published by the last load. */
    protected _ids: Set<string> = new Set()

    /**
     * Creates an atlas that publishes in the game of `scene`, with nothing loaded yet.
     *
     * @param scene - A scene of the game the atlas publishes in.
     * @param key - The texture key of the atlas's own texture; `PARTICLE_ATLAS_TEXTURE_KEY` by default.
     */
    constructor(scene: PhaserSceneLike, key: string = PARTICLE_ATLAS_TEXTURE_KEY) {
        this._textures = scene.sys.textures
        this._key = key
    }

    /** The key of the atlas's texture, once loaded; `undefined` before, after `destroy`, and once another atlas took the key. */
    get textureKey(): string | undefined {
        return this._loaded ? this._key : undefined
    }

    /** The ids published by the last load. */
    get frameIds(): string[] {
        return [...this._ids]
    }

    /** Whether the last load published `id`. */
    hasFrame(id: string): boolean {
        return this._ids.has(id)
    }

    /**
     * Publishes the frames of `data` over `image`, replacing what this atlas published before and the texture
     * another atlas made under the same key.
     *
     * @param image - An image or canvas that has loaded, or the key of an image the game's loader holds.
     * @param data - The atlas JSON; see `PhaserParticleAtlasData`.
     * @throws If the data is not an atlas at scale 1, a frame is called `__BASE` or is the key of a texture of the
     * game, the atlas's key is the key of a texture of the game, or the image is not loaded.
     */
    load(image: string | HTMLImageElement | HTMLCanvasElement, data: PhaserParticleAtlasData): void {
        const textures = this._textures
        const ids = this._checkData(data)
        const free = !textures.exists(this._key)
        const holder = free ? undefined : keyHolder(textures, this._key)
        if (!free && holder === undefined) {
            throw new Error(`Perseon - PhaserParticleAtlas: the texture key "${this._key}" is a texture of the game`)
        }
        const source = this._sourceOf(image)
        // Under the key itself when it is free, so that the game's `addtexture` listeners hear that key. Otherwise
        // under a temporary key, which those listeners do see, renamed once the texture it replaces is removed.
        const buildKey = free ? this._key : `${this._key}~${(building += 1)}`
        try {
            if (textures.addAtlasJSONHash(buildKey, source as HTMLImageElement, data) === null) {
                throw new Error(`Perseon - PhaserParticleAtlas: Phaser did not create the texture "${this._key}"`)
            }
        } catch (error) {
            if (textures.exists(buildKey)) textures.remove(buildKey)
            throw error
        }
        // Through the record rather than `instanceof`: the other atlas may come from another copy of the package.
        if (holder !== undefined && holder.owner !== this) holder.release()
        this._release()
        if (!free) {
            textures.remove(this._key)
            textures.renameTexture(buildKey, this._key)
        }
        const texture = textures.get(this._key)
        holdKey(textures, this._key, { owner: this, texture, release: () => this._release() })
        const frames = new Map<string, PhaserFrameLike>()
        for (const id of ids) frames.set(id, texture.get(id))
        publishFrames(textures, this, frames)
        this._ids = new Set(ids)
        this._loaded = true
    }

    /**
     * Unpublishes the ids this atlas still has and removes its texture, if the key still holds the texture this atlas
     * made (not when another atlas took the key, or the game stored a texture of its own under it). Calling it again
     * does nothing.
     */
    destroy(): void {
        this._release()
        const held = keyHolder(this._textures, this._key)
        forgetKey(this._textures, this._key, this)
        // Only the texture this atlas made: if the game replaced it under the same key, that one is the game's.
        if (held?.owner === this) this._textures.remove(this._key)
    }

    /** Gives up the ids of the last load and marks the atlas unloaded, without touching the texture. */
    protected _release(): void {
        unpublishFrames(this._textures, this, this._ids)
        this._ids = new Set()
        this._loaded = false
    }

    /** The frame ids of `data`, or an error naming what is wrong with it. */
    protected _checkData(data: PhaserParticleAtlasData): string[] {
        const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null
        if (!isObject(data) || !isObject(data.frames) || Array.isArray(data.frames)) {
            throw new Error('Perseon - PhaserParticleAtlas: the atlas data has no "frames" object')
        }
        if (!isObject(data.meta)) throw new Error('Perseon - PhaserParticleAtlas: the atlas data has no "meta" object')
        if (data.meta.scale !== undefined && Number(data.meta.scale) !== 1) {
            throw new Error(
                `Perseon - PhaserParticleAtlas: the atlas is at scale ${String(data.meta.scale)}; Phaser draws textures at their pixel size, so pack it at scale 1`,
            )
        }
        const ids = Object.keys(data.frames)
        for (const id of ids) {
            if (id === BASE_FRAME) {
                throw new Error(`Perseon - PhaserParticleAtlas: a frame cannot be called "${BASE_FRAME}"`)
            }
            if (id !== this._key && this._textures.exists(id)) {
                throw new Error(
                    `Perseon - PhaserParticleAtlas: the frame id "${id}" is the key of a texture of the game`,
                )
            }
        }
        return ids
    }

    /** The image to build the texture from, or an error saying why it cannot be used. */
    protected _sourceOf(image: string | HTMLImageElement | HTMLCanvasElement): unknown {
        if (typeof image === 'string') {
            if (!this._textures.exists(image)) {
                throw new Error(
                    `Perseon - PhaserParticleAtlas: the game has no texture "${image}" to take the image from`,
                )
            }
            return this._textures.get(image).getSourceImage()
        }
        const element = image as Partial<HTMLImageElement>
        const width = element.naturalWidth ?? element.width ?? 0
        const height = element.naturalHeight ?? element.height ?? 0
        if (element.complete === false || !(width > 0 && height > 0)) {
            throw new Error('Perseon - PhaserParticleAtlas: the image has not loaded, or has no size')
        }
        return image
    }
}
