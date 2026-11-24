import { expect, test } from 'vitest'
import { mixSeed32 } from '../utils/SeededRNG'
import { noiseLattice } from './noiseModulator'

/**
 * Optimization: `noiseLattice` carries the finalizer written in int32 instead of
 * calling `mixSeed32`. This test ties it to the reference formula
 * (`finalize((k + imul(i, G)) >>> 0) / 2^31 − 1`) over keys and indices of the whole range,
 * negatives and crossings of 2^31 and 2^32 included; the frozen literals of
 * `noiseModulator.test.ts` remain the reference.
 */

const G = 0x9e3779b9
const reference = (key: number, index: number) => mixSeed32((key + Math.imul(index, G)) >>> 0) / 2147483648 - 1

test('noiseLattice gives bit for bit the same as mixSeed32 over the reference formula', () => {
    const keys = [0, 1, 123, 0x5eed, 0x7fffffff, 0x80000000, 0xdeadbeef, 0xffffffff]
    const indices = [0, 1, -1, 2, -2, 2 ** 31 - 1, 2 ** 31, -(2 ** 31), 2 ** 32, 2 ** 32 + 1, 2 ** 40 + 3]
    for (const key of keys) {
        for (const index of indices)
            expect(noiseLattice(key, index), `k ${key}, i ${index}`).toBe(reference(key, index))
    }
    // A sweep with a scrambled key and index, so that every bit of both moves.
    let key = 0x12345678
    for (let step = 0; step < 20_000; step++) {
        key = mixSeed32(key + step)
        const index = (key % 4_000_001) - 2_000_000
        expect(noiseLattice(key, index)).toBe(reference(key, index))
    }
})
