import type { WebGLParticleAtlasData } from '../webgl/WebGLParticleAtlas'
import { DomTextureRef } from './DomTextureRef'
import { publishFrames, unpublishFrames } from './frameRegistry'

/**
 * The JSON of an atlas, as Perseon Particle Studio exports it next to its image: the same one the WebGL entry
 * reads (the TexturePacker "hash" shape), with the frames by id and the `meta`.
 */
export type DomParticleAtlasData = WebGLParticleAtlasData

/** What `load` takes as the image of an atlas. */
export type DomParticleAtlasImage = string | URL | Blob

/*
 * The reading of the JSON of an atlas, which the WebGL atlas does too. It is a copy and not a shared module so that
 * each adapter stays one folder; a test hands the same wrong data to both atlases and requires the same message
 * from each, so a change to one of them that the other does not follow fails there.
 */

/** A rectangle of the image of an atlas, in its pixels. */
interface FrameRect {
    /** Left edge. */
    x: number
    /** Top edge. */
    y: number
    /** Width. */
    w: number
    /** Height. */
    h: number
}

/** A frame read from the JSON, before the image is known. */
interface CheckedFrame {
    id: string
    rect: FrameRect
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** The scale of `meta`, or a refusal that names it. */
function readScale(meta: Record<string, unknown>): number {
    const raw = meta.scale
    if (raw === undefined) return 1
    const scale = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN
    if (!Number.isFinite(scale) || scale <= 0) {
        const shown = typeof raw === 'number' ? String(raw) : JSON.stringify(raw)
        throw new Error(`Perseon - The atlas meta.scale must be a positive number; it is ${shown}.`)
    }
    return scale
}

/** The frames of `data`, checked for everything that does not need the image, or a refusal that names what fails. */
function readFrames(data: unknown): { frames: CheckedFrame[]; scale: number } {
    if (!isRecord(data) || !isRecord(data.frames) || !isRecord(data.meta)) {
        throw new Error(
            'Perseon - The atlas data needs a "frames" object and a "meta" object, as the .json Perseon Particle Studio exports has.',
        )
    }
    const scale = readScale(data.meta)
    const frames: CheckedFrame[] = []
    for (const [id, entry] of Object.entries(data.frames)) {
        if (!isRecord(entry)) throw new Error(`Perseon - The atlas frame "${id}" is not an object.`)
        if (entry.rotated === true) {
            throw new Error(`Perseon - The atlas frame "${id}" is rotated; export the atlas without rotating frames.`)
        }
        if (entry.trimmed === true) {
            throw new Error(`Perseon - The atlas frame "${id}" is trimmed; export the atlas without trimming frames.`)
        }
        const rect = entry.frame
        if (
            !isRecord(rect) ||
            !isFiniteNumber(rect.x) ||
            !isFiniteNumber(rect.y) ||
            !isFiniteNumber(rect.w) ||
            !isFiniteNumber(rect.h) ||
            rect.x < 0 ||
            rect.y < 0 ||
            rect.w <= 0 ||
            rect.h <= 0
        ) {
            throw new Error(
                `Perseon - The atlas frame "${id}" needs a "frame" of numbers { x, y, w, h }, with x and y not negative and w and h positive.`,
            )
        }
        frames.push({ id, rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h } })
    }
    return { frames, scale }
}

/** The refusal of a frame that falls outside its image, in the words of the WebGL atlas. */
function frameOutsideImage(id: string, rect: FrameRect, width: number, height: number): Error {
    return new Error(
        `Perseon - The atlas frame "${id}" (${rect.x}, ${rect.y}, ${rect.w} by ${rect.h}) falls outside the image of ${width} by ${height} pixels.`,
    )
}

/** Whether the global `Blob` exists and `value` is one, so nothing breaks where it does not exist. */
const isBlob = (value: unknown): value is Blob => typeof Blob === 'function' && value instanceof Blob

/** Whether `value` is a URL `load` fetches. */
const isUrl = (value: unknown): value is string | URL =>
    typeof value === 'string' || (typeof URL === 'function' && value instanceof URL)

/** Fetches the bytes of an image, or a refusal with the status that came back. */
async function fetchImage(url: string): Promise<Blob> {
    const response = await fetch(url)
    if (!response.ok) {
        throw new Error(
            `Perseon - The atlas image ${url} could not be fetched: ${response.status} ${response.statusText}`,
        )
    }
    return response.blob()
}

/** Decodes the image at `url`, so it is ready before the first particle draws it, and gives its size in pixels. */
async function decodedSize(url: string): Promise<{ width: number; height: number }> {
    const image = new Image()
    image.src = url
    try {
        await image.decode()
    } catch {
        throw new Error('Perseon - The image of an atlas could not be decoded: it is not an image the browser reads.')
    }
    return { width: image.naturalWidth, height: image.naturalHeight }
}

