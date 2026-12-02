import type { PhaserFrameLike, PhaserTextureLike, PhaserTextureManagerLike } from './phaserTypes'

/*
 * What the particle atlases have published in a game: the frame of each id, and the atlas that holds each texture
 * key. One table per texture manager. The texture manager belongs to the game and outlives its scenes (a scene
 * that restarts finds it as it was), and its scenes share it, so an id published from one scene resolves in all
 * of them, and in no other game. Between atlases, the last one to publish an id has it, and the last one to load
 * under a key holds that key; an atlas takes back only what it still has.
 */

/** One published id: its frame, and the atlas that published it. */
interface PublishedFrame {
    readonly frame: PhaserFrameLike
    readonly owner: object
}

/** One texture key an atlas holds: the atlas, the texture it made, and how to tell it the key was taken. */
export interface HeldKey {
    readonly owner: object
    readonly texture: PhaserTextureLike
    /** Tells the atlas that another one took its key: it gives up its ids without removing the texture. */
    readonly release: () => void
}

/** What the atlases of one game have published. */
interface Published {
    readonly frames: Map<string, PublishedFrame>
    readonly keys: Map<string, HeldKey>
}

const tables = new WeakMap<PhaserTextureManagerLike, Published>()

const tableOf = (textures: PhaserTextureManagerLike): Published => {
    let table = tables.get(textures)
    if (table === undefined) {
        table = { frames: new Map(), keys: new Map() }
        tables.set(textures, table)
    }
    return table
}

/** Publishes each frame under its id, for `owner`, replacing whatever another atlas published under it. */
export function publishFrames(
    textures: PhaserTextureManagerLike,
    owner: object,
    frames: ReadonlyMap<string, PhaserFrameLike>,
): void {
    const table = tableOf(textures).frames
    for (const [id, frame] of frames) table.set(id, { frame, owner })
}

/** Unpublishes those of `ids` that `owner` still has. */
export function unpublishFrames(textures: PhaserTextureManagerLike, owner: object, ids: Iterable<string>): void {
    const table = tables.get(textures)?.frames
    if (table === undefined) return
    for (const id of ids) if (table.get(id)?.owner === owner) table.delete(id)
}

/** The frame published under `id` in this game, or `undefined`. */
export function publishedFrame(textures: PhaserTextureManagerLike, id: string): PhaserFrameLike | undefined {
    return tables.get(textures)?.frames.get(id)?.frame
}

/**
 * The atlas that holds the texture `key` of this game, or `undefined`. An atlas holds a key only while the texture
 * stored under it is still the one it made: if the game removed that texture and stored one of its own under the
 * key, the key is the game's again.
 */
export function keyHolder(textures: PhaserTextureManagerLike, key: string): HeldKey | undefined {
    const held = tables.get(textures)?.keys.get(key)
    // `exists` first: for a key it does not have, Phaser's `get` answers its `__MISSING` texture.
    return held !== undefined && textures.exists(key) && textures.get(key) === held.texture ? held : undefined
}

/** Records that an atlas holds `key`, with the texture it made under it. */
export function holdKey(textures: PhaserTextureManagerLike, key: string, held: HeldKey): void {
    tableOf(textures).keys.set(key, held)
}

/** Forgets that `owner` held `key`, if it still does in the record. */
export function forgetKey(textures: PhaserTextureManagerLike, key: string, owner: object): void {
    const keys = tables.get(textures)?.keys
    if (keys?.get(key)?.owner === owner) keys.delete(key)
}
