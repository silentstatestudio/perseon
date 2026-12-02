import { PerseonConfigError } from '../utils/PerseonConfigError'
import { EmissionPath, PENDING_POINTS } from './EmissionPath'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * Translation of the emission coordinates: where what is born afterwards
 * starts from. It can be moved in two ways. Writing `x`, `y` or `set(x, y)`
 * places the origin there at once, and everything born afterwards is born
 * there. `traceTo(x, y)` continues the origin's path to there, and what is born
 * during the next step is spread along that path.
 */
export interface EmissionTransform {
    /**
     * Offset added to the horizontal origin of what is born afterwards.
     * Writing it places the origin there at once, as `set(x, y)` does, and
     * drops the path `traceTo(x, y)` was drawing. It reads the last point
     * either of them left.
     */
    x: number
    /**
     * Offset added to the vertical origin of what is born afterwards.
     * Writing it places the origin there at once, as `set(x, y)` does, and
     * drops the path `traceTo(x, y)` was drawing. It reads the last point
     * either of them left.
     */
    y: number
    /**
     * Places the origin here at once. Everything born afterwards is born at
     * this point, with no way to it: a jump, as writing `x` and `y` is. The
     * calls of `traceTo(x, y)` still waiting are dropped; what an emitter with
     * a lower `maxUpdateRate` of its own still places before the jump stays on
     * the way it had. A follow-up `traceTo` goes on from here.
     *
     * Use it to teleport an effect; to follow something that moves, call
     * `traceTo(x, y)` instead.
     *
     * @param x the horizontal offset, a finite number.
     * @param y the vertical offset, a finite number.
     * @throws {PerseonConfigError} when either value is not a finite number;
     * nothing is changed then.
     */
    set(x: number, y: number): void
    /**
     * Continues the origin's path to here. The particles born during the
     * next step are spread along the way from where the origin was to this
     * point, each at the instant of the step it is born in, so a fast-moving
     * emitter leaves a continuous trail rather than one clump per frame.
     *
     * It can be called any number of times between two steps: the points are
     * reached in equal shares of the step, the k-th of N at k/N of it. A step
     * spreads up to 64 calls; one more replaces the last of them. `x` and `y`
     * read the new point at once. A call made during a step (from an event
     * listener) waits for the next one, like any other.
     *
     * The way is kept as points in time for as long as an emitter may still
     * ask for them, so one with a lower `maxUpdateRate` of its own, which
     * steps by several frames at once, still places each particle at its
     * instant; the rest are dropped after every step. A path holds 256 points:
     * when the way an emitter still needs does not fit, each new call replaces
     * the newest point, so it keeps its beginning and ends at the origin. With no step
     * (a pause, a `timeScale` of 0, a frame `maxUpdateRate` holds back) the
     * calls wait and are spread over the next step. Before the playback has
     * started, or once it has stopped, it is the same as `set(x, y)`; a new
     * session, `reset()` or `stop()` start with no path.
     *
     * Use it to follow something that moves; to teleport, call `set(x, y)` or
     * write `x` and `y` instead. It draws no random numbers and allocates
     * nothing after its first call.
     *
     * @param x the horizontal offset, a finite number.
     * @param y the vertical offset, a finite number.
     * @throws {PerseonConfigError} when either value is not a finite number;
     * nothing is changed then.
     */
    traceTo(x: number, y: number): void
}

/**
 * What holds one level of the emission transform: the instance, an emitter
 * or a layer. Plain fields, read at every birth (`Emitter._spawnParticle`).
 */
export interface EmissionTransformHolder {
    transformX: number
    transformY: number
    /** The path `traceTo` draws, made by its first call; `null` until then. */
    transformPath: EmissionPath | null
}

/**
 * The `transform` a playback, an emitter view or a layer view hands out:
 * `{ x, y }` written field by field, straight into
 * its holder once the generation is checked. One per view, made the first
 * time it is asked for and kept: a game writes it every frame, and
 * a write allocates nothing. It only moves what is born afterwards.
 */
export class TransformFacade implements EmissionTransform {
    protected readonly _playback: PerseonPlayback
    protected readonly _holder: EmissionTransformHolder
    /** How a diagnostic names each axis and method: `'transform.x'`, `'emitter.transform.set()'`… */
    protected readonly _whatX: string
    protected readonly _whatY: string
    protected readonly _whatSet: string
    protected readonly _whatTraceTo: string

    /** @internal Through the `transform` of a playback or a view. */
    constructor(playback: PerseonPlayback, holder: EmissionTransformHolder, what: string) {
        this._playback = playback
        this._holder = holder
        this._whatX = `${what}.x`
        this._whatY = `${what}.y`
        this._whatSet = `${what}.set()`
        this._whatTraceTo = `${what}.traceTo()`
    }

    public get x(): number {
        return this._holder.transformX
    }
    public set x(value: number) {
        if (!this._playback.checkAlive(this._whatX)) return
        this._holder.transformX = finiteOffset(value, this._whatX)
        this._dropPath()
    }

    public get y(): number {
        return this._holder.transformY
    }
    public set y(value: number) {
        if (!this._playback.checkAlive(this._whatY)) return
        this._holder.transformY = finiteOffset(value, this._whatY)
        this._dropPath()
    }

    public set(x: number, y: number) {
        if (!this._playback.checkAlive(this._whatSet)) return
        finiteOffset(x, this._whatX)
        finiteOffset(y, this._whatY)
        this._holder.transformX = x
        this._holder.transformY = y
        this._dropPath()
    }

    public traceTo(x: number, y: number) {
        if (!this._playback.checkAlive(this._whatTraceTo)) return
        finiteOffset(x, this._whatX)
        finiteOffset(y, this._whatY)
        const holder = this._holder
        const instance = this._playback.instance
        // With no session running there is no step to spread it over: a jump.
        if (!instance.isRunning) {
            holder.transformX = x
            holder.transformY = y
            this._dropPath()
            return
        }
        const path = (holder.transformPath ??= new EmissionPath())
        if (path.pending === 0) {
            path.fromX = holder.transformX
            path.fromY = holder.transformY
        }
        if (path.pending < PENDING_POINTS) path.pending += 1
        path.pendingX[path.pending - 1] = x
        path.pendingY[path.pending - 1] = y
        holder.transformX = x
        holder.transformY = y
        instance.queuePath(path)
    }

    /**
     * A jump: what is born next starts from the point written, with no way to
     * it. A path with points keeps the way before the jump for an emitter
     * that still has to place births there (`EmissionPath.jump`).
     */
    protected _dropPath() {
        const path = this._holder.transformPath
        if (path === null) return
        const instance = this._playback.instance
        if (path.count > 0 && instance.isRunning) path.jump(this._holder, instance)
        else path.clear()
    }
}

/**
 * `value`, or a `PerseonConfigError` when it is not a finite number, as the
 * shortcuts do: a NaN would be copied into every particle born after it.
 */
export const finiteOffset = (value: number, what: string): number => {
    if (Number.isFinite(value)) return value
    throw new PerseonConfigError(`${what}: Value must be a finite number (got ${String(value)})`, what)
}
