// H10-areas.characterization.test.ts — H10 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status, type TracedParticle } from './harness'
import { singleLayer } from './fixtures'
import type { ShapeArea } from '../core/types'

export const status: Status = 'changed' // each particle draws from its own seed

const SAMPLES = 1000
const EPSILON = 1e-9

const CENTER = { x: 10, y: -20 }

/** Where `count` particles are born when the layer positions them inside `area`. */
const sample = (area: ShapeArea, count = SAMPLES, deltaMS?: number): TracedParticle[] =>
    runTrace(singleLayer({ kinetics: { position: area } }, { emission: { count } }), { frames: 1, deltaMS }).last
        .particles

/**
 * A count of `n` trials that fall in a zone of probability `p` is binomial: it is expected near `n · p`
 * with a standard deviation of `√(n · p · (1 − p))`. The recorded count must lie within 3 of them.
 */
const expectedWithin3Sigma = (count: number, n: number, p: number) => {
    const sigma = Math.sqrt(n * p * (1 - p))
    expect(Math.abs(count - n * p)).toBeLessThanOrEqual(3 * sigma)
}

/** The same particle number is born at the same point whatever the length of the frame that gives it. */
const sameAtAnyFrameLength = (area: ShapeArea, particles: TracedParticle[]) => {
    const other = sample(area, SAMPLES, 1000 / 60)
    expect(other.map(({ x, y }) => ({ x, y }))).toEqual(particles.map(({ x, y }) => ({ x, y })))
}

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

const CIRCLE: Array<[number, number]> = [
    [30.436034, 15.516106],
    [-15.471181, -35.338587],
    [0.70886, 23.826851],
]
const RING: Array<[number, number]> = [
    [32.161796, 18.515335],
    [-22.797923, -39.750705],
    [0.306869, 25.723067],
]
const CAPSULE: Array<[number, number]> = [
    [23.588808, -23.397178],
    [-5.451738, -10.035042],
    [17.373435, 4.404288],
]
const POLYGON: Array<[number, number]> = [
    [86.870157, 77.664886],
    [69.446578, 3.846968],
    [97.352206, 21.833508],
]
const RECTANGLE: Array<[number, number]> = [
    [-16.676831, -26.751672],
    [18.863614, -21.82969],
    [-11.025128, -17.682374],
]

describe('[H10] area sampling', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H10] a circle: every sample lies within the radius, uniform by area', () => {
        const area: ShapeArea = { center: CENTER, radius: 50 }
        const particles = sample(area)

        expect(particles.every((particle) => distanceFrom(particle, CENTER) <= 50 + EPSILON)).toBe(true)
        // Uniform by area: a quarter of the points fall within half the radius.
        // Expected 250 (p = 1/4, σ = 13.7); formerly 255, now 240 (0.7 σ below).
        const inner = particles.filter((particle) => distanceFrom(particle, CENTER) < 25).length
        expectedWithin3Sigma(inner, SAMPLES, 0.25)
        expect(inner).toBe(240)
        // formerly: [13.881155, -2.054461], [48.183895, -5.623714], [35.330723, -47.320255]
        expectPoints(firstPoints(particles), CIRCLE)
        sameAtAnyFrameLength(area, particles)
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
        // Expected 500 (p = 1/2, σ = 15.8); formerly 493, now 482 (1.1 σ below).
        const inside = particles.filter((particle) => distanceFrom(particle, CENTER) < halving).length
        expectedWithin3Sigma(inside, SAMPLES, 0.5)
        expect(inside).toBe(482)
        // formerly: [17.060913, 12.647989], [51.489609, -4.379108], [38.752272, -51.010541]
        expectPoints(firstPoints(particles), RING)
        sameAtAnyFrameLength(area, particles)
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
        // formerly: [-16.789572, -16.661422], [-21.228209, -52.37105], [12.212315, -38.790344]
        expectPoints(firstPoints(particles), CAPSULE)
        sameAtAnyFrameLength(area, particles)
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
        // Expected 571.4 (p = 4/7, σ = 15.6); formerly 581, now 567 (0.3 σ below).
        const above = particles.filter((particle) => particle.y < 40).length
        expectedWithin3Sigma(above, SAMPLES, 4 / 7)
        expect(above).toBe(567)
        // formerly: [94.716854, 90.742287], [18.595514, 27.977527], [41.283133, 2.449282]
        expectPoints(firstPoints(particles), POLYGON)
        sameAtAnyFrameLength({ points }, particles)
    })

    test('[H10] a rotated rectangle: the first points are fixed by the seed', () => {
        const area: ShapeArea = { center: CENTER, width: 80, height: 40, rotation: 0.5 }
        const particles = sample(area, 3)
        // Derived invariant: each point lies inside the rotated rectangle, in its own axes.
        for (const particle of particles) {
            const dx = particle.x - CENTER.x
            const dy = particle.y - CENTER.y
            expect(Math.abs(dx * Math.cos(0.5) + dy * Math.sin(0.5))).toBeLessThanOrEqual(40 + EPSILON)
            expect(Math.abs(-dx * Math.sin(0.5) + dy * Math.cos(0.5))).toBeLessThanOrEqual(20 + EPSILON)
        }
        // formerly: [-2.928947, -43.706915], [-24.260785, -31.156211], [34.846561, -3.909496]
        expectPoints(firstPoints(particles), RECTANGLE)
        expect(sample(area, 3, 1000 / 60).map(({ x, y }) => ({ x, y }))).toEqual(
            particles.map(({ x, y }) => ({ x, y })),
        )
    })
})
