import { vi } from 'vitest'

/*
 * Doubles for testing the Canvas 2D fallback of the WebGL adapter in Node: a `CanvasRenderingContext2D` that
 * keeps the state a real one keeps (the transform, `globalAlpha`, the composite operation, the smoothing flag,
 * the `save` stack) and records every `drawImage`, `fillRect` and `clearRect` together with the state it ran
 * with, and an `OffscreenCanvas` that hands such a context out, which is what the adapter makes its sheet of
 * tinted frames on.
 *
 * Like the double of the WebGL context, it is faithful where the adapter goes. Setting the size of the canvas
 * resets the state of the context (as a browser does); a context that is lost ignores every call and tells the
 * canvas; one whose loss was cancelled cannot be restored, which is what the specification says of a 2D context
 * and the opposite of WebGL; a value a browser would ignore (an alpha outside 0 to 1, an operation nobody
 * named) is ignored and listed in `problems`, so a typo in an operation or a source rectangle that leaves its
 * image shows up. A method the double does not have throws, so a call nobody expected shows up too.
 *
 * It keeps no pixels, but it keeps the one thing about them a sheet of copies can get wrong: an operation such as
 * `destination-in` clears the whole canvas outside what it draws unless a clip holds it. The double keeps clips
 * of one rectangle, records every draw and fill made with such an operation with the clip in force
 * (`unbounded`), and lists one with no clip in `problems`.
 *
 * It imports nothing of the adapter, and nothing of the WebGL doubles: `webglTestSupport.ts` imports it, to give
 * its canvas a 2D context. Its own tests are in `support.test.ts`, next to it.
 */

/** A 2D transform as `setTransform` takes it: a, b, c, d, e, f, so that (u, v) goes to (a·u + c·v + e, b·u + d·v + f). */
export type Transform = [number, number, number, number, number, number]

/** A rectangle. */
export interface Rect {
    x: number
    y: number
    w: number
    h: number
}

/** The identity transform, which a context has until it is told otherwise. */
export const IDENTITY: Transform = [1, 0, 0, 1, 0, 0]

/** The composite operations of the specification, which are the only ones a context takes. */
const COMPOSITE_OPERATIONS: ReadonlySet<string> = new Set([
    'source-over',
    'source-in',
    'source-out',
    'source-atop',
    'destination-over',
    'destination-in',
    'destination-out',
    'destination-atop',
    'lighter',
    'copy',
    'xor',
    'multiply',
    'screen',
    'overlay',
    'darken',
    'lighten',
    'color-dodge',
    'color-burn',
    'hard-light',
    'soft-light',
    'difference',
    'exclusion',
    'hue',
    'saturation',
    'color',
    'luminosity',
])

/**
 * The operations whose effect is not bounded by what is drawn: by the specification they make everything outside
 * the source transparent (or the source itself), so on a canvas that holds anything else they are safe only
 * inside a clip that keeps them to their place.
 */
export const UNBOUNDED_OPERATIONS: ReadonlySet<string> = new Set([
    'source-in',
    'source-out',
    'destination-in',
    'destination-atop',
    'copy',
])

/** One draw or fill made with an unbounded operation, and the clip that held it, if any. */
export interface UnboundedRecord {
    /** `drawImage` or `fillRect`. */
    call: string
    operation: string
    /** Where it drew, as given. */
    dest: Rect
    /** The clip in force, in canvas pixels, or `null`: then everything outside `dest` was cleared. */
    clip: Rect | null
}

/** One `drawImage` as it ran, with the state of the context at that moment. */
export interface DrawImageRecord {
    /** Its place among the `drawImage` calls of the context. */
    index: number
    /** The image it drew from, as given. */
    image: unknown
    /** The part of the image, or `null` for the forms of `drawImage` that take the whole of it. */
    source: Rect | null
    /** Where it drew, in the coordinates the transform maps to the canvas. */
    dest: Rect
    /** The transform in force. */
    transform: Transform
    /** The `globalAlpha` in force. */
    globalAlpha: number
    /** The `globalCompositeOperation` in force. */
    globalCompositeOperation: string
    /** The `imageSmoothingEnabled` in force. */
    imageSmoothingEnabled: boolean
    /** How many `clearRect` calls the context had had: draws of one flush share it. */
    clears: number
}

