import type {
    PointValue,
    CompiledRandomValueList,
    RandomListState,
    RectangleArea,
    CircleArea,
    RandomValueRange,
    VectorValue,
    RingArea,
    CapsuleArea,
    PolygonArea,
    ColorGradientSegment,
} from '../types'
import { rotatePoint, triangulatePolygon } from '../utils/geometry'
import { clamp } from '../utils'
import type { SeededRNG } from '../utils/SeededRNG'
import { compileCurveEvaluator } from './curveEvaluator'

const DENSITY_CDF_SAMPLE_COUNT = 512
const MIN_DENSITY_AREA = 1e-12

const normalizeDensity = (value: number) => {
    if (!Number.isFinite(value)) return 0
    return Math.max(0, value)
}

/**
 * The ParameterSpawnSampler class is responsible for sampling values from parameter definitions related to particle spawning.
 * It provides methods to generate random values based on different types of parameter specifications, such as fixed values,
 * ranges, and lists.
 * This class is essential for creating dynamic and varied particle effects by allowing flexible parameter definitions.
 */
export class ParameterSampler {
    /**
     * Converts a vector defined by an angle and magnitude into a point with x and y coordinates.
     * @param vector Vector value to convert, containing angle (in radians) and magnitude
     * @returns Point value with x and y coordinates corresponding to the vector
     */
    public static pointFromVector(vector: VectorValue): PointValue {
        return { x: Math.cos(vector.angle) * vector.magnitude, y: Math.sin(vector.angle) * vector.magnitude }
    }

    public static vectorFromPoint(point: PointValue): VectorValue {
        return { angle: Math.atan2(point.y, point.x), magnitude: Math.sqrt(point.x * point.x + point.y * point.y) }
    }

    /**
     * Generates a random value from a range specification.
     * If the range is an array, returns a random value between min and max.
     * If the range is a number, returns that number directly.
     *
     * @param range - Either a fixed number or [min, max] array
     * @param rng - Seeded RNG instance
     * @returns A random value within the specified range
     */
    public static randomFromRange(range: [number, number] | number = 0, rng: SeededRNG) {
        if (Array.isArray(range)) {
            return rng.next() * (range[1] - range[0]) + range[0]
        } else {
            return range
        }
    }

    public static randomValueFromRange(range: RandomValueRange): (rng: SeededRNG) => number {
        const rangeSpan = range.max - range.min
        const rangeMin = range.min

        if (rangeSpan === 0) {
            return () => rangeMin
        }

        if (!range.distribution || range.distribution.points.length < 2) {
            // No distribution curve: uniform distribution.
            return (rng) => rng.next() * rangeSpan + rangeMin
        }

        const evaluateCurve = compileCurveEvaluator(range.distribution)
        const xs = new Float64Array(DENSITY_CDF_SAMPLE_COUNT + 1)
        const cdf = new Float64Array(DENSITY_CDF_SAMPLE_COUNT + 1)
        let previousDensity = normalizeDensity(evaluateCurve(0))
        let area = 0

        xs[0] = 0
        cdf[0] = 0

        for (let index = 1; index <= DENSITY_CDF_SAMPLE_COUNT; index++) {
            const x = index / DENSITY_CDF_SAMPLE_COUNT
            const density = normalizeDensity(evaluateCurve(x))
            area += (previousDensity + density) * 0.5 * (1 / DENSITY_CDF_SAMPLE_COUNT)
            xs[index] = x
            cdf[index] = area
            previousDensity = density
        }

        if (area <= MIN_DENSITY_AREA) {
            return (rng) => rng.next() * rangeSpan + rangeMin
        }

        for (let index = 1; index < cdf.length; index++) {
            cdf[index] /= area
        }
        cdf[cdf.length - 1] = 1

        return (rng) => {
            const random = rng.next()
            let left = 0
            let right = cdf.length - 1

            while (left < right) {
                const mid = (left + right) >>> 1
                if (cdf[mid] < random) {
                    left = mid + 1
                } else {
                    right = mid
                }
            }

            const upperIndex = left
            const lowerIndex = Math.max(0, upperIndex - 1)
            const lowerCdf = cdf[lowerIndex]
            const upperCdf = cdf[upperIndex]
            const cdfSpan = upperCdf - lowerCdf
            const amount = cdfSpan > 0 ? (random - lowerCdf) / cdfSpan : 0
            const normalizedValue = xs[lowerIndex] + (xs[upperIndex] - xs[lowerIndex]) * amount

            return normalizedValue * rangeSpan + rangeMin
        }
    }

