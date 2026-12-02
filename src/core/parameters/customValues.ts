import type {
    CustomParameterOption,
    CustomParameterType,
    GlobalParameterOption,
    NumericDomain,
    ParticleAnimationOptions,
    RandomValueList,
    RandomValueRange,
} from '../types'
import type { Diagnostics } from '../utils/diagnostics'
import { CUSTOM_PARAMETER_DOMAINS } from './parametersDefinitions'
import { ParameterSampler } from './ParameterSampler'
import { ParameterTypeChecker } from './ParameterTypeChecker'
import type { SeededRNG } from '../utils/SeededRNG'

/**
 * How a value of a custom parameter (a global or a local the animation
 * declares) is made one it can hold. It depends on what the parameter holds,
 * never on whether it is a global or a local:
 *
 * - `'continuous'`: any finite number, clipped to its domain.
 * - `'discrete'`: a whole number. One with decimals is rounded to the nearest
 *   (a half goes up: 1.5 is 2, -0.5 is 0), then clipped to the whole numbers
 *   of its domain.
 * - `'label'`: one of its labels, given by name. The value it holds is the
 *   label's index, which is what the config stores; from the game, a number
 *   is not a label.
 *
 * Every runtime write of a custom parameter goes through `sanitizeCustomValue`
 * (`setGlobalParameter`, `param(id).set(value)` of a playback or an
 * animation, `play({ params })`), and every value a strategy computes for a
 * `'discrete'` or `'label'` one through `customNumberSettler`.
 */

/** What a custom parameter's value is checked against, worked out once per declaration. */
export interface CustomValueBounds {
    /** What the parameter holds. */
    readonly type: CustomParameterType
    /** The least value it holds: a whole number for a `'discrete'` or `'label'` one. */
    readonly min: number
    /** The greatest value it holds: a whole number for a `'discrete'` or `'label'` one. */
    readonly max: number
    /** The labels of a `'label'` parameter, `null` for the others. */
    readonly labels: readonly string[] | null
}

/**
 * The bounds of a declaration. A `'label'` one (its domain is a list) is
 * bounded by the indexes of its labels, 0 with none. A `'discrete'` one by
 * the whole numbers of its domain. A discrete domain with no whole number in
 * it (0.2 to 0.8) holds a single value, `Math.round(min)` (0 there), which
 * lies outside the domain: the load tells it once (`withWholeNumberParameters`)
 * and does not refuse the file.
 */
export const customValueBoundsOf = (declaration: {
    readonly type: CustomParameterType
    readonly domain: NumericDomain | readonly string[]
}): CustomValueBounds => {
    const { domain } = declaration
    if (Array.isArray(domain)) {
        const { min } = CUSTOM_PARAMETER_DOMAINS.labelIndex
        return { type: 'label', min, max: Math.max(min, domain.length - 1), labels: domain }
    }
    const numeric = domain as NumericDomain
    if (declaration.type !== 'discrete') {
        return { type: 'continuous', min: numeric.min, max: numeric.max, labels: null }
    }
    const min = Math.ceil(numeric.min)
    const max = Math.floor(numeric.max)
    if (min <= max) return { type: 'discrete', min: wholeZero(min), max: wholeZero(max), labels: null }
    const nearest = wholeZero(Math.round(numeric.min))
    return { type: 'discrete', min: nearest, max: nearest, labels: null }
}

/** Whether a `'discrete'` declaration's domain holds no whole number (0.2 to 0.8). */
const hasNoWholeNumber = (declaration: { readonly type: CustomParameterType; readonly domain: unknown }): boolean => {
    if (declaration.type !== 'discrete' || Array.isArray(declaration.domain)) return false
    const domain = declaration.domain as NumericDomain
    return Math.ceil(domain.min) > Math.floor(domain.max)
}

/**
 * The draw of a Range of a `'discrete'` or `'label'` parameter: uniform over
 * the whole numbers from `range.min` to `range.max` (whole numbers already,
 * as the load and `set` leave them), each as likely, or shaped by its
 * `distribution` as a continuous Range is. It asks the RNG for exactly what
 * the continuous draw of the same Range asks: one number per draw, or none
 * when `min` and `max` are the same. The one number `u` in [0, 1) gives
 * `min + floor(u * (max - min + 1))`, never past `max`.
 */
