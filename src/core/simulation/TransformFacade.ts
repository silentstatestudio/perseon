import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { PerseonPlayback } from './PerseonPlayback'

/** Translation of the emission coordinates. */
export interface EmissionTransform {
    /** Offset added to the horizontal origin of what is born afterwards. */
    x: number
    /** Offset added to the vertical origin of what is born afterwards. */
    y: number
}

/**
 * What holds one level of the emission transform: the instance, an emitter
 * or a layer. Plain fields, read at every birth (`ParticleItem.init`).
 */
export interface EmissionTransformHolder {
    transformX: number
    transformY: number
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
    /** How a diagnostic names each axis: `'transform.x'`, `'emitter.transform.x'`… */
    protected readonly _whatX: string
    protected readonly _whatY: string

    /** @internal Through the `transform` of a playback or a view. */
    constructor(playback: PerseonPlayback, holder: EmissionTransformHolder, what: string) {
        this._playback = playback
        this._holder = holder
        this._whatX = `${what}.x`
        this._whatY = `${what}.y`
    }

    public get x(): number {
        return this._holder.transformX
    }
    public set x(value: number) {
        if (this._playback.checkAlive(this._whatX)) this._holder.transformX = finiteOffset(value, this._whatX)
    }

    public get y(): number {
        return this._holder.transformY
    }
    public set y(value: number) {
        if (this._playback.checkAlive(this._whatY)) this._holder.transformY = finiteOffset(value, this._whatY)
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
