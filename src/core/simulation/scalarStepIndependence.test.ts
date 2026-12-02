import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { FakeRenderer } from '../testing'
import type { ParameterInitOptions, ParticleAnimationOptions, ParticleLayerOptions } from '../types'
import { PerseonAnimation } from './PerseonAnimation'

/**
 * How much the size of the time steps changes a rotation, a scale or an alpha that integrates a velocity and an
 * acceleration of its own. What these tests SUPPOSE is the following declaration:
 *
 *  - Each value follows the rule of the position, without its forces: the step starts under the max velocity,
 *    the acceleration adds `a·dt`, the clamp acts, and the value advances by the mean of the velocities at the
 *    start and at the end of the step.
 *  - Under a constant acceleration the value ends where the closed form `x0 + v0·t + a·t²/2` says, whatever the
 *    steps are, even or irregular: the only error is float rounding. The same holds for a velocity that is
 *    linked, or modulated by a constant stack, over that acceleration.
 *  - A velocity that runs into its maximum follows the closed form up to it and `max·t` from it on: only the step
 *    in which it reaches the maximum differs from the continuous motion, by at most `|a|·dt²/8`. One born above
 *    its maximum moves at the maximum from its first step.
 *  - A constant velocity moves the value by exactly `v·dt` per step, to the last bit.
 *
 * Every run is one burst at the first step, so the number of particles and their birth instant do not depend
 * on the rate, and every particle has lived exactly the same total time when the run ends. Particles never die.
 */

const SEED = 9191
const WORLD = { name: 'world' }
const TAU = 2 * Math.PI

/** What a particle was born with, and what it holds at the end, for one scalar value. */
interface Sample {
    x0: number
    v0: number
    a: number
    x: number
    v: number
}

type Read = (particle: {
    rotation: number
    rotationVelocity: number
    rotationAcceleration: number
    scaleX: number
    scaleVelocityX: number
    scaleAccelerationX: number
    scaleY: number
    scaleVelocityY: number
    scaleAccelerationY: number
    alpha: number
    alphaVelocity: number
    alphaAcceleration: number
}) => [number, number, number]

const ROTATION: Read = (p) => [p.rotation, p.rotationVelocity, p.rotationAcceleration]
const SCALE_X: Read = (p) => [p.scaleX, p.scaleVelocityX, p.scaleAccelerationX]
const SCALE_Y: Read = (p) => [p.scaleY, p.scaleVelocityY, p.scaleAccelerationY]
const ALPHA: Read = (p) => [p.alpha, p.alphaVelocity, p.alphaAcceleration]

const configOf = (
    values: Partial<ParticleLayerOptions>,
    onInit: (options: ParameterInitOptions) => void,
): ParticleAnimationOptions =>
    animation({
        performance: { maxUpdateRate: 1000 },
        randomness: { seed: SEED },
        emitters: [
            emitter({
                id: 'a',
                emission: { count: 40 },
                capacity: { maxAlive: 1000 },
                particles: layer({ id: 'main', lifetime: 100, ...values, onInit }),
            }),
        ],
    })

/**
 * Plays `values` through `stepsMs` (one `update` each) and returns, for every particle, what `read` gives at its
 * birth and at the end. The value at birth is what the particle holds when it is born, before its first step.
 */