export const wholeRangeSampler = (range: RandomValueRange): ((rng: SeededRNG) => number) => {
    const lo = range.min
    const hi = range.max
    if (hi === lo) return () => lo
    const count = hi - lo + 1
    // The continuous draw over [0, 1], with the same distribution: the same RNG reads, the same shape.
    const unit = ParameterSampler.randomValueFromRange({ ...range, min: 0, max: 1 })
    return (rng) => {
        const offset = Math.floor(unit(rng) * count)
        return wholeZero(offset >= count ? hi : lo + offset)
    }
}

/**
 * What `sanitizeCustomValue` made of a value:
 *
 * - `'taken'`: as it came;
 * - `'rounded'`: a `'discrete'` number with decimals, rounded, inside the domain;
 * - `'clipped'`: a number out of the domain (rounded first, if `'discrete'`), clipped to it;
 * - `'notFinite'`: neither a finite number nor a string;
 * - `'wrongType'`: a label for a number parameter, or a number for a `'label'` one;
 * - `'unknownLabel'`: a label the parameter does not declare.
 *
 * The last three leave `value` as it was, and the caller decides what the
 * parameter holds then: a global goes back to the `value` its animation
 * declares, as if the game had not set it; a local keeps the value it had
 * (the last one set, or what its strategy gives).
 */
export type CustomValueOutcome = 'taken' | 'rounded' | 'clipped' | 'notFinite' | 'wrongType' | 'unknownLabel'

/** Where `sanitizeCustomValue` writes: one object a caller keeps, so that a write allocates nothing. */
export interface CustomValueResult {
    /** The value the parameter holds: a number, or a label's index. Left as it was when the value is refused. */
    value: number
    /** What became of the value. */
    outcome: CustomValueOutcome
}

/** A whole number as it is, with `-0` as 0: `Math.round(-0.4)` is `-0`. */
const wholeZero = (value: number): number => (value === 0 ? 0 : value)

/**
 * The whole number nearest to `value`, as a `'discrete'` parameter rounds: `Math.round`, so a half goes up
 * (18.5 is 19, -0.5 is 0), with `-0` as 0.
 */
export const nearestWhole = (value: number): number => wholeZero(Math.round(value))

/**
 * The number a `'discrete'` or `'label'` parameter holds for `value`: rounded
 * to the nearest whole number, then clipped to `bounds`. A `'continuous'` one
 * is only clipped. `value` is a finite number.
 */
export const settleCustomNumber = (bounds: CustomValueBounds, value: number): number => {
    const whole = bounds.type === 'continuous' ? value : wholeZero(Math.round(value))
    return whole < bounds.min ? bounds.min : whole > bounds.max ? bounds.max : whole
}

/**
 * The function a compiled strategy passes its output through, chosen once
 * when it compiles: for a `'discrete'` or `'label'` parameter it rounds and
 * clips (`settleCustomNumber`); for a `'continuous'` one it is `null`, and the
 * output stays exactly as it is computed.
 */
export const customNumberSettler = (bounds: CustomValueBounds): ((value: number) => number) | null => {
    if (bounds.type === 'continuous') return null
    const { min, max } = bounds
    return (value) => {
        const whole = wholeZero(Math.round(value))
        return whole < min ? min : whole > max ? max : whole
    }
}

/**
 * The one sanitizer of a value the game gives a custom parameter, global or
 * local: see the module comment for each type. Writes the value the parameter
 * holds and what became of it into `into`, and returns it. Allocates nothing.
 */
export const sanitizeCustomValue = (
    bounds: CustomValueBounds,
    value: unknown,
    into: CustomValueResult,
): CustomValueResult => {
    if (typeof value === 'string') {
        const labels = bounds.labels
        if (labels === null) {
            into.outcome = 'wrongType'
            return into
        }
        const index = labels.indexOf(value)
        if (index < 0) {
            into.outcome = 'unknownLabel'
            return into
        }
        into.value = index
        into.outcome = 'taken'
        return into
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        into.outcome = 'notFinite'
        return into
    }
    if (bounds.labels !== null) {
        into.outcome = 'wrongType'
        return into
    }
    const whole = bounds.type === 'continuous' ? value : wholeZero(Math.round(value))
    const settled = whole < bounds.min ? bounds.min : whole > bounds.max ? bounds.max : whole
    into.value = settled
    into.outcome = settled !== whole ? 'clipped' : whole !== value ? 'rounded' : 'taken'
    return into
}

