// H11-distribution-in-layer.characterization.test.ts — H11 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'
import type { CurveDefinition, RandomValueRange } from '../core/types'

export const status: Status = 'changed' // each particle draws from its own seed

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
const draw = (range: RandomValueRange, count = SAMPLES, deltaMS?: number): number[] =>
    runTrace(singleLayer({ kinetics: { position: { x: range, y: 0 } } }, { emission: { count } }), {
        frames: 1,
        deltaMS,
    }).last.particles.map((particle) => particle.x)

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

/*
 * Derived invariants, which hold whatever the seed. The mean of `n` samples is expected at the mean of the
 * density, with a standard deviation of `sd / √n`; a count of `n` samples in a zone of probability `p` is
 * binomial, expected at `n · p` with a standard deviation of `√(n · p · (1 − p))`. Both must lie within 3 of
 * those. The recorded numbers below are only what the engine gives today with the default seed.
 */
const expectMeanWithin3Sigma = (xs: number[], expected: number, sd: number) =>
    expect(Math.abs(mean(xs) - expected)).toBeLessThanOrEqual((3 * sd) / Math.sqrt(xs.length))

const expectCountWithin3Sigma = (count: number, n: number, p: number) =>
    expect(Math.abs(count - n * p)).toBeLessThanOrEqual(3 * Math.sqrt(n * p * (1 - p)))

/** The same particle number is born with the same value whatever the length of the frame that gives it. */
const expectSameAtAnyFrameLength = (range: RandomValueRange, xs: number[]) =>
    expect(draw(range, SAMPLES, 1000 / 60)).toEqual(xs)

