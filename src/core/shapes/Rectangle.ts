import type { IShape } from '../rendering'

export class Rectangle implements IShape {
    public x: number
    public y: number
    public width: number
    public height: number

    constructor(x = 0, y = 0, width = 0, height = 0) {
        this.x = x
        this.y = y
        this.width = width
        this.height = height
    }

    contains(x: number, y: number): boolean {
        return x >= this.x && x <= this.x + this.width && y >= this.y && y <= this.y + this.height
    }
}
