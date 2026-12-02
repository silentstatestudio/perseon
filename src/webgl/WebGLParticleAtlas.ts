import { AtlasPage } from './atlasPage'
import type { AtlasImage } from './atlasPage'
import { publishFrames, unpublishFrames } from './frameRegistry'
import { WebGLTextureRef } from './WebGLTextureRef'

/** A rectangle of the image of an atlas, in its pixels. */
export interface WebGLParticleAtlasRect {
    /** Left edge. */
    x: number
    /** Top edge. */
    y: number
    /** Width. */
    w: number
    /** Height. */
    h: number
}

/** A size in pixels of the image of an atlas. */
export interface WebGLParticleAtlasSize {
    /** Width. */
    w: number
    /** Height. */
    h: number
}

/** One frame of the JSON of an atlas. */
export interface WebGLParticleAtlasFrame {
    /** Where the frame is on the image. */
    frame: WebGLParticleAtlasRect
    /** Whether the packer rotated the frame. A rotated frame is refused: Perseon Particle Studio never writes one. */
    rotated?: boolean
    /** Whether the packer trimmed the frame. A trimmed frame is refused: Perseon Particle Studio never writes one. */
    trimmed?: boolean
    /** The size of the frame before trimming; read by other tools, not here. */
    sourceSize?: WebGLParticleAtlasSize
    /** Where the trimmed frame sits in its untrimmed size; read by other tools, not here. */
    spriteSourceSize?: WebGLParticleAtlasRect
}

/** The `meta` of the JSON of an atlas. Only `scale` is read; the rest is kept for other tools. */
export interface WebGLParticleAtlasMeta {
    /** How many pixels of the image are one CSS pixel: a positive number, or a string of one, as packers write it. Defaults to 1. */
    scale?: number | string
    /** The file name of the image, as the packer wrote it. Not read: the image is given to `load`. */
    image?: string
    /** The size of the image, as the packer wrote it. Not read: the size is the image's own. */
    size?: WebGLParticleAtlasSize
    /** Whatever else the packer wrote. */
    [key: string]: unknown
}

/**
 * The JSON of an atlas, as Perseon Particle Studio exports it next to its image (the TexturePacker "hash"
 * shape): the frames by id, and the `meta`.
 */
export interface WebGLParticleAtlasData {
    /** The frames, by the id an animation names them with. */
    frames: Record<string, WebGLParticleAtlasFrame>
    /** What the packer says about the whole atlas. */
    meta: WebGLParticleAtlasMeta
}

/** What `load` takes as the image of an atlas. */
export type WebGLParticleAtlasImage = string | URL | Blob | HTMLImageElement | HTMLCanvasElement

/** A frame read from the JSON, before the image is known. */
interface CheckedFrame {
    id: string
    rect: WebGLParticleAtlasRect
}

/** An image ready to be a page, and whether this atlas made it. */
interface OpenedImage {
    image: AtlasImage
    width: number
    height: number
    owned: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** Whether the global `name` exists and `value` is one of its instances, so nothing breaks where it does not exist. */
const isInstance = (
    value: unknown,
    name: 'Blob' | 'HTMLImageElement' | 'HTMLCanvasElement' | 'ImageBitmap',
): boolean => {
    const type = (globalThis as Record<string, unknown>)[name]
    return typeof type === 'function' && value instanceof (type as new () => unknown)
}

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

/** Decodes bytes to a bitmap premultiplied by the decoder, which this atlas owns. */
async function decode(blob: Blob): Promise<OpenedImage> {
    const bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'premultiply' })
    return { image: bitmap, width: bitmap.width, height: bitmap.height, owned: true }
}

/** Turns what `load` was given into an image the GPU takes, or a refusal that says what it accepts. */
async function openImage(image: unknown): Promise<OpenedImage> {
    if (typeof image === 'string' || (typeof URL === 'function' && image instanceof URL)) {
        const url = String(image)
        const response = await fetch(url)
        if (!response.ok) {
            throw new Error(
                `Perseon - The atlas image ${url} could not be fetched: ${response.status} ${response.statusText}`,
            )
        }
        return decode(await response.blob())
    }
    if (isInstance(image, 'Blob')) return decode(image as Blob)
    if (isInstance(image, 'HTMLImageElement')) {
        const element = image as HTMLImageElement
        if (!element.complete) await element.decode()
        // Loaded and empty: an <img> whose src failed (a wrong path, or another origin without CORS).
        if (element.naturalWidth === 0 || element.naturalHeight === 0) {
            throw new Error(
                'Perseon - The <img> given as the image of an atlas has no pixels: it failed to load. Check its src, and CORS for an image of another origin.',
            )
        }
        return { image: element, width: element.naturalWidth, height: element.naturalHeight, owned: false }
    }
    if (isInstance(image, 'HTMLCanvasElement')) {
        const canvas = image as HTMLCanvasElement
        return { image: canvas, width: canvas.width, height: canvas.height, owned: false }
    }
    if (isInstance(image, 'ImageBitmap')) {
        // WebGL does not premultiply an ImageBitmap on upload, and one that is not premultiplied would draw dark edges.
        throw new Error(
            'Perseon - An ImageBitmap is not accepted as the image of an atlas: pass its URL, its Blob, an <img> or a <canvas>.',
        )
    }
    throw new Error('Perseon - The image of an atlas must be a URL, a Blob, an <img> or a <canvas>.')
}

