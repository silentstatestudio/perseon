import { describe, expect, test } from 'vitest'
import {
    createProbabilityCurveFromPreset,
    DEFAULT_PROBABILITY_CURVE_PRESET_ID,
    getProbabilityCurvePreset,
    PROBABILITY_CURVE_PRESETS,
} from './probabilityCurvePresets'

describe('probability curve presets', () => {
    test('defaults new probability curves to uniform', () => {
        const curve = createProbabilityCurveFromPreset()

        expect(DEFAULT_PROBABILITY_CURVE_PRESET_ID).toBe('uniform')
        expect(curve).toEqual(getProbabilityCurvePreset('uniform').curve)
    })

    test('each preset produces valid non-negative curve data', () => {
        expect(PROBABILITY_CURVE_PRESETS.length).toBeGreaterThan(0)

        PROBABILITY_CURVE_PRESETS.forEach((preset) => {
            expect(preset.curve.points.length).toBeGreaterThanOrEqual(2)
            expect(preset.curve.segmentBends).toHaveLength(preset.curve.points.length - 1)

            preset.curve.points.forEach((point) => {
                expect(point.x).toBeGreaterThanOrEqual(0)
                expect(point.x).toBeLessThanOrEqual(1)
                expect(point.y).toBeGreaterThanOrEqual(0)
            })

            preset.curve.segmentBends.forEach((bend) => {
                expect(bend).toBeGreaterThanOrEqual(-1)
                expect(bend).toBeLessThanOrEqual(1)
            })
        })
    })

    test('preset curves can be scaled to an editor range', () => {
        const curve = createProbabilityCurveFromPreset('uniform', { min: -135, max: -45 })

        expect(curve.points).toEqual([
            { x: -135, y: 1 },
            { x: -45, y: 1 },
        ])
    })

    test('symmetric presets keep mirrored segment bend values', () => {
        expect(getProbabilityCurvePreset('centerBias').curve.segmentBends).toEqual([0.25, 0.25])
        expect(getProbabilityCurvePreset('edgeBias').curve.segmentBends).toEqual([-0.25, -0.25])
        expect(getProbabilityCurvePreset('bell').curve.segmentBends).toEqual([-0.45, 0.35, 0.35, -0.45])
        expect(getProbabilityCurvePreset('doublePeak').curve.segmentBends).toEqual([0.22, 0.18, 0.18, 0.22])
    })
})
