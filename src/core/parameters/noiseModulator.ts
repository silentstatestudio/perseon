import type { ModulatorOptions } from '../types'
import type { ParticleEvaluator } from './compiler/modifiers'

/** The golden-ratio increment of SplitMix32: spreads consecutive lattice indices over the key. */
const LATTICE_STEP = 0x9e3779b9
const TWO_POW_31 = 2147483648
const TWO_POW_32 = 4294967296

/**
 * Random nodes in one cycle of a `'noise'` wave. The nodes sit at 0, 1/4,
 * 2/4 and 3/4 of the cycle, and the fourth segment goes back to the first one.
 */
export const NOISE_NODES_PER_CYCLE = 4

/**
 * The value of the noise of `key` at the integer node `index`, in [-1, 1). The
 * index wraps at 32 bits (`Math.imul`), so the noise repeats every 2^32 cycles.
 *
 * The finalizer is `mixSeed32` (`SeededRNG.ts`) written out in int32: the same
 * bits, without a `>>> 0` per step. It runs twice per particle and Noise per
 * tick, and the copy is measurably cheaper in the per-tick benchmark.
 */
export function noiseLattice(key: number, index: number): number {
    let z = (key + Math.imul(index, LATTICE_STEP)) | 0
    z ^= z >>> 16
    z = Math.imul(z, 0x85ebca6b)
    z ^= z >>> 13
    z = Math.imul(z, 0xc2b2ae35)
    return ((z ^ (z >>> 16)) >>> 0) / TWO_POW_31 - 1
}

/**
 * Periodic 1D value noise in [-1, 1] at `x` cycles: 4 random nodes per cycle
 * joined by smoothstep (C1, no jumps), repeating every cycle like the other
 * waves, so a loop of it does not jump. Pure: no state, no allocations.
 *
 * `index & 3` is the node within the cycle: the bitwise AND reads the index
 * modulo 2^32, and 2^32 is a multiple of 4, so it is exact for every integer
 * the coordinate reaches, negative ones included.
 */
export function sampleNoise(key: number, x: number): number {
    const position = x * NOISE_NODES_PER_CYCLE
    const index = Math.floor(position)
    const u = position - index
    const a = noiseLattice(key, index & 3)
    const b = noiseLattice(key, (index + 1) & 3)
    const s = u * u * (3 - 2 * u)
    return a + (b - a) * s
}

/**
 * Compiles a `'noise'` modulator into a per-particle read. Its key mixes the
 * particle's seed (already drawn at birth, so no draw is spent) with `salt`,
 * which the compiler derives from the node path and the stack index: two noises
 * of one particle differ. The key also offsets the reading by a fraction of a
 * cycle, so particles do not reach their nodes at the same instant.
 *
 * `x = time · frequency + phase + key · 2^-32`, in cycles: `phase` slides the
 * wave within its cycle, as in the other waves (phase 1 is phase 0). With
 * `readTime` null the time is the engine clock of the tick, read in place rather
 * than through a closure.
 */
export function compileNoiseEvaluator(
    options: ModulatorOptions,
    salt: number,
    readTime: ParticleEvaluator | null,
): ParticleEvaluator {
    const { frequency, amplitude, offset, phase } = options
    // `p.seed` is a 32-bit integer / 2^32, so `p.seed · 2^32` is exact.
    if (readTime === null) {
        return (p, ctx) => {
            const key = ((p.seed * TWO_POW_32) ^ salt) >>> 0
            const x = ctx.emitter.playback.elapsedTotal * frequency + phase + key / TWO_POW_32
            return offset + amplitude * sampleNoise(key, x)
        }
    }
    return (p, ctx) => {
        const key = ((p.seed * TWO_POW_32) ^ salt) >>> 0
        return offset + amplitude * sampleNoise(key, readTime(p, ctx) * frequency + phase + key / TWO_POW_32)
    }
}
