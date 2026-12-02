import type { CurveDefinition, PointValue } from '../types'

export type CompiledCurveSegment = {
    start: PointValue
    end: PointValue
    midpoint: PointValue
    leftControl: PointValue
    rightControl: PointValue
    bend: number
    leftXSpan: number
    rightXSpan: number
    segmentXSpan: number
}

const clampBend = (bend: number) => {
    if (!Number.isFinite(bend)) return 0
    return Math.max(-1, Math.min(1, bend))
}

const lerp = (start: number, end: number, amount: number) => start + (end - start) * amount

const quadratic = (start: number, control: number, end: number, t: number) => {
    const oneMinusT = 1 - t
    return oneMinusT * oneMinusT * start + 2 * oneMinusT * t * control + t * t * end
}

export const getCurveSegmentMidpoint = (start: PointValue, end: PointValue, bend: number): PointValue => {
    const minY = Math.min(start.y, end.y)
    const maxY = Math.max(start.y, end.y)
    const baseY = (start.y + end.y) / 2
    const yRange = (maxY - minY) / 2

    return {
        x: (start.x + end.x) / 2,
        y: baseY + clampBend(bend) * yRange,
    }
}

const getEndpointBias = (startY: number, endY: number, midpointY: number) => {
    const halfRange = (startY - endY) / 2
    if (halfRange === 0) return 0

    return Math.max(-1, Math.min(1, (midpointY - (startY + endY) / 2) / halfRange))
}

export const compileCurveSegment = (start: PointValue, end: PointValue, bend: number): CompiledCurveSegment => {
    const normalizedBend = clampBend(bend)
    const midpoint = getCurveSegmentMidpoint(start, end, normalizedBend)
    const endpointBias = getEndpointBias(start.y, end.y, midpoint.y)
    const bendStrength = Math.abs(endpointBias)
    const leftLinearControlY = (start.y + midpoint.y) / 2
    const rightLinearControlY = (midpoint.y + end.y) / 2
    const leftTargetY = endpointBias >= 0 ? start.y : midpoint.y
    const rightTargetY = endpointBias >= 0 ? midpoint.y : end.y

    return {
        start,
        end,
        midpoint,
        leftControl: {
            x: (start.x + midpoint.x) / 2,
            y: lerp(leftLinearControlY, leftTargetY, bendStrength),
        },
        rightControl: {
            x: (midpoint.x + end.x) / 2,
            y: lerp(rightLinearControlY, rightTargetY, bendStrength),
        },
        bend: normalizedBend,
        leftXSpan: midpoint.x - start.x,
        rightXSpan: end.x - midpoint.x,
        segmentXSpan: end.x - start.x,
    }
}

export const evaluateCurveSegment = (segment: CompiledCurveSegment, x: number) => {
    const { start, end, midpoint, leftControl, rightControl, bend } = segment

    if (bend === 0 || start.y === end.y) {
        const t = segment.segmentXSpan !== 0 ? (x - start.x) / segment.segmentXSpan : 0
        return start.y + (end.y - start.y) * t
    }

    if (x <= midpoint.x) {
        const t = segment.leftXSpan !== 0 ? (x - start.x) / segment.leftXSpan : 0
        return quadratic(start.y, leftControl.y, midpoint.y, t)
    }

    const t = segment.rightXSpan !== 0 ? (x - midpoint.x) / segment.rightXSpan : 0
    return quadratic(midpoint.y, rightControl.y, end.y, t)
}

/**
 * Precompiles every segment of `curve` (its points sorted by x), one per pair of consecutive points,
 * with the segment bends applied. An empty array when the curve has fewer than two points.
 */
export const compileCurveSegments = (curve: CurveDefinition): CompiledCurveSegment[] => {
    const sortedPoints = [...curve.points].sort((a, b) => a.x - b.x)

    return Array.from({ length: Math.max(0, sortedPoints.length - 1) }, (_, index) =>
        compileCurveSegment(sortedPoints[index], sortedPoints[index + 1], curve.segmentBends[index] ?? 0),
    )
}

export const compileCurveEvaluator = (curve: CurveDefinition): ((x: number) => number) => {
    const sortedPoints = [...curve.points].sort((a, b) => a.x - b.x)

    if (sortedPoints.length === 0) {
        return () => 0
    }

    if (sortedPoints.length === 1) {
        return () => sortedPoints[0].y
    }

    const segments = Array.from({ length: sortedPoints.length - 1 }, (_, index) =>
        compileCurveSegment(sortedPoints[index], sortedPoints[index + 1], curve.segmentBends[index] ?? 0),
    )

    return (x: number) => {
        // Indexed, not `for…of`: the iterator of `for…of` was not optimized away here, and allocated on every call.
        for (let i = 0; i < segments.length; i++) {
            const segment = segments[i]
            if (x >= segment.start.x && x <= segment.end.x) {
                return evaluateCurveSegment(segment, x)
            }
        }

        if (x <= segments[0].start.x) {
            return segments[0].start.y
        }

        return segments[segments.length - 1].end.y
    }
}
