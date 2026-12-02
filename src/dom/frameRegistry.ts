import type { DomTextureRef } from './DomTextureRef'

/**
 * The frame ids the atlases of the page published, and which atlas holds each: one registry for the whole
 * module, as PixiJS has its asset cache, so an atlas loaded once serves every `Perseon` and every element of the
 * page. Between atlases the last to publish an id wins it; an atlas takes away only the ids it still holds.
 */
const frames = new Map<string, { ref: DomTextureRef; owner: object }>()

/** Publishes `refs` under their ids for `owner`, over whatever held them. */
export function publishFrames(owner: object, refs: ReadonlyMap<string, DomTextureRef>): void {
    for (const [id, ref] of refs) frames.set(id, { ref, owner })
}

/** Takes away the ids of `ids` that `owner` still holds. */
export function unpublishFrames(owner: object, ids: Iterable<string>): void {
    for (const id of ids) if (frames.get(id)?.owner === owner) frames.delete(id)
}

/** The frame published under `id`, if any. */
export function publishedFrame(id: string): DomTextureRef | undefined {
    return frames.get(id)?.ref
}
