import type { AtlasPage } from './atlasPage'

/** The side the sheet starts at, in pixels: 1 MB. */
const FIRST_SIZE = 512
/** The side it grows to at most, doubling: 16 MB. */
const LARGEST_SIZE = 2048
/** How many copies one draw makes at most: a few milliseconds, so thousands of new colors do not stall a frame. */
const COPIES_PER_DRAW = 32
/** The place of a copy on the sheet is kept as one number, `y * PLACE + x`: no object per copy. */
export const PLACE = 4096
/** A sheet Canvas 2D can draw on and draw from. */
type SheetCanvas = OffscreenCanvas | HTMLCanvasElement
/** The 2D context of a sheet. */
type SheetContext = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/**
 * The level (0 to 15) of a channel from 0 to 255: the nearest of the 16 values `level · 17` it is drawn as, so 0
 * and 255 are exact and no channel is off by more than 8. `round(c / 17)` in integers; 17 is odd, so there are no
 * ties, and 255 is level 15.
 */
export const levelOf = (channel: number): number => ((channel * 2 + 17) / 34) | 0

/** Two hexadecimal digits of a level drawn as 0 to 255 (`level · 17`): the same digit twice. */
const DIGITS = '0123456789abcdef'

/** A new sheet and its context, of `size` by `size`: an `OffscreenCanvas`, or a `<canvas>` where there is none. */
function makeSheet(size: number): { canvas: SheetCanvas; context: SheetContext } | null {
    let canvas: SheetCanvas
    if (typeof OffscreenCanvas === 'function') {
        canvas = new OffscreenCanvas(size, size)
    } else {
        if (typeof document === 'undefined') return null
        canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
    }
    const context = canvas.getContext('2d') as SheetContext | null
    return context === null ? null : { canvas, context }
}

/**
 * The colors of the Canvas 2D fallback. Canvas 2D has no tint, so a particle whose color is not white is drawn from
 * a copy of its frame multiplied by that color, kept on a sheet of the stage. The color is quantized to 16 levels
 * per channel (0, 17, 34 … 255, the nearest one: an error of up to 8 of 255 per channel, none for 0 and 255), so
 * the few copies of one frame serve an effect whose color changes with life.
 *
 * A copy is made the first time it is wanted, on a shelf of the sheet, 1 pixel apart from the next, inside a clip
 * of its own place: the frame, a `multiply` fill of the color, and a `destination-in` draw of the frame that gives
 * it its alpha back (an operation that would clear the whole sheet without the clip). A frame whose own color is
 * white comes out exactly in the color; on a frame of other colors, a pixel that is partly transparent leans
 * towards the plain color (`(1 − a)·tint + a·color·tint` instead of `color·tint`), a light halo on soft edges.
 *
 * One draw makes at most 32 copies; a particle whose copy is not made yet is drawn without color, from the atlas.
 * The sheet is made with the first copy, at 512 by 512, and grows by doubling to 2048 by 2048, keeping what it
 * holds. Once that is full it makes no more copies: the colors it holds are drawn tinted, any other without color.
 * It is emptied, to start again, after a draw that used none of its copies and wanted one it did not have (the
 * effects it served are gone and others need the room; a draw with no colored particle leaves it as it is), and
 * when the 2D context comes back from a loss. A frame larger than the largest sheet is drawn without color.
 */
export class TintSheet {
    /** The canvas of the sheet, made with the first copy, or `null` until then. */
    protected _canvas: SheetCanvas | null = null
    /** Its context. */
    protected _context: SheetContext | null = null
    /** Whether a sheet could not be made: colors are not drawn, and it is not tried again. */
    protected _unavailable: boolean = false
    /** The side of the sheet. */
    protected _size: number = 0
    /** The copies of each atlas image, by frame and color, to their place on the sheet. */
    protected readonly _copies: Map<AtlasPage, Map<number, number>> = new Map()
    /** Where the free part of the current shelf starts. */
    protected _shelfX: number = 0
    /** The top of the current shelf. */
    protected _shelfY: number = 0
    /** The height of the current shelf, its gap included. */
    protected _shelfHeight: number = 0
    /** Copies made in the current draw. */
    protected _madeThisDraw: number = 0
    /** Whether the current draw drew from the sheet. */
    protected _usedThisDraw: boolean = false
    /** Whether the current draw wanted a copy the sheet did not have. */
    protected _wantedThisDraw: boolean = false
    /** Whether the largest sheet has no room left: no copy is made until it is emptied. */
    protected _full: boolean = false

    /** The sheet to draw the copies from; only read after `placeOf` gave a place. */
    get image(): SheetCanvas {
        return this._canvas as SheetCanvas
    }

    /**
     * Starts a draw: it can make copies again, and a full sheet is emptied when the last draw used none of its
     * copies and wanted one it did not have: then the room is needed, and what the sheet holds is not.
     */
    newDraw(): void {
        if (this._full && !this._usedThisDraw && this._wantedThisDraw) this.empty()
        this._madeThisDraw = 0
        this._usedThisDraw = false
        this._wantedThisDraw = false
    }