describe('[H11] a probability curve integrated in a layer', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H11] without a curve the range is uniform: 0.4942 mean, 1021 of 2000 below the middle', () => {
        const xs = draw({ min: 0, max: 1 })
        // formerly: [0.2161010131, 0.894337072, 0.6658749722], mean 0.5092, 952 below the middle and 407 in
        // the middle fifth; each particle now draws from its own seed.
        expect(xs.slice(0, 3)).toEqual([
            expect.closeTo(0.16689943592, 9),
            expect.closeTo(0.5862669153, 9),
            expect.closeTo(0.2832480434, 9),
        ])
        expect(mean(xs)).toBeCloseTo(0.494207, 6)
        expect(xs.filter((x) => x < 0.5)).toHaveLength(1021)
        expect(xs.filter((x) => x > 0.4 && x < 0.6)).toHaveLength(400)
        // Expected mean 0.5 with σ = √(1/12) / √2000 = 0.00645 (the recorded one is 0.9 σ below); 1000 below
        // the middle with σ = 22.4 (0.9 σ above); 400 in the middle fifth with σ = 17.9 (on it).
        expectMeanWithin3Sigma(xs, 0.5, Math.sqrt(1 / 12))
        expectCountWithin3Sigma(xs.filter((x) => x < 0.5).length, SAMPLES, 0.5)
        expectCountWithin3Sigma(xs.filter((x) => x > 0.4 && x < 0.6).length, SAMPLES, 0.2)
        expectSameAtAnyFrameLength({ min: 0, max: 1 }, xs)
    })

    test('[H11] a falling curve pushes the samples to the low end', () => {
        const xs = draw({ min: 0, max: 1, distribution: LOW_BIAS })
        // formerly: [0.131621, 0.759221, 0.48135], mean 0.383477, 1346 below the middle.
        expect(xs.slice(0, 3)).toEqual([
            expect.closeTo(0.100238, 6),
            expect.closeTo(0.407772, 6),
            expect.closeTo(0.176038, 6),
        ])
        expect(mean(xs)).toBeCloseTo(0.369724, 6)
        expect(xs.filter((x) => x < 0.5)).toHaveLength(1383)
        // The density 1 − 0.85 x on [0, 1] has mean 0.37681 and σ = 0.2611: the mean is expected at 0.3768
        // with σ = 0.00584 (the recorded one is 1.2 σ below); 1369.6 below the middle (p = 0.6848) with
        // σ = 20.8 (0.6 σ above).
        expectMeanWithin3Sigma(xs, 0.376812, 0.261071)
        expectCountWithin3Sigma(xs.filter((x) => x < 0.5).length, SAMPLES, 0.684783)
        expectSameAtAnyFrameLength({ min: 0, max: 1, distribution: LOW_BIAS }, xs)
    })

    test('[H11] a rising curve pushes them to the high end', () => {
        const xs = draw({ min: 0, max: 1, distribution: HIGH_BIAS })
        // formerly: [0.392312, 0.937588, 0.788947], mean 0.632252, 611 below the middle.
        expect(xs.slice(0, 3)).toEqual([
            expect.closeTo(0.330428, 6),
            expect.closeTo(0.731453, 6),
            expect.closeTo(0.467237, 6),
        ])
        expect(mean(xs)).toBeCloseTo(0.619035, 6)
        expect(xs.filter((x) => x < 0.5)).toHaveLength(628)
        // The mirror of the falling curve: mean 0.62319 with σ = 0.00584 (the recorded one is 0.7 σ below);
        // 630.4 below the middle (p = 0.3152) with σ = 20.8 (0.1 σ below).
        expectMeanWithin3Sigma(xs, 0.623188, 0.261071)
        expectCountWithin3Sigma(xs.filter((x) => x < 0.5).length, SAMPLES, 0.315217)
        expectSameAtAnyFrameLength({ min: 0, max: 1, distribution: HIGH_BIAS }, xs)
    })

    test('[H11] a hump in the middle concentrates the samples there', () => {
        const xs = draw({ min: 0, max: 1, distribution: HUMP })
        // formerly: [0.312069, 0.795445], mean 0.506337, 654 in the middle fifth.
        expect(xs.slice(0, 2)).toEqual([expect.closeTo(0.268604, 6), expect.closeTo(0.549668, 6)])
        expect(mean(xs)).toBeCloseTo(0.494672, 6)
        expect(xs.filter((x) => x > 0.4 && x < 0.6)).toHaveLength(651)
        // Symmetric around 0.5 with σ = 0.2219: the mean is expected at 0.5 with σ = 0.00496 (the recorded
        // one is 1.1 σ below). The middle fifth holds 0.182 / 0.55 = 33.1 % of the area: 661.8 with
        // σ = 20.9 (the recorded count is 0.5 σ below).
        expectMeanWithin3Sigma(xs, 0.5, 0.221906)
        expectCountWithin3Sigma(xs.filter((x) => x > 0.4 && x < 0.6).length, SAMPLES, 0.330909)
        expectSameAtAnyFrameLength({ min: 0, max: 1, distribution: HUMP }, xs)
    })

    test('[H11] a segment bend reshapes the curve', () => {
        const bent = { points: LOW_BIAS.points, segmentBends: [0.8] }
        const xs = draw({ min: 0, max: 1, distribution: bent })
        // formerly: [0.17423654, 0.789940132, 0.554625445] and 1173 below the middle.
        expect(xs.slice(0, 3)).toEqual([
            expect.closeTo(0.134324, 6),
            expect.closeTo(0.484274, 6),
            expect.closeTo(0.229052, 6),
        ])
        const below = xs.filter((x) => x < 0.5).length
        expect(below).toBe(1226)
        // Derived: the bend softens the bias, so the count sits between the uniform one (1000, σ = 22.4) and
        // the unbent falling curve (1369.6, σ = 20.8): more than 3 σ above the first, more than 3 σ below the
        // second.
        expect(below).toBeGreaterThan(1000 + 3 * 22.4)
        expect(below).toBeLessThan(1369.6 - 3 * 20.8)
        expectSameAtAnyFrameLength({ min: 0, max: 1, distribution: bent }, xs)
    })

    test('[H11] the curve is mapped onto [min, max]', () => {
        const xs = draw({ min: 10, max: 20, distribution: LOW_BIAS })
        // formerly: 11.316212314 and 17.592214685.
        expect(xs[0]).toBeCloseTo(11.002377634, 6)
        expect(xs[1]).toBeCloseTo(14.077718576, 6)
        // Derived: the same particles as the unit range, mapped by 10 + 10 × x; so the mean is expected at
        // 13.768 with σ = 0.0584 (the recorded one is 1.2 σ below).
        const unit = draw({ min: 0, max: 1, distribution: LOW_BIAS })
        xs.forEach((x, i) => expect(x).toBeCloseTo(10 + 10 * unit[i], 9))
        expectMeanWithin3Sigma(xs, 13.768116, 2.610708)
        expect(Math.min(...xs)).toBeGreaterThanOrEqual(10)
        expect(Math.max(...xs)).toBeLessThanOrEqual(20)
    })

    test('[H11] any numeric node takes a curve, not only the position', () => {
        const trace = runTrace(
            singleLayer({ alpha: { value: { min: 0.2, max: 1, distribution: LOW_BIAS } } }, { emission: { count: 4 } }),
            { frames: 1 },
        )
        const alphas = trace.last.particles.map((particle) => particle.alpha)
        // formerly: 0.305296985, 0.807377175, 0.585080115, 0.775977247.
        expect(alphas[0]).toBeCloseTo(0.280190211, 6)
        expect(alphas[1]).toBeCloseTo(0.526217486, 6)
        expect(alphas[2]).toBeCloseTo(0.340830678, 6)
        expect(alphas[3]).toBeCloseTo(0.82338856, 6)
        // Derived: every value lies in [0.2, 1].
        expect(alphas.every((alpha) => alpha >= 0.2 && alpha <= 1)).toBe(true)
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
