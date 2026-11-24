import { describe, expect, test } from 'vitest'
import type { CapsuleArea, CircleArea, PolygonArea, RectangleArea, RingArea, ShapeArea } from '../types'
import { Capsule } from './Capsule'
import { Circle } from './Circle'
import { Polygon } from './Polygon'
import { Rectangle } from './Rectangle'
import { Ring } from './Ring'
import { shapeFromArea } from './shapeFromArea'

describe('shapeFromArea', () => {
    describe('rectangle', () => {
        test('with a rotation of 0, a Rectangle whose corner is the centre minus half the size', () => {
            const area: RectangleArea = { center: { x: 100, y: 50 }, width: 40, height: 20, rotation: 0 }
            const shape = shapeFromArea(area)
            expect(shape).toBeInstanceOf(Rectangle)
            expect(shape).toMatchObject({ x: 80, y: 40, width: 40, height: 20 })
            expect(shape.contains(100, 50)).toBe(true)
            expect(shape.contains(80, 40)).toBe(true)
            expect(shape.contains(120, 60)).toBe(true)
            expect(shape.contains(79.99, 50)).toBe(false)
            expect(shape.contains(100, 60.01)).toBe(false)
        })

        test('without a rotation, a Polygon of the four corners (not a Rectangle)', () => {
            // Current behaviour: only an explicit `rotation: 0` takes the Rectangle path; an absent one is `undefined`.
            const area: RectangleArea = { center: { x: 100, y: 50 }, width: 40, height: 20 }
            const shape = shapeFromArea(area)
            expect(shape).toBeInstanceOf(Polygon)
            expect((shape as Polygon).points).toEqual([
                { x: 80, y: 40 },
                { x: 120, y: 40 },
                { x: 120, y: 60 },
                { x: 80, y: 60 },
            ])
            expect(shape.contains(100, 50)).toBe(true)
            expect(shape.contains(79, 50)).toBe(false)
            expect(shape.contains(121, 50)).toBe(false)
        })

        test('with a rotation, a Polygon turned around the centre', () => {
            const area: RectangleArea = { center: { x: 100, y: 100 }, width: 40, height: 10, rotation: Math.PI / 2 }
            const shape = shapeFromArea(area)
            expect(shape).toBeInstanceOf(Polygon)
            expect((shape as Polygon).points).toHaveLength(4)
            // The wide side now runs along y.
            expect(shape.contains(100, 118)).toBe(true)
            expect(shape.contains(100, 82)).toBe(true)
            expect(shape.contains(118, 100)).toBe(false)
            expect(shape.contains(103, 100)).toBe(true)
            expect(shape.contains(106, 100)).toBe(false)
        })

        test('a rotation of 45 degrees makes a diamond-like footprint', () => {
            const shape = shapeFromArea({ center: { x: 0, y: 0 }, width: 20, height: 20, rotation: Math.PI / 4 })
            expect(shape.contains(13, 0)).toBe(true)
            expect(shape.contains(0, 13)).toBe(true)
            expect(shape.contains(9, 9)).toBe(false)
        })

        test('a rectangle area wins over a circle one when it also has a radius', () => {
            const shape = shapeFromArea({
                center: { x: 0, y: 0 },
                width: 10,
                height: 10,
                rotation: 0,
                radius: 99,
            } as ShapeArea)
            expect(shape).toBeInstanceOf(Rectangle)
        })
    })

    describe('capsule', () => {
        const area: CapsuleArea = { center: { x: 10, y: 20 }, radius: 5, length: 30, rotation: Math.PI / 2 }

        test('a Capsule with its centre, radius, length and rotation', () => {
            const shape = shapeFromArea(area)
            expect(shape).toBeInstanceOf(Capsule)
            expect(shape).toMatchObject({ x: 10, y: 20, radius: 5, length: 30, rotation: Math.PI / 2 })
        })

        test('the shape follows the rotation', () => {
            const shape = shapeFromArea(area)
            expect(shape.contains(10, 34)).toBe(true)
            expect(shape.contains(10, 36)).toBe(false)
            expect(shape.contains(24, 20)).toBe(false)
        })

        test('is not taken for a circle although it has a radius', () => {
            expect(shapeFromArea(area)).not.toBeInstanceOf(Circle)
        })

        test('without a rotation is a Capsule that keeps its length', () => {
            const shape = shapeFromArea({ center: { x: 0, y: 0 }, radius: 10, length: 50 })
            expect(shape).toBeInstanceOf(Capsule)
            expect(shape).toMatchObject({ radius: 10, length: 50, rotation: 0 })
            // Inside the straight part, outside the circle of its radius.
            expect(shape.contains(20, 0)).toBe(true)
            expect(shape.contains(26, 0)).toBe(false)
        })

        test('without a rotation behaves like the same capsule with a rotation of 0 over a grid', () => {
            const without = shapeFromArea({ center: { x: 3, y: -4 }, radius: 10, length: 50 })
            const zero = shapeFromArea({ center: { x: 3, y: -4 }, radius: 10, length: 50, rotation: 0 })
            for (let x = -40; x <= 40; x += 2.5) {
                for (let y = -30; y <= 30; y += 2.5) {
                    expect(without.contains(x, y)).toBe(zero.contains(x, y))
                }
            }
        })
    })

    describe('circle', () => {
        test('a Circle with its centre and radius', () => {
            const area: CircleArea = { center: { x: 5, y: -5 }, radius: 10 }
            const shape = shapeFromArea(area)
            expect(shape).toBeInstanceOf(Circle)
            expect(shape).toMatchObject({ x: 5, y: -5, radius: 10 })
            expect(shape.contains(15, -5)).toBe(true)
            expect(shape.contains(15.01, -5)).toBe(false)
        })

        test('an area with a radius and no length is a circle', () => {
            const shape = shapeFromArea({ center: { x: 0, y: 0 }, radius: 10 })
            expect(shape).toBeInstanceOf(Circle)
            expect(shape.contains(20, 0)).toBe(false)
        })
    })

    describe('ring', () => {
        test('a Ring with its centre and both radii', () => {
            const area: RingArea = { center: { x: 1, y: 2 }, innerRadius: 5, outerRadius: 10 }
            const shape = shapeFromArea(area)
            expect(shape).toBeInstanceOf(Ring)
            expect(shape).toMatchObject({ x: 1, y: 2, innerRadius: 5, outerRadius: 10 })
            expect(shape.contains(1, 2)).toBe(false)
            expect(shape.contains(8, 2)).toBe(true)
        })
    })

    describe('polygon', () => {
        test('a Polygon over the points of the area, without copying them', () => {
            const area: PolygonArea = {
                points: [
                    { x: 0, y: 0 },
                    { x: 10, y: 0 },
                    { x: 5, y: 10 },
                ],
            }
            const shape = shapeFromArea(area)
            expect(shape).toBeInstanceOf(Polygon)
            expect((shape as Polygon).points).toBe(area.points)
            expect(shape.contains(5, 4)).toBe(true)
            expect(shape.contains(0, 10)).toBe(false)
        })
    })

    describe('unsupported areas', () => {
        test('an object that is none of the kinds throws', () => {
            expect(() => shapeFromArea({ kind: 'star' } as unknown as ShapeArea)).toThrow(
                'Unsupported ShapeArea kind: star',
            )
        })

        test('an empty object throws and names no kind', () => {
            expect(() => shapeFromArea({} as ShapeArea)).toThrow('Unsupported ShapeArea kind: undefined')
        })

        test('polygon points that are not an array are not a polygon', () => {
            expect(() => shapeFromArea({ points: 'abc' } as unknown as ShapeArea)).toThrow(/Unsupported ShapeArea/)
        })
    })
})
