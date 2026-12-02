import type { CapsuleArea, CircleArea, PolygonArea, RectangleArea, RingArea, ShapeArea } from '../../types'
import type { SeededRNG } from '../../utils/SeededRNG'
import { ParameterSampler } from '../ParameterSampler'
import { ParameterTypeChecker } from '../ParameterTypeChecker'

export function isShapeArea(value: unknown): boolean {
    return (
        ParameterTypeChecker.isRectangleArea(value) ||
        ParameterTypeChecker.isCapsuleArea(value) ||
        ParameterTypeChecker.isRingArea(value) ||
        ParameterTypeChecker.isCircleArea(value) ||
        ParameterTypeChecker.isPolygonArea(value)
    )
}

export function pickAreaSampler(value: ShapeArea): (rng: SeededRNG, out: Float64Array) => void {
    // Order matters: capsule before circle (capsule has all circle fields plus length/rotation)
    if (ParameterTypeChecker.isRectangleArea(value))
        return ParameterSampler.samplePositionFromRectangleArea(value as RectangleArea)
    if (ParameterTypeChecker.isCapsuleArea(value))
        return ParameterSampler.samplePositionFromCapsuleArea(value as CapsuleArea)
    if (ParameterTypeChecker.isRingArea(value)) return ParameterSampler.samplePositionFromRingArea(value as RingArea)
    if (ParameterTypeChecker.isCircleArea(value))
        return ParameterSampler.samplePositionFromCircleArea(value as CircleArea)
    if (ParameterTypeChecker.isPolygonArea(value))
        return ParameterSampler.samplePositionFromPolygonArea(value as PolygonArea)
    throw new Error(`Unknown ShapeArea kind — cannot pick a sampler`)
}
