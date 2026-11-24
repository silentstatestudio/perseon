import type { IShape } from '../rendering'

export class Circle implements IShape {
    public x: number
    public y: number
    public radius: number
    protected _radiusSquared: number

    constructor(x = 0, y = 0, radius = 0) {
        this.x = x
        this.y = y
        this.radius = Math.max(0, radius)
        this._radiusSquared = this.radius * this.radius
    }

    contains(x: number, y: number): boolean {
        const dx = x - this.x
        const dy = y - this.y
        return dx * dx + dy * dy <= this._radiusSquared
    }
}