/** One `fillRect` as it ran. */
export interface FillRectRecord {
    rect: Rect
    /** The `fillStyle` as it was set, text. */
    fillStyle: string
    transform: Transform
    globalAlpha: number
    globalCompositeOperation: string
    clears: number
}

/** One `clearRect` as it ran. */
export interface ClearRectRecord {
    rect: Rect
    /** The transform in force: a clear that wants to cover the canvas runs with the identity. */
    transform: Transform
}

/** One call recorded on a context. */
export interface Call2D {
    name: string
    args: unknown[]
}

/** The event of the canvas double that tells a context was lost. */
export interface HostEvent {
    defaultPrevented: boolean
}

/** What a context needs of its canvas: the size, which a resize resets it with, and a way to tell it of a loss. */
export interface Canvas2DHost {
    width: number
    height: number
    dispatch(type: string): HostEvent
}

/** The state a context keeps, which `save` and `restore` push and pop, and a resize resets. */
interface State2D {
    transform: Transform
    globalAlpha: number
    globalCompositeOperation: string
    imageSmoothingEnabled: boolean
    fillStyle: string
    /** The clip, as the intersection of the rectangles clipped to (with the identity transform), or `null` for none. */
    clip: Rect | null
}

const initialState = (): State2D => ({
    transform: [...IDENTITY],
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: true,
    fillStyle: '#000000',
    clip: null,
})

/** The part two rectangles share (of no size when they do not meet). */
function intersect(a: Rect, b: Rect): Rect {
    const x = Math.max(a.x, b.x)
    const y = Math.max(a.y, b.y)
    return {
        x,
        y,
        w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x),
        h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y),
    }
}

/** The pixel size of something `drawImage` takes, or `undefined` for one the double does not know. */
function sizeOfImage(image: unknown): { width: number; height: number } | undefined {
    const candidate = image as { width?: unknown; height?: unknown } | null
    if (typeof candidate?.width === 'number' && typeof candidate.height === 'number') {
        return { width: candidate.width, height: candidate.height }
    }
    return undefined
}

/**
 * A `CanvasRenderingContext2D` that records. `draws`, `fills` and `clearRects` hold what was drawn with the state
 * it was drawn with, `writes` counts how often each state property was set (to tell a draw that sets the alpha
 * once per run from one that sets it once per particle), and `problems` lists what a browser would have ignored
 * or thrown for.
 */
export class FakeContext2D {
    /** The canvas that made the context. */
    readonly canvas: Canvas2DHost
    /** The attributes `getContext` was given, if any. */
    attributes: unknown

    calls: Call2D[] = []
    draws: DrawImageRecord[] = []
    fills: FillRectRecord[] = []
    clearRects: ClearRectRecord[] = []
    /** The draws and fills made with an unbounded operation, with the clip that held each. */
    unbounded: UnboundedRecord[] = []
    /** Calls that came while the context was lost, which a real one ignores. */
    callsWhileLost: Call2D[] = []
    /** How often each state property was set, by name (`globalAlpha`, `globalCompositeOperation`, `imageSmoothingEnabled`, `fillStyle`). */
    writes: Record<string, number> = {}
    /** What a browser would have ignored or refused; a test of well-behaved code expects this empty. */
    problems: string[] = []
    /** Whether the context is lost. */
    lost = false
    /** Whether the last `contextlost` was cancelled (`preventDefault`): then the context cannot come back. */
    lossWasPrevented = false

    protected _state: State2D = initialState()
    protected readonly _stack: State2D[] = []
    /** The rectangles of the current path, with the identity transform: what `clip` keeps to. */
    protected _path: Rect[] = []

    constructor(canvas: Canvas2DHost) {
        this.canvas = canvas
    }

    /** The double as the type the adapter is written against. */
    asContext(): CanvasRenderingContext2D {
        return this as unknown as CanvasRenderingContext2D
    }

    // ---- What the tests read ----

    /** How many `clearRect` calls there have been since the context was made (not reset by `reset`). */
    get clears(): number {
        return this._clears
    }

    /** The transform now. */
    get transform(): Transform {
        return [...this._state.transform]
    }

    /** The draws of the last flush: those that came after the last `clearRect`. */
    lastFlushDraws(): DrawImageRecord[] {
        return this.draws.filter((draw) => draw.clears === this._clears)
    }