const run = (values: Partial<ParticleLayerOptions>, read: Read, stepsMs: readonly number[]): Sample[] => {
    const births = new Map<number, [number, number, number]>()
    const anim = new PerseonAnimation(
        configOf(values, ({ particle }) => births.set(particle.seed, read(particle))),
        new FakeRenderer(),
    )
    const playback = anim.play({ parent: WORLD })
    for (const step of stepsMs) playback.update(step)
    const samples: Sample[] = []
    for (const particle of playback.instance.emitters[0].particles) {
        const birth = births.get(particle.seed)
        if (birth === undefined) throw new Error('a particle without a recorded birth')
        const [x, v] = read(particle)
        samples.push({ x0: birth[0], v0: birth[1], a: birth[2], x, v })
    }
    anim.destroy()
    return samples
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

/** The distance between two rotations, ignoring whole turns (a plain rotation wraps at one turn). */
const angular = (a: number, b: number): number => {
    const d = (((a - b) % TAU) + TAU) % TAU
    return Math.min(d, TAU - d)
}

/** The largest distance between each particle's value and what `expected` says it must be. */
const worst = (
    samples: readonly Sample[],
    expected: (sample: Sample) => number,
    distance: (a: number, b: number) => number = (a, b) => Math.abs(a - b),
): number => {
    expect(samples.length).toBeGreaterThan(0)
    let largest = 0
    for (const sample of samples) largest = Math.max(largest, distance(sample.x, expected(sample)))
    return largest
}

/** `x0 + v0·t + a·t²/2`. */
const closed =
    (t: number, extra = 0) =>
    ({ x0, v0, a }: Sample): number =>
        x0 + (v0 + extra) * t + 0.5 * a * t * t

/**
 * The continuous motion under a constant acceleration with the velocity capped at `max`, from a velocity at or
 * under it: the closed form until the velocity reaches the cap, `max` from there.
 */
const cappedClosed =
    (t: number, max: number) =>
    ({ x0, v0, a }: Sample): number => {
        const u = Math.max(-max, Math.min(max, v0))
        if (a === 0) return x0 + u * t
        const cap = a > 0 ? max : -max
        const reach = (cap - u) / a
        if (reach >= t) return x0 + u * t + 0.5 * a * t * t
        return x0 + u * reach + 0.5 * a * reach * reach + cap * (t - reach)
    }

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

// ── 1. The closed form ──────────────────────────────────────────────────────

interface Case {
    name: string
    values: Partial<ParticleLayerOptions>
    read: Read
    distance?: (a: number, b: number) => number
}

const T = 2
const EXACT = 1e-9

const CASES: Case[] = [
    {
        name: 'a rotation',
        values: {
            rotation: { value: { min: 0, max: 1 }, velocity: { min: -2, max: 2 }, acceleration: { min: -3, max: 3 } },
        },
        read: ROTATION,
        distance: angular,
    },
    {
        name: 'a scale, on its x axis',
        values: {
            scale: {
                value: 1,
                velocity: { x: { min: -0.2, max: 0.2 }, y: { min: -0.1, max: 0.1 } },
                acceleration: { x: { min: -0.2, max: 0.2 }, y: { min: 0, max: 0.3 } },
            },
        },
        read: SCALE_X,
    },
    {
        name: 'a scale, on its y axis',
        values: {
            scale: {
                value: 1,
                velocity: { x: { min: -0.2, max: 0.2 }, y: { min: -0.1, max: 0.1 } },
                acceleration: { x: { min: -0.2, max: 0.2 }, y: { min: 0, max: 0.3 } },
            },
        },
        read: SCALE_Y,
    },
    {
        name: 'an alpha',
        values: { alpha: { value: 0.5, velocity: { min: -0.1, max: 0.1 }, acceleration: { min: -0.1, max: 0.1 } } },
        read: ALPHA,
    },
]

describe('a rotation, a scale and an alpha under a constant acceleration follow the closed form at any step size', () => {
    for (const { name, values, read, distance } of CASES) {
        describe(name, () => {
            test.each(RATES)('at %i steps a second', (hz) => {
                expect(worst(run(values, read, even(T, hz)), closed(T), distance)).toBeLessThan(EXACT)
            })
            test('with steps alternating 1/60 s and 1/30 s', () => {
                expect(worst(run(values, read, alternating(T)), closed(T), distance)).toBeLessThan(EXACT)
            })
            test.each([1, 2, 3])('with pseudo-random steps (series %i)', (series) => {
                expect(worst(run(values, read, pseudoRandom(T, series)), closed(T), distance)).toBeLessThan(EXACT)
            })
            test('the closed form is not trivially satisfied: the value does move, and not linearly', () => {
                const samples = run(values, read, even(T, 60))
                expect(worst(samples, ({ x0 }) => x0, distance)).toBeGreaterThan(0.05)
                expect(worst(samples, ({ x0, v0 }) => x0 + v0 * T, distance)).toBeGreaterThan(0.05)
            })
        })
    }
})

describe('a velocity linked, or modulated by a constant stack, over the acceleration follows the closed form', () => {
    /** A Linked velocity that is `value` whatever its source reads. */
    const linked = (value: number) => ({
        sourceParameterId: 'lifeProgress',
        transferFunction: {
            points: [
                { x: 0, y: value },
                { x: 1, y: value },
            ],
            segmentBends: [0],
        },
    })
    /** A stack that adds a constant `amount`: a sine of frequency 0 at its peak. */
    const plus = (base: number, amount: number) => ({
        base,
        modifiers: [
            {
                source: {
                    type: 'modulator' as const,
                    modulator: { shape: 'sine' as const, frequency: 0, amplitude: 1, offset: 0, phase: 0.25 },
                },
                blend: 'add' as const,
                strength: amount,
            },
        ],
    })

    interface Target {
        name: string
        /** The layer's values with `velocity` as the composed velocity. */
        values: (velocity: unknown) => Partial<ParticleLayerOptions>
        read: Read
        base: number
        added: number
        distance?: (a: number, b: number) => number
    }
    const targets: Target[] = [
        {
            name: 'a rotation',
            values: (velocity) => ({
                rotation: {
                    value: 0,
                    velocity,
                    acceleration: { min: -1.5, max: 1.5 },
                } as ParticleLayerOptions['rotation'],
            }),
            read: ROTATION,
            base: 0.8,
            added: 0.5,
            distance: angular,
        },
        {
            name: 'an alpha',
            values: (velocity) => ({
                alpha: {
                    value: 0.4,
                    velocity,
                    acceleration: { min: -0.05, max: 0.05 },
                } as ParticleLayerOptions['alpha'],
            }),
            read: ALPHA,
            base: 0.05,
            added: 0.05,
        },
        {
            name: 'a uniform scale, on its x axis',
            values: (velocity) => ({
                scale: { value: 1, velocity, acceleration: { min: -0.1, max: 0.1 } } as ParticleLayerOptions['scale'],
            }),
            read: SCALE_X,
            base: 0.1,
            added: 0.1,
        },
        {
            name: 'a uniform scale, on its y axis',
            values: (velocity) => ({
                scale: { value: 1, velocity, acceleration: { min: -0.1, max: 0.1 } } as ParticleLayerOptions['scale'],
            }),
            read: SCALE_Y,
            base: 0.1,
            added: 0.1,
        },
        {
            name: 'a scale composed on its y axis only',
            values: (velocity) => ({
                scale: {
                    value: 1,
                    velocity: { x: 0.05, y: velocity },
                    acceleration: { x: { min: -0.1, max: 0.1 }, y: { min: -0.1, max: 0.1 } },
                } as ParticleLayerOptions['scale'],
            }),
            read: SCALE_Y,
            base: 0.1,
            added: 0.1,
        },
    ]

    // A composed velocity is not written at birth, so the expected value takes it from the config, not the particle.
    for (const { name, values, read, base, added, distance } of targets) {
        describe(name, () => {
            for (const hz of RATES) {
                test(`a Linked velocity, at ${hz} steps a second`, () => {
                    const samples = run(values(linked(base)), read, even(T, hz))
                    const expected = ({ x0, a }: Sample) => x0 + base * T + 0.5 * a * T * T
                    expect(worst(samples, expected, distance)).toBeLessThan(EXACT)
                })
                test(`a velocity with a constant stack, at ${hz} steps a second`, () => {
                    const samples = run(values(plus(base, added)), read, even(T, hz))
                    // The stack adds to `base + accumulator`: the velocity is base + added + a·t.
                    const expected = ({ x0, a }: Sample) => x0 + (base + added) * T + 0.5 * a * T * T
                    expect(worst(samples, expected, distance)).toBeLessThan(EXACT)
                })
            }
            test('with pseudo-random steps, the stack still lands on the closed form', () => {
                const samples = run(values(plus(base, added)), read, pseudoRandom(T, 7))
                const expected = ({ x0, a }: Sample) => x0 + (base + added) * T + 0.5 * a * T * T
                expect(worst(samples, expected, distance)).toBeLessThan(EXACT)
            })
            test('the case is not trivial: the acceleration does move the value away from v·t', () => {
                const samples = run(values(linked(base)), read, even(T, 60))
                expect(worst(samples, ({ x0 }) => x0 + base * T, distance)).toBeGreaterThan(0.01)
            })
        })
    }
})

// ── 2. The maximum velocity ─────────────────────────────────────────────────

describe('a velocity that runs into its maximum', () => {
    const MAX = 0.6
    const ACCELERATION = { min: -1.2, max: 1.2 }
    const cases: Case[] = [
        {
            name: 'a rotation',
            values: {
                rotation: { value: 0, velocity: { min: -0.4, max: 0.4 }, acceleration: ACCELERATION, maxVelocity: MAX },
            },
            read: ROTATION,
            distance: angular,
        },
        {
            name: 'a scale',
            values: {
                scale: { value: 2, velocity: { min: -0.4, max: 0.4 }, acceleration: ACCELERATION, maxVelocity: MAX },
            },
            read: SCALE_X,
        },
        {
            name: 'an alpha',
            values: {
                alpha: {
                    value: 0.5,
                    velocity: { min: -0.1, max: 0.1 },
                    acceleration: { min: -0.2, max: 0.2 },
                    maxVelocity: 0.15,
                },
            },
            read: ALPHA,
        },
    ]
    const maxOf = (name: string) => (name === 'an alpha' ? 0.15 : MAX)
    const accelerationOf = (name: string) => (name === 'an alpha' ? 0.2 : 1.2)

    for (const { name, values, read, distance } of cases) {
        describe(name, () => {
            for (const hz of RATES) {
                test(`at ${hz} steps a second, it is off the continuous motion by at most |a|·dt²/8`, () => {
                    const dt = 1 / hz
                    const bound = (accelerationOf(name) * dt * dt) / 8 + EXACT
                    const samples = run(values, read, even(T, hz))
                    expect(worst(samples, cappedClosed(T, maxOf(name)), distance)).toBeLessThan(bound)
                    for (const { v } of samples) expect(Math.abs(v)).toBeLessThanOrEqual(maxOf(name))
                })
            }
            test('the bound bites: at 30 steps a second some particle does reach its maximum', () => {
                const samples = run(values, read, even(T, 30))
                expect(samples.some(({ v }) => Math.abs(v) === maxOf(name))).toBe(true)
                expect(samples.some(({ v }) => Math.abs(v) < maxOf(name))).toBe(true)
            })
        })
    }

    test('born above its maximum and pushed on, it moves at the maximum from its first step, at any rate', () => {
        const values: Partial<ParticleLayerOptions> = {
            rotation: { value: 0, velocity: { min: 1, max: 2 }, acceleration: { min: 0, max: 1 }, maxVelocity: MAX },
        }
        for (const steps of [even(T, 30), even(T, 144), pseudoRandom(T, 4)]) {
            const samples = run(values, ROTATION, steps)
            expect(worst(samples, ({ x0 }) => x0 + MAX * T, angular)).toBeLessThan(EXACT)
        }
    })

    test('a Linked velocity born above its maximum steps as a fixed one', () => {
        const linkedTo = (value: number) => ({
            sourceParameterId: 'lifeProgress',
            transferFunction: {
                points: [
                    { x: 0, y: value },
                    { x: 1, y: value },
                ],
                segmentBends: [0],
            },
        })
        const rotation = (velocity: unknown): Partial<ParticleLayerOptions> => ({
            rotation: { value: 0, velocity, acceleration: -0.9, maxVelocity: MAX } as ParticleLayerOptions['rotation'],
        })
        for (const hz of [30, 144]) {
            const fixed = run(rotation(1.5), ROTATION, even(T, hz))
            const linked = run(rotation(linkedTo(1.5)), ROTATION, even(T, hz))
            // From the maximum, slowing by 0.9/s, it reaches the opposite maximum at t = 4/3 s, a step boundary at
            // both rates: 0.6·(4/3) - 0.45·(4/3)² - 0.6·(2/3) = -0.4. (A composed velocity is not written at
            // birth, so the expected value does not read it from the particle.)
            for (const samples of [fixed, linked]) {
                expect(worst(samples, ({ x0 }) => x0 - 0.4, angular)).toBeLessThan(EXACT)
            }
        }
    })
})

// ── 3. What does not change ─────────────────────────────────────────────────

describe('a constant velocity moves the value by exactly v·dt per step', () => {
    const steps = pseudoRandom(1, 11)
    const expected = (x0: number, v0: number) => {
        let x = x0
        for (const step of steps) x += v0 * (step / 1000)
        return x
    }

    test('a rotation, with and without a maximum, to the last bit', () => {
        for (const maxVelocity of [undefined, 1.5]) {
            const values = { rotation: { value: { min: 0, max: 0.5 }, velocity: { min: -2, max: 2 }, maxVelocity } }
            for (const { x0, v0, x } of run(values, ROTATION, steps)) {
                const capped = maxVelocity === undefined ? v0 : Math.max(-maxVelocity, Math.min(maxVelocity, v0))
                let at = expected(x0, capped)
                if (at >= TAU) at -= TAU
                else if (at <= -TAU) at += TAU
                expect(x).toBe(at)
            }
        }
    })

    test('a scale and an alpha, to the last bit', () => {
        const values = {
            scale: { value: 1, velocity: { min: -0.3, max: 0.3 } },
            alpha: { value: 0.5, velocity: { min: -0.2, max: 0.2 } },
        }
        for (const { x0, v0, x } of run(values, SCALE_X, steps)) expect(x).toBe(expected(x0, v0))
        for (const { x0, v0, x } of run(values, ALPHA, steps)) expect(x).toBe(expected(x0, v0))
    })
})
