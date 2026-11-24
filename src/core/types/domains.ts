/**
 * The value space a numeric parameter lives in: the range, the step and the
 * decimals the engine declares for it.
 */
export type NumericDomain = {
    /** Lowest valid value, inclusive. In a config a value below it is a `PerseonConfigError`; through `option().set` it is clipped to it. */
    min: number
    /** Highest valid value, inclusive. In a config a value above it is a `PerseonConfigError`; through `option().set` it is clipped to it. */
    max: number
    /** Increment a control for this value should move by. The engine does not enforce it. */
    step?: number
    /** Number of decimals a control for this value should show. The engine does not round to it. */
    decimals?: number
}

/**
 * The value space a name-like string lives in — the text counterpart of
 * `NumericDomain`. `maxLength` bounds it; `minLength` is how short it may be
 * (0 means "may be empty" — required-ness is enforced by the caller, not here)
 * `trim` says whether leading/trailing whitespace is stripped before measuring
 * and sanitizing, so " Fire " and "Fire" are treated as the same name.
 */
export type TextDomain = {
    /** Fewest characters allowed, measured after trimming when `trim` is on. */
    minLength: number
    /** Most characters allowed, measured after trimming when `trim` is on. */
    maxLength: number
    /** Whether leading and trailing whitespace is ignored when measuring. */
    trim: boolean
}
