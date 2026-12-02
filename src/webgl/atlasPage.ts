/** What an atlas page is drawn from: an image the GPU can take as it is. */
export type AtlasImage = ImageBitmap | HTMLImageElement | HTMLCanvasElement

/**
 * The image of one loaded atlas, as the stages draw it. Each stage puts it on the GPU the first time it draws a
 * frame of it, and deletes that texture when the page is destroyed: an atlas destroys its page when it is
 * replaced or destroyed itself. Not exported: the frames of an atlas carry it.
 */
export class AtlasPage {
    /** The image. */
    readonly image: AtlasImage
    /** Its width in pixels. */
    readonly width: number
    /** Its height in pixels. */
    readonly height: number
    /**
     * Whether the colors of the image are already multiplied by its alpha: an `ImageBitmap` decoded here is, so the
     * upload must not do it again; an element of the page is not, so the upload does it.
     */
    readonly premultiplied: boolean
    /** Set by `destroy`; a page that is destroyed is not drawn. */
    destroyed: boolean = false
    /** Whether the atlas made the image, and so closes it; an element of the page is never closed. */
    protected readonly _owned: boolean
    /** Who is told when the page goes: the stages that put it on the GPU. */
    protected readonly _watchers: Set<(page: AtlasPage) => void> = new Set()

    /**
     * @param image - The image.
     * @param width - Its width in pixels.
     * @param height - Its height in pixels.
     * @param owned - Whether the atlas made it (a decoded `ImageBitmap`, which is premultiplied and is closed here).
     */
    constructor(image: AtlasImage, width: number, height: number, owned: boolean) {
        this.image = image
        this.width = width
        this.height = height
        this._owned = owned
        this.premultiplied = owned
    }

    /** Calls `watcher` once, when the page is destroyed. */
    watch(watcher: (page: AtlasPage) => void): void {
        if (!this.destroyed) this._watchers.add(watcher)
    }

    /** Stops telling `watcher`. */
    unwatch(watcher: (page: AtlasPage) => void): void {
        this._watchers.delete(watcher)
    }

    /** Marks the page destroyed, tells who drew it, and closes the image if the atlas made it. Idempotent. */
    destroy(): void {
        if (this.destroyed) return
        this.destroyed = true
        const watchers = [...this._watchers]
        this._watchers.clear()
        for (const watcher of watchers) watcher(this)
        if (this._owned) (this.image as ImageBitmap).close()
    }
}
