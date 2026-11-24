import type { IShape } from '../rendering'
import type { CapsuleArea, CircleArea, PointValue, PolygonArea, RectangleArea, RingArea, ShapeArea } from '../types'
import { ParameterTypeChecker } from '../parameters/ParameterTypeChecker'
import { rotatePoint } from '../utils/geometry'
import { Rectangle } from './Rectangle'
import { Circle } from './Circle'
import { Polygon } from './Polygon'
import { Ring } from './Ring'
import { Capsule } from './Capsule'

/**
 * Builds a renderer-agnostic IShape from a user-facing ShapeArea.
 * Order matters: capsule is checked before circle (capsules carry a radius
 * field too, and would be taken for circles).
 */
export const shapeFromArea = (areaShape: ShapeArea): IShape => {
    if (ParameterTypeChecker.isRectangleArea(areaShape)) {
        const r = areaShape as RectangleArea
        if (r.rotation === 0) {
            return new Rectangle(r.center.x - r.width / 2, r.center.y - r.height / 2, r.width, r.height)
        }
        const halfW = r.width / 2
        const halfH = r.height / 2
        const basePoints: PointValue[] = [
            { x: -halfW, y: -halfH },
            { x: halfW, y: -halfH },
            { x: halfW, y: halfH },
            { x: -halfW, y: halfH },
        ]
        return new Polygon(
            basePoints.map((p) => {
                const rotated = rotatePoint(p, r.rotation ?? 0)
                return { x: r.center.x + rotated.x, y: r.center.y + rotated.y }
            }),
        )
    }

    if (ParameterTypeChecker.isCapsuleArea(areaShape)) {
        const c = areaShape as CapsuleArea
        return new Capsule(c.center.x, c.center.y, c.radius, c.length, c.rotation)
    }

    if (ParameterTypeChecker.isCircleArea(areaShape)) {
        const c = areaShape as CircleArea
        return new Circle(c.center.x, c.center.y, c.radius)
    }

    if (ParameterTypeChecker.isRingArea(areaShape)) {
        const r = areaShape as RingArea
        return new Ring(r.center.x, r.center.y, r.innerRadius, r.outerRadius)
    }

    if (ParameterTypeChecker.isPolygonArea(areaShape)) {
        const p = areaShape as PolygonArea
        return new Polygon(p.points)
    }

    throw new Error(`Unsupported ShapeArea kind: ${(areaShape as { kind?: string }).kind}`)
}
