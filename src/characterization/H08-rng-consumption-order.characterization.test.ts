// H08-rng-consumption-order.characterization.test.ts — H08 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, runTrace, type Status, type TraceFrame } from './harness'
import { animation, emitter, layer, singleLayer } from './fixtures'
import type { EmitterOptions, ParticleAnimationOptions, ParticleLayerOptions } from '../core/types'

// formerly: particle locals are drawn at birth, before the fields (one stream per emitter, read in birth order)
export const status: Status = 'changed' // the emitter draws its own values, and every particle draws from a seed of its own

/**
 * Seed 1, an emitter with no id: the number the first node of particle n
 * samples (a Range, a gradient, a weighted list) reads, n = 0 … 3. Each
 * particle draws from a generator of its own, seeded from its birth number
 * alone, so these are four separate generators and not one stream read in
 * order; the first draw of each goes to the particle itself, so a node sees
 * the second one.
 *
 * formerly: [0.2161010131239891, 0.8943370720371604, 0.6658749722409993, 0.868988842703402],
 * the first four draws of the emitter's single stream, which every birth read in turn.
 */
const PARTICLE_DRAWS = [0.16689943592064083, 0.5862669153138995, 0.28324804338626564, 0.9063863188493997]

const RANGE = { min: 0, max: 100 }

/** The first frame, with four particles born on it. */
const burst = (particles: Partial<ParticleLayerOptions>, seed = 1): TraceFrame =>
    runTrace(singleLayer(particles, { emission: { count: 4 } }), { seed, frames: 1 }).last

/** The first frame of one playback of `config`, everything born on it. */
const firstFrame = (config: ParticleAnimationOptions, options: { seed?: number; playSeed?: number } = {}) =>
    runTrace(config, {
        seed: options.seed ?? 1,
        frames: 1,
        play: options.playSeed === undefined ? undefined : { seed: options.playSeed },
    }).last.particles

/** Births on each frame, from how many particles are on screen (a life long enough that none dies). */
const birthsPerFrame = (frames: TraceFrame[]) =>
    frames.slice(1).map((frame, k) => frame.particles.length - frames[k].particles.length)

/** A cycle of bursts: four repetitions of a burst of a random count, a tenth of a second apart. */
const cycles = (particles: Partial<ParticleLayerOptions>) => {
    const trace = runTrace(
        singleLayer(particles, { emission: { count: { min: 1, max: 6 } }, playback: { repeat: 4, interval: 0.1 } }),
        { frames: 30 },
    )
    return birthsPerFrame(trace.frames).filter((births) => births > 0)
}

/**
 * The birth value of each particle (its x and its rotation, which nothing
 * changes after the birth), by birth number, when the frames are `deltas`.
 */
const birthValues = (deltas: number[]) => {
    const stage = createStage(
        singleLayer(
            { kinetics: { position: { x: RANGE, y: 0 } }, rotation: { value: { min: 0, max: 6 } } },
            { emission: { rate: 50 } },
        ),
    )
    stage.play()
    const values = new Map<number, [number, number]>()
    for (const deltaMS of deltas) {
        for (const particle of stage.pump(deltaMS).particles) {
            if (!values.has(particle.id)) values.set(particle.id, [particle.x, particle.rotation])
        }
    }
    return Array.from({ length: 20 }, (_, id) => values.get(id))
}

/** `frames` frames of `deltaMS` each. */
const steady = (deltaMS: number, frames: number) => Array.from({ length: frames }, () => deltaMS)

