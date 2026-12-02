import { customValueBoundsOf, type CustomValueBounds } from '../parameters/customValues'
import { localDeclarationOf } from '../parameters/setValidation'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { createDiagnostics } from '../utils/diagnostics'
import type { CustomParameterOption, ParticleAnimationOptions } from '../types'
import { localValueOf } from './LocalParameterHandle'
import type { AnimationData } from './AnimationData'

/**
 * One entry of an animation's `localDefaults`: the value as `set`
 * was given it, and the value it pins.
 */
export interface LocalDefault {
    /** The number the local holds (clipped, and rounded in a `'discrete'` one), or the label. What `get()` returns. */
    readonly given: number | string
    /** What an instance pins the local to: the number, or the label's index. */
    readonly value: number
}

/** What a default reads and writes of its animation: nothing that depends on the host's container type. */
interface DefaultsOwner {
    readonly options: ParticleAnimationOptions
    readonly data: AnimationData
    localDefaultOf(id: string): LocalDefault | undefined
    setLocalDefault(id: string, entry: LocalDefault | undefined): void
}

/** An animation's data always carries its channel; the type also covers data built outside one. */
const NO_ANIMATION_DIAGNOSTICS = createDiagnostics()

/**
 * The default of one of an animation's locals: the only thing of the template
 * the API changes. A table of values, not a configuration: it compiles nothing
 * and the data is never written. Each instance copies the table when it is prepared, as
 * pinned values, so a default reaches only the instances prepared after it:
 * a Range, a List or a `'particle'` local stops being drawn in them, for the
 * whole session and for every particle. An instance draws again with
 * `pb.param(id).set(config)`.
 *
 * Built by `PerseonAnimation.param(id)`.
 */
export class LocalDefaultHandle {
    /** The local's id, as `param` was given it. */
    public readonly id: string

    /** @internal */
    protected readonly _animation: DefaultsOwner
    /** @internal */
    protected readonly _declaration: CustomParameterOption
    /** @internal What the local holds and its bounds, worked out once. */
    protected readonly _bounds: CustomValueBounds

    /** Built by the engine; a host gets it from `PerseonAnimation.param(id)`. */
    // eslint-disable-next-line no-restricted-syntax -- the engine builds these; a private constructor keeps `new` out of the published declarations, where `create` is stripped
    private constructor(animation: DefaultsOwner, id: string) {
        this._declaration = localDeclarationOf(id, animation.options)
        this._bounds = customValueBoundsOf(this._declaration)
        this._animation = animation
        this.id = id
    }

    /** @internal Through `param(id)`. */
    public static create(animation: DefaultsOwner, id: string): LocalDefaultHandle {
        return new LocalDefaultHandle(animation, id)
    }

    /** The default, as it was set (the number it holds, or a label); `undefined` without one. */
    public get(): number | string | undefined {
        return this._animation.localDefaultOf(this.id)?.given
    }

    /**
     * Set the default, as `playback.param(id).set(value)` takes a value: a
     * `'continuous'` local, a number clipped to its domain with a warning; a
     * `'discrete'` one, a number rounded to the nearest whole number, then
     * clipped; a `'label'` one, the name of one of its labels. A number for a
     * `'label'` local, a label for a number one, or a label it does not
     * declare is told once and leaves the entry as it was. A strategy is not
     * a default: it is set on an instance. A number that is not finite, or a
     * value that is neither a number nor a string, throws a
     * `PerseonConfigError` and leaves the entry as it was.
     */
    public set(value: number | string): void {
        if (typeof value !== 'number' && typeof value !== 'string') {
            throw new PerseonConfigError(
                `param('${this.id}'): a default is a number or a label. A strategy is set on an instance: ` +
                    `playback.param('${this.id}').set(config)`,
                this.id,
            )
        }
        const diagnostics = this._animation.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS
        const pinned = localValueOf(this._declaration, this._bounds, value, diagnostics)
        if (pinned === undefined) return
        this._animation.setLocalDefault(this.id, { given: typeof value === 'string' ? value : pinned, value: pinned })
    }

    /** Erase the entry: the instances prepared after it start from the data. */
    public reset(): void {
        this._animation.setLocalDefault(this.id, undefined)
    }
}
