import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { FakeRenderer } from '../testing'
import type { ParameterInitOptions, ParticleAnimationOptions, PointForceConfig, SpawnVector } from '../types'
import { ParticleItem } from './ParticleItem'
import { PerseonAnimation } from './PerseonAnimation'

/**
 * How much the size of the time steps changes where a particle is. What these tests SUPPOSE is the following
 * declaration:
 *
 *  - Under constant acceleration, gravity and wind (alone or together) a particle ends where the closed form
 *    `x0 + v0·t + a·t²/2` says, whatever the steps are, even or irregular: the only error is float rounding.
 *  - Damping is the same law as before (drag proportional to the square of the speed) and follows its closed
 *    solution closely at the usual rates; what is left is a small, documented error that shrinks with the step.
 *  - Between two update rates, the same particles (same seed, same birth) end within a few tenths of a pixel of
 *    each other in the common mixes of forces. The bounds below are maxima over every particle.
 *  - What is not made independent of the step stays measurable and is documented here: a point force, and a
 *    velocity that is linked or modulated with nothing under it.
 *  - The same velocity written as a plain value, as a linked constant and as a neutral modifier stack moves a
 *    particle in exactly the same way.
 *
 * Every run is one burst at the first step, so the number of particles and their birth instant do not depend
 * on the rate, and every particle has lived exactly the same total time when the run ends. Particles never die.
 */

const SEED = 4242
const WORLD = { name: 'world' }
const TAU = 2 * Math.PI
const DEG = Math.PI / 180

// ── Scenes ──────────────────────────────────────────────────────────────────

interface Scene {
    count?: number
    velocity?: SpawnVector
    acceleration?: SpawnVector
    maxVelocity?: number
    /** Animation-wide gravity; the layer takes a factor of 1 when it is given. */
    gravity?: number
    wind?: { angle: number; magnitude: number }
    damping?: number
    /** Factor of the layer's damping (1 when absent). */
    dampingFactor?: number
    pointForce?: PointForceConfig
    lifetime?: number
}

interface Start {
    x: number
    y: number
    vx: number
    vy: number
    ax: number
    ay: number
}

interface Result {
    start: Start
    x: number
    y: number
    vx: number
    vy: number
}

const SPREAD_POSITION = { x: { min: 100, max: 900 }, y: { min: 0, max: 500 } }

const configOf = (scene: Scene, onInit: (options: ParameterInitOptions) => void): ParticleAnimationOptions => {
    const forces = {
        ...(scene.gravity === undefined ? {} : { gravity: scene.gravity }),
        ...(scene.wind === undefined ? {} : { wind: scene.wind }),
        ...(scene.damping === undefined ? {} : { damping: scene.damping }),
    }
    const factors = {
        ...(scene.gravity === undefined ? {} : { gravityFactor: 1 }),
        ...(scene.wind === undefined ? {} : { windFactor: 1 }),
        ...(scene.damping === undefined ? {} : { dampingFactor: scene.dampingFactor ?? 1 }),
        ...(scene.pointForce === undefined ? {} : { pointForceFactors: { [scene.pointForce.id]: 1 } }),
    }
    return animation({
        performance: { maxUpdateRate: 1000 },
        randomness: { seed: SEED },
        ...(Object.keys(forces).length === 0 ? {} : { externalForces: forces }),
        ...(scene.pointForce === undefined ? {} : { pointForces: [scene.pointForce] }),
        emitters: [
            emitter({
                id: 'a',
                emission: { count: scene.count ?? 40 },
                capacity: { maxAlive: 1000 },
                particles: layer({
                    id: 'main',
                    lifetime: scene.lifetime ?? 100,
                    kinetics: {
                        position: SPREAD_POSITION,
                        ...(scene.velocity === undefined ? {} : { velocity: scene.velocity }),
                        ...(scene.acceleration === undefined ? {} : { acceleration: scene.acceleration }),
                        ...(scene.maxVelocity === undefined ? {} : { maxVelocity: scene.maxVelocity }),
                    },
                    ...(Object.keys(factors).length === 0 ? {} : { externalForces: factors }),
                    onInit,
                }),
            }),
        ],
    })
}

