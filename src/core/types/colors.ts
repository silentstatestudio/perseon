import type { CurveDefinition, ProbabilityCurveKind } from './curves'
import type { RandomValueList } from './parameters'

/**
 * One stop of a gradient: `[position, color]`. The color is a `0xRRGGBB` number. The position is from 0 to 1
 * in a `ColorRandomRange`, and in the source parameter's own units in a `ColorGradientDefinition`. Stops go in
 * non-decreasing order of position.
 */
export type ColorStop = [number, number] // [position, color]

/**
 * A color that follows a parameter: the live value of the source picks a
 * position on the gradient, on every frame.
 */
export interface ColorGradientDefinition {
    /**
     * The gradient, as `[position, color]` pairs in non-decreasing order of position: the position is a value
     * of the source, in its own units, and the color a `0xRRGGBB` number.
     */
    stops: ColorStop[]
    /** The source whose value is the position: `lifeProgress` for a color over the particle's life. */
    sourceParameterId: string
}

/**
 * A gradient the particle samples ONCE at spawn to freeze a random color for
 * its whole life. `stops` positions are normalized to [0,1]; a random position
 * `x∈[0,1]` is drawn (optionally biased by `distribution`) and mapped through
 * the gradient. Distinguished from `ColorGradientDefinition` by the absence of
 * `sourceParameterId` (that one re-samples every frame against a live source).
 */
export interface ColorRandomRange {
    /** The gradient to pick from, as `[position, color]` pairs. */
    stops: ColorStop[]
    /** How likely each position of the gradient is to be picked: x is the position (0 to 1), y the relative probability. Absent, every position is as likely as any other. */
    distribution?: CurveDefinition
    /** Which preset `distribution` is, or `custom`. The engine reads `distribution`, not this. */
    distributionKind?: ProbabilityCurveKind
}

/**
 * A color in any of its modes; every color in it is a `0xRRGGBB` number:
 * - a number: that color, fixed.
 * - `ColorGradientDefinition`: a gradient that follows a parameter.
 * - `ColorRandomRange`: a random color of a gradient, frozen at birth.
 * - `RandomValueList<number>`: one color of a list.
 */
export type SpawnColor = number | ColorGradientDefinition | ColorRandomRange | RandomValueList<number>
