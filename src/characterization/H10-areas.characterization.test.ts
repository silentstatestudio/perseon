// H10-areas.characterization.test.ts — H10 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status, type TracedParticle } from './harness'
import { singleLayer } from './fixtures'
import type { ShapeArea } from '../core/types'

export const status: Status = 'as-is'

const SAMPLES = 1000
const EPSILON = 1e-9

const CENTER = { x: 10, y: -20 }

/** Where `count` particles are born when the layer positions them inside `area`. */
const sample = (area: ShapeArea, count = SAMPLES): TracedParticle[] =>
    runTrace(singleLayer({ kinetics: { position: area } }, { emission: { count } }), { frames: 1 }).last.particles

const firstPoints = (particles: TracedParticle[]) => particles.slice(0, 3).map(({ x, y }) => ({ x, y }))

const expectPoints = (actual: Array<{ x: number; y: number }>, expected: Array<[number, number]>) => {
    expected.forEach(([x, y], i) => {
        expect(actual[i].x).toBeCloseTo(x, 5)
        expect(actual[i].y).toBeCloseTo(y, 5)
    })
}

const distanceFrom = (particle: TracedParticle, center: { x: number; y: number }) =>
    Math.hypot(particle.x - center.x, particle.y - center.y)

/** Even-odd rule: valid for the concave polygon below. */
const insidePolygon = (x: number, y: number, points: Array<{ x: number; y: number }>) => {
    let inside = false
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[i]
        const b = points[j]
        if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
    }
    return inside
}

describe('[H10] area sampling', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H10] a circle: every sample lies within the radius, uniform by area', () => {
        const area: ShapeArea = { center: CENTER, radius: 50 }
        const particles = sample(area)

        expect(particles.every((particle) => distanceFrom(particle, CENTER) <= 50 + EPSILON)).toBe(true)
        // Uniform by area: a quarter of the points fall within half the radius.
        expect(particles.filter((particle) => distanceFrom(particle, CENTER) < 25)).toHaveLength(255)
        expectPoints(firstPoints(particles), [
            [13.881155, -2.054461],
            [48.183895, -5.623714],
            [35.330723, -47.320255],
        ])
    })

    test('[H10] a ring: every sample lies between the inner and the outer radius', () => {
        const area: ShapeArea = { center: CENTER, innerRadius: 30, outerRadius: 50 }
        const particles = sample(area)

        expect(
            particles.every((particle) => {
                const distance = distanceFrom(particle, CENTER)
                return distance >= 30 - EPSILON && distance <= 50 + EPSILON
            }),
        ).toBe(true)
        // Uniform by area: half the points fall inside the radius that halves the ring's area.
        const halving = Math.sqrt((30 ** 2 + 50 ** 2) / 2)
        expect(particles.filter((particle) => distanceFrom(particle, CENTER) < halving)).toHaveLength(493)
        expectPoints(firstPoints(particles), [
            [17.060913, 12.647989],
            [51.489609, -4.379108],
            [38.752272, -51.010541],
        ])
    })

    test('[H10] a capsule: every sample is within the radius of the rotated segment', () => {
        // `length` is the overall length: the segment between the cap centers is length - 2 × radius.
        const area: ShapeArea = { center: CENTER, radius: 20, length: 100, rotation: 0.5 }
        const particles = sample(area)
        const halfSegment = (100 - 2 * 20) / 2

        expect(
            particles.every((particle) => {
                // Back to the capsule's own axes.
                const dx = particle.x - CENTER.x
                const dy = particle.y - CENTER.y
                const localX = dx * Math.cos(0.5) + dy * Math.sin(0.5)
                const localY = -dx * Math.sin(0.5) + dy * Math.cos(0.5)
                const alongSegment = Math.max(-halfSegment, Math.min(halfSegment, localX))
                return Math.hypot(localX - alongSegment, localY) <= 20 + EPSILON
            }),
        ).toBe(true)
        // The caps are reached: some points lie beyond the straight part.
        expect(
            particles.some((particle) => {
                const dx = particle.x - CENTER.x
                const dy = particle.y - CENTER.y
                return Math.abs(dx * Math.cos(0.5) + dy * Math.sin(0.5)) > halfSegment
            }),
        ).toBe(true)
        expectPoints(firstPoints(particles), [
            [-16.789572, -16.661422],
            [-21.228209, -52.37105],
            [12.212315, -38.790344],
        ])
    })

    test('[H10] a concave polygon: every sample is inside it, none in the notch', () => {
        const points = [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            { x: 100, y: 100 },
            { x: 50, y: 40 },
            { x: 0, y: 100 },
        ]
        const particles = sample({ points })

        expect(particles.every((particle) => insidePolygon(particle.x, particle.y, points))).toBe(true)
        // The area is 7000 and the band above y = 40 is 4000 of it: 57.1 %.
        expect(particles.filter((particle) => particle.y < 40)).toHaveLength(581)
        expectPoints(firstPoints(particles), [
            [94.716854, 90.742287],
            [18.595514, 27.977527],
            [41.283133, 2.449282],
        ])
    })

    test('[H10] a rotated rectangle: the first points are fixed by the seed', () => {
        const particles = sample({ center: CENTER, width: 80, height: 40, rotation: 0.5 }, 3)
        expectPoints(firstPoints(particles), [
            [-2.928947, -43.706915],
            [-24.260785, -31.156211],
            [34.846561, -3.909496],
        ])
    })
})