    public static itemFromOrderedList<T>(list: CompiledRandomValueList<T>, state: RandomListState): T {
        if (list.values.length === 0) {
            throw new Error('Cannot select item from empty list')
        }

        const slot = (state[list.stateSlot] ??= [])
        const lastIndex = slot[0] ?? -1
        const nextIndex = lastIndex + 1
        const itemIndex = nextIndex >= list.values.length ? 0 : nextIndex

        slot[0] = itemIndex

        return list.values[itemIndex].value
    }

    public static randomItemFromShuffledList<T>(
        list: CompiledRandomValueList<T>,
    ): (rng: SeededRNG, state: RandomListState) => T {
        if (list.values.length === 0) {
            throw new Error('Cannot select item from empty list')
        }

        return (rng, state) => {
            const bag = (state[list.stateSlot] ??= [])

            if (bag.length === 0) {
                const numItems = list.values.length
                const keys = new Float64Array(numItems)

                // Generates Keys and Indexes
                for (let i = 0; i < numItems; i++) {
                    keys[i] = rng.next() ** (1 / (list.values[i].weight ?? 1))
                    bag[i] = i
                }

                // Sort indices based on keys (ascending so pop() yields highest key first)
                bag.sort((a, b) => keys[a] - keys[b])
            }

            // Select and consume next item from the shuffle list
            const itemIndex = bag.pop() as number

            return list.values[itemIndex].value
        }
    }

    public static randomItemFromRandomList<T>(list: CompiledRandomValueList<T>): (rng: SeededRNG) => T {
        if (list.values.length === 0) {
            throw new Error('Cannot select item from empty list')
        }

        return (rng) => {
            const random = rng.next() * list.totalWeight
            let left = 0
            let right = list.cumulativeWeights.length - 1

            while (left < right) {
                const mid = (left + right) >>> 1
                if (list.cumulativeWeights[mid] < random) {
                    left = mid + 1
                } else {
                    right = mid
                }
            }

            return list.values[left].value
        }
    }

    public static samplePositionFromRectangleArea(options: RectangleArea): (rng: SeededRNG) => PointValue {
        const halfWidth = options.width / 2
        const halfHeight = options.height / 2
        const rotation = options.rotation ?? 0

        return (rng) => {
            const localPoint = {
                x: this.randomFromRange([-halfWidth, halfWidth], rng),
                y: this.randomFromRange([-halfHeight, halfHeight], rng),
            }

            if (rotation !== 0) {
                const rotated = rotatePoint(localPoint, rotation)
                return {
                    x: options.center.x + rotated.x,
                    y: options.center.y + rotated.y,
                }
            }

            return {
                x: options.center.x + localPoint.x,
                y: options.center.y + localPoint.y,
            }
        }
    }

    public static samplePositionFromCircleArea(options: CircleArea): (rng: SeededRNG) => PointValue {
        return (rng) => {
            const angle = rng.next() * 2 * Math.PI
            const radius = Math.sqrt(rng.next()) * options.radius // sqrt for uniform distribution
            return {
                x: options.center.x + radius * Math.cos(angle),
                y: options.center.y + radius * Math.sin(angle),
            }
        }
    }

    public static samplePositionFromRingArea(options: RingArea): (rng: SeededRNG) => PointValue {
        return (rng) => {
            const angle = rng.next() * 2 * Math.PI
            const radius = Math.sqrt(
                rng.next() * (options.outerRadius ** 2 - options.innerRadius ** 2) + options.innerRadius ** 2,
            )
            return {
                x: options.center.x + radius * Math.cos(angle),
                y: options.center.y + radius * Math.sin(angle),
            }
        }
    }

