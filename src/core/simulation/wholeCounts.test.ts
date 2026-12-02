import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { FakeRenderer } from '../testing'
import type { ParticleAnimationOptions } from '../types'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { createAnimationData } from './AnimationData'
import type { Emitter } from './Emitter'
import { PerseonAnimation } from './PerseonAnimation'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * The fields that count whole things: a burst's `count`, `ensureAliveCount`, `repeat`, the capacity, the
 * performance limits and a sprite's `animationFPS` and `startFrame`. What these tests SUPPOSE:
 *
 *  - A file gives each of them a whole number: a fixed value, the bounds of a Range and the values of a
 *    List. One with decimals does not load, with a `PerseonConfigError` at its path that names the value
 *    and what the field takes. Their special values (`startFrame: -1`, a `repeat` at the top of its
 *    domain) load as before. A Linked one is worked out while it plays, and loads whatever its curve gives.
 *  - A Range of a count draws a whole number, uniform from its min to its max, both included, asking the
 *    emitter's generator for one number, as the draw with decimals did.
 */

const LAYER = { texture: 't', lifetime: 100 }

const fileWith = (emitter: Record<string, unknown> = {}, root: Record<string, unknown> = {}) =>
    ({
        formatVersion: 3,
        ...root,
        emitters: [{ id: 'a', emission: { rate: 1 }, particles: LAYER, ...emitter }],
    }) as unknown as ParticleAnimationOptions

const sprite = (fields: Record<string, unknown>) =>
    fileWith({ particles: { ...LAYER, texture: { textures: ['a', 'b', 'c'], ...fields } } })

const load = (config: ParticleAnimationOptions) => createAnimationData(config, 'PerseonAnimation')

const errorOf = (config: ParticleAnimationOptions): PerseonConfigError => {
    try {
        load(config)
    } catch (error) {
        expect(error).toBeInstanceOf(PerseonConfigError)
        return error as PerseonConfigError
    }
    throw new Error('expected a PerseonConfigError, and nothing was thrown')
}

const whole = (min: number, max: number, got: number) => `must be a whole number from ${min} to ${max} (got ${got})`

beforeEach(() => expect.hasAssertions())