    /**
     * Where on the sheet the copy of a frame in `color` is, made now if it is not there and it can be: `y * 4096 +
     * x`, or -1 when it is not there (the particle is drawn without color).
     *
     * @param page - The atlas image the frame is on.
     * @param sx - The left of the frame on the image, in whole pixels.
     * @param sy - Its top.
     * @param sw - Its width.
     * @param sh - Its height.
     * @param color - The packed color of the particle: red in the low byte, then green and blue.
     */
    placeOf(page: AtlasPage, sx: number, sy: number, sw: number, sh: number, color: number): number {
        const level = (levelOf(color & 255) << 8) | (levelOf((color >>> 8) & 255) << 4) | levelOf((color >>> 16) & 255)
        const key = (sy * page.width + sx) * PLACE + level
        let copies = this._copies.get(page)
        if (copies !== undefined) {
            const place = copies.get(key)
            if (place !== undefined) {
                this._usedThisDraw = true
                return place
            }
        }
        this._wantedThisDraw = true
        if (this._madeThisDraw >= COPIES_PER_DRAW || this._full || this._unavailable) return -1
        if (sw > LARGEST_SIZE || sh > LARGEST_SIZE) return -1
        const place = this._room(sw, sh)
        if (place < 0) return -1
        if (copies === undefined) {
            copies = new Map()
            this._copies.set(page, copies)
        }
        this._make(page, sx, sy, sw, sh, place, level)
        copies.set(key, place)
        this._madeThisDraw += 1
        this._usedThisDraw = true
        return place
    }

    /** Forgets the copies of an atlas image that is destroyed; their room comes back when the sheet is emptied. */
    forget(page: AtlasPage): void {
        this._copies.delete(page)
    }

    /** Empties the sheet: what is wanted again is made again. */
    empty(): void {
        this._copies.clear()
        this._shelfX = 0
        this._shelfY = 0
        this._shelfHeight = 0
        this._full = false
        this._context?.clearRect(0, 0, this._size, this._size)
    }

    /** Frees the sheet: a canvas of no size holds no memory. */
    destroy(): void {
        this._copies.clear()
        const canvas = this._canvas
        this._canvas = null
        this._context = null
        this._size = 0
        if (canvas) {
            canvas.width = 0
            canvas.height = 0
        }
    }

    /**
     * The place of a copy of `width` by `height`, on the current shelf or a new one: the sheet is made, or grows,
     * when there is no room. -1, and the sheet is full, when the largest has none.
     */
    protected _room(width: number, height: number): number {
        if (this._canvas === null && !this._open()) return -1
        for (;;) {
            const size = this._size
            if (this._shelfX + width > size) {
                this._shelfY += this._shelfHeight
                this._shelfX = 0
                this._shelfHeight = 0
            }
            // Room down the sheet and across it: a frame wider than the sheet does not fit on a new shelf either.
            if (this._shelfY + height <= size && width <= size) break
            if (size >= LARGEST_SIZE || !this._grow(size * 2)) {
                this._full = true
                return -1
            }
        }
        const place = this._shelfY * PLACE + this._shelfX
        this._shelfX += width + 1
        if (height + 1 > this._shelfHeight) this._shelfHeight = height + 1
        return place
    }

    /** Makes the sheet at its first size; `false`, and never again, where it cannot be made. */
    protected _open(): boolean {
        const sheet = makeSheet(FIRST_SIZE)
        if (sheet === null) {
            this._unavailable = true
            return false
        }
        this._canvas = sheet.canvas
        this._context = sheet.context
        this._size = FIRST_SIZE
        return true
    }

    /**
     * Moves the copies onto a new sheet of `size` and frees the old one: resizing a canvas would erase it. The
     * copies keep their places, so the shelves go on where they were. `false` where the new sheet cannot be made.
     */
    protected _grow(size: number): boolean {
        const sheet = makeSheet(size)
        if (sheet === null) return false
        const old = this._canvas as SheetCanvas
        sheet.context.drawImage(old, 0, 0)
        old.width = 0
        old.height = 0
        this._canvas = sheet.canvas
        this._context = sheet.context
        this._size = size
        // The rest of the last shelf, which ran into the old edge, is free again on the wider sheet.
        return true
    }

    /** Draws the copy of a frame in the color of `level` at `place`, kept to that place by a clip. */
    protected _make(
        page: AtlasPage,
        sx: number,
        sy: number,
        sw: number,
        sh: number,
        place: number,
        level: number,
    ): void {
        const context = this._context as SheetContext
        const x = place % PLACE
        const y = (place - x) / PLACE
        const r = DIGITS[level >> 8]
        const g = DIGITS[(level >> 4) & 15]
        const b = DIGITS[level & 15]
        context.save()
        context.beginPath()
        context.rect(x, y, sw, sh)
        context.clip()
        context.drawImage(page.image, sx, sy, sw, sh, x, y, sw, sh)
        context.globalCompositeOperation = 'multiply'
        context.fillStyle = `#${r}${r}${g}${g}${b}${b}`
        context.fillRect(x, y, sw, sh)
        context.globalCompositeOperation = 'destination-in'
        context.drawImage(page.image, sx, sy, sw, sh, x, y, sw, sh)
        // Takes the clip and the operation away.
        context.restore()
    }
}
