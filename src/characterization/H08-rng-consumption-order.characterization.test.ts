// H08-rng-consumption-order.characterization.test.ts — H08 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status, type TraceFrame } from './harness'
import { animation, emitter, layer, singleLayer } from './fixtures'
import type { ParticleLayerOptions } from '../core/types'

export const status: Status = 'changed' // particle locals are drawn at birth, before the fields

/**
 * Seed 1, an emitter with no id: its stream starts with these draws. Every
 * scalar node that samples one value per particle (a Range, a gradient, a
 * weighted list) reads them in birth order, so a trace of any single node is the
 * same four numbers seen through that node's mapping.
 */
const STREAM = [0.2161010131239891, 0.8943370720371604, 0.6658749722409993, 0.868988842703402]

const RANGE = { min: 0, max: 100 }

/** The first frame, with four particles born on it. */
const burst = (particles: Partial<ParticleLayerOptions>, seed = 1): TraceFrame =>
    runTrace(singleLayer(particles, { emission: { count: 4 } }), { seed, frames: 1 }).last

describe('[H08] order in which the RNG is consumed', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H08] a Range reads the animation-seeded stream in birth order', () => {
        const xs = burst({ kinetics: { position: { x: RANGE, y: 0 } } }).particles.map((particle) => particle.x)
        STREAM.forEach((draw, i) => expect(xs[i]).toBeCloseTo(draw * 100, 9))
    })

    test('[H08] another seed gives another stream', () => {
        const xs = burst({ kinetics: { position: { x: RANGE, y: 0 } } }, 2).particles.map((particle) => particle.x)
        expect(xs[0]).toBeCloseTo(58.462465252, 6)
        expect(xs[1]).toBeCloseTo(96.501790686, 6)
        expect(xs[2]).toBeCloseTo(14.943351992, 6)
    })

    test('[H08] rotation, scale and alpha ranges each map the same four draws', () => {
        const rotations = burst({ rotation: { value: { min: 0, max: 6 } } }).particles.map((p) => p.rotation)
        const scales = burst({ scale: { value: { min: 1, max: 3 } } }).particles.map((p) => p.scaleX)
        const alphas = burst({ alpha: { value: { min: 0.2, max: 1 } } }).particles.map((p) => p.alpha)

        STREAM.forEach((draw, i) => {
            expect(rotations[i]).toBeCloseTo(draw * 6, 9)
            expect(scales[i]).toBeCloseTo(1 + draw * 2, 9)
            expect(alphas[i]).toBeCloseTo(0.2 + draw * 0.8, 9)
        })
    })

    test('[H08] the y of a position uses the same draws as the x of another run', () => {
        const ys = burst({ kinetics: { position: { x: 0, y: RANGE } } }).particles.map((particle) => particle.y)
        STREAM.forEach((draw, i) => expect(ys[i]).toBeCloseTo(draw * 100, 9))
    })

    test('[H08] a random color gradient and weighted lists map the stream to fixed picks', () => {
        const gradient = burst({
            color: {
                value: {
                    stops: [
                        [0, 0x000000],
                        [1, 0xffffff],
                    ],
                },
            },
        })
        expect(gradient.particles.map((particle) => particle.tint)).toEqual([3618615, 15000804, 11184810, 14606046])

        const colors = burst({
            color: {
                value: {
                    selectionMode: 'random',
                    values: [{ value: 0xff0000 }, { value: 0x00ff00 }, { value: 0x0000ff }],
                },
            },
        })
        expect(colors.particles.map((particle) => particle.tint)).toEqual([0xff0000, 0x0000ff, 0x00ff00, 0x0000ff])

        const textures = burst({
            texture: { selectionMode: 'random', values: [{ value: 'a' }, { value: 'b' }, { value: 'c' }] },
        })
        expect(textures.particles.map((particle) => particle.texture)).toEqual(['a', 'c', 'b', 'c'])
    })

    test('[H08] a velocity (angle and magnitude) takes its draws in a fixed order per particle', () => {
        const velocities = burst({
            kinetics: { velocity: { angle: { min: 0, max: 6 }, magnitude: { min: 10, max: 100 } } },
        }).particles

        expect(velocities[0].vx).toBeCloseTo(5.993657601, 6)
        expect(velocities[0].vy).toBeCloseTo(21.308918735, 6)
        expect(velocities[1].vx).toBeCloseTo(65.835215733, 6)
        expect(velocities[1].vy).toBeCloseTo(23.574437353, 6)
        expect(velocities[2].vx).toBeCloseTo(28.832140431, 6)
        expect(velocities[2].vy).toBeCloseTo(-52.583736588, 6)
        expect(velocities[3].vx).toBeCloseTo(-10.256708153, 6)
        expect(velocities[3].vy).toBeCloseTo(11.635612334, 6)
    })

    test('[H08] several nodes of one layer interleave their draws per particle', () => {
        const all = burst({
            kinetics: {
                position: { x: RANGE, y: RANGE },
                velocity: { angle: { min: 0, max: 6 }, magnitude: { min: 10, max: 100 } },
            },
            rotation: { value: { min: 0, max: 6 } },
            scale: { value: { min: 1, max: 3 } },
            alpha: { value: { min: 0.2, max: 1 } },
        }).particles

        // The first x is no longer the first draw: the particle's other nodes
        // consume in between, and the order of the whole layer fixes every value.
        expect(all[0].x).toBeCloseTo(21.794443551, 6)
        expect(all[0].y).toBeCloseTo(13.243559686, 6)
        expect(all[0].vx).toBeCloseTo(9.217111933, 6)
        expect(all[0].vy).toBeCloseTo(-12.03351264, 6)
        expect(all[0].rotation).toBeCloseTo(3.768538366, 6)
        expect(all[0].scaleX).toBeCloseTo(2.331749944, 6)
        expect(all[0].alpha).toBeCloseTo(0.895191074, 6)
        expect(all[1].x).toBeCloseTo(58.206642932, 6)
        expect(all[1].rotation).toBeCloseTo(5.541210784, 6)
        expect(all[1].alpha).toBeCloseTo(0.614284561, 6)
    })

    test('[H08] a lifetime range and an emission count range draw from the same stream', () => {
        const trace = runTrace(singleLayer({ lifetime: { min: 0.05, max: 0.3 } }, { emission: { count: 4 } }), {
            frames: 16,
        })
        // Frames each particle stays on screen (20 ms frames).
        const framesAlive = [0, 1, 2, 3].map(
            (id) => trace.frames.filter((frame) => frame.particles.some((particle) => particle.id === id)).length,
        )
        expect(framesAlive).toEqual([6, 14, 11, 14])

        const count = runTrace(singleLayer({}, { emission: { count: { min: 1, max: 20 } } }), { frames: 1 })
        expect(count.last.particles).toHaveLength(4)
    })

    test('[H08] each emitter has its own stream, keyed by its id and not by its position', () => {
        const rotations = (ids: string[]) => {
            const trace = runTrace(
                animation({
                    emitters: ids.map((id) =>
                        emitter({ id, particles: layer({ rotation: { value: { min: 0, max: 6 } } }) }),
                    ),
                }),
                { frames: 1 },
            )
            return Object.fromEntries(trace.last.particles.map((p) => [ids[p.emitter], p.rotation]))
        }

        const ab = rotations(['a', 'b'])
        expect(ab.a).toBeCloseTo(3.418051, 5)
        expect(ab.b).toBeCloseTo(1.030992, 5)
        expect(rotations(['b', 'a'])).toEqual({ a: ab.a, b: ab.b })
    })

    test('[H08] a particle-scope local is drawn at birth before the fields: particle i takes the draws an x and y Range see, 2i and 2i+1', () => {
        // formerly: the local was compiled at birth, at another point of the consumption, and the sequence was different
        // (the first rotation was 0.1348 instead of the first draw, 0.2161). Now the local draws first.
        // 2i and 2i+1 are indices of the draws the nodes see (the x and y of the reference run); the RNG's own
        // are 3i+1 and 3i+2, because each birth first draws the particle's `seed`.
        const identity = {
            sourceParameterId: 'p',
            transferFunction: {
                points: [
                    { x: 0, y: 0 },
                    { x: 100, y: 1 },
                ],
                segmentBends: [0],
            },
        }
        const eight = runTrace(
            singleLayer({ kinetics: { position: { x: RANGE, y: RANGE } } }, { emission: { count: 4 } }),
            {
                frames: 1,
            },
        ).last.particles.flatMap((particle) => [particle.x / 100, particle.y / 100])
        expect(eight).toHaveLength(8)

        const withLocal = runTrace(
            singleLayer(
                {
                    kinetics: { position: { x: RANGE, y: 0 } },
                    rotation: { value: identity },
                    localParameters: [
                        {
                            id: 'p',
                            type: 'continuous',
                            label: 'p',
                            domain: { min: 0, max: 100 },
                            value: RANGE,
                        },
                    ],
                },
                { emission: { count: 4 } },
            ),
            { frames: 1 },
        ).last.particles
        withLocal.forEach((particle, i) => {
            expect(particle.rotation).toBeCloseTo(eight[2 * i], 9)
            expect(particle.x / 100).toBeCloseTo(eight[2 * i + 1], 9)
        })
    })
})