/**
 * Loads the atlas a page's effects draw from: an image and the JSON Perseon Particle Studio exports with it.
 * Once it is loaded, every frame id of the JSON resolves for every `Perseon` and every element of the page.
 *
 * ```ts
 * const data = await (await fetch('/fx/perseon-particle-atlas.json')).json()
 * await new DomParticleAtlas().load('/fx/perseon-particle-atlas.png', data)
 * ```
 *
 * The image is a URL (fetched here, which needs CORS from another origin) or a `Blob`, such as a file the user
 * picked or what `canvas.toBlob` gives. Either way the atlas turns it into a `blob:` URL of its own, decodes it
 * before `load` resolves, and revokes that URL when it is replaced or destroyed; nothing of the page's is touched.
 * Between atlases the last to publish an id wins it, and `destroy` gives back only the ids this atlas still holds.
 *
 * Each particle draws its frame as the background of an element, and is not tinted: the tint of the effect is
 * not applied to frames of an atlas with this entry (a per-particle mask that would do it costs too much). Frames
 * that are rotated or trimmed are refused: the editor never writes them.
 */
export class DomParticleAtlas {
    /** The `blob:` URL of the image of the last successful `load`, or `null`. */
    protected _url: string | null = null
    /** The frames of the last successful `load`, by id. */
    protected _frames: Map<string, DomTextureRef> = new Map()
    /** Counts the calls of `load` and `destroy`: a load that is no longer the latest publishes nothing. */
    protected _generation: number = 0

    /** The ids of this atlas's frames. Another atlas may have published one of them since, and then holds it. */
    get frameIds(): string[] {
        return [...this._frames.keys()]
    }

    /** Whether `id` is one of this atlas's frames. */
    hasFrame(id: string): boolean {
        return this._frames.has(id)
    }

    /**
     * Loads the image and publishes the frames of `data`, replacing what this atlas had. The data and the kind of
     * image are checked before the image is asked for, and the frames against its size once it is decoded. A load
     * that fails publishes nothing: what this atlas had stays published, the `blob:` URL made for the call is
     * revoked, and the promise rejects with what failed. A call refused by the check does not cancel a load
     * already in flight. A load overtaken by a later `load` or by `destroy` publishes nothing: it resolves once
     * its image is in, or rejects if fetching or decoding that image failed.
     *
     * @param image - A URL or a `Blob`.
     * @param data - The JSON of the atlas, parsed.
     */
    async load(image: DomParticleAtlasImage, data: DomParticleAtlasData): Promise<void> {
        // Checked first: a call that is refused must not cancel a load in flight that is fine.
        const { frames, scale } = readFrames(data)
        if (!isUrl(image) && !isBlob(image)) {
            throw new Error(
                'Perseon - The image of an atlas must be a URL or a Blob: for an <img> pass its URL, for a <canvas> what canvas.toBlob gives.',
            )
        }
        const generation = ++this._generation
        const blob = isBlob(image) ? image : await fetchImage(String(image))
        const url = URL.createObjectURL(blob)
        let refs: Map<string, DomTextureRef>
        try {
            const { width, height } = await decodedSize(url)
            if (generation !== this._generation) {
                URL.revokeObjectURL(url)
                return
            }
            refs = refsOf(url, width, height, frames, scale)
        } catch (error) {
            URL.revokeObjectURL(url)
            throw error
        }
        const previous = this._url
        unpublishFrames(this, this._frames.keys())
        publishFrames(this, refs)
        this._url = url
        this._frames = refs
        // Once the new frames are in place. An element already showing the old image keeps it on screen.
        if (previous !== null) URL.revokeObjectURL(previous)
    }

    /** Takes back the ids this atlas still holds and revokes its URL. Synchronous and idempotent; the atlas can load again. */
    destroy(): void {
        this._generation += 1
        unpublishFrames(this, this._frames.keys())
        this._frames = new Map()
        if (this._url !== null) URL.revokeObjectURL(this._url)
        this._url = null
    }
}

/** The references to the frames on the image at `url`, or a refusal naming a frame that falls outside it. */
function refsOf(
    url: string,
    width: number,
    height: number,
    frames: CheckedFrame[],
    scale: number,
): Map<string, DomTextureRef> {
    const refs = new Map<string, DomTextureRef>()
    const image = `url("${url}")`
    const size = `${width / scale}px ${height / scale}px`
    for (const { id, rect } of frames) {
        if (rect.x + rect.w > width || rect.y + rect.h > height) throw frameOutsideImage(id, rect, width, height)
        const position = `${-rect.x / scale}px ${-rect.y / scale}px`
        refs.set(id, new DomTextureRef(id, rect.w / scale, rect.h / scale, { image, size, position }, null))
    }
    return refs
}
