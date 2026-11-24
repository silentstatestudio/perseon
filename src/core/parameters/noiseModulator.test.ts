import { describe, expect, test } from 'vitest'
import type { ParticleItem } from '../simulation/ParticleItem'
import { SeededRNG } from '../utils/SeededRNG'
import { compileNoiseEvaluator, noiseLattice, sampleNoise } from './noiseModulator'
import { noiseKey, noiseOptions } from './noiseTestSupport'

/**
 * The oscillator's `'noise'` wave: the pure noise and the full modulator.
 *
 * SPECIFICATION: the noise repeats every cycle like the other waves. A cycle holds
 * 4 random nodes, at 0, 1/4, 2/4 and 3/4, joined by smoothstep, and the fourth
 * segment returns to the first node: there is no jump when it repeats. The phase
 * shifts it within the cycle and wraps around (phase 1 = phase 0), as in Sine.
 * Before, it never repeated and the phase picked another variant (`phase · 1000`).
 *
 * The node values come from `noiseLattice`, which `noiseModulator.lattice.test.ts`
 * ties to `mixSeed32`; the reference table is the same one as in the editor's replica
 * of this wave.
 *
 * CHARACTERIZATION: what the formula takes from what already exists and does not
 * change: the salts of `SeededRNG.deriveSeed`, and that `SeededRNG.next` returns a
 * 32-bit integer / 2^32, which is what makes `p.seed · 2^32` exact.
 */

const TWO_POW_32 = 2 ** 32
const KEYS = [123, 0xdeadbeef]

/**
 * `noise(k, x)` with the wave's formula, exact (`toBe`). Computed with it on
 * 2026-11-12 and shared with the editor's replica. Far from the origin `x` loses
 * bits, so 3.6 and 2^31 + 0.6 are close to 0.6 but not equal to it.
 */
const REFERENCE: [x: number, k123: number, kDeadbeef: number][] = [
    [0, 0.0408859308809042, -0.8914252924732864],
    [0.1, -0.08249913290143016, -0.34717463166639195],
    [0.25, -0.3096398185007274, 0.6547413575462997],
    [0.5, 0.27490717032924294, -0.2338413088582456],
    [0.6, 0.2633775202967227, 0.16411961570754635],
    [0.75, 0.24215248273685575, 0.8967294995673001],
    [0.9, 0.11173175713419911, -0.2619948056750001],
    [1, 0.0408859308809042, -0.8914252924732864],
    [3.6, 0.2633775202967226, 0.16411961570754702],
    [-0.4, 0.2633775202967227, 0.16411961570754635],
    [2 ** 31 + 0.6, 0.2633775382894071, 0.16411899466655167],
]

