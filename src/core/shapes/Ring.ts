import type { IShape } from '../rendering'

export class Ring implements IShape {
    public x: number
    public y: number
    public readonly innerRadius: number
    public readonly outerRadius: number
    protected _innerSquared: number
    protected _outerSquared: number

    constructor(x = 0, y = 0, innerRadius = 0, outerRadius = 0) {
        this.x = x
        this.y = y
        const safeInner = Math.max(0, innerRadius)
        const safeOuter = Math.max(0, outerRadius)
        this.outerRadius = Math.max(safeInner, safeOuter)
        this.innerRadius = Math.min(safeInner, safeOuter)
        this._innerSquared = this.innerRadius * this.innerRadius
        this._outerSquared = this.outerRadius * this.outerRadius
    }

    contains(x: number, y: number): boolean {
        const dx = x - this.x
        const dy = y - this.y
        const d2 = dx * dx + dy * dy
        return d2 <= this._outerSquared && d2 >= this._innerSquared
    }
}
