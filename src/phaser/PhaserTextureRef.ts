import type { ITextureRef } from '../core/rendering'
import type { PhaserFrameLike } from './phaserTypes'

/**
 * The texture of a particle: the Phaser frame its image draws, and the size the engine does its arithmetic in.
 *
 * That size is the frame's before trimming (`realWidth`, `realHeight`): it is the size Phaser draws an image of
 * the frame at, and what a particle's anchor is a fraction of. It is also what PixiJS reports as the size of a
 * trimmed texture, so an effect measures the same on both.
 */
export class PhaserTextureRef implements ITextureRef {
    /**
     * The frame drawn. When the texture it belongs to is removed while the reference is in use, the renderer
     * points it at the empty frame (Phaser's `__DEFAULT`), since drawing a removed frame fails.
     */
    public frame: PhaserFrameLike
    /** Width of the frame before trimming. */
    public readonly width: number
    /** Height of the frame before trimming. */
    public readonly height: number

    /**
     * Makes the reference to one frame.
     *
     * @param frame - The frame to draw.
     * @param width - The width the engine sees; the frame's untrimmed width by default.
     * @param height - The height the engine sees; the frame's untrimmed height by default.
     */
    constructor(frame: PhaserFrameLike, width: number = frame.realWidth, height: number = frame.realHeight) {
        this.frame = frame
        this.width = width
        this.height = height
    }
}