/**
 * Loads the atlas a page's effects draw from: an image and the JSON Perseon Particle Studio exports with it.
 * Once it is loaded, every frame id of the JSON resolves for every `Perseon` and every canvas of the page.
 *
 * ```ts
 * const data = await (await fetch('/fx/perseon-particle-atlas.json')).json()
 * await new WebGLParticleAtlas().load('/fx/perseon-particle-atlas.png', data)
 * ```
 *
 * The image can be a URL (fetched and decoded here, which needs CORS from another origin), a `Blob` such as a
 * file the user picked, or an `<img>` or `<canvas>` of the page. Ownership is explicit: an image this atlas
 * decoded is closed when it is replaced or destroyed; an element of the page is never touched. Between atlases
 * the last to publish an id wins it, and `destroy` gives back only the ids this atlas still holds.
 *
 * Frames that are rotated or trimmed are refused: the editor never writes them.
 */
export class WebGLParticleAtlas {
    /** The image of the last successful `load`, or `null`. */
    protected _page: AtlasPage | null = null
    /** The frames of the last successful `load`, by id. */
    protected _frames: Map<string, WebGLTextureRef> = new Map()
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
     * Loads the image and publishes the frames of `data`, replacing what this atlas had. The data are checked
     * before the image is asked for, and the frames against its size once it is decoded. A load that fails
     * publishes nothing: what this atlas had stays published, the image taken for the call is released, and the
     * promise rejects with what failed. Data that fail the check are refused before anything else, so they do not
     * cancel a load already in flight. A load overtaken by a later `load` or by `destroy` publishes nothing: it
     * resolves once its image is in, or rejects if fetching or decoding that image failed.
     *
     * @param image - A URL, a `Blob`, an `<img>` or a `<canvas>`.
     * @param data - The JSON of the atlas, parsed.
     */
    async load(image: WebGLParticleAtlasImage, data: WebGLParticleAtlasData): Promise<void> {
        // Checked first: invalid data must not cancel a load in flight that is fine.
        const { frames, scale } = readFrames(data)
        const generation = ++this._generation
        const opened = await openImage(image)
        const page = new AtlasPage(opened.image, opened.width, opened.height, opened.owned)
        if (generation !== this._generation) {
            page.destroy()
            return
        }
        let refs: Map<string, WebGLTextureRef>
        try {
            refs = this._refsOf(page, frames, scale)
        } catch (error) {
            page.destroy()
            throw error
        }
        const previous = this._page
        unpublishFrames(this, this._frames.keys())
        publishFrames(this, refs)
        this._page = page
        this._frames = refs
        // After the new frames are in place: the stages that drew the old image delete its texture.
        previous?.destroy()
    }

    /** Takes back the ids this atlas still holds and releases its image. Synchronous and idempotent; the atlas can load again. */
    destroy(): void {
        this._generation += 1
        unpublishFrames(this, this._frames.keys())
        this._frames = new Map()
        this._page?.destroy()
        this._page = null
    }

    /** The references to the frames on `page`, or a refusal naming a frame that falls outside it. */
    protected _refsOf(page: AtlasPage, frames: CheckedFrame[], scale: number): Map<string, WebGLTextureRef> {
        const refs = new Map<string, WebGLTextureRef>()
        for (const { id, rect } of frames) {
            if (rect.x + rect.w > page.width || rect.y + rect.h > page.height) {
                throw new Error(
                    `Perseon - The atlas frame "${id}" (${rect.x}, ${rect.y}, ${rect.w} by ${rect.h}) falls outside the image of ${page.width} by ${page.height} pixels.`,
                )
            }
            refs.set(id, new WebGLTextureRef(page, rect, scale))
        }
        return refs
    }
}