/** Plays `scene` through `stepsMs` (one `update` each) and returns where every particle started and ended. */
const run = (scene: Scene, stepsMs: readonly number[]): Result[] => {
    const starts = new Map<number, Start>()
    const renderer = new FakeRenderer()
    const anim = new PerseonAnimation(
        configOf(scene, ({ particle }) => {
            starts.set(particle.seed, {
                x: particle.x,
                y: particle.y,
                vx: particle.velocityX,
                vy: particle.velocityY,
                ax: particle.accelerationX,
                ay: particle.accelerationY,
            })
        }),
        renderer,
    )
    const playback = anim.play({ parent: WORLD })
    for (const step of stepsMs) playback.update(step)
    const results: Result[] = []
    for (const particle of playback.instance.emitters[0].particles) {
        const start = starts.get(particle.seed)
        if (start === undefined) throw new Error('a particle without a recorded start')
        results.push({ start, x: particle.x, y: particle.y, vx: particle.velocityX, vy: particle.velocityY })
    }
    anim.destroy()
    return results
}

// ── Steps ───────────────────────────────────────────────────────────────────

/** `seconds` in the whole number of equal steps nearest to `hz` a second, so the total is exact. */
const even = (seconds: number, hz: number): number[] => {
    const count = Math.round(seconds * hz)
    return Array.from({ length: count }, () => (1000 * seconds) / count)
}

/** Steps alternating 1/60 s and 1/30 s. `seconds` must be a multiple of 1/20 s. */
const alternating = (seconds: number): number[] =>
    Array.from({ length: Math.round(seconds * 40) }, (_, i) => (i % 2 === 0 ? 1000 / 60 : 1000 / 30))

/** Steps of 4 to 40 ms from a seeded generator, scaled so that they add up to `seconds` exactly. */
const pseudoRandom = (seconds: number, seed: number): number[] => {
    let state = seed >>> 0
    const next = () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const raw: number[] = []
    let total = 0
    while (total < seconds * 1000) {
        const step = 4 + next() * 36
        raw.push(step)
        total += step
    }
    return raw.map((step) => (step * seconds * 1000) / total)
}

const RATES = [30, 48, 60, 144] as const

// ── Measures ────────────────────────────────────────────────────────────────

/** The largest distance, over all the particles, between where the two runs left them. */
const spread = (a: readonly Result[], b: readonly Result[]): number => {
    expect(a.length).toBeGreaterThan(0)
    expect(b.length).toBe(a.length)
    let worst = 0
    for (let i = 0; i < a.length; i++) {
        expect(b[i].start).toEqual(a[i].start)
        worst = Math.max(worst, Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y))
    }
    return worst
}

/** The largest distance between each particle and where `expected` says it must be. */
const distanceTo = (results: readonly Result[], expected: (start: Start) => { x: number; y: number }): number => {
    expect(results.length).toBeGreaterThan(0)
    let worst = 0
    for (const { start, x, y } of results) {
        const at = expected(start)
        worst = Math.max(worst, Math.hypot(x - at.x, y - at.y))
    }
    return worst
}

/** The speed that drag `c` leaves after `t`, and the path it covers, from a speed `s0`: `dv/dt = -c·|v|·v`. */
const dragPath = (c: number, s0: number, t: number): number => Math.log(1 + c * s0 * t) / c

/** The scaling the engine applies to the user's `damping`: the drag constant is `damping · scale · factor`. */
const DAMPING_SCALE = 0.02

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

// ── 1. The closed form ──────────────────────────────────────────────────────

