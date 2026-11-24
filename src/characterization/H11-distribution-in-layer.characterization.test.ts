// H11-distribution-in-layer.characterization.test.ts — H11 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'
import type { CurveDefinition, RandomValueRange } from '../core/types'

export const status: Status = 'as-is'

const SAMPLES = 2000

const curve = (...points: Array<[number, number]>): CurveDefinition => ({
    points: points.map(([x, y]) => ({ x, y })),
    segmentBends: points.slice(1).map(() => 0),
})

/** Probability density falling from 1 to 0.15 across the range: biased to the low end. */
const LOW_BIAS = curve([0, 1], [1, 0.15])
const HIGH_BIAS = curve([0, 0.15], [1, 1])
const HUMP = curve([0, 0.1], [0.5, 1], [1, 0.1])

/** The x of `SAMPLES` particles born together, whose position x is the range under test. */
const draw = (range: RandomValueRange, count = SAMPLES): number[] =>
    runTrace(singleLayer({ kinetics: { position: { x: range, y: 0 } } }, { emission: { count } }), {
        frames: 1,
    }).last.particles.map((particle) => particle.x)

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

describe('[H11] a probability curve integrated in a layer', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H11] without a curve the range is uniform: 0.5092 mean, 952 of 2000 below the middle', () => {
        const xs = draw({ min: 0, max: 1 })
        expect(xs.slice(0, 3)).toEqual([
            expect.closeTo(0.2161010131, 9),
            expect.closeTo(0.894337072, 9),
            expect.closeTo(0.6658749722, 9),
        ])
        expect(mean(xs)).toBeCloseTo(0.5092, 4)
        expect(xs.filter((x) => x < 0.5)).toHaveLength(952)
        expect(xs.filter((x) => x > 0.4 && x < 0.6)).toHaveLength(407)
    })

    test('[H11] a falling curve pushes the samples to the low end', () => {
        const xs = draw({ min: 0, max: 1, distribution: LOW_BIAS })
        expect(xs.slice(0, 3)).toEqual([
            expect.closeTo(0.131621, 6),
            expect.closeTo(0.759221, 6),
            expect.closeTo(0.48135, 6),
        ])
        expect(mean(xs)).toBeCloseTo(0.383477, 6)
        expect(xs.filter((x) => x < 0.5)).toHaveLength(1346)
    })

    test('[H11] a rising curve pushes them to the high end', () => {
        const xs = draw({ min: 0, max: 1, distribution: HIGH_BIAS })
        expect(xs.slice(0, 3)).toEqual([
            expect.closeTo(0.392312, 6),
            expect.closeTo(0.937588, 6),
            expect.closeTo(0.788947, 6),
        ])
        expect(mean(xs)).toBeCloseTo(0.632252, 6)
        expect(xs.filter((x) => x < 0.5)).toHaveLength(611)
    })

    test('[H11] a hump in the middle concentrates the samples there', () => {
        const xs = draw({ min: 0, max: 1, distribution: HUMP })
        expect(xs.slice(0, 2)).toEqual([expect.closeTo(0.312069, 6), expect.closeTo(0.795445, 6)])
        expect(mean(xs)).toBeCloseTo(0.506337, 6)
        expect(xs.filter((x) => x > 0.4 && x < 0.6)).toHaveLength(654)
    })

    test('[H11] a segment bend reshapes the curve', () => {
        const bent = { points: LOW_BIAS.points, segmentBends: [0.8] }
        const xs = draw({ min: 0, max: 1, distribution: bent })
        expect(xs.slice(0, 3)).toEqual([
            expect.closeTo(0.17423654, 6),
            expect.closeTo(0.789940132, 6),
            expect.closeTo(0.554625445, 6),
        ])
        expect(xs.filter((x) => x < 0.5)).toHaveLength(1173)
    })

    test('[H11] the curve is mapped onto [min, max]', () => {
        const xs = draw({ min: 10, max: 20, distribution: LOW_BIAS })
        expect(xs[0]).toBeCloseTo(11.316212314, 6)
        expect(xs[1]).toBeCloseTo(17.592214685, 6)
        expect(Math.min(...xs)).toBeGreaterThanOrEqual(10)
        expect(Math.max(...xs)).toBeLessThanOrEqual(20)
    })

    test('[H11] any numeric node takes a curve, not only the position', () => {
        const trace = runTrace(
            singleLayer({ alpha: { value: { min: 0.2, max: 1, distribution: LOW_BIAS } } }, { emission: { count: 4 } }),
            { frames: 1 },
        )
        const alphas = trace.last.particles.map((particle) => particle.alpha)
        expect(alphas[0]).toBeCloseTo(0.305296985, 6)
        expect(alphas[1]).toBeCloseTo(0.807377175, 6)
        expect(alphas[2]).toBeCloseTo(0.585080115, 6)
        expect(alphas[3]).toBeCloseTo(0.775977247, 6)
    })

    test('[H11] distributionKind alone does nothing: only `distribution` shapes the samples', () => {
        // The preset id is metadata for the editor; the engine reads the curve.
        const uniform = draw({ min: 0, max: 1 })
        const presetOnly = draw({ min: 0, max: 1, distributionKind: { type: 'preset', presetId: 'lowBias' } })
        expect(presetOnly).toEqual(uniform)

        const customOnly = draw({ min: 0, max: 1, distributionKind: { type: 'custom' }, distribution: LOW_BIAS })
        expect(customOnly).toEqual(draw({ min: 0, max: 1, distribution: LOW_BIAS }))
    })
})
