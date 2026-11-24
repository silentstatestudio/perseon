import type { PointValue } from '../types'

/**
 * Rotates a 2D point around the origin by the given angle.
 *
 * @param point - The point to rotate.
 * @param radians - Rotation angle in radians (positive = counter-clockwise).
 * @returns A new point containing the rotated coordinates. The input is not mutated.
 */
export const rotatePoint = (point: PointValue, radians: number): PointValue => {
    if (radians === 0) {
        return { ...point }
    }

    const cos = Math.cos(radians)
    const sin = Math.sin(radians)

    return {
        x: point.x * cos - point.y * sin,
        y: point.x * sin + point.y * cos,
    }
}

/**
 * Triangulates a simple polygon using the ear-clipping algorithm.
 *
 * The polygon is expected to be simple (non self-intersecting). Winding order
 * is detected automatically and normalised to counter-clockwise before clipping.
 * If the input is degenerate or self-intersecting, the function bails out and
 * returns whatever triangles were produced up to that point, rather than looping
 * indefinitely.
 *
 * @param pts - Ordered list of polygon vertices.
 * @returns An array of triangles, each represented as a tuple of three vertices
 * referencing entries from the input array.
 */
export const triangulatePolygon = (pts: PointValue[]): [PointValue, PointValue, PointValue][] => {
    const triangles: [PointValue, PointValue, PointValue][] = []

    /**
     * 2D cross product of vectors OA and OB.
     * The sign indicates the winding orientation of the triangle (O, A, B).
     */
    const cross2D = (o: PointValue, a: PointValue, b: PointValue) =>
        (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)

    /**
     * Point-in-triangle test based on the consistent sign of the three edge cross products.
     */
    const inTriangle = (p: PointValue, a: PointValue, b: PointValue, c: PointValue) => {
        const d1 = cross2D(a, b, p)
        const d2 = cross2D(b, c, p)
        const d3 = cross2D(c, a, p)
        return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))
    }

    // Compute the signed area to detect winding order and ensure CCW traversal.
    let area = 0
    for (let i = 0; i < pts.length; i++) {
        const j = (i + 1) % pts.length
        area += pts[i].x * pts[j].y - pts[j].x * pts[i].y
    }
    const idx = Array.from({ length: pts.length }, (_, i) => i)
    if (area < 0) idx.reverse()

    // Ear-clipping main loop: repeatedly locate and remove a convex ear from the polygon.
    while (idx.length > 3) {
        const n = idx.length
        let earFound = false
        for (let i = 0; i < n; i++) {
            const pi = (i - 1 + n) % n,
                ni = (i + 1) % n
            const a = pts[idx[pi]],
                b = pts[idx[i]],
                c = pts[idx[ni]]
            // Skip reflex vertices: they cannot be the tip of an ear.
            if (cross2D(a, b, c) <= 0) continue
            // An ear is valid only if no other polygon vertex lies inside the candidate triangle.
            let isEar = true
            for (let j = 0; j < n; j++) {
                if (j === pi || j === i || j === ni) continue
                if (inTriangle(pts[idx[j]], a, b, c)) {
                    isEar = false
                    break
                }
            }
            if (isEar) {
                triangles.push([a, b, c])
                idx.splice(i, 1)
                earFound = true
                break
            }
        }
        // No ear found means the polygon is malformed or self-intersecting; abort to avoid an infinite loop.
        if (!earFound) break
    }

    // The final remaining triangle (if any) closes the triangulation.
    if (idx.length === 3) triangles.push([pts[idx[0]], pts[idx[1]], pts[idx[2]]])
    return triangles
}
