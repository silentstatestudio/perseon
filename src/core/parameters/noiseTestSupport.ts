import type { ModulatorOptions } from '../types'
import { SeededRNG } from '../utils/SeededRNG'
import { sampleNoise } from './noiseModulator'

/**
 * What the tests of the `'noise'` modulator share.
 *
 * The expected values of a simulation are computed with the helper of
 * `noiseModulator.ts` itself (`sampleNoise`) and the salt of the node's real path,
 * never with the literals of `'alpha#0'` (the real node paths are fixed by the
 * compiler).
 */

const TWO_POW_32 = 4294967296

/** `salt = deriveSeed(0, \`${node}#${index}\`)`: computed at compile time from the path and the stack index. */
export const noiseSalt = (node: string, index: number): number => SeededRNG.deriveSeed(0, `${node}#${index}`)

/** `key = ((p.seed · 2^32) ^ salt) >>> 0`. */
export const noiseKey = (seed: number, salt: number): number => ((seed * TWO_POW_32) ^ salt) >>> 0

/** `x = time · frequency + phase + key · 2^-32`, in this order. */
export const noiseCoordinate = (time: number, options: ModulatorOptions, key: number): number =>
    time * options.frequency + options.phase + key / TWO_POW_32

/** `offset + amplitude · noise(key, x)` for one particle seed, one salt and one time. */
export const expectedNoise = (options: ModulatorOptions, seed: number, salt: number, time: number): number => {
    const key = noiseKey(seed, salt)
    return options.offset + options.amplitude * sampleNoise(key, noiseCoordinate(time, options, key))
}

/** A `'noise'` modulator on the engine clock. */
export const noiseOptions = (overrides: Partial<ModulatorOptions> = {}): ModulatorOptions => ({
    shape: 'noise',
    frequency: 1,
    amplitude: 1,
    offset: 0,
    phase: 0,
    ...overrides,
})

/** The same numbers as a `'sine'`: the twin a Noise test compares with. */
export const sineOptions = (overrides: Partial<ModulatorOptions> = {}): ModulatorOptions => ({
    shape: 'sine',
    frequency: 1,
    amplitude: 1,
    offset: 0,
    phase: 0,
    ...overrides,
})