    /** How many calls of `name` there are, or have been since `from` (an index of `calls`). */
    count(name: string, from = 0): number {
        return this.calls.slice(from).filter((call) => call.name === name).length
    }

    /** Forgets the recorded calls, draws, fills and problems; the state stays. `clears` keeps counting. */
    reset(): void {
        this.calls = []
        this.draws = []
        this.fills = []
        this.clearRects = []
        this.unbounded = []
        this.callsWhileLost = []
        this.writes = {}
        this.problems = []
    }

    // ---- State ----

    get globalAlpha(): number {
        return this._state.globalAlpha
    }
    set globalAlpha(value: number) {
        if (this.lost) {
            this._ignored('set globalAlpha', [value])
            return
        }
        this._wrote('globalAlpha')
        // A browser ignores a value that is not a number from 0 to 1.
        if (!(typeof value === 'number' && value >= 0 && value <= 1)) {
            this.problems.push(`globalAlpha ${String(value)} is ignored: it is not from 0 to 1`)
            return
        }
        this._state.globalAlpha = value
    }

    get globalCompositeOperation(): string {
        return this._state.globalCompositeOperation
    }
    set globalCompositeOperation(value: string) {
        if (this.lost) {
            this._ignored('set globalCompositeOperation', [value])
            return
        }
        this._wrote('globalCompositeOperation')
        if (!COMPOSITE_OPERATIONS.has(value)) {
            this.problems.push(`globalCompositeOperation "${value}" is ignored: it is not an operation`)
            return
        }
        this._state.globalCompositeOperation = value
    }

    get imageSmoothingEnabled(): boolean {
        return this._state.imageSmoothingEnabled
    }
    set imageSmoothingEnabled(value: boolean) {
        if (this.lost) {
            this._ignored('set imageSmoothingEnabled', [value])
            return
        }
        this._wrote('imageSmoothingEnabled')
        this._state.imageSmoothingEnabled = Boolean(value)
    }

    get fillStyle(): string {
        return this._state.fillStyle
    }
    set fillStyle(value: string) {
        if (this.lost) {
            this._ignored('set fillStyle', [value])
            return
        }
        this._wrote('fillStyle')
        this._state.fillStyle = String(value)
    }

    /** The clip now, or `null` for none. */
    get clipRect(): Rect | null {
        return this._state.clip ? { ...this._state.clip } : null
    }

    /** What a resize of the canvas does: every property goes back to its default, the clip and the path go, and the stack is emptied. */
    resetState(): void {
        this._state = initialState()
        this._stack.length = 0
        this._path = []
    }

    // ---- Methods ----

    /** Both forms: six numbers, or an object with `a` to `f` (a `DOMMatrix`). */
    setTransform(...args: unknown[]): void {
        if (!this._log('setTransform', args)) return
        const values = this._numbers(
            'setTransform',
            args.length === 1
                ? ['a', 'b', 'c', 'd', 'e', 'f'].map((key) => (args[0] as Record<string, number>)[key])
                : args,
            6,
        )
        if (values) this._state.transform = values as Transform
    }

    resetTransform(): void {
        if (this._log('resetTransform', [])) this._state.transform = [...IDENTITY]
    }

    save(): void {
        if (!this._log('save', [])) return
        this._stack.push({ ...this._state, transform: [...this._state.transform] })
    }

    beginPath(): void {
        if (this._log('beginPath', [])) this._path = []
    }

    /** A rectangle of the path. The double keeps clips to rectangles drawn with the identity transform, which is all the adapter uses. */
    rect(x: number, y: number, w: number, h: number): void {
        if (!this._log('rect', [x, y, w, h])) return
        if (this._state.transform.some((value, index) => value !== IDENTITY[index])) {
            this.problems.push('rect with a transform: the double keeps clips with the identity only')
        }
        this._path.push({ x, y, w, h })
    }

    /** Clips to the current path, intersected with the clip there is: a path of one rectangle, in the double. */
    clip(): void {
        if (!this._log('clip', [])) return
        if (this._path.length !== 1) {
            this.problems.push(`clip with a path of ${this._path.length} rectangles: the double keeps one`)
            return
        }
        const rect = this._path[0]
        this._state.clip = this._state.clip ? intersect(this._state.clip, rect) : { ...rect }
    }

    restore(): void {
        if (!this._log('restore', [])) return
        const state = this._stack.pop()
        if (state) this._state = state
        else this.problems.push('restore with nothing saved')
    }

