import type { ITicker } from '../core/rendering'

/** A listener of the clock. */
type FrameListener = (deltaMS: number) => void

/**
 * A clock on `requestAnimationFrame`, the one the WebGL renderer lends to the engine. It asks for frames only
 * while something listens, so a page with nothing playing costs nothing, and hands every listener, in the order
 * they were added, the milliseconds since the previous frame.
 *
 * The first frame after the clock starts counts from the moment it started (`performance.now()`), as the PixiJS
 * ticker does. A hidden tab gets no frames from the browser; the long delta of the first frame after it is
 * clipped by the engine, so there is no code here for page visibility.
 */
export class AnimationFrameTicker implements ITicker {
    /** The listeners in the order they were added; a removal during a frame leaves a hole, closed after it. */
    protected _listeners: Array<FrameListener | null> = []
    /** The holes in `_listeners`. */
    protected _holes: number = 0
    /** Whether the listeners are being called. */
    protected _dispatching: boolean = false
    /** The pending `requestAnimationFrame`, or 0. */
    protected _handle: number = 0
    /** The time of the previous frame, in the clock of `performance.now()`. */
    protected _last: number = 0
    /** The frame callback, bound once. */
    protected readonly _onFrame: (time: number) => void = (time) => this._frame(time)

    /** How many listeners there are. */
    get size(): number {
        return this._listeners.length - this._holes
    }

    /** Calls `fn` on every frame from the next one; adding the same function again does nothing. */
    add(fn: FrameListener): void {
        if (this._listeners.includes(fn)) return
        this._listeners.push(fn)
        if (this._handle === 0 && !this._dispatching) {
            this._last = performance.now()
            this._request()
        }
    }

    /** Stops calling `fn`. When no listener is left the clock stops asking for frames. */
    remove(fn: FrameListener): void {
        const index = this._listeners.indexOf(fn)
        if (index < 0) return
        if (this._dispatching) {
            this._listeners[index] = null
            this._holes += 1
            return
        }
        this._listeners.splice(index, 1)
        if (this.size === 0 && this._handle !== 0) {
            cancelAnimationFrame(this._handle)
            this._handle = 0
        }
    }

    /** Asks the browser for the next frame. */
    protected _request(): void {
        this._handle = requestAnimationFrame(this._onFrame)
    }

    /** One frame: every listener, then the next frame if someone still listens. */
    protected _frame(time: number): void {
        this._handle = 0
        // The timestamp of a frame can be a little earlier than a `performance.now()` read during the frame before.
        const delta = time > this._last ? time - this._last : 0
        this._last = time
        this._dispatching = true
        try {
            // Read once: a listener added during the frame is called from the next one.
            const count = this._listeners.length
            for (let index = 0; index < count; index++) {
                const listener = this._listeners[index]
                if (listener !== null) listener(delta)
            }
        } finally {
            this._dispatching = false
            if (this._holes > 0) {
                this._listeners = this._listeners.filter((listener) => listener !== null)
                this._holes = 0
            }
            // Also after a listener threw: the others still need their frames.
            if (this.size > 0) this._request()
        }
    }
}