describe('spec · pure noise: a cycle of 4 nodes that repeats', () => {
    test.each(REFERENCE)('noise(k, %s) with k = 123 and k = 0xdeadbeef', (x, k123, kDeadbeef) => {
        expect(sampleNoise(123, x)).toBe(k123)
        expect(sampleNoise(0xdeadbeef, x)).toBe(kDeadbeef)
    })

    test('at 0, 1/4, 2/4 and 3/4 of the cycle the noise equals its 4 nodes, lattice(k, 0..3)', () => {
        for (const key of KEYS) {
            expect([0, 0.25, 0.5, 0.75].map((x) => sampleNoise(key, x))).toEqual(
                [0, 1, 2, 3].map((index) => noiseLattice(key, index)),
            )
        }
    })

    test('halfway along a segment it is the mean of its two nodes (smoothstep(1/2) = 1/2)', () => {
        for (const key of KEYS) {
            for (const node of [0, 1, 2, 3]) {
                const a = noiseLattice(key, node)
                const b = noiseLattice(key, (node + 1) % 4)
                expect(sampleNoise(key, node / 4 + 1 / 8)).toBeCloseTo((a + b) / 2, 15)
            }
        }
    })

    test('the last segment returns to the first node: the cycle closes with no jump', () => {
        const h = 1e-9
        for (const key of KEYS) {
            expect(sampleNoise(key, 1 - h)).toBeCloseTo(sampleNoise(key, 0), 7)
            expect(sampleNoise(key, 1)).toBe(sampleNoise(key, 0))
        }
    })

    test('repeats every cycle, also for negative values and far from the origin', () => {
        for (const key of KEYS) {
            for (const x of [0.03, 0.31, 0.5, 0.77, 0.99]) {
                for (const cycle of [-7, -1, 1, 2, 50, 2 ** 20]) {
                    expect(sampleNoise(key, x + cycle), `k ${key}, x ${x} + ${cycle}`).toBeCloseTo(
                        sampleNoise(key, x),
                        6,
                    )
                }
            }
        }
    })

    test('each cycle has rises and falls: its 4 nodes are not equal', () => {
        for (const key of [123, 0xdeadbeef, 0x5eed, 7, 99_999]) {
            const nodes = [0, 1, 2, 3].map((index) => noiseLattice(key, index))
            expect(Math.max(...nodes) - Math.min(...nodes)).toBeGreaterThan(0.1)
        }
    })

    test('100 000 samples stay within [-1, 1]', () => {
        let min = Infinity
        let max = -Infinity
        for (let index = 0; index < 100_000; index++) {
            const value = sampleNoise(0xdeadbeef ^ index, index * 0.0137 - 500)
            min = Math.min(min, value)
            max = Math.max(max, value)
        }
        expect(min).toBeGreaterThanOrEqual(-1)
        expect(max).toBeLessThanOrEqual(1)
        expect(max - min).toBeGreaterThan(1)
    })

    // |noise'(x)| ≤ 1.5 · 4 · |b − a| ≤ 12 per cycle: four segments in each.
    const SLOPE_BOUND = 12

    test('no jump over a sweep of [-5, 5], cycle crossings included', () => {
        const h = 1e-7
        for (const key of KEYS) {
            let worst = 0
            for (let index = 0; index < 100_000; index++) {
                const x = index * 0.0001 - 5
                worst = Math.max(worst, Math.abs(sampleNoise(key, x + h) - sampleNoise(key, x)))
            }
            expect(worst).toBeLessThanOrEqual(SLOPE_BOUND * h * 1.01)
        }
    })

    test('another key, other noise', () => {
        const span = (key: number) => Array.from({ length: 16 }, (_, sample) => sampleNoise(key, sample / 16))
        expect(span(123)).not.toEqual(span(0xdeadbeef))
    })
})

// ── The full modulator ──────────────────────────────────────────────────────

/** `seed = 0.5`, `salt = deriveSeed(0, 'alpha#0')`: key 891988337, shift 0.20768221863545477. */
const SEED = 0.5
const SALT = 3039471985
const BASE = { frequency: 2, amplitude: 30, offset: 5, phase: 0 }

/** The evaluator of `compileNoiseEvaluator`, read at a fixed time. */
const modulatorAt = (overrides: Partial<typeof BASE>, time: number, seed = SEED, salt = SALT): number => {
    const evaluate = compileNoiseEvaluator(noiseOptions({ ...BASE, ...overrides }), salt, () => time)
    return evaluate({ seed } as ParticleItem, undefined as never)
}

const TIMES = [0, 0.1, 0.37, 1.25, 3]

