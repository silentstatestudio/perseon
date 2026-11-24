import type { IShape } from '../rendering'

/**
 * Capsule / pill shape. Geometry:
 * - `x`, `y`: center
 * - `radius`: end-cap radius
 * - `length`: total length including end caps
 * - `rotation`: in radians
 *
 * When `length <= 2 * radius`, the shape degenerates naturally to a circle.
 */
export class Capsule implements IShape {
    public x: number
    public y: number
    public radius: number
    public length: number
    public readonly rotation: number
    protected _cos: number
    protected _sin: number
    protected _segmentHalfLength: number

    constructor(x = 0, y = 0, radius = 0, length = 0, rotation = 0) {
        this.x = x
        this.y = y
        this.radius = Math.max(0, radius)
        this.length = Math.max(0, length)
        this.rotation = rotation
        this._cos = Math.cos(rotation)
        this._sin = Math.sin(rotation)
        this._segmentHalfLength = Math.max(0, this.length * 0.5 - this.radius)
    }

    contains(x: number, y: number): boolean {
        if (this.radius <= 0) return false

        const dx = x - this.x
        const dy = y - this.y

        // Rotate point into capsule-local space (x-aligned axis)
        const localX = this.rotation === 0 ? dx : dx * this._cos + dy * this._sin
        const localY = this.rotation === 0 ? dy : -dx * this._sin + dy * this._cos

        const half = this._segmentHalfLength
        const closestX = localX < -half ? -half : localX > half ? half : localX
        const offX = localX - closestX
        const offY = localY
        return offX * offX + offY * offY <= this.radius * this.radius
    }
}
