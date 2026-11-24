import type { CurveDefinition, NumericDomain, ProbabilityCurvePreset, ProbabilityCurvePresetId } from '../types'

/** The preset used when none is given: `'uniform'`. */
export const DEFAULT_PROBABILITY_CURVE_PRESET_ID: ProbabilityCurvePresetId = 'uniform'

/**
 * The built-in probability curve presets. Each has an `id`, a `label`, a `description`, an optional `iconKey`
 * and a `curve` defined over x in `0..1` that `createProbabilityCurveFromPreset` can rescale.
 */
export const PROBABILITY_CURVE_PRESETS = [
    {
        id: 'uniform',
        label: 'Uniform',
        description: 'Equal probability across the full range.',
        iconKey: 'line-horizontal',
        curve: {
            points: [
                { x: 0, y: 1 },
                { x: 1, y: 1 },
            ],
            segmentBends: [0],
        },
    },
    {
        id: 'lowBias',
        label: 'Low Bias',
        description: 'Higher probability near the minimum side.',
        iconKey: 'slope-down',
        curve: {
            points: [
                { x: 0, y: 1 },
                { x: 1, y: 0.15 },
            ],
            segmentBends: [0],
        },
    },
    {
        id: 'highBias',
        label: 'High Bias',
        description: 'Higher probability near the maximum side.',
        iconKey: 'slope-up',
        curve: {
            points: [
                { x: 0, y: 0.15 },
                { x: 1, y: 1 },
            ],
            segmentBends: [0],
        },
    },
    {
        id: 'centerBias',
        label: 'Center Bias',
        description: 'Smooth preference for the middle of the range.',
        iconKey: 'peak-center',
        curve: {
            points: [
                { x: 0, y: 0.12 },
                { x: 0.5, y: 1 },
                { x: 1, y: 0.12 },
            ],
            segmentBends: [0.25, 0.25],
        },
    },
    {
        id: 'edgeBias',
        label: 'Edge Bias',
        description: 'Higher probability near both edges.',
        iconKey: 'peak-edges',
        curve: {
            points: [
                { x: 0, y: 1 },
                { x: 0.5, y: 0.12 },
                { x: 1, y: 1 },
            ],
            segmentBends: [-0.25, -0.25],
        },
    },
    {
        id: 'bell',
        label: 'Bell',
        description: 'Gaussian-like central bell curve.',
        iconKey: 'bell',
        curve: {
            points: [
                { x: 0, y: 0.04 },
                { x: 0.25, y: 0.42 },
                { x: 0.5, y: 1 },
                { x: 0.75, y: 0.42 },
                { x: 1, y: 0.04 },
            ],
            segmentBends: [-0.45, 0.35, 0.35, -0.45],
        },
    },
    {
        id: 'doublePeak',
        label: 'Double Peak',
        description: 'Two smooth internal probability peaks.',
        iconKey: 'double-peak',
        curve: {
            points: [
                { x: 0, y: 0.12 },
                { x: 0.25, y: 1 },
                { x: 0.5, y: 0.18 },
                { x: 0.75, y: 1 },
                { x: 1, y: 0.12 },
            ],
            segmentBends: [0.22, 0.18, 0.18, 0.22],
        },
    },
] as const satisfies readonly ProbabilityCurvePreset[]

/** The presets as `{ value, label, description }` options, ready to fill a selection list. */
export const PROBABILITY_CURVE_PRESET_OPTIONS = PROBABILITY_CURVE_PRESETS.map((preset) => ({
    value: preset.id,
    label: preset.label,
    description: preset.description,
}))

const cloneCurveDefinition = (curve: CurveDefinition): CurveDefinition => ({
    points: curve.points.map((point) => ({ ...point })),
    segmentBends: [...curve.segmentBends],
})

const scaleCurveToDomain = (curve: CurveDefinition, xDomain: Pick<NumericDomain, 'min' | 'max'>): CurveDefinition => {
    const span = xDomain.max - xDomain.min

    return {
        points: curve.points.map((point) => ({
            ...point,
            x: xDomain.min + point.x * span,
        })),
        segmentBends: [...curve.segmentBends],
    }
}

/** Returns the preset with the given id, or the first preset (`uniform`) if the id is unknown. */
export const getProbabilityCurvePreset = (presetId: ProbabilityCurvePresetId): ProbabilityCurvePreset =>
    PROBABILITY_CURVE_PRESETS.find((preset) => preset.id === presetId) ?? PROBABILITY_CURVE_PRESETS[0]

/**
 * Builds a fresh copy of a preset's curve (the default preset when no id is given). With `xDomain`,
 * the curve's x values are rescaled from `0..1` to that range.
 */
export const createProbabilityCurveFromPreset = (
    presetId: ProbabilityCurvePresetId = DEFAULT_PROBABILITY_CURVE_PRESET_ID,
    xDomain?: Pick<NumericDomain, 'min' | 'max'>,
): CurveDefinition => {
    const presetCurve = getProbabilityCurvePreset(presetId).curve

    return xDomain ? scaleCurveToDomain(presetCurve, xDomain) : cloneCurveDefinition(presetCurve)
}