describe('constant acceleration, gravity and wind follow the closed form at any step size', () => {
    const T = 2
    const EXACT = 1e-6
    const RADIAL = { angle: { min: 0, max: TAU }, magnitude: { min: 200, max: 600 } }
    const WIND = { angle: 0.4, magnitude: 300 }

    /** Each scene with the constant acceleration its particles end up under, given where they started. */
    const cases: [string, Scene, (start: Start) => { ax: number; ay: number }][] = [
        [
            'an initial velocity with a constant acceleration',
            { velocity: RADIAL, acceleration: { angle: 1.1, magnitude: 350 } },
            ({ ax, ay }) => ({ ax, ay }),
        ],
        ['an initial velocity under gravity alone', { velocity: RADIAL, gravity: 500 }, () => ({ ax: 0, ay: 500 })],
        [
            'an initial velocity under wind alone',
            { velocity: RADIAL, wind: WIND },
            () => ({ ax: Math.cos(WIND.angle) * WIND.magnitude, ay: Math.sin(WIND.angle) * WIND.magnitude }),
        ],
        [
            'acceleration, gravity and wind together',
            { velocity: RADIAL, acceleration: { angle: 1.1, magnitude: 350 }, gravity: 500, wind: WIND },
            ({ ax, ay }) => ({
                ax: ax + Math.cos(WIND.angle) * WIND.magnitude,
                ay: ay + 500 + Math.sin(WIND.angle) * WIND.magnitude,
            }),
        ],
    ]

    const closed = (acceleration: (start: Start) => { ax: number; ay: number }) => (start: Start) => {
        const { ax, ay } = acceleration(start)
        return {
            x: start.x + start.vx * T + 0.5 * ax * T * T,
            y: start.y + start.vy * T + 0.5 * ay * T * T,
        }
    }

    for (const [name, scene, acceleration] of cases) {
        describe(name, () => {
            test.each(RATES)('at %i steps a second', (hz) => {
                expect(distanceTo(run(scene, even(T, hz)), closed(acceleration))).toBeLessThan(EXACT)
            })
            test('with steps alternating 1/60 s and 1/30 s', () => {
                expect(distanceTo(run(scene, alternating(T)), closed(acceleration))).toBeLessThan(EXACT)
            })
            test.each([1, 2, 3])('with pseudo-random steps (series %i)', (series) => {
                expect(distanceTo(run(scene, pseudoRandom(T, series)), closed(acceleration))).toBeLessThan(EXACT)
            })
        })
    }

    test('the closed form is not trivially satisfied: the particles do travel', () => {
        const results = run(cases[3][1], even(T, 60))
        const travelled = Math.max(...results.map(({ start, x, y }) => Math.hypot(x - start.x, y - start.y)))
        expect(travelled).toBeGreaterThan(1000)
    })
})

// ── 2. Damping alone against its closed solution ────────────────────────────

describe('damping alone follows its closed solution', () => {
    const T = 1
    const DAMPING = 0.5
    const scene: Scene = {
        velocity: { angle: { min: 0, max: TAU }, magnitude: { min: 800, max: 1500 } },
        damping: DAMPING,
    }
    const expected = (start: Start) => {
        const s0 = Math.hypot(start.vx, start.vy)
        const path = dragPath(DAMPING * DAMPING_SCALE, s0, T)
        return { x: start.x + (start.vx / s0) * path, y: start.y + (start.vy / s0) * path }
    }

    // Measured: 30 steps a second 1.84 px at most, 60 steps a second 0.46 px, 144 steps a second 0.08 px.
    test('30 steps a second land within 2.5 px', () => {
        expect(distanceTo(run(scene, even(T, 30)), expected)).toBeLessThan(2.5)
    })
    test('60 steps a second land within 0.8 px', () => {
        expect(distanceTo(run(scene, even(T, 60)), expected)).toBeLessThan(0.8)
    })
    test('the error is not zero (the test bites) and shrinks as the steps shorten', () => {
        const at30 = distanceTo(run(scene, even(T, 30)), expected)
        const at60 = distanceTo(run(scene, even(T, 60)), expected)
        const at144 = distanceTo(run(scene, even(T, 144)), expected)
        expect(at30).toBeGreaterThan(0.05)
        expect(at60).toBeLessThan(at30)
        expect(at144).toBeLessThan(at60)
    })
})

// ── 3. The same particles at different rates ────────────────────────────────