describe('spec · full modulator (seed 0.5, salt of "alpha#0")', () => {
    test('x = t · frequency + phase + key · 2^-32, in cycles', () => {
        const key = noiseKey(SEED, SALT)
        for (const time of TIMES) {
            expect(modulatorAt({}, time)).toBe(5 + 30 * sampleNoise(key, time * 2 + key / TWO_POW_32))
        }
    })

    test('repeats every period: the value at t is that at t + 1/frequency', () => {
        for (const frequency of [0.5, 2, 3]) {
            for (const time of TIMES) {
                expect(modulatorAt({ frequency }, time + 1 / frequency)).toBeCloseTo(
                    modulatorAt({ frequency }, time),
                    9,
                )
            }
        }
    })

    test('a higher frequency gives more rises and falls per second', () => {
        const turns = (frequency: number) => {
            let count = 0
            let previous = modulatorAt({ frequency }, 0)
            let rising: boolean | null = null
            for (let step = 1; step <= 2000; step++) {
                const value = modulatorAt({ frequency }, step / 1000)
                if (value !== previous) {
                    const up = value > previous
                    if (rising !== null && up !== rising) count++
                    rising = up
                }
                previous = value
            }
            return count
        }
        expect(turns(4)).toBeGreaterThan(turns(1))
    })

    test('the phase slides the wave within the period: phase φ at t = phase 0 at t + φ/frequency', () => {
        for (const phase of [0.001, 0.25, 0.6]) {
            for (const time of TIMES) {
                expect(modulatorAt({ phase }, time)).toBeCloseTo(modulatorAt({ phase: 0 }, time + phase / 2), 9)
            }
        }
    })

    test('phase 1 is phase 0, as in Sine', () => {
        for (const time of TIMES) expect(modulatorAt({ phase: 1 }, time)).toBeCloseTo(modulatorAt({}, time), 9)
    })

    test('frequency 0: a constant in time, also with a non-zero phase', () => {
        const constant = modulatorAt({ frequency: 0, phase: 0.3 }, 0)
        expect(modulatorAt({ frequency: 0, phase: 0.3 }, 7)).toBe(constant)
        expect(constant).not.toBe(modulatorAt({ frequency: 0, phase: 0 }, 0))
    })

    test('amplitude 0 gives the offset', () => {
        for (const time of TIMES) expect(modulatorAt({ amplitude: 0 }, time)).toBe(5)
    })

    test('negative amplitude: a mirror of the positive one around the offset, within offset ± |amplitude|', () => {
        for (const time of [...TIMES, 2.6]) {
            const positive = modulatorAt({ amplitude: 30 }, time)
            const negative = modulatorAt({ amplitude: -30 }, time)
            expect(negative - 5).toBeCloseTo(-(positive - 5), 12)
            expect(Math.abs(negative - 5)).toBeLessThanOrEqual(30)
        }
    })

    test('the noise belongs to each particle: same seed, same value; another seed, another', () => {
        const other = 0.25
        expect(modulatorAt({}, 0.1, SEED)).toBe(modulatorAt({}, 0.1, SEED))
        expect(modulatorAt({}, 0.1, other)).not.toBeCloseTo(modulatorAt({}, 0.1, SEED), 6)
    })

    test('stateless: reading the same instant twice gives the same value, in any order', () => {
        const evaluate = compileNoiseEvaluator(noiseOptions(BASE), SALT, (p) => (p as { t?: number }).t ?? 0)
        const at = (t: number) => evaluate({ seed: SEED, t } as unknown as ParticleItem, undefined as never)
        const forward = [0, 0.1, 0.5, 1.25].map(at)
        const backward = [1.25, 0.5, 0.1, 0].map(at).reverse()
        expect(backward).toEqual(forward)
    })
})

describe('characterization · what the formula takes from what already exists', () => {
    test('the salts of deriveSeed (without touching its algorithm)', () => {
        expect(SeededRNG.deriveSeed(0, 'alpha#0')).toBe(3039471985)
        expect(SeededRNG.deriveSeed(0, 'alpha#1')).toBe(238450079)
        expect(SeededRNG.deriveSeed(0, 'position.x#0')).toBe(2955131078)
        expect(SeededRNG.deriveSeed(0, 'position.y#0')).toBe(4178941432)
    })

    test('SeededRNG.next is a 32-bit integer / 2^32: p.seed · 2^32 is exact', () => {
        const rng = new SeededRNG(20261107)
        for (let draw = 0; draw < 1000; draw++) {
            const scaled = rng.next() * TWO_POW_32
            expect(Number.isInteger(scaled)).toBe(true)
            expect(scaled).toBeGreaterThanOrEqual(0)
            expect(scaled).toBeLessThan(TWO_POW_32)
        }
    })

    test('the key of seed 0.5 and the salt of "alpha#0": 891988337, shift 0.20768221863545477', () => {
        const key = noiseKey(SEED, SALT)
        expect(key).toBe(891988337)
        expect(key / TWO_POW_32).toBe(0.20768221863545477)
    })

    test('the lattice of key 123 does not change: lattice(123, 0..3)', () => {
        expect([0, 1, 2, 3].map((index) => noiseLattice(123, index))).toEqual([
            0.0408859308809042, -0.3096398185007274, 0.27490717032924294, 0.24215248273685575,
        ])
    })
})
