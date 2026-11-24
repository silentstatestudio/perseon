import { describe, expect, test } from 'vitest'
import type { CurveDefinition } from '../types'
import { compileCurveEvaluator, compileCurveSegments, getCurveSegmentMidpoint } from './curveEvaluator'

/**
 * Characterization of `compileCurveEvaluator`, the curve evaluator the editor's
 * curve presets build on. It pins what the engine already does (flat extrapolation,
 * point order, bend) so that the presets can rely on it.
 */
describe('compileCurveEvaluator', () => {
    test('with no points it gives 0 at any x', () => {
        const evaluate = compileCurveEvaluator({ points: [], segmentBends: [] })

        expect(evaluate(-5)).toBe(0)
        expect(evaluate(0)).toBe(0)
        expect(evaluate(0.5)).toBe(0)
        expect(evaluate(100)).toBe(0)
    })

    test('with a single point it gives its y at any x', () => {
        const evaluate = compileCurveEvaluator({ points: [{ x: 0.3, y: 0.7 }], segmentBends: [] })

        expect(evaluate(-1)).toBe(0.7)
        expect(evaluate(0.3)).toBe(0.7)
        expect(evaluate(2)).toBe(0.7)
    })

    test('extrapolates flat on both sides: before the first point it gives its y, after the last one it gives its own', () => {
        const curve: CurveDefinition = {
            points: [
                { x: 0.2, y: 0.9 },
                { x: 0.8, y: 0.1 },
            ],
            segmentBends: [0],
        }
        const evaluate = compileCurveEvaluator(curve)

        expect(evaluate(-10)).toBe(0.9)
        expect(evaluate(0)).toBe(0.9)
        expect(evaluate(0.2)).toBe(0.9)
        expect(evaluate(0.8)).toBeCloseTo(0.1, 12)
        expect(evaluate(1)).toBe(0.1)
        expect(evaluate(10)).toBe(0.1)
    })

    test('a straight segment interpolates linearly between its points', () => {
        const evaluate = compileCurveEvaluator({
            points: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
            ],
            segmentBends: [0],
        })

        expect(evaluate(0.25)).toBeCloseTo(0.25, 12)
        expect(evaluate(0.5)).toBeCloseTo(0.5, 12)
        expect(evaluate(0.75)).toBeCloseTo(0.75, 12)
    })

    test('unordered points give the same as ordered ones, and the curve passed in is not modified', () => {
        const ordered: CurveDefinition = {
            points: [
                { x: 0, y: 1 },
                { x: 0.5, y: 0.25 },
                { x: 1, y: 0 },
            ],
            segmentBends: [0.3, -0.4],
        }
        const shuffled: CurveDefinition = {
            points: [ordered.points[2], ordered.points[0], ordered.points[1]],
            segmentBends: [...ordered.segmentBends],
        }
        const evaluateOrdered = compileCurveEvaluator(ordered)
        const evaluateShuffled = compileCurveEvaluator(shuffled)

        for (const x of [-1, 0, 0.1, 0.25, 0.5, 0.6, 0.9, 1, 2]) {
            expect(evaluateShuffled(x), `x = ${x}`).toBe(evaluateOrdered(x))
        }
        expect(shuffled.points.map((point) => point.x)).toEqual([1, 0, 0.5])
    })

    test("a bend of -0.6 on (0, 1) -> (1, 0) gives 0.2 at x = 0.5: the midpoint of the editor's decay preset", () => {
        const evaluate = compileCurveEvaluator({
            points: [
                { x: 0, y: 1 },
                { x: 1, y: 0 },
            ],
            segmentBends: [-0.6],
        })

        expect(evaluate(0.5)).toBeCloseTo(0.2, 12)
        expect(evaluate(0)).toBe(1)
        expect(evaluate(1)).toBe(0)
    })

    test("the time mirror of that same curve, (0, 0) -> (1, 1) with -0.6, also gives 0.2 at x = 0.5: the midpoint of the editor's growth preset", () => {
        const evaluate = compileCurveEvaluator({
            points: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
            ],
            segmentBends: [-0.6],
        })

        expect(evaluate(0.5)).toBeCloseTo(0.2, 12)
        expect(evaluate(0)).toBe(0)
        expect(evaluate(1)).toBe(1)
    })

    test('a missing bend is 0: the segment is straight', () => {
        const withoutBends = compileCurveEvaluator({
            points: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
            ],
            segmentBends: [],
        })

        expect(withoutBends(0.5)).toBeCloseTo(0.5, 12)

        const secondMissing = compileCurveEvaluator({
            points: [
                { x: 0, y: 0 },
                { x: 0.5, y: 1 },
                { x: 1, y: 0 },
            ],
            segmentBends: [0.4],
        })
        // The second segment has no bend: straight, from (0.5, 1) to (1, 0).
        expect(secondMissing(0.75)).toBeCloseTo(0.5, 12)
    })

    test('the midpoint offset is bend x (maxY - minY) / 2: the bend does not change the range', () => {
        const midpoint = getCurveSegmentMidpoint({ x: 0, y: -90 }, { x: 1, y: 90 }, 0.5)

        expect(midpoint.x).toBe(0.5)
        expect(midpoint.y).toBeCloseTo(0.5 * 90, 12)

        const [segment] = compileCurveSegments({
            points: [
                { x: 0, y: -90 },
                { x: 1, y: 90 },
            ],
            segmentBends: [0.5],
        })
        expect(segment.midpoint.y).toBeCloseTo(45, 12)
    })

    test('an increasing affine transform in y keeps the shape without touching the bends (the basis of "the preset keeps the range")', () => {
        const unit: CurveDefinition = {
            points: [
                { x: 0, y: 0 },
                { x: 0.5, y: 1 },
                { x: 1, y: 0 },
            ],
            segmentBends: [0.4, 0.4],
        }
        const scaled: CurveDefinition = {
            points: unit.points.map((point) => ({ x: point.x, y: -90 + point.y * 180 })),
            segmentBends: [...unit.segmentBends],
        }
        const evaluateUnit = compileCurveEvaluator(unit)
        const evaluateScaled = compileCurveEvaluator(scaled)

        for (const x of [0, 0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9, 1]) {
            expect(evaluateScaled(x), `x = ${x}`).toBeCloseTo(-90 + evaluateUnit(x) * 180, 9)
        }
    })
})
