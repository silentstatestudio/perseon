import { describe, expect, test } from 'vitest'
import { Rectangle } from './Rectangle'

describe('Rectangle', () => {
    const rect = new Rectangle(10, 20, 30, 40)

    test('stores its corner and size, and defaults to an empty rectangle at the origin', () => {
        expect(rect).toMatchObject({ x: 10, y: 20, width: 30, height: 40 })
        expect(new Rectangle()).toMatchObject({ x: 0, y: 0, width: 0, height: 0 })
    })

    test('contains points inside', () => {
        expect(rect.contains(25, 40)).toBe(true)
        expect(rect.contains(11, 21)).toBe(true)
        expect(rect.contains(39, 59)).toBe(true)
    })

    test('does not contain points outside, on any side', () => {
        expect(rect.contains(9.99, 40)).toBe(false)
        expect(rect.contains(40.01, 40)).toBe(false)
        expect(rect.contains(25, 19.99)).toBe(false)
        expect(rect.contains(25, 60.01)).toBe(false)
        expect(rect.contains(-100, -100)).toBe(false)
    })

    test('contains its edges and corners: the boundary is inclusive', () => {
        expect(rect.contains(10, 40)).toBe(true)
        expect(rect.contains(40, 40)).toBe(true)
        expect(rect.contains(25, 20)).toBe(true)
        expect(rect.contains(25, 60)).toBe(true)
        expect(rect.contains(10, 20)).toBe(true)
        expect(rect.contains(40, 60)).toBe(true)
    })

    test('follows its fields when they change', () => {
        const moved = new Rectangle(0, 0, 10, 10)
        moved.x = 100
        moved.width = 50
        expect(moved.contains(5, 5)).toBe(false)
        expect(moved.contains(140, 5)).toBe(true)
    })

    describe('degenerate sizes', () => {
        test('a rectangle without width is the vertical segment at its x', () => {
            const line = new Rectangle(5, 0, 0, 10)
            expect(line.contains(5, 4)).toBe(true)
            expect(line.contains(5.01, 4)).toBe(false)
            expect(line.contains(5, 10.01)).toBe(false)
        })

        test('an empty rectangle contains only its own point', () => {
            const point = new Rectangle(3, 4, 0, 0)
            expect(point.contains(3, 4)).toBe(true)
            expect(point.contains(3, 4.01)).toBe(false)
        })

        test('a negative size is not normalised: the rectangle contains nothing', () => {
            // Current behaviour: the corner is kept as given and the far edge falls before it.
            const inverted = new Rectangle(10, 10, -5, -5)
            expect(inverted.contains(10, 10)).toBe(false)
            expect(inverted.contains(7, 7)).toBe(false)
            expect(inverted.contains(5, 5)).toBe(false)
        })
    })
})
