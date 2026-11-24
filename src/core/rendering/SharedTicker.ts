import type { ITicker } from './interfaces'

/**
 * One upstream subscription fanned out to many subscribers.
 *
 * An integration hands this to every playback it creates, so two hundred
 * explosions cost the host's ticker **one** callback instead of two hundred
 * registered in whatever order they happened to start. Subscribers run in
 * subscription order, which the host ticker does not promise.
 *
 * It subscribes upstream only while it has someone to serve: an integration
 * with nothing playing costs the host nothing per frame.
 *
 * **The upstream is optional**, because not every host has a ticker to offer —
 * Three.js has none, and the dev steps the world from their own loop. Built
 * without one, this is driven by `update(deltaMS)` instead, and everything above
 * it stays the same: the playbacks still subscribe to a ticker and know nothing
 * about where its frames come from.
 *
 * Not to be confused with Pixi's `Ticker.shared` — this shares a *subscription*,
 * it does not own a frame loop of its own.
 */
export class SharedTicker implements ITicker {
    protected _upstream: ITicker | undefined
    /**
     * Subscribers in subscription order. A removal during a dispatch leaves a
     * hole rather than splicing, or a playback that stops itself mid-frame would
     * shift the one behind it out of that frame.
     */
    protected _subscribers: Array<((deltaMS: number) => void) | null> = []
    protected _holes: number = 0
    protected _dispatching: boolean = false
    protected _connected: boolean = false
    protected _destroyed: boolean = false
    /** Bound once — the same reference has to reach `remove` upstream. */
    protected _dispatch: (deltaMS: number) => void

    /**
     * @param upstream the host's ticker. Omit it for a host that has none: the
     * frames then come from `update`.
     */
    constructor(upstream?: ITicker) {
        this._upstream = upstream
        this._dispatch = (deltaMS: number) => this._dispatchFrame(deltaMS)
    }

    /**
     * Step every subscriber by hand — what a host without a ticker calls from
     * its own loop. Does nothing to a ticker that has an upstream, which is
     * already delivering frames; calling it there would step the world twice.
     */
    public update(deltaMS: number): void {
        // No guard for a destroyed ticker: `destroy` drops every subscriber and
        // refuses new ones, so a frame after it reaches nobody.
        if (this._upstream) return
        this._dispatchFrame(deltaMS)
    }

    /** How many subscribers this ticker serves. */
    public get size(): number {
        return this._subscribers.length - this._holes
    }

    /** Whether it is currently subscribed upstream. */
    public get isConnected(): boolean {
        return this._connected
    }

    /**
     * Subscribe to the frame. Adding the same function twice is a no-op, so a
     * caller that lost track of whether it subscribed cannot get double-stepped.
     * Adding to a destroyed ticker is ignored rather than quietly re-subscribing
     * upstream, where nothing is left to unsubscribe it again.
     */
    public add(callback: (deltaMS: number) => void): void {
        if (this._destroyed) return
        if (this._subscribers.includes(callback)) return
        this._subscribers.push(callback)
        this._connect()
    }

    public remove(callback: (deltaMS: number) => void): void {
        const index = this._subscribers.indexOf(callback)
        if (index < 0) return

        if (this._dispatching) {
            this._subscribers[index] = null
            this._holes += 1
        } else {
            this._subscribers.splice(index, 1)
        }

        if (this.size === 0) this._disconnect()
    }

    /** Whether `destroy()` has run. A destroyed ticker takes no subscribers. */
    public get isDestroyed(): boolean {
        return this._destroyed
    }

    /** Drop every subscriber and let go of the upstream ticker. */
    public destroy(): void {
        this._destroyed = true
        this._disconnect()
        this._subscribers.length = 0
        this._holes = 0
    }

    protected _dispatchFrame(deltaMS: number): void {
        // A frame inside a frame steps every subscriber twice, which is one
        // frame of physics at double speed and nothing to show for it. It takes
        // an upstream ticker that reaches a listener appended while it is
        // already iterating — which is reachable from here, since the last
        // subscriber leaving mid-frame disconnects and the next one reconnects.
        // Pixi v8 does not do this; another host's ticker may.
        if (this._dispatching) return

        this._dispatching = true
        try {
            // Length read once: a subscriber added from inside a frame runs on
            // the next one, never half-way through this one.
            const count = this._subscribers.length
            for (let index = 0; index < count; index++) {
                // Not `?.()`: this is the per-frame line, and the CJS build
                // turns optional calls into a helper invocation.
                const subscriber = this._subscribers[index]
                if (subscriber) subscriber(deltaMS)
            }
        } finally {
            // A throwing subscriber is the host's to deal with, but it must not
            // leave this ticker latched mid-dispatch: every later `remove` would
            // punch a hole nothing ever compacts.
            this._dispatching = false
            if (this._holes > 0) this._compact()
        }
    }

    protected _compact(): void {
        this._subscribers = this._subscribers.filter((subscriber) => subscriber !== null)
        this._holes = 0
    }

    protected _connect(): void {
        if (this._connected || !this._upstream) return
        this._connected = true
        this._upstream.add(this._dispatch)
    }

    protected _disconnect(): void {
        if (!this._connected || !this._upstream) return
        this._connected = false
        this._upstream.remove(this._dispatch)
    }
}
