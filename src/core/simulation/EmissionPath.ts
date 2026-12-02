/**
 * How many timed points a path holds. It only keeps what an emitter may
 * still ask for (`prune`), so without emitters that step slower than their
 * playback it holds one step's calls; when the way an emitter still needs
 * does not fit, each new call replaces the newest point, as within a step:
 * the path keeps its beginning and ends where the origin really is.
 */
export const PATH_POINTS = 256
/** `slot & PATH_MASK` wraps a slot of the ring. */
export const PATH_MASK = PATH_POINTS - 1

/** How many calls one step can spread; one more replaces the last of them. */
export const PENDING_POINTS = 64

/** What a path reads from its playback when it times its pending calls. */
export interface PathClock {
    /** The simulated time at which the step that just began starts. */
    readonly stepStartTime: number
    /** The simulated time at which it ends. */
    readonly elapsedTotal: number
}

/**
 * What reads a path: the playback for its own (every emitter reads it), an
 * emitter for its own and its layers'. A field, not an argument: a decimal
 * number handed to a call is boxed.
 */
export interface PathReader {
    /**
     * The oldest instant a birth may still ask the path for: the end of the
     * last step of the emitter (of the slowest of them, for the playback's).
     */
    readonly pathHorizon: number
}

/**
 * The way one level of the emission transform went, written by `traceTo`: a
 * ring of points, each with the simulated time at which the origin was there.
 *
 * The calls that come in between two steps wait in `pendingX`/`pendingY` with
 * no time yet. When the next step begins, its playback times them (`stamp`):
 * the N of them share the step equally, the k-th at k/N of it, after a point
 * at its start where the origin was before them. The points stay after the
 * step for as long as an emitter may still ask for them, so one that steps by
 * several frames at once finds the way of all of them; after every step the
 * ones no emitter can ask for any more are dropped (`prune`). A jump, or a new
 * session, empties it (`clear`).
 *
 * Made by the first `traceTo` of its level and kept: nothing is allocated
 * after that.
 */
export class EmissionPath {
    public readonly xs = new Float64Array(PATH_POINTS)
    public readonly ys = new Float64Array(PATH_POINTS)
    public readonly ts = new Float64Array(PATH_POINTS)
    /** The slot of the oldest point. */
    public head: number = 0
    /** How many timed points the ring holds. */
    public count: number = 0

    public readonly pendingX = new Float64Array(PENDING_POINTS)
    public readonly pendingY = new Float64Array(PENDING_POINTS)
    /** How many calls wait for the next step. */
    public pending: number = 0
    /** Where the origin was when the first of the pending calls came in. */
    public fromX: number = 0
    public fromY: number = 0
    /** Whether its playback has it in the list of paths to time at the next step. */
    public queued: boolean = false

    /** No points and no pending calls: what is born next is born at the transform. */
    public clear() {
        this.head = 0
        this.count = 0
        this.pending = 0
    }

    /**
     * Give the pending calls their times in the step `clock` has just begun,
     * and move them into the ring. A point where the origin was before them
     * goes first, at the start of the step, unless the ring already ends there.
     */
    public stamp(clock: PathClock) {
        this.queued = false
        const calls = this.pending
        if (calls === 0) return
        this.pending = 0
        const start = clock.stepStartTime
        const end = clock.elapsedTotal
        const xs = this.xs
        const ys = this.ys
        const ts = this.ts
        // Written out rather than through helpers: a decimal number handed to a call is boxed.
        const endsAtStart = this.count > 0 && ts[(this.head + this.count - 1) & PATH_MASK] === start
        for (let k = endsAtStart ? 1 : 0; k <= calls; k++) {
            // Full: the newest point gives way, so the path keeps its beginning and ends where the origin is.
            const full = this.count === PATH_POINTS
            const slot = (this.head + this.count - (full ? 1 : 0)) & PATH_MASK
            xs[slot] = k === 0 ? this.fromX : this.pendingX[k - 1]
            ys[slot] = k === 0 ? this.fromY : this.pendingY[k - 1]
            ts[slot] = k === calls ? end : start + ((end - start) * k) / calls
            if (!full) this.count += 1
        }
    }

    /**
     * A jump of the origin to where `holder` now stands, at the end of the
     * last step (`clock.elapsedTotal`): what is born after that instant is
     * born there, and what an emitter that holds frames still places before it
     * stays on the way it had. Two points at that instant, where the origin
     * was and where it jumped to, so nothing is placed in between; the
     * pruning drops the old way once no emitter needs it. The calls that were
     * waiting are dropped: the jump comes after them.
     */
    public jump(holder: { readonly transformX: number; readonly transformY: number }, clock: PathClock) {
        this.pending = 0
        const time = clock.elapsedTotal
        const xs = this.xs
        const ys = this.ys
        const ts = this.ts
        for (let k = 0; k < 2; k++) {
            const newest = (this.head + this.count - 1) & PATH_MASK
            // Where the origin stood until the jump, and then where it jumped to.
            const x = k === 0 ? xs[newest] : holder.transformX
            const y = k === 0 ? ys[newest] : holder.transformY
            const full = this.count === PATH_POINTS
            const slot = (this.head + this.count - (full ? 1 : 0)) & PATH_MASK
            xs[slot] = x
            ys[slot] = y
            ts[slot] = time
            if (!full) this.count += 1
        }
    }

    /**
     * Drop the points no birth can ask for any more: those before the oldest
     * instant `reader` may still ask for, but the last of them, which the way
     * from there starts at.
     */
    public prune(reader: PathReader) {
        const horizon = reader.pathHorizon
        const ts = this.ts
        while (this.count > 1 && ts[(this.head + 1) & PATH_MASK] <= horizon) {
            this.head = (this.head + 1) & PATH_MASK
            this.count -= 1
        }
    }
}