    clearRect(x: number, y: number, w: number, h: number): void {
        if (!this._log('clearRect', [x, y, w, h])) return
        this._clears += 1
        this.clearRects.push({ rect: { x, y, w, h }, transform: [...this._state.transform] })
    }

    fillRect(x: number, y: number, w: number, h: number): void {
        if (!this._log('fillRect', [x, y, w, h])) return
        this._noteUnbounded('fillRect', { x, y, w, h })
        this.fills.push({
            rect: { x, y, w, h },
            fillStyle: this._state.fillStyle,
            transform: [...this._state.transform],
            globalAlpha: this._state.globalAlpha,
            globalCompositeOperation: this._state.globalCompositeOperation,
            clears: this._clears,
        })
    }

    /** The three forms of the specification: `(image, dx, dy)`, `(image, dx, dy, dw, dh)` and `(image, sx, sy, sw, sh, dx, dy, dw, dh)`. */
    drawImage(...args: unknown[]): void {
        if (!this._log('drawImage', args)) return
        const image = args[0]
        const numbers = args.slice(1)
        if (![2, 4, 8].includes(numbers.length)) {
            return void this.problems.push(`drawImage with ${args.length} arguments`)
        }
        if (!this._numbers('drawImage', numbers, numbers.length)) return
        const size = sizeOfImage(image)
        if (size && (size.width === 0 || size.height === 0)) {
            return void this.problems.push('drawImage from an image of no size, which a browser refuses')
        }
        let source: Rect | null = null
        let dest: Rect
        if (numbers.length === 8) {
            const [sx, sy, sw, sh, dx, dy, dw, dh] = numbers as number[]
            source = { x: sx, y: sy, w: sw, h: sh }
            dest = { x: dx, y: dy, w: dw, h: dh }
            if (size && (sx < 0 || sy < 0 || sx + sw > size.width + 1e-6 || sy + sh > size.height + 1e-6)) {
                this.problems.push(
                    `drawImage reads (${sx}, ${sy}, ${sw}, ${sh}) outside an image of ${size.width} by ${size.height}`,
                )
            }
        } else if (numbers.length === 4) {
            const [dx, dy, dw, dh] = numbers as number[]
            dest = { x: dx, y: dy, w: dw, h: dh }
        } else {
            const [dx, dy] = numbers as number[]
            dest = { x: dx, y: dy, w: size?.width ?? 0, h: size?.height ?? 0 }
        }
        this._noteUnbounded('drawImage', dest)
        this.draws.push({
            index: this.draws.length,
            image,
            source,
            dest,
            transform: [...this._state.transform],
            globalAlpha: this._state.globalAlpha,
            globalCompositeOperation: this._state.globalCompositeOperation,
            imageSmoothingEnabled: this._state.imageSmoothingEnabled,
            clears: this._clears,
        })
    }

    isContextLost(): boolean {
        return this.lost
    }

    // ---- Context loss ----

    /** Loses the context, and the canvas hears `contextlost` at once; whether it was cancelled is kept. */
    lose(): void {
        if (this.lost) return
        this.lost = true
        this.lossWasPrevented = this.canvas.dispatch('contextlost').defaultPrevented
    }

    /**
     * Brings a lost context back with a clean state, and the canvas hears `contextrestored`. A context whose loss
     * was cancelled does not come back: the call is listed as a problem and nothing happens.
     */
    restoreContext(): void {
        if (!this.lost) return
        if (this.lossWasPrevented) {
            return void this.problems.push(
                'restore of a context whose loss was cancelled: a browser does not restore it',
            )
        }
        this.lost = false
        this.resetState()
        this.canvas.dispatch('contextrestored')
    }

    // ---- Internals ----

    protected _clears = 0

    /** Records a call and says whether it goes through: a lost context ignores everything. */
    protected _log(name: string, args: unknown[]): boolean {
        if (this.lost) {
            this._ignored(name, args)
            return false
        }
        this.calls.push({ name, args })
        return true
    }

    protected _ignored(name: string, args: unknown[]): void {
        this.callsWhileLost.push({ name, args })
    }

