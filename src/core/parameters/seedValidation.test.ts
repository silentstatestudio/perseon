import { describe, expect, test } from 'vitest'
import { main, EXIT_INVALID, EXIT_OK, type CliIo } from '../../cli/main'
import { createAnimationData } from '../simulation/AnimationData'
import { validateAnimationOptions } from '../serialization/validateAnimationOptions'
import type { ParticleAnimationOptions } from '../types'
import { PerseonConfigError } from '../utils/PerseonConfigError'

/**
 * The `randomness.seed` of a file, of the animation and of an emitter: a whole number from 0 to 4294967295,
 * the range `play({ seed })` takes too. Anything else does not load, with a `PerseonConfigError` at the
 * field's path that names the value and the range.
 */

const fileWith = (root: Record<string, unknown> | undefined, emitter: Record<string, unknown> | undefined) => ({
    formatVersion: 3,
    ...(root === undefined ? {} : { randomness: root }),
    emitters: [
        {
            emission: { rate: 1 },
            particles: { texture: 't', lifetime: 1 },
            ...(emitter === undefined ? {} : { randomness: emitter }),
        },
    ],
})
const atRoot = (seed: unknown) => fileWith({ seed }, undefined)
const inEmitter = (seed: unknown) => fileWith(undefined, { seedMode: 'fixed', seed })

/** Each value that is not a seed, and how the message names it. */
const INVALID: Array<[string, unknown, string]> = [
    ['with decimals', 1.5, '1.5'],
    ['a tiny fraction', 0.000001, '0.000001'],
    ['NaN', Number.NaN, 'NaN'],
    ['infinite', Number.POSITIVE_INFINITY, 'Infinity'],
    ['minus infinite', Number.NEGATIVE_INFINITY, '-Infinity'],
    ['negative', -1, '-1'],
    ['one past the top', 2 ** 32, '4294967296'],
    ['a numeric string', '42', '"42"'],
    ['a string', 'abc', '"abc"'],
    ['null', null, 'null'],
    ['an object', { min: 1, max: 2 }, 'an object'],
]

const messageFor = (path: string, shown: string) =>
    `Parameter ${path}: a seed is a whole number from 0 to 4294967295 (got ${shown})`

const errorOf = (file: object): PerseonConfigError => {
    try {
        createAnimationData(file as unknown as ParticleAnimationOptions, 'PerseonAnimation')
    } catch (error) {
        expect(error).toBeInstanceOf(PerseonConfigError)
        return error as PerseonConfigError
    }
    throw new Error('expected a PerseonConfigError, and nothing was thrown')
}

describe('a randomness.seed that is not a seed does not load', () => {
    test.each(INVALID)('%s, at the root', (_name, seed, shown) => {
        const error = errorOf(atRoot(seed))
        expect(error.path).toBe('randomness.seed')
        expect(error.message).toBe(messageFor('randomness.seed', shown))
    })

    test.each(INVALID)('%s, in an emitter', (_name, seed, shown) => {
        const error = errorOf(inEmitter(seed))
        expect(error.path).toMatch(/emitters\[0\]\.randomness\.seed$/)
        expect(error.message).toBe(messageFor(error.path, shown))
    })

    test.each(INVALID)('%s: validateAnimationOptions reports it at the same path', (_name, seed, shown) => {
        for (const file of [atRoot(seed), inEmitter(seed)]) {
            const result = validateAnimationOptions(file)
            expect(result.ok).toBe(false)
            if (result.ok) continue
            expect(result.errors).toHaveLength(1)
            expect(result.errors[0].path).toMatch(/randomness\.seed$/)
            expect(result.errors[0].message).toContain(`a seed is a whole number from 0 to 4294967295 (got ${shown})`)
        }
    })
})

describe('a randomness.seed that is a seed loads', () => {
    test.each([0, 1, 2 ** 31, 2 ** 32 - 1])('%s, at the root and in an emitter', (seed) => {
        expect(() => createAnimationData(atRoot(seed) as ParticleAnimationOptions, 'PerseonAnimation')).not.toThrow()
        expect(() =>
            createAnimationData(inEmitter(seed) as unknown as ParticleAnimationOptions, 'PerseonAnimation'),
        ).not.toThrow()
        expect(validateAnimationOptions(atRoot(seed)).ok).toBe(true)
        expect(validateAnimationOptions(inEmitter(seed)).ok).toBe(true)
    })
})

describe('perseon validate', () => {
    const run = async (file: object) => {
        let out = ''
        const io: CliIo = {
            readFile: () => Promise.resolve(JSON.stringify(file)),
            stdout: (text) => {
                out += text
            },
            stderr: (text) => {
                out += text
            },
        }
        const code = await main(['validate', 'animation.json'], io)
        return { code, out }
    }

    test('refuses a seed with decimals, naming the value and the range', async () => {
        const { code, out } = await run(atRoot(1.5))
        expect(code).toBe(EXIT_INVALID)
        expect(out).toContain('a seed is a whole number from 0 to 4294967295 (got 1.5)')
    })

    test('takes the top of the range', async () => {
        expect((await run(atRoot(2 ** 32 - 1))).code).toBe(EXIT_OK)
    })
})
