import { describe, expect, test } from 'vitest'
import { Ring } from './Ring'

describe('Ring', () => {
    const ring = new Ring(100, 50, 5, 10)

    test('keeps its radii and defaults to a ring of radius 0 at the origin', () => {
        expect(ring).toMatchObject({ x: 100, y: 50, innerRadius: 5, outerRadius: 10 })
        expect(new Ring()).toMatchObject({ x: 0, y: 0, innerRadius: 0, outerRadius: 0 })
    })

    test('contains the points between the two radii, in every direction', () => {
        expect(ring.contains(107, 50)).toBe(true)
        expect(ring.contains(93, 50)).toBe(true)
        expect(ring.contains(100, 57)).toBe(true)
        expect(ring.contains(100, 43)).toBe(true)
        expect(ring.contains(105, 55)).toBe(true)
    })

    test('does not contain the hole nor what lies beyond the outer radius', () => {
        expect(ring.contains(100, 50)).toBe(false)
        expect(ring.contains(103, 50)).toBe(false)
        expect(ring.contains(111, 50)).toBe(false)
        expect(ring.contains(0, 0)).toBe(false)
    })

    test('both circles are part of the ring: the boundary is inclusive on each', () => {
        expect(ring.contains(105, 50)).toBe(true)
        expect(ring.contains(110, 50)).toBe(true)
        expect(ring.contains(100, 60)).toBe(true)
        expect(ring.contains(104.99, 50)).toBe(false)
        expect(ring.contains(110.01, 50)).toBe(false)
    })

    describe('degenerate radii', () => {
        test('an inner radius above the outer one is swapped with it', () => {
            const swapped = new Ring(0, 0, 10, 5)
            expect(swapped.innerRadius).toBe(5)
            expect(swapped.outerRadius).toBe(10)
            expect(swapped.contains(7, 0)).toBe(true)
            expect(swapped.contains(2, 0)).toBe(false)
            expect(swapped.contains(11, 0)).toBe(false)
        })

        test('equal radii leave a ring of no thickness: only the circle itself', () => {
            const thin = new Ring(0, 0, 5, 5)
            expect(thin.contains(5, 0)).toBe(true)
            expect(thin.contains(3, 4)).toBe(true)
            expect(thin.contains(4.9, 0)).toBe(false)
            expect(thin.contains(5.1, 0)).toBe(false)
            expect(thin.contains(0, 0)).toBe(false)
        })

        test('a negative radius is taken as 0: a negative inner radius makes a disc', () => {
            const disc = new Ring(0, 0, -3, 10)
            expect(disc.innerRadius).toBe(0)
            expect(disc.contains(0, 0)).toBe(true)
            expect(disc.contains(9, 0)).toBe(true)
            expect(disc.contains(10.01, 0)).toBe(false)
        })

        test('two negative radii leave a ring that contains only its centre', () => {
            const point = new Ring(2, 3, -4, -1)
            expect(point.innerRadius).toBe(0)
            expect(point.outerRadius).toBe(0)
            expect(point.contains(2, 3)).toBe(true)
            expect(point.contains(2.01, 3)).toBe(false)
        })
    })
})