describe('the same particles end close to each other at different update rates', () => {
    const RADIAL = { angle: { min: 0, max: TAU }, magnitude: { min: 350, max: 700 } }

    /**
     * Measured with the integration as it is (30 against 60 steps a second unless said): gravity with damping
     * 0.38 px (48 against 60: 0.07, 144 against 60: 0.10); wind with damping 0.12 px (0.31 px if the initial
     * speed is 350 to 700 instead of 150 to 350: what is left is the drag, which grows with the speed); gravity
     * under a maximum velocity 0.07 px; the radial burst 0.25 px; the confetti-like burst 1.14 px; the linked
     * velocity under gravity 0.08 px. Every mix keeps a nonzero difference.
     */
    interface Mix {
        name: string
        scene: Scene
        seconds: number
        /** Maximum distances: [rate, rate, bound], over every particle. */
        bounds: [number, number, number][]
        /** The least the 30 against 60 difference must have, so that the mix still exercises the integration. */
        bites: number
    }

    const mixes: Mix[] = [
        {
            name: 'gravity, a radial velocity and damping, 2 s',
            scene: { velocity: RADIAL, gravity: 500, damping: 0.35 },
            seconds: 2,
            bounds: [
                [30, 60, 0.5],
                [48, 60, 0.15],
                [144, 60, 0.2],
            ],
            bites: 0.01,
        },
        {
            name: 'wind and damping, 2 s',
            scene: {
                velocity: { angle: RADIAL.angle, magnitude: { min: 150, max: 350 } },
                wind: { angle: 0, magnitude: 300 },
                damping: 0.35,
            },
            seconds: 2,
            bounds: [[30, 60, 0.2]],
            bites: 0.005,
        },
        {
            name: 'wind and damping from a faster start, 2 s',
            scene: { velocity: RADIAL, wind: { angle: 0, magnitude: 300 }, damping: 0.35 },
            seconds: 2,
            bounds: [[30, 60, 0.5]],
            bites: 0.05,
        },
        {
            name: 'gravity under a maximum velocity, 2 s',
            scene: {
                velocity: { angle: RADIAL.angle, magnitude: { min: 100, max: 300 } },
                gravity: 500,
                maxVelocity: 400,
            },
            seconds: 2,
            bounds: [[30, 60, 0.15]],
            bites: 0.005,
        },
        {
            name: 'a radial burst with damping, 1 s',
            scene: {
                velocity: RADIAL,
                acceleration: { angle: Math.PI / 2, magnitude: 260 },
                damping: 0.35,
            },
            seconds: 1,
            bounds: [[30, 60, 0.4]],
            bites: 0.01,
        },
        {
            name: 'a confetti-like burst, 1.9 s',
            scene: {
                velocity: { angle: { min: 235 * DEG, max: 305 * DEG }, magnitude: { min: 1200, max: 2100 } },
                acceleration: { angle: Math.PI / 2, magnitude: 400 },
                damping: 0.2,
            },
            seconds: 1.9,
            bounds: [[30, 60, 1.8]],
            bites: 0.05,
        },
        {
            name: 'a linked velocity that slows down with its life, under gravity, 2 s',
            scene: {
                velocity: {
                    angle: { min: 0, max: TAU },
                    magnitude: {
                        sourceParameterId: 'lifeProgress',
                        transferFunction: {
                            points: [
                                { x: 0, y: 600 },
                                { x: 1, y: 0 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
                gravity: 500,
                lifetime: 3,
            },
            seconds: 2,
            bounds: [[30, 60, 0.2]],
            bites: 0.001,
        },
    ]

    for (const mix of mixes) {
        describe(mix.name, () => {
            const at = (hz: number) => run(mix.scene, even(mix.seconds, hz))
            for (const [a, b, bound] of mix.bounds) {
                test(`${a} steps a second against ${b} stay within ${bound} px`, () => {
                    expect(spread(at(a), at(b))).toBeLessThan(bound)
                })
            }
            test('30 against 60 still differ by something (the mix exercises the step)', () => {
                expect(spread(at(30), at(60))).toBeGreaterThan(mix.bites)
            })
        })
    }

    describe('a particle born faster than its maximum velocity, under gravity, 2 s', () => {
        const MAX = 400
        const scene: Scene = {
            velocity: { angle: RADIAL.angle, magnitude: { min: 600, max: 900 } },
            gravity: 500,
            maxVelocity: MAX,
        }

        // Measured: 0.06 px. The cap acts from the first step on, before the forces are added; clamping only after
        // them left 13 px.
        test('30 steps a second against 60 stay within 0.15 px', () => {
            expect(spread(run(scene, even(2, 30)), run(scene, even(2, 60)))).toBeLessThan(0.15)
        })

        test.each([30, 60])('at %i steps a second it is never faster than the maximum, from its first step', (hz) => {
            // Where each particle was at the end of the last step, from where it was born.
            const previous = new Map<number, { x: number; y: number }>()
            const anim = new PerseonAnimation(
                configOf(scene, ({ particle }) => previous.set(particle.seed, { x: particle.x, y: particle.y })),
                new FakeRenderer(),
            )
            const playback = anim.play({ parent: WORLD })
            const particles = () => playback.instance.emitters[0].particles
            let fastest = 0
            let farthest = 0
            let steps = 0
            for (const step of even(2, hz)) {
                playback.update(step)
                for (const particle of particles()) {
                    fastest = Math.max(fastest, Math.abs(particle.velocityX), Math.abs(particle.velocityY))
                    // What a step moves each axis: never more than the maximum for that time.
                    const before = previous.get(particle.seed)
                    if (before === undefined) throw new Error('a particle without a recorded birth')
                    const moved = Math.max(Math.abs(particle.x - before.x), Math.abs(particle.y - before.y))
                    farthest = Math.max(farthest, moved / (step / 1000))
                    previous.set(particle.seed, { x: particle.x, y: particle.y })
                    steps++
                }
            }
            expect(steps).toBeGreaterThan(particles().length)
            expect(fastest).toBeLessThanOrEqual(MAX)
            expect(farthest).toBeLessThanOrEqual(MAX + 1e-6)
            anim.destroy()
        })
    })

    describe('a point force pushing a particle at its maximum velocity, against other forces', () => {
        const MAX = 300
        const far = (id: string, position: { x: number; y: number }, strength: number): PointForceConfig => ({
            id,
            name: id,
            position,
            mode: 'attract',
            strength,
            radius: 1e6,
            falloff: 'none',
            enabled: true,
        })
        const still = { angle: 0, magnitude: 0 }
        const scenes: [string, Scene, (result: Result) => number][] = [
            [
                'against damping',
                {
                    count: 4,
                    velocity: still,
                    maxVelocity: MAX,
                    damping: 0.5,
                    pointForce: far('pull', { x: 1e5, y: 0 }, 2000),
                },
                ({ vx }) => vx,
            ],
            [
                'against gravity',
                {
                    count: 4,
                    velocity: still,
                    maxVelocity: MAX,
                    gravity: -1000,
                    pointForce: far('lift', { x: 0, y: 1e5 }, 1200),
                },
                ({ vy }) => vy,
            ],
        ]

        for (const [name, scene, along] of scenes) {
            describe(name, () => {
                // The clamp writes the cap itself, so the speed along the push is the maximum to the last bit;
                // the tolerance only absorbs rounding. Clamping the velocity itself before the forces against it
                // left it under the
                // maximum by an amount that depended on the step (272.7, 285.7 and 293.9 at 30, 60 and 144 steps
                // a second against damping).
                test.each([30, 60, 144])('at %i steps a second it ends at its maximum velocity', (hz) => {
                    const results = run(scene, even(2, hz))
                    expect(results.length).toBe(4)
                    for (const result of results) expect(along(result)).toBeCloseTo(MAX, 9)
                })
            })
        }

        // Measured: 2.30 px against damping, from the steps before the particle reaches its maximum (a point
        // force acts as a whole impulse, first order in the step). The steps at the maximum add 0.004 px, along
        // the axis that is not at its cap; clamping before the forces against it added 6.5 px.
        test('against damping, 30 steps a second against 60 stay within 2.5 px, and the capped steps add under 0.01 px', () => {
            const [, scene] = scenes[0]
            const after2 = spread(run(scene, even(2, 30)), run(scene, even(2, 60)))
            const after1 = spread(run(scene, even(1, 30)), run(scene, even(1, 60)))
            expect(after2).toBeLessThan(2.5)
            expect(Math.abs(after2 - after1)).toBeLessThan(0.01)
        })

        // Measured: 13.75 px against gravity, 10 px of them already after 1 s, before the cap is reached: the
        // point force (1200) acts whole at the start of each step while gravity (-1000) is spread over it, so the
        // error follows the point force and not the net 200. The rest is that error reaching the cap later.
        test('against gravity, 30 steps a second against 60 stay within 15 px', () => {
            const [, scene] = scenes[1]
            expect(spread(run(scene, even(2, 30)), run(scene, even(2, 60)))).toBeLessThan(15)
        })
    })

    test('gravity alone is exact: no difference at all between 30 and 60 beyond rounding', () => {
        const scene: Scene = { velocity: RADIAL, gravity: 500 }
        expect(spread(run(scene, even(2, 30)), run(scene, even(2, 60)))).toBeLessThan(1e-6)
    })
})

// ── 4. What is not made independent of the step ─────────────────────────────

describe('what the step still changes', () => {
    const RADIAL = { angle: { min: 0, max: TAU }, magnitude: { min: 350, max: 700 } }

    describe('a point force acting alone', () => {
        const pointForce: PointForceConfig = {
            id: 'pull',
            name: 'Pull',
            position: { x: 500, y: 250 },
            mode: 'attract',
            strength: 900,
            radius: 2000,
            falloff: 'none',
            enabled: true,
        }
        const scene: Scene = { velocity: RADIAL, pointForce }

        test('is deterministic: the same steps give the same positions to the last digit', () => {
            expect(run(scene, even(0.5, 30))).toEqual(run(scene, even(0.5, 30)))
        })
        // The force is first order in the step: a smaller step lands somewhere else. Measured: 30 against 60
        // steps a second, about 8 px at most over half a second.
        test('moves the particles by an amount that does depend on the step', () => {
            const difference = spread(run(scene, even(0.5, 30)), run(scene, even(0.5, 60)))
            expect(difference).toBeGreaterThan(0.5)
        })
        // Taken from the integration before the rule above: with nothing but the impulse the velocity does not
        // change within the step, `½·(u + v)·dt` is exactly `v·dt`, and the positions are the same to the last bit.
        test('lands, to the last bit, where the integration before the half impulses did', () => {
            const ends = run({ ...scene, count: 4 }, even(0.5, 30)).map(({ x, y }) => [x, y])
            expect(ends).toEqual([
                [128.75239649422545, 84.48810718824163],
                [664.1934557576168, 464.7350087374943],
                [1060.6044989209872, 198.88823204925458],
                [462.5952686922597, 356.4437451991911],
            ])
        })
    })

    describe('a constant velocity with no force at all', () => {
        test('lands, to the last bit, where the integration before the half impulses did', () => {
            const ends = run({ velocity: RADIAL, count: 4 }, even(0.5, 30)).map(({ x, y }) => [x, y])
            expect(ends).toEqual([
                [10.07781955605158, 78.4601354474554],
                [775.4915104853183, 471.22730693329476],
                [1179.587878662455, 183.4242886515743],
                [374.788423229283, 318.0615180947086],
            ])
        })
    })

    describe('a linked or modulated velocity with no force and no acceleration under it', () => {
        const slowing = {
            sourceParameterId: 'lifeProgress',
            transferFunction: {
                points: [
                    { x: 0, y: 600 },
                    { x: 1, y: 0 },
                ],
                segmentBends: [0],
            },
        }
        const modulated = {
            base: 600,
            modifiers: [
                {
                    source: { type: 'paramRef' as const, sourceParameterId: 'lifeProgress' },
                    blend: 'multiply' as const,
                    strength: 1,
                },
            ],
        }
        const linkedScene: Scene = { velocity: { angle: { min: 0, max: TAU }, magnitude: slowing }, lifetime: 3 }
        const modulatedScene: Scene = { velocity: { angle: { min: 0, max: TAU }, magnitude: modulated }, lifetime: 3 }

        test('a linked velocity is deterministic, and its position still depends on the step', () => {
            expect(run(linkedScene, even(2, 30))).toEqual(run(linkedScene, even(2, 30)))
            // Measured: 3.3 px between 30 and 60 steps a second (a whole step of the 600 px/s ramp over 2 s).
            expect(spread(run(linkedScene, even(2, 30)), run(linkedScene, even(2, 60)))).toBeGreaterThan(0.5)
        })
        test('a modulated velocity is deterministic, and its position still depends on the step', () => {
            expect(run(modulatedScene, even(2, 30))).toEqual(run(modulatedScene, even(2, 30)))
            // Measured: 3.3 px between 30 and 60 steps a second.
            expect(spread(run(modulatedScene, even(2, 30)), run(modulatedScene, even(2, 60)))).toBeGreaterThan(0.5)
        })
    })
})

// ── 5. Equivalent ways to write a velocity ──────────────────────────────────

describe('three ways to write the same constant velocity move a particle identically', () => {
    const ANGLE = 0.7
    const MAGNITUDE = 500
    const flat = { angle: ANGLE, magnitude: MAGNITUDE }
    const linkedConstant = {
        angle: ANGLE,
        magnitude: {
            sourceParameterId: 'lifeProgress',
            transferFunction: {
                points: [
                    { x: 0, y: MAGNITUDE },
                    { x: 1, y: MAGNITUDE },
                ],
                segmentBends: [0],
            },
        },
    }
    const neutral = {
        angle: ANGLE,
        magnitude: {
            base: MAGNITUDE,
            modifiers: [
                {
                    source: { type: 'paramRef' as const, sourceParameterId: 'lifeProgress' },
                    blend: 'add' as const,
                    strength: 0,
                },
            ],
        },
    }
    const base: Scene = { gravity: 500, count: 3, lifetime: 10 }
    const positions = (velocity: SpawnVector, hz: number) =>
        run({ ...base, velocity }, even(2, hz)).map(({ x, y }) => [x, y])

    test.each([30, 60, 144])('at %i steps a second', (hz) => {
        const reference = positions(flat, hz)
        expect(reference.length).toBe(3)
        expect(positions(linkedConstant, hz)).toEqual(reference)
        expect(positions(neutral, hz)).toEqual(reference)
    })
})

// ── 6. Memory ───────────────────────────────────────────────────────────────

/** Own enumerable fields of a particle, counted before the integration was reworked. */
const FIELDS_PER_PARTICLE = 49

describe('a particle holds no more memory for gravity and damping', () => {
    const scene: Scene = {
        velocity: { angle: { min: 0, max: TAU }, magnitude: { min: 200, max: 600 } },
        acceleration: { angle: 1, magnitude: 100 },
        gravity: 500,
        damping: 0.35,
    }

    const firstParticle = (): { particle: ParticleItem; free: () => void } => {
        const anim = new PerseonAnimation(
            configOf(scene, () => undefined),
            new FakeRenderer(),
        )
        const playback = anim.play({ parent: WORLD })
        playback.update(16)
        return { particle: playback.instance.emitters[0].particles[0], free: () => anim.destroy() }
    }

    // The per-particle memory the compiled parameters use, a Float64Array of the layer's slots, stays empty for
    // a layer whose velocity, acceleration, gravity and damping are plain values.
    test('the extra memory of the layer stays empty', () => {
        const { particle, free } = firstParticle()
        expect((particle as unknown as { mem: Float64Array }).mem.length).toBe(0)
        free()
    })

    // The count was taken when the integration changed: a new field on every particle would show here.
    test('the particle keeps the same number of own fields', () => {
        const { particle, free } = firstParticle()
        expect(Object.keys(particle).length).toBe(FIELDS_PER_PARTICLE)
        free()
    })
})