    /**
     * Records a draw or fill with an unbounded operation, and lists as a problem one that no clip held: it made
     * the whole canvas outside `dest` transparent.
     */
    protected _noteUnbounded(call: string, dest: Rect): void {
        const operation = this._state.globalCompositeOperation
        if (!UNBOUNDED_OPERATIONS.has(operation)) return
        const clip = this.clipRect
        this.unbounded.push({ call, operation, dest, clip })
        if (clip === null) {
            this.problems.push(`${call} with "${operation}" and no clip: everything outside it is cleared`)
        }
    }

    protected _wrote(property: string): void {
        this.writes[property] = (this.writes[property] ?? 0) + 1
    }

    /** The numbers of a call, or nothing (and a problem) if one is not finite: a browser ignores such a call. */
    protected _numbers(call: string, values: unknown[], expected: number): number[] | null {
        if (
            values.length !== expected ||
            !values.every((value) => typeof value === 'number' && Number.isFinite(value))
        ) {
            this.problems.push(
                `${call} with ${JSON.stringify(values)}: not ${expected} finite numbers, so it is ignored`,
            )
            return null
        }
        return values as number[]
    }
}

/**
 * An `OffscreenCanvas`: a size, which setting resets the state of its context with (and which the adapter sets
 * to 0 to free a sheet), and its one 2D context. It stands for the `OffscreenCanvas` global through
 * `stubOffscreenCanvas`; `instances` lists every one made, so a test finds the sheet the adapter made.
 */
export class FakeOffscreenCanvas implements Canvas2DHost {
    /** Every canvas made since `stubOffscreenCanvas`, in order. */
    static instances: FakeOffscreenCanvas[] = []

    /** How often `width` or `height` was set after the canvas was made. */
    sizeWrites = 0
    /** The context, made the first time `getContext('2d')` is asked. */
    ctx: FakeContext2D | undefined
    /** Every size the canvas has had, in order, the one it was made with first: a sheet that grows or is freed shows here. */
    readonly sizes: Array<[number, number]>
    protected _width: number
    protected _height: number

    constructor(width: number, height: number) {
        this._width = width
        this._height = height
        this.sizes = [[width, height]]
        FakeOffscreenCanvas.instances.push(this)
    }

    get width(): number {
        return this._width
    }
    set width(value: number) {
        this._width = value
        this.sizeWrites += 1
        this.sizes.push([this._width, this._height])
        this.ctx?.resetState()
    }

    get height(): number {
        return this._height
    }
    set height(value: number) {
        this._height = value
        this.sizeWrites += 1
        this.sizes.push([this._width, this._height])
        this.ctx?.resetState()
    }

    getContext(type: string, attributes?: unknown): FakeContext2D | null {
        if (type !== '2d') return null
        if (!this.ctx) {
            this.ctx = new FakeContext2D(this)
            this.ctx.attributes = attributes
        }
        return this.ctx
    }

    /** An offscreen canvas has no listeners to call: its context is never lost by the double. */
    dispatch(): HostEvent {
        return { defaultPrevented: false }
    }
}

/**
 * Makes `OffscreenCanvas` the double for the test (taken away by `vi.unstubAllGlobals`, which the environment
 * of the WebGL doubles does in `uninstall`), and forgets the canvases of the tests before. Returns the class.
 */
export function stubOffscreenCanvas(): typeof FakeOffscreenCanvas {
    FakeOffscreenCanvas.instances = []
    vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas)
    return FakeOffscreenCanvas
}

/** The red, green and blue (0 to 255) of a `fillStyle` set as `#rgb`, `#rrggbb`, `rgb(r, g, b)` or `rgba(r, g, b, a)`; `null` for anything else. */
export function parseFillStyle(style: string): [number, number, number] | null {
    const text = style.trim().toLowerCase()
    const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(text)
    if (long) return [parseInt(long[1], 16), parseInt(long[2], 16), parseInt(long[3], 16)]
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text)
    if (short) return [parseInt(short[1], 16) * 17, parseInt(short[2], 16) * 17, parseInt(short[3], 16) * 17]
    const functional =
        /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*(?:,\s*[\d.]+\s*)?\)$/.exec(text)
    if (functional) return [Number(functional[1]), Number(functional[2]), Number(functional[3])]
    return null
}

/** Where the point (u, v) of the unit square of a draw ends up on the canvas, in buffer pixels. */
export function mapPoint(transform: Transform, u: number, v: number): [number, number] {
    const [a, b, c, d, e, f] = transform
    return [a * u + c * v + e, b * u + d * v + f]
}
