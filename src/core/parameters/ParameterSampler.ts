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
import { triangulatePolygon } from '../utils/geometry'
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

        const density = ParameterSampler.densityOf(range)
        // No distribution curve: uniform distribution.
        if (density === null) return (rng) => rng.next() * rangeSpan + rangeMin

        const { xs, cdf } = density
        return (rng) => ParameterSampler.sampleDensity(xs, cdf, rng.next()) * rangeSpan + rangeMin
    }

    /**
     * The table a range's `distribution` is drawn through: the curve's cumulative density, normalized, at
     * `xs`. `null` when the range draws uniformly: no curve, fewer than two points, or no area under it.
     */
    public static densityOf(range: RandomValueRange): { xs: Float64Array; cdf: Float64Array } | null {
        if (!range.distribution || range.distribution.points.length < 2) return null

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

        if (area <= MIN_DENSITY_AREA) return null

        for (let index = 1; index < cdf.length; index++) {
            cdf[index] /= area
        }
        cdf[cdf.length - 1] = 1

        return { xs, cdf }
    }

    /** Where in [0, 1] the uniform draw `random` falls through a `densityOf` table. */
    public static sampleDensity(xs: Float64Array, cdf: Float64Array, random: number): number {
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
        return xs[lowerIndex] + (xs[upperIndex] - xs[lowerIndex]) * amount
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

        // Reserved once per list, not on every refill: the keys are read only while the bag is sorted, within
        // the call, so the playbacks that share this compiled list can share them too.
        const keys = new Float64Array(list.values.length)
        const byKey = (a: number, b: number) => keys[a] - keys[b]

        return (rng, state) => {
            const bag = (state[list.stateSlot] ??= [])

            if (bag.length === 0) {
                const numItems = list.values.length

                // Generates Keys and Indexes
                for (let i = 0; i < numItems; i++) {
                    keys[i] = rng.next() ** (1 / (list.values[i].weight ?? 1))
                    bag[i] = i
                }

                // Sort indices based on keys (ascending so pop() yields highest key first)
                if (numItems <= SHUFFLE_INSERTION_SORT_MAX) sortByKeyInPlace(bag, keys)
                else bag.sort(byKey)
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

    /**
     * Each area sampler writes the point it draws into `out` (x at 0, y at 1), so a birth allocates nothing: a
     * typed array stores its numbers without boxing them. The caller owns `out` and reads it before the next call.
     */
    public static samplePositionFromRectangleArea(options: RectangleArea): (rng: SeededRNG, out: Float64Array) => void {
        const halfWidth = options.width / 2
        const halfHeight = options.height / 2
        const rotation = options.rotation ?? 0
        const cos = Math.cos(rotation)
        const sin = Math.sin(rotation)
        const centerX = options.center.x
        const centerY = options.center.y
        const spanX = halfWidth - -halfWidth
        const spanY = halfHeight - -halfHeight

        // Two draws, x then y: the same two a `randomFromRange` of each axis makes.
        if (rotation === 0) {
            return (rng, out) => {
                out[0] = centerX + (rng.next() * spanX + -halfWidth)
                out[1] = centerY + (rng.next() * spanY + -halfHeight)
            }
        }
        return (rng, out) => {
            const localX = rng.next() * spanX + -halfWidth
            const localY = rng.next() * spanY + -halfHeight
            out[0] = centerX + (localX * cos - localY * sin)
            out[1] = centerY + (localX * sin + localY * cos)
        }
    }

    public static samplePositionFromCircleArea(options: CircleArea): (rng: SeededRNG, out: Float64Array) => void {
        const centerX = options.center.x
        const centerY = options.center.y
        const maxRadius = options.radius
        return (rng, out) => {
            const angle = rng.next() * 2 * Math.PI
            const radius = Math.sqrt(rng.next()) * maxRadius // sqrt for uniform distribution
            out[0] = centerX + radius * Math.cos(angle)
            out[1] = centerY + radius * Math.sin(angle)
        }
    }

    public static samplePositionFromRingArea(options: RingArea): (rng: SeededRNG, out: Float64Array) => void {
        const centerX = options.center.x
        const centerY = options.center.y
        const innerSquared = options.innerRadius ** 2
        const spanSquared = options.outerRadius ** 2 - options.innerRadius ** 2
        return (rng, out) => {
            const angle = rng.next() * 2 * Math.PI
            const radius = Math.sqrt(rng.next() * spanSquared + innerSquared)
            out[0] = centerX + radius * Math.cos(angle)
            out[1] = centerY + radius * Math.sin(angle)
        }
    }

    public static samplePositionFromCapsuleArea(options: CapsuleArea): (rng: SeededRNG, out: Float64Array) => void {
        const rotation = options.rotation ?? 0
        const cos = Math.cos(rotation)
        const sin = Math.sin(rotation)
        const centerX = options.center.x
        const centerY = options.center.y
        const radius = options.radius
        const halfLength = options.length / 2
        const segmentLength = Math.max(0, options.length - radius * 2)
        const rectangleArea = segmentLength * radius * 2
        const circleArea = Math.PI * radius * radius
        const totalArea = rectangleArea + circleArea

        return (rng, out) => {
            let localX: number
            let localY: number

            if (radius <= 0) {
                localX = rng.next() * (halfLength - -halfLength) + -halfLength
                localY = 0
            } else if (totalArea > 0 && rng.next() < rectangleArea / totalArea) {
                localX = rng.next() * (segmentLength / 2 - -segmentLength / 2) + -segmentLength / 2
                localY = rng.next() * (radius - -radius) + -radius
            } else {
                const angle = rng.next() * 2 * Math.PI
                const radiusOffset = Math.sqrt(rng.next()) * radius // sqrt for uniform distribution
                const diskOffsetX = radiusOffset * Math.cos(angle)
                const diskOffsetY = radiusOffset * Math.sin(angle)
                const capCenterX = diskOffsetX >= 0 ? segmentLength / 2 : -segmentLength / 2

                localX = capCenterX + diskOffsetX
                localY = diskOffsetY
            }

            if (rotation !== 0) {
                out[0] = centerX + (localX * cos - localY * sin)
                out[1] = centerY + (localX * sin + localY * cos)
            } else {
                out[0] = centerX + localX
                out[1] = centerY + localY
            }
        }
    }

    public static samplePositionFromPolygonArea(options: PolygonArea): (rng: SeededRNG, out: Float64Array) => void {
        const pts = options.points
        if (pts.length < 3) {
            const only = pts[0] ?? { x: 0, y: 0 }
            return (_rng, out) => {
                out[0] = only.x
                out[1] = only.y
            }
        }

        const triangles = triangulatePolygon(pts)

        // Validate triangulation result
        if (triangles.length === 0) {
            const first = pts[0] ?? { x: 0, y: 0 }
            return (_rng, out) => {
                out[0] = first.x
                out[1] = first.y
            }
        }

        // Precompute cumulative areas for weighted triangle selection
        let totalArea = 0
        const cumulative = new Float64Array(triangles.length)
        for (let i = 0; i < triangles.length; i++) {
            const [a, b, c] = triangles[i]
            totalArea += Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) * 0.5
            cumulative[i] = totalArea
        }

        return (rng, out) => {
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

            out[0] = a.x + r1 * (b.x - a.x) + r2 * (c.x - a.x)
            out[1] = a.y + r1 * (b.y - a.y) + r2 * (c.y - a.y)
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

        // Comparisons, not `clamp`, as in `particleParameterSanitizer`: the same `t` for every `x`, NaN included.
        const along = seg.range === 0 ? 0 : (x - seg.startPos) / seg.range
        const t = along <= 0 ? 0 : along >= 1 ? 1 : along
        return (
            (roundChannel(seg.startR + seg.deltaR * t) << 16) |
            (roundChannel(seg.startG + seg.deltaG * t) << 8) |
            roundChannel(seg.startB + seg.deltaB * t)
        )
    }
}

/**
 * The longest shuffle list whose bag is sorted in place by `sortByKeyInPlace`. `Array.prototype.sort` reserves
 * memory on every call (some hundreds of bytes for a list of three), and a bag is sorted on every refill. A
 * longer list keeps `sort`: insertion costs a number of moves that grows with the square of the length, while
 * what `sort` reserves is shared by all the draws of a refill.
 */
const SHUFFLE_INSERTION_SORT_MAX = 64

/**
 * Sorts `bag`, indices into `keys`, by ascending key, in place and reserving nothing. Stable, as
 * `Array.prototype.sort` is: with keys that are not `NaN` (a validated list's weights give keys in [0, 1]),
 * both give the very same order, so a shuffle draws the same items in the same order with either.
 */
function sortByKeyInPlace(bag: number[], keys: Float64Array): void {
    for (let i = 1; i < bag.length; i++) {
        const index = bag[i]
        const key = keys[index]
        let j = i - 1
        while (j >= 0 && keys[bag[j]] > key) {
            bag[j + 1] = bag[j]
            j--
        }
        bag[j + 1] = index
    }
}

/**
 * `Math.round` of a color channel, a number in [0, 255] (or NaN, which comes
 * out as 0 either way), with the same result for every such number: the
 * constant is the largest double below 0.5, so a value just under a half does
 * not round up. Written so for speed: measured, `Math.round` here costs far
 * more when neighboring particles are at different points of their lives, as
 * they are once each is born at its own instant, than when they share one;
 * this form costs the same in both cases.
 */
function roundChannel(value: number): number {
    return (value + 0.49999999999999994) | 0
}
