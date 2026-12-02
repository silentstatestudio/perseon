import { describe, expect, test } from 'vitest'
import { settledGrowth, testAllocation } from '../../testSupport/allocation'
import { SeededRNG, streamSeed } from './SeededRNG'

/**
 * `streamSeed(base, index)` gives particle `index` of an emitter its seed. The
 * point of the mixing round is what these tests show against a control: the
 * unmixed seed `base + index · 0x9e3779b9` is the very step `SeededRNG` expands
 * a seed with, so the generators of two neighbouring indices hold the same
 * state words shifted by one place. Statistical tests do not see that; the
 * exact relation below does.
 */

const GOLDEN = 0x9e3779b9
const BASES = [0, 1, 0x12345678, 0xdeadbeef]
const PAIRS = 2000

/** The seed without the mixing round: what the engine must not do. */
const unmixedSeed = (base: number, index: number): number => (base + Math.imul(index, GOLDEN)) >>> 0

/** The four state words of a generator seeded with `seed`. */
const stateOf = (seed: number): number[] => Array.from(new SeededRNG(seed).getState())

/** Whether the generator of `next` holds the words of the one of `previous`, shifted by one place. */
const shiftedByOneWord = (previous: number[], next: number[]): boolean =>
    next[0] === previous[1] && next[1] === previous[2] && next[2] === previous[3]

/** In how many neighbouring pairs of `seedOf` the relation holds, out of `PAIRS` per base. */
const shiftedPairs = (seedOf: (base: number, index: number) => number): number => {
    let count = 0
    for (const base of BASES) {
        let previous = stateOf(seedOf(base, 0))
        for (let index = 1; index <= PAIRS; index++) {
            const next = stateOf(seedOf(base, index))
            if (shiftedByOneWord(previous, next)) count += 1
            previous = next
        }
    }
    return count
}

describe('streamSeed', () => {
    test('is deterministic: the same base and index always give the same seed, an unsigned 32-bit integer', () => {
        for (const base of BASES) {
            for (let index = 0; index < 100; index++) {
                const seed = streamSeed(base, index)
                expect(streamSeed(base, index)).toBe(seed)
                expect(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff).toBe(true)
            }
        }
    })

    test('gives every index of a base its own seed, and two bases different streams', () => {
        const seeds = new Set<number>()
        for (let index = 0; index < 10_000; index++) seeds.add(streamSeed(0x12345678, index))
        expect(seeds.size).toBe(10_000)
        expect(streamSeed(1, 0)).not.toBe(streamSeed(2, 0))
    })

    test('the unmixed control leaves neighbouring generators shifted by one word in every pair', () => {
        expect(shiftedPairs(unmixedSeed)).toBe(BASES.length * PAIRS)
    })

    test('with the mixing round, no pair of neighbouring generators is shifted by one word', () => {
        expect(shiftedPairs(streamSeed)).toBe(0)
    })

    testAllocation('allocates nothing: ten thousand seeds grow the heap by less than a kilobyte', () => {
        const CALLS = 10_000
        const LIMIT = 1024
        let sink = 0
        const write = () => {
            let sum = 0
            for (let index = 0; index < CALLS; index++) sum += streamSeed(0xdeadbeef, index)
            sink = sum
        }
        expect(settledGrowth(write, LIMIT)).toBeLessThan(LIMIT)
        expect(sink).toBeGreaterThan(0)
    })
})