describe('a field that counts whole things refuses decimals in a file', () => {
    /** The three that take a number, a Range, a List or a Linked, with where each sits and its domain. */
    const SPAWN_NUMBERS: Array<[string, (value: unknown) => Record<string, unknown>, number]> = [
        ['emission.count', (value) => ({ emission: { count: value } }), 1_000_000],
        ['initialState.ensureAliveCount', (value) => ({ initialState: { ensureAliveCount: value } }), 1_000_000],
        ['playback.repeat', (value) => ({ playback: { repeat: value } }), 1_000_000],
    ]

    describe.each(SPAWN_NUMBERS)('%s', (field, at, max) => {
        test('a fixed value with decimals', () => {
            const error = errorOf(fileWith(at(2.5)))
            expect(error.path).toMatch(new RegExp(`emitters\\[0\\]\\.${field.replace('.', '\\.')}$`))
            expect(error.message).toBe(`Parameter ${error.path}: ${whole(0, max, 2.5)}`)
        })

        test('a bound of a Range with decimals, either of them', () => {
            const low = errorOf(fileWith(at({ min: 1.5, max: 3 })))
            expect(low.path).toMatch(/\.min$/)
            expect(low.message).toContain(whole(0, max, 1.5))
            const high = errorOf(fileWith(at({ min: 1, max: 3.25 })))
            expect(high.path).toMatch(/\.max$/)
            expect(high.message).toContain(whole(0, max, 3.25))
        })

        test('a value of a List with decimals', () => {
            const list = { selectionMode: 'random', values: [{ value: 2 }, { value: 0.5 }] }
            const error = errorOf(fileWith(at(list)))
            expect(error.path).toMatch(/\.values\[1\]\.value$/)
            expect(error.message).toContain(whole(0, max, 0.5))
        })

        test('whole numbers load, as a value, a Range and a List', () => {
            expect(() => load(fileWith(at(0)))).not.toThrow()
            expect(() => load(fileWith(at(3)))).not.toThrow()
            expect(() => load(fileWith(at(max)))).not.toThrow()
            expect(() => load(fileWith(at({ min: 1, max: 20 })))).not.toThrow()
            expect(() =>
                load(fileWith(at({ selectionMode: 'ordered', values: [{ value: 1 }, { value: 4, weight: 2 }] }))),
            ).not.toThrow()
        })

        test('a Linked one loads whatever its curve gives: it is worked out while it plays', () => {
            const linked = {
                sourceParameterId: 'Intensity',
                transferFunction: {
                    points: [
                        { x: 0, y: 0.5 },
                        { x: 2, y: 227.52 },
                    ],
                    segmentBends: [0],
                },
            }
            const config = fileWith(at(linked), {
                globalParameters: [
                    { id: 'Intensity', label: 'Intensity', type: 'continuous', value: 1, domain: { min: 0, max: 2 } },
                ],
            })
            expect(() => load(config)).not.toThrow()
        })
    })

    test('the capacity', () => {
        const maxAlive = errorOf(fileWith({ capacity: { maxAlive: 10.5 } }))
        expect(maxAlive.path).toMatch(/emitters\[0\]\.capacity\.maxAlive$/)
        expect(maxAlive.message).toBe(`Parameter ${maxAlive.path}: ${whole(1, 1_000_000, 10.5)}`)
        const pool = errorOf(fileWith({ capacity: { maxAlive: 10, initialPoolSize: 2.5 } }))
        expect(pool.path).toMatch(/capacity\.initialPoolSize$/)
        expect(pool.message).toContain(whole(0, 1_000_000, 2.5))
        expect(() => load(fileWith({ capacity: { maxAlive: 1, initialPoolSize: 0 } }))).not.toThrow()
    })

    test.each([
        ['maxUpdateRate', 30.4],
        ['warmUpMaxTicks', 2.5],
    ])('performance.%s, at the root and in an emitter', (field, value) => {
        const atRoot = errorOf(fileWith({}, { performance: { [field]: value } }))
        expect(atRoot.path).toBe(`performance.${field}`)
        expect(atRoot.message).toBe(`Parameter performance.${field}: ${whole(1, 1_000_000, value)}`)
        const inEmitter = errorOf(fileWith({ performance: { [field]: value } }))
        expect(inEmitter.path).toMatch(new RegExp(`emitters\\[0\\]\\.performance\\.${field}$`))
        expect(inEmitter.message).toContain(whole(1, 1_000_000, value))
        expect(() => load(fileWith({ performance: { [field]: 30 } }, { performance: { [field]: 60 } }))).not.toThrow()
    })

    test("a sprite's animationFPS and startFrame", () => {
        const fps = errorOf(sprite({ animationFPS: 29.97 }))
        expect(fps.path).toMatch(/animationFPS$/)
        expect(fps.message).toContain(whole(1, 1_000_000, 29.97))
        const frame = errorOf(sprite({ startFrame: 0.5 }))
        expect(frame.path).toMatch(/startFrame$/)
        expect(frame.message).toContain(whole(-1, 1_000_000, 0.5))
        // -1 starts on a random frame: a special value, and a whole number.
        expect(() => load(sprite({ animationFPS: 24, startFrame: -1 }))).not.toThrow()
        expect(() => load(sprite({ startFrame: 2 }))).not.toThrow()
    })

    test('a field that does not count whole things still takes decimals', () => {
        expect(() =>
            load(
                fileWith(
                    {
                        emission: { rate: 2.5, duration: { min: 0.5, max: 1.5 } },
                        playback: { startDelay: 0.25, interval: 0.1 },
                        initialState: { simulateTime: 0.5 },
                    },
                    { externalForces: { gravity: 9.8 } },
                ),
            ),
        ).not.toThrow()
    })
})