describe('[H08] order in which the RNG is consumed', () => {
    beforeEach(() => expect.hasAssertions())

    // formerly: '[H08] a Range reads the animation-seeded stream in birth order', no longer true: there is no
    // stream shared by the births any more, and the four values below come from four generators.
    test('[H08] a Range takes, for each particle, the second draw of the generator seeded for that particle', () => {
        const xs = burst({ kinetics: { position: { x: RANGE, y: 0 } } }).particles.map((particle) => particle.x)
        PARTICLE_DRAWS.forEach((draw, i) => expect(xs[i]).toBeCloseTo(draw * 100, 9))
    })

    test('[H08] another seed gives another stream', () => {
        const xs = burst({ kinetics: { position: { x: RANGE, y: 0 } } }, 2).particles.map((particle) => particle.x)
        // formerly: 58.462465252, 96.501790686 and 14.943351992, from the single stream of the emitter.
        expect(xs[0]).toBeCloseTo(69.879117585, 6)
        expect(xs[1]).toBeCloseTo(14.989892463, 6)
        expect(xs[2]).toBeCloseTo(3.319315496, 6)
    })

    test('[H08] rotation, scale and alpha ranges each map the same four draws', () => {
        const rotations = burst({ rotation: { value: { min: 0, max: 6 } } }).particles.map((p) => p.rotation)
        const scales = burst({ scale: { value: { min: 1, max: 3 } } }).particles.map((p) => p.scaleX)
        const alphas = burst({ alpha: { value: { min: 0.2, max: 1 } } }).particles.map((p) => p.alpha)

        PARTICLE_DRAWS.forEach((draw, i) => {
            expect(rotations[i]).toBeCloseTo(draw * 6, 9)
            expect(scales[i]).toBeCloseTo(1 + draw * 2, 9)
            expect(alphas[i]).toBeCloseTo(0.2 + draw * 0.8, 9)
        })
    })

    test('[H08] the y of a position uses the same draws as the x of another run', () => {
        const ys = burst({ kinetics: { position: { x: 0, y: RANGE } } }).particles.map((particle) => particle.y)
        PARTICLE_DRAWS.forEach((draw, i) => expect(ys[i]).toBeCloseTo(draw * 100, 9))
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
        // formerly: [3618615, 15000804, 11184810, 14606046].
        expect(gradient.particles.map((particle) => particle.tint)).toEqual([2829099, 9803157, 4737096, 15198183])

        const colors = burst({
            color: {
                value: {
                    selectionMode: 'random',
                    values: [{ value: 0xff0000 }, { value: 0x00ff00 }, { value: 0x0000ff }],
                },
            },
        })
        // formerly: [0xff0000, 0x0000ff, 0x00ff00, 0x0000ff].
        expect(colors.particles.map((particle) => particle.tint)).toEqual([0xff0000, 0x00ff00, 0xff0000, 0x0000ff])

        const textures = burst({
            texture: { selectionMode: 'random', values: [{ value: 'a' }, { value: 'b' }, { value: 'c' }] },
        })
        // formerly: ['a', 'c', 'b', 'c'].
        expect(textures.particles.map((particle) => particle.texture)).toEqual(['a', 'b', 'a', 'c'])
    })

    test('[H08] a velocity (angle and magnitude) takes its draws in a fixed order per particle', () => {
        const velocities = burst({
            kinetics: { velocity: { angle: { min: 0, max: 6 }, magnitude: { min: 10, max: 100 } } },
        }).particles

        // formerly: (5.993657601, 21.308918735), (65.835215733, 23.574437353), (28.832140431, -52.583736588)
        // and (-10.256708153, 11.635612334), from the single stream of the emitter.
        expect(velocities[0].vx).toBeCloseTo(37.97872278, 6)
        expect(velocities[0].vy).toBeCloseTo(59.330447667, 6)
        expect(velocities[1].vx).toBeCloseTo(-38.903861943, 6)
        expect(velocities[1].vy).toBeCloseTo(-15.358940809, 6)
        expect(velocities[2].vx).toBeCloseTo(-10.556521236, 6)
        expect(velocities[2].vy).toBeCloseTo(81.576046193, 6)
        expect(velocities[3].vx).toBeCloseTo(40.078646098, 6)
        expect(velocities[3].vy).toBeCloseTo(-45.153308619, 6)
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

        // The first x is still the first draw a node sees, but the y, the velocity and the rest
        // of the particle's nodes take the draws after it, and the order of the whole layer
        // fixes every value. The x and the y have moved by one frame of the velocity.
        // formerly: x 21.794443551, y 13.243559686, vx 9.217111933, vy -12.03351264, rotation 3.768538366,
        // scale 2.331749944, alpha 0.895191074; then x 58.206642932, rotation 5.541210784, alpha 0.614284561.
        expect(all[0].x).toBeCloseTo(16.686698952, 6)
        expect(all[0].y).toBeCloseTo(67.839113324, 6)
        expect(all[0].vx).toBeCloseTo(-0.162232006, 6)
        expect(all[0].vy).toBeCloseTo(33.905087216, 6)
        expect(all[0].rotation).toBeCloseTo(2.831902262, 6)
        expect(all[0].scaleX).toBeCloseTo(2.304579135, 6)
        expect(all[0].alpha).toBeCloseTo(0.971965224, 6)
        expect(all[1].x).toBeCloseTo(59.872758354, 6)
        expect(all[1].rotation).toBeCloseTo(3.852050356, 6)
        expect(all[1].alpha).toBeCloseTo(0.433864945, 6)
    })

    // formerly: '[H08] a lifetime range and an emission count range draw from the same stream', no longer true:
    // the count is the emitter's own draw and each lifetime is its particle's.
    test('[H08] the emitter draws the count of a burst and each particle its lifetime, and neither moves the other', () => {
        const framesAliveOf = (emission: EmitterOptions['emission']) => {
            const trace = runTrace(singleLayer({ lifetime: { min: 0.05, max: 0.3 } }, { emission }), { frames: 16 })
            // Frames each particle stays on screen (20 ms frames).
            return [0, 1, 2, 3].map(
                (id) => trace.frames.filter((frame) => frame.particles.some((particle) => particle.id === id)).length,
            )
        }
        // formerly: [6, 14, 11, 14].
        expect(framesAliveOf({ count: 4 })).toEqual([4, 9, 6, 13])
        // A count drawn by the emitter (18 births here) leaves the lifetimes of the first four as they were.
        // formerly (this comment): 19 births.
        expect(framesAliveOf({ count: { min: 1, max: 20 } })).toEqual([4, 9, 6, 13])

        const count = (particles: Partial<ParticleLayerOptions>) =>
            runTrace(singleLayer(particles, { emission: { count: { min: 1, max: 20 } } }), { frames: 1 }).last.particles
                .length
        // The count of a burst is a whole number drawn uniformly from 1 to 20: the emitter's first draw,
        // 0.89893 (its generator is SeededRNG(1740193728)), gives 1 + floor(0.89893 * 20) = 18.
        // formerly: 19, from 1 + 0.89893 * 19 = 18.08, a count with decimals that the burst rounded up;
        // and before that 4, the count drawn from the stream the particles read too.
        expect(count({})).toBe(18)
        // Values drawn by every particle leave the count of the burst as it is.
        expect(count({ lifetime: { min: 0.05, max: 0.3 } })).toBe(18)
        expect(count({ kinetics: { position: { x: RANGE, y: RANGE } }, rotation: { value: { min: 0, max: 6 } } })).toBe(
            18,
        )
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
        // formerly: a 3.418051, b 1.030992.
        expect(ab.a).toBeCloseTo(5.786783, 5)
        expect(ab.b).toBeCloseTo(5.532876, 5)
        expect(rotations(['b', 'a'])).toEqual({ a: ab.a, b: ab.b })
    })

    test('[H08] a particle-scope local is drawn at birth before the fields: particle i takes the draws an x and y Range see, 2i and 2i+1', () => {
        // formerly: the local was compiled at birth, at another point of the consumption, and the sequence was different
        // (the first rotation was 0.1348 instead of the first draw, 0.2161). Now the local draws first.
        // 2i and 2i+1 index the reference run's x and y laid end to end: the x and the y of particle i, the
        // first and the second draw its nodes see. A particle with a local gives the first to the local and
        // the second to its x.
        // formerly (this comment): "the RNG's own are 3i+1 and 3i+2, because each birth first draws the
        // particle's seed", from when the births read one stream in turn; each particle has its own generator now.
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

    test('[H08] a birth more or less leaves the values of every other particle as they are', () => {
        const xs = (count: number) =>
            runTrace(singleLayer({ kinetics: { position: { x: RANGE, y: 0 } } }, { emission: { count } }), {
                frames: 1,
            }).last.particles.map((particle) => particle.x)
        const three = xs(3)
        const four = xs(4)
        const seven = xs(7)
        expect(three).toHaveLength(3)
        expect(seven).toHaveLength(7)
        // Particle n has the same values whatever else is born: bit for bit.
        expect(four.slice(0, 3)).toEqual(three)
        expect(seven.slice(0, 4)).toEqual(four)
        PARTICLE_DRAWS.forEach((draw, i) => expect(four[i]).toBeCloseTo(draw * 100, 9))
    })

    test('[H08] the emitter draws the count of each cycle from its own generator, whatever its particles draw', () => {
        // Counts from 1 to 6 for the five cycles (the first and its four repetitions).
        const plain = cycles({})
        // Each cycle draws a whole count from 1 to 6, 1 + floor(u * 6), with the emitter's draws
        // 0.89893, 0.46630, 0.86456, 0.51286 and 0.40291.
        // formerly: [6, 4, 6, 4, 4], from 1 + u * 5 with decimals, which the burst rounded up.
        expect(plain).toEqual([6, 3, 6, 4, 3])
        expect(
            cycles({ kinetics: { position: { x: RANGE, y: RANGE } }, rotation: { value: { min: 0, max: 6 } } }),
        ).toEqual(plain)
        expect(cycles({ lifetime: { min: 50, max: 100 }, alpha: { value: { min: 0.2, max: 1 } } })).toEqual(plain)
    })

    test('[H08] particle n gets the same birth values with frames of 20 ms, 1000/60 ms, 1000/144 ms and irregular ones', () => {
        const at20 = birthValues(steady(20, 30))
        const at60 = birthValues(steady(1000 / 60, 36))
        const at144 = birthValues(steady(1000 / 144, 87))
        const irregular = birthValues(Array.from({ length: 40 }, (_, k) => [7, 31, 3, 19, 40][k % 5]))

        expect(at20.every((values) => values !== undefined)).toBe(true)
        // Bit for bit: the values of a birth come from its number alone, never from when it falls.
        expect(at60).toEqual(at20)
        expect(at144).toEqual(at20)
        expect(irregular).toEqual(at20)
        // And they are those of the particles of a burst with the same numbers: the x takes the
        // first draw a node sees, the rotation the second.
        const fromBurst = burst({
            kinetics: { position: { x: RANGE, y: 0 } },
            rotation: { value: { min: 0, max: 6 } },
        }).particles.map((particle) => [particle.x, particle.rotation])
        expect(at20.slice(0, 4)).toEqual(fromBurst)
        PARTICLE_DRAWS.forEach((draw, i) => expect(at20[i]?.[0]).toBeCloseTo(draw * 100, 9))
    })

    test('[H08] the seed of a play stands for the animation one: play({ seed: 5 }) on seed 1 is the animation with seed 5', () => {
        const config = singleLayer({ rotation: { value: { min: 0, max: 6 } } }, { emission: { count: 4 } })
        const played = firstFrame(config, { seed: 1, playSeed: 5 }).map((particle) => particle.rotation)
        const seeded = firstFrame(config, { seed: 5 }).map((particle) => particle.rotation)

        expect(played).toEqual(seeded)
        expect(played).not.toEqual(firstFrame(config, { seed: 1 }).map((particle) => particle.rotation))
        expect(played[0]).toBeCloseTo(2.958413046, 6)
        expect(played[1]).toBeCloseTo(3.341826113, 6)
        expect(played[2]).toBeCloseTo(1.244806808, 6)
        expect(played[3]).toBeCloseTo(1.222604505, 6)
    })

    test('[H08] a new playback and a recycled one of a seeded animation draw the same values, emitter and particles', () => {
        const stage = createStage(
            singleLayer(
                { lifetime: 0.05, kinetics: { position: { x: RANGE, y: 0 } } },
                { emission: { count: { min: 1, max: 20 } } },
            ),
        )
        stage.play()
        const fresh = stage.pump().particles.map((particle) => particle.x)
        for (let i = 0; i < 20 && stage.animation.idleCount === 0; i++) stage.pump()
        expect(stage.animation.idleCount).toBe(1)
        stage.play()
        const recycled = stage.pump().particles.map((particle) => particle.x)

        expect(recycled).toEqual(fresh)
        // 1 + floor(0.89893 * 20): the whole count of the burst. formerly: 19, the count with decimals rounded up.
        expect(fresh).toHaveLength(18)
        PARTICLE_DRAWS.forEach((draw, i) => expect(fresh[i]).toBeCloseTo(draw * 100, 9))
    })
})