    public static samplePositionFromCapsuleArea(options: CapsuleArea): (rng: SeededRNG) => PointValue {
        const rotation = options.rotation ?? 0
        const segmentLength = Math.max(0, options.length - options.radius * 2)
        const rectangleArea = segmentLength * options.radius * 2
        const circleArea = Math.PI * options.radius * options.radius
        const totalArea = rectangleArea + circleArea

        return (rng) => {
            let localPoint: PointValue

            if (options.radius <= 0) {
                localPoint = {
                    x: this.randomFromRange([-options.length / 2, options.length / 2], rng),
                    y: 0,
                }
            } else if (totalArea > 0 && rng.next() < rectangleArea / totalArea) {
                localPoint = {
                    x: this.randomFromRange([-segmentLength / 2, segmentLength / 2], rng),
                    y: this.randomFromRange([-options.radius, options.radius], rng),
                }
            } else {
                const angle = rng.next() * 2 * Math.PI
                const radiusOffset = Math.sqrt(rng.next()) * options.radius // sqrt for uniform distribution
                const diskOffsetX = radiusOffset * Math.cos(angle)
                const diskOffsetY = radiusOffset * Math.sin(angle)
                const capCenterX = diskOffsetX >= 0 ? segmentLength / 2 : -segmentLength / 2

                localPoint = {
                    x: capCenterX + diskOffsetX,
                    y: diskOffsetY,
                }
            }

            if (rotation !== 0) {
                const rotatedLocal = rotatePoint(localPoint, rotation)
                return {
                    x: options.center.x + rotatedLocal.x,
                    y: options.center.y + rotatedLocal.y,
                }
            }

            return {
                x: options.center.x + localPoint.x,
                y: options.center.y + localPoint.y,
            }
        }
    }

    public static samplePositionFromPolygonArea(options: PolygonArea): (rng: SeededRNG) => PointValue {
        const pts = options.points
        if (pts.length < 3) return () => ({ ...(pts[0] ?? { x: 0, y: 0 }) })

        const triangles = triangulatePolygon(pts)

        // Validate triangulation result
        if (triangles.length === 0) {
            return () => pts[0] ?? { x: 0, y: 0 }
        }

        // Precompute cumulative areas for weighted triangle selection
        let totalArea = 0
        const cumulative = new Float64Array(triangles.length)
        for (let i = 0; i < triangles.length; i++) {
            const [a, b, c] = triangles[i]
            totalArea += Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) * 0.5
            cumulative[i] = totalArea
        }

        return (rng) => {
            // Pick triangle weighted by area (binary search)
            const r = rng.next() * totalArea
            let lo = 0,
                hi = cumulative.length - 1
            while (lo < hi) {
                const mid = (lo + hi) >>> 1
                if (cumulative[mid] < r) lo = mid + 1
                else hi = mid
            }
            const [a, b, c] = triangles[lo]

            // Sample uniformly within the triangle (no rejection needed)
            let r1 = rng.next()
            let r2 = rng.next()
            if (r1 + r2 > 1) {
                r1 = 1 - r1
                r2 = 1 - r2
            }

            return {
                x: a.x + r1 * (b.x - a.x) + r2 * (c.x - a.x),
                y: a.y + r1 * (b.y - a.y) + r2 * (c.y - a.y),
            }
        }
    }

    public static sampleColorFromGradient(segments: ColorGradientSegment[], x: number): number {
        // Find segment (defaults to last if x is beyond all stops)
        let seg = segments[segments.length - 1]
        for (let i = 0; i < segments.length; i++) {
            if (x <= segments[i].endPos) {
                seg = segments[i]
                break
            }
        }

        const t = seg.range === 0 ? 0 : clamp((x - seg.startPos) / seg.range, 0, 1)
        const r = Math.round(seg.startR + seg.deltaR * t)
        const g = Math.round(seg.startG + seg.deltaG * t)
        const b = Math.round(seg.startB + seg.deltaB * t)
        return (r << 16) | (g << 8) | b
    }
}