describe('a Range of a count draws a whole number', () => {
    let warn: MockInstance
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    })
    afterEach(() => warn.mockRestore())

    const renderer = new FakeRenderer()
    const WORLD = { name: 'world' }

    /** What `measure` reads of one play of `config` on `seed`, after `ms` of simulation. */
    const takes = (
        config: ParticleAnimationOptions,
        seeds: number,
        measure: (playback: PerseonPlayback) => number,
        ms = 50,
    ) => {
        const anim = new PerseonAnimation(config, renderer)
        const out: number[] = []
        for (let seed = 0; seed < seeds; seed++) {
            const playback = anim.play({ parent: WORLD, seed, autoRelease: false })
            for (let t = 0; t < ms; t += 50) playback.update(50)
            out.push(measure(playback))
            playback.release()
        }
        anim.destroy()
        return out
    }
    const alive = (playback: PerseonPlayback) => playback.numberOfParticles

    test('a burst of 1 to 20: every count as likely, within 3 standard deviations, the ends included', () => {
        const SEEDS = 4000
        const counts = takes(fileWith({ emission: { count: { min: 1, max: 20 } } }), SEEDS, alive)
        const expected = SEEDS / 20
        const sigma = Math.sqrt(SEEDS * (1 / 20) * (19 / 20))
        for (let value = 1; value <= 20; value++) {
            const seen = counts.filter((count) => count === value).length
            expect(Math.abs(seen - expected), `count ${value}`).toBeLessThan(3 * sigma)
        }
        expect(counts.every((count) => Number.isInteger(count) && count >= 1 && count <= 20)).toBe(true)
        const mean = counts.reduce((sum, count) => sum + count, 0) / SEEDS
        // The mean of 1 … 20 is 10.5; the old draw, rounded up, gave about 11.
        expect(Math.abs(mean - 10.5)).toBeLessThan((3 * 5.77) / Math.sqrt(SEEDS))
    })

    test('a Range with nothing between its bounds is that number', () => {
        expect(takes(fileWith({ emission: { count: { min: 7, max: 7 } } }), 5, alive)).toEqual([7, 7, 7, 7, 7])
    })

    test('with a distribution, still whole numbers inside the Range, shaped by the curve', () => {
        const rising = {
            points: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
            ],
            segmentBends: [0],
        }
        const counts = takes(fileWith({ emission: { count: { min: 1, max: 10, distribution: rising } } }), 1000, alive)
        expect(counts.every((count) => Number.isInteger(count) && count >= 1 && count <= 10)).toBe(true)
        const mean = counts.reduce((sum, count) => sum + count, 0) / counts.length
        // A density rising to the max puts the mean near two thirds of the way: well above 5.5.
        expect(mean).toBeGreaterThan(6.5)
    })

    test('ensureAliveCount and repeat in a Range are whole too, every value reachable', () => {
        const ensured = takes(
            fileWith({ emission: { rate: 0 }, initialState: { ensureAliveCount: { min: 1, max: 4 } } }),
            400,
            alive,
        )
        expect(new Set(ensured)).toEqual(new Set([1, 2, 3, 4]))

        // A burst of one, run 1 + repeat times, 0.05 s apart.
        const runs = takes(
            fileWith({
                emission: { count: 1 },
                playback: { repeat: { min: 0, max: 3 }, interval: 0.05 },
            }),
            400,
            alive,
            1000,
        )
        expect(new Set(runs)).toEqual(new Set([1, 2, 3, 4]))
    })

    test('it asks the emitter for one number, as the draw with decimals did', () => {
        const stateAfter = (emitter: Record<string, unknown>) => {
            const anim = new PerseonAnimation(fileWith(emitter, { randomness: { seed: 9 } }), renderer)
            const playback = anim.play({ parent: WORLD })
            playback.update(50)
            const state = Array.from((playback.instance.getEmitter('a') as Emitter).getRng().getState())
            anim.destroy()
            return state
        }
        // A count drawn from a Range, and a fixed count with an interval drawn from a Range (one draw, with
        // decimals): the emitter's generator is left in the same place.
        const wholeDraw = stateAfter({ emission: { count: { min: 1, max: 20 } }, playback: { repeat: 0 } })
        const oneContinuous = stateAfter({
            emission: { count: 5 },
            playback: { repeat: 0, interval: { min: 1, max: 20 } },
        })
        expect(wholeDraw).toEqual(oneContinuous)
        // And not where no draw leaves it.
        expect(wholeDraw).not.toEqual(stateAfter({ emission: { count: 5 }, playback: { repeat: 0 } }))
    })
})
