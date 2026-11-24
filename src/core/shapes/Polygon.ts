import type { IShape } from '../rendering'
import type { PointValue } from '../types'

export class Polygon implements IShape {
    public readonly points: PointValue[]

    constructor(points: PointValue[]) {
        this.points = points
    }

    contains(x: number, y: number): boolean {
        const pts = this.points
        const n = pts.length
        if (n < 3) return false

        let inside = false
        for (let i = 0, j = n - 1; i < n; j = i++) {
            const xi = pts[i].x,
                yi = pts[i].y
            const xj = pts[j].x,
                yj = pts[j].y
            const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi
            if (intersects) inside = !inside
        }
        return inside
    }
}
