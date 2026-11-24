import { describe, expect, test } from 'vitest'
import { Capsule } from './Capsule'

describe('Capsule', () => {
    // A horizontal capsule at the origin: end-cap radius 10, total length 40, so its axis segment runs from x = -10 to 10.
    const capsule = new Capsule(0, 0, 10, 40, 0)

    test('keeps its fields and defaults to an empty capsule at the origin', () => {
        expect(capsule).toMatchObject({ x: 0, y: 0, radius: 10, length: 40, rotation: 0 })
        expect(new Capsule()).toMatchObject({ x: 0, y: 0, radius: 0, length: 0, rotation: 0 })
    })

    test('contains points along the body and in the end caps', () => {
        expect(capsule.contains(0, 0)).toBe(true)
        expect(capsule.contains(10, 9)).toBe(true)
        expect(capsule.contains(-10, -9)).toBe(true)
        expect(capsule.contains(19, 0)).toBe(true)
        expect(capsule.contains(-19, 0)).toBe(true)
        // Inside the round cap, near its corner.
        expect(capsule.contains(17, 7)).toBe(true)
    })

    test('does not contain points beyond the sides, the ends or the rounded corners', () => {
        expect(capsule.contains(0, 10.01)).toBe(false)
        expect(capsule.contains(0, -10.01)).toBe(false)
        expect(capsule.contains(20.01, 0)).toBe(false)
        expect(capsule.contains(-20.01, 0)).toBe(false)
        // Inside the bounding box but outside the round cap.
        expect(capsule.contains(18, 8)).toBe(false)
        expect(capsule.contains(-18, -8)).toBe(false)
    })

    test('its outline is part of it: the boundary is inclusive', () => {
        expect(capsule.contains(0, 10)).toBe(true)
        expect(capsule.contains(0, -10)).toBe(true)
        expect(capsule.contains(20, 0)).toBe(true)
        expect(capsule.contains(-20, 0)).toBe(true)
        expect(capsule.contains(10, 10)).toBe(true)
        expect(capsule.contains(-10, -10)).toBe(true)
    })

    test('is positioned by its centre', () => {
        const moved = new Capsule(100, -50, 10, 40, 0)
        expect(moved.contains(100, -50)).toBe(true)
        expect(moved.contains(119, -50)).toBe(true)
        expect(moved.contains(0, 0)).toBe(false)
        expect(moved.contains(120.01, -50)).toBe(false)
    })

    describe('rotation', () => {
        test('a quarter turn lays the capsule along the y axis', () => {
            const upright = new Capsule(0, 0, 10, 40, Math.PI / 2)
            expect(upright.contains(0, 19)).toBe(true)
            expect(upright.contains(0, -19)).toBe(true)
            expect(upright.contains(9, 10)).toBe(true)
            expect(upright.contains(19, 0)).toBe(false)
            expect(upright.contains(0, 21)).toBe(false)
            expect(upright.contains(11, 0)).toBe(false)
        })

        test('a turn of 45 degrees lays it along the diagonal', () => {
            const diagonal = new Capsule(0, 0, 5, 60, Math.PI / 4)
            expect(diagonal.contains(20, 20)).toBe(true)
            expect(diagonal.contains(-20, -20)).toBe(true)
            expect(diagonal.contains(20, -20)).toBe(false)
            expect(diagonal.contains(-20, 20)).toBe(false)
        })

        test('a negative angle turns the other way', () => {
            const diagonal = new Capsule(0, 0, 5, 60, -Math.PI / 4)
            expect(diagonal.contains(20, -20)).toBe(true)
            expect(diagonal.contains(20, 20)).toBe(false)
        })

        test('a half turn leaves the capsule where it was', () => {
            const flipped = new Capsule(0, 0, 10, 40, Math.PI)
            for (const [x, y] of [
                [19, 0],
                [-19, 0],
                [0, 9],
                [18, 8],
                [0, 11],
            ]) {
                expect(flipped.contains(x, y)).toBe(capsule.contains(x, y))
            }
        })

        test('rotates around its centre, not around the origin', () => {
            const upright = new Capsule(100, 100, 10, 40, Math.PI / 2)
            expect(upright.contains(100, 119)).toBe(true)
            expect(upright.contains(119, 100)).toBe(false)
        })
    })

    describe('degenerate sizes', () => {
        test('a radius of 0 contains nothing, not even the centre', () => {
            const flat = new Capsule(0, 0, 0, 40, 0)
            expect(flat.contains(0, 0)).toBe(false)
            expect(flat.contains(10, 0)).toBe(false)
        })

        test('a negative radius is taken as 0 and contains nothing', () => {
            const negative = new Capsule(0, 0, -5, 40, 0)
            expect(negative.radius).toBe(0)
            expect(negative.contains(0, 0)).toBe(false)
        })

        test('a length of 0 gives a circle of the radius', () => {
            const circle = new Capsule(0, 0, 10, 0, 0)
            expect(circle.contains(9.99, 0)).toBe(true)
            expect(circle.contains(10, 0)).toBe(true)
            expect(circle.contains(10.01, 0)).toBe(false)
            expect(circle.contains(7, 7)).toBe(true)
            expect(circle.contains(8, 8)).toBe(false)
        })

        test('a length up to twice the radius is also a circle', () => {
            const circle = new Capsule(0, 0, 10, 20, 0)
            const shorter = new Capsule(0, 0, 10, 15, 0)
            for (const shape of [circle, shorter]) {
                expect(shape.contains(10, 0)).toBe(true)
                expect(shape.contains(10.01, 0)).toBe(false)
                expect(shape.contains(8, 8)).toBe(false)
            }
        })

        test('a negative length is taken as 0', () => {
            const circle = new Capsule(0, 0, 10, -30, 0)
            expect(circle.length).toBe(0)
            expect(circle.contains(10, 0)).toBe(true)
            expect(circle.contains(10.01, 0)).toBe(false)
        })

        test('the rotation of a capsule that is a circle changes nothing', () => {
            const turned = new Capsule(0, 0, 10, 0, 1.3)
            expect(turned.contains(0, 10)).toBe(true)
            expect(turned.contains(10, 0)).toBe(true)
            expect(turned.contains(10.01, 0)).toBe(false)
        })
    })
})