// ── Values of the config ────────────────────────────────────────────────────

/**
 * A strategy of a `'discrete'` or `'label'` parameter with whole numbers: its
 * Fixed value, the values of its List and the ends of its Range rounded and
 * clipped (`settleCustomNumber`). A Linked one is left as it is: its output
 * is settled when it is evaluated. Returns `value` itself when nothing
 * changes, and a new object (the rest of its fields shared) when something does.
 * The value of a `'continuous'` parameter is returned as it is.
 */
export const wholeNumberStrategy = (bounds: CustomValueBounds, value: unknown): unknown => {
    if (bounds.type === 'continuous') return value
    if (typeof value === 'number') return Number.isFinite(value) ? settleCustomNumber(bounds, value) : value
    if (typeof value !== 'object' || value === null) return value
    if (ParameterTypeChecker.isRandomValueList(value)) {
        const list = value as RandomValueList<unknown>
        let changed = false
        const values = list.values.map((entry) => {
            if (typeof entry?.value !== 'number' || !Number.isFinite(entry.value)) return entry
            const settled = settleCustomNumber(bounds, entry.value)
            if (settled === entry.value) return entry
            changed = true
            return { ...entry, value: settled }
        })
        return changed ? { ...list, values } : value
    }
    if (ParameterTypeChecker.isRandomValueRange(value)) {
        const range = value as RandomValueRange
        if (!Number.isFinite(range.min) || !Number.isFinite(range.max)) return value
        const min = settleCustomNumber(bounds, range.min)
        const max = settleCustomNumber(bounds, range.max)
        return min === range.min && max === range.max ? value : { ...range, min, max }
    }
    return value
}

/**
 * `options` with the values of its `'discrete'` and `'label'` parameters in
 * whole numbers (`wholeNumberStrategy`): a global's `value`, a local's Fixed
 * value, List values and Range ends. Each parameter that had to be rounded is
 * told once through `diagnostics`; nothing is refused, so a file written with
 * decimals there still loads. Returns `options` itself when every value was a
 * whole number already, and otherwise a copy whose new parts are frozen, as
 * the loaded config is.
 */
export const withWholeNumberParameters = (
    options: ParticleAnimationOptions,
    diagnostics: Diagnostics | undefined,
): ParticleAnimationOptions => {
    const settle = <T extends GlobalParameterOption | CustomParameterOption>(
        parameters: readonly T[] | undefined,
        field: 'globalParameters' | 'localParameters',
    ): T[] | undefined => {
        if (parameters === undefined) return undefined
        let changed = false
        const settled = parameters.map((parameter) => {
            if (parameter.type === 'continuous') return parameter
            if (hasNoWholeNumber(parameter)) {
                const domainPath = `ParticleAnimationOptions.${field}['${parameter.id}'].domain`
                const held = customValueBoundsOf(parameter).min
                diagnostics?.warnOnce(
                    `whole-domain:${field}:${parameter.id}`,
                    `${domainPath}: a 'discrete' parameter's domain holds no whole number; it holds ${held}, the whole number nearest to its min, which is outside it`,
                    domainPath,
                )
            }
            const value = wholeNumberStrategy(customValueBoundsOf(parameter), parameter.value)
            if (value === parameter.value) return parameter
            changed = true
            const path = `ParticleAnimationOptions.${field}['${parameter.id}'].value`
            diagnostics?.warnOnce(
                `whole-number:${field}:${parameter.id}`,
                `${path}: a '${parameter.type}' parameter holds whole numbers; its values with decimals were rounded to the nearest one`,
                path,
            )
            return deepFreeze({ ...parameter, value }) as T
        })
        return changed ? settled : undefined
    }
    const globals = settle(options.globalParameters, 'globalParameters')
    const locals = settle(options.localParameters, 'localParameters')
    if (globals === undefined && locals === undefined) return options
    return Object.freeze({
        ...options,
        ...(globals !== undefined && { globalParameters: Object.freeze(globals) }),
        ...(locals !== undefined && { localParameters: Object.freeze(locals) }),
    }) as ParticleAnimationOptions
}

const deepFreeze = <T>(value: T): T => {
    if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
        Object.freeze(value)
        for (const item of Object.values(value)) deepFreeze(item)
    }
    return value
}
