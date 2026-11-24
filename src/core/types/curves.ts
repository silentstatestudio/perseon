/**
 * A curve through points: for an x, it gives a y. What x and y measure depends
 * on where the curve is used (a transfer function, a probability, a waveform).
 */
export interface CurveDefinition {
    /** The points the curve passes through. Read in order of x. */
    points: {
        /** Position along the curve's horizontal axis: the input. */
        x: number
        /** The curve's value at `x`: the output. */
        y: number
    }[]
    /**
     * One number per segment between two consecutive points, from -1 to 1: 0 is
     * a straight line, and the sign says to which side the segment bends.
     */
    segmentBends: number[]
}

/**
 * The built-in probability curves, from the range's `min` side (x = 0) to its
 * `max` side (x = 1): `'uniform'` (equal everywhere), `'lowBias'` (likelier near
 * `min`), `'highBias'` (likelier near `max`), `'centerBias'` (likelier in the
 * middle), `'edgeBias'` (likelier near both ends), `'bell'` (a narrow central
 * bell) and `'doublePeak'` (two peaks).
 */
export type ProbabilityCurvePresetId =
    'uniform' | 'lowBias' | 'highBias' | 'centerBias' | 'edgeBias' | 'bell' | 'doublePeak'

/** Which probability curve a distribution is: one of the built-in presets, or a custom curve. */
export type ProbabilityCurveKind =
    | {
          /** `'preset'`: the curve is the built-in one named by `presetId`. */
          type: 'preset'
          /** Which built-in curve, by its id in `PROBABILITY_CURVE_PRESETS`. */
          presetId: ProbabilityCurvePresetId
      }
    | {
          /** `'custom'`: the curve was drawn by hand rather than taken from a preset. */
          type: 'custom'
      }

/** A built-in probability curve, with the text and icon a tool shows for it. */
export interface ProbabilityCurvePreset {
    /** Which preset this is. */
    id: ProbabilityCurvePresetId
    /** Short display name, in English. */
    label: string
    /** One-line explanation of the shape, in English. */
    description: string
    /** The curve itself, with x from 0 to 1 across the range and y the relative probability. */
    curve: CurveDefinition
    /** Name of the icon a tool draws for the preset. */
    iconKey?: string
}
