import type { ITextureRef } from '../core/rendering'
import type { AtlasPage } from './atlasPage'

/**
 * The texture of a particle: one frame of an atlas the page loaded with `WebGLParticleAtlas`. It carries the size
 * the engine does its arithmetic in and where the frame is on its image, so drawing a particle reads them
 * directly. `WebGLParticleRenderer.resolveTexture` makes them; a host only reads them.
 */
export class WebGLTextureRef implements ITextureRef {
    /** Width of the frame in CSS pixels: its pixels divided by the scale of the atlas. */
    readonly width: number
    /** Height of the frame in CSS pixels. */
    readonly height: number
    /** Left edge of the frame on its image, from 0 to 1. */
    readonly u0: number
    /** Top edge of the frame on its image, from 0 to 1. */
    readonly v0: number
    /** Right edge of the frame on its image, from 0 to 1. */
    readonly u1: number
    /** Bottom edge of the frame on its image, from 0 to 1. */
    readonly v1: number
    /**
     * The image of the atlas the frame is on.
     * @internal
     */
    readonly page: AtlasPage

    /**
     * @param page - The image of the atlas.
     * @param frame - The frame, in pixels of the image.
     * @param scale - The scale of the atlas: how many pixels of the image are one CSS pixel.
     * @internal
     */
    constructor(page: AtlasPage, frame: { x: number; y: number; w: number; h: number }, scale: number) {
        this.page = page
        this.width = frame.w / scale
        this.height = frame.h / scale
        this.u0 = frame.x / page.width
        this.v0 = frame.y / page.height
        this.u1 = (frame.x + frame.w) / page.width
        this.v1 = (frame.y + frame.h) / page.height
    }
}
