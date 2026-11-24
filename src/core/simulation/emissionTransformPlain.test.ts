import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { describeAllocation, rounds, settledGrowth } from '../../testSupport/allocation'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { PerseonPlayback } from './PerseonPlayback'
import type { EmissionTransform } from './TransformFacade'

/**
 * Writing the emission transform is the fast path a game takes every
 * frame: a number into a field, with no handle, no
 * view and no holder made per write, as the plain shortcuts of
 * `runtimeShortcutsPlain.test.ts`. A value that is not finite is refused, as
 * theirs is.
 */

const open = (): PerseonPlayback =>
    createStage(
        animation({ emitters: [emitter({ id: 'a', emission: { rate: 50 }, particles: layer({ id: 'main' }) })] }),
    ).play({ emit: false })

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

describe('a value that is not finite', () => {
    test.each([NaN, Infinity, -Infinity])(
        '%s throws a PerseonConfigError and leaves the transform as it was',
        (bad) => {
            const playback = open()
            playback.transform.x = 3
            playback.emitters[0].transform.y = 4
            playback.emitters[0].layers[0].transform.x = 5

            expect(() => (playback.transform.x = bad)).toThrow(PerseonConfigError)
            expect(() => (playback.emitters[0].transform.y = bad)).toThrow(PerseonConfigError)
            expect(() => (playback.emitters[0].layers[0].transform.x = bad)).toThrow(PerseonConfigError)
            expect(playback.transform.x).toBe(3)
            expect(playback.emitters[0].transform.y).toBe(4)
            expect(playback.emitters[0].layers[0].transform.x).toBe(5)
        },
    )

    test('in prepare({ transform }) it throws before any instance is taken', () => {
        const stage = createStage(animation({ emitters: [emitter({ particles: layer() })] }))

        expect(() => stage.animation.prepare({ parent: {}, transform: { x: 1, y: NaN } })).toThrow(PerseonConfigError)
        expect(stage.animation.prepare({ parent: {} }).transform).toMatchObject({ x: 0, y: 0 })
    })
})

describeAllocation('writing the transform allocates nothing', () => {
    const CALLS = 10_000
    /** What a round of `CALLS` writes of whole numbers may grow the heap by. */
    const BOUND = 50_000
    /** Per call, for the writes with fractions: two boxed doubles (16 B each), as the shortcuts' bound of 32 per number. */
    const FRACTION_BOUND = 64

    /** The facade of each level, as a game keeps it: `pb.transform` or the view's, asked once. */
    const levels: [string, (playback: PerseonPlayback) => EmissionTransform][] = [
        ['the playback', (playback) => playback.transform],
        ['an emitter', (playback) => playback.emitters[0].transform],
        ['a layer', (playback) => playback.emitters[0].layers[0].transform],
    ]

    test.each(levels)(
        `${CALLS} writes of x and y on the transform of %s grow the heap by less than a small allocation each`,
        (_, facadeOf) => {
            const transform = facadeOf(open())
            // Small integers, so that the value itself is not boxed.
            const write = () => {
                for (let i = 0; i < CALLS; i++) {
                    transform.x = i % 60
                    transform.y = 60 - (i % 60)
                }
            }
            // The control: the same loop allocating one small object per call. It is what makes the number below mean something.
            const sink: object[] = []
            const allocate = () => {
                sink.length = 0
                for (let i = 0; i < CALLS; i++) sink.push({ a: i, b: i, c: i })
            }

            const growth = settledGrowth(write, BOUND)
            const control = Math.max(...rounds(allocate))

            expect(control).toBeGreaterThan(200_000)
            expect(growth).toBeLessThan(BOUND)
        },
    )

    test(`${CALLS} writes with fractions, as a game follows a sprite, box their numbers and nothing more`, () => {
        const playback = open()
        const transform = playback.transform
        const write = () => {
            for (let i = 0; i < CALLS; i++) {
                transform.x = 100.5 + (i % 60) * 0.37
                transform.y = 40.25 - (i % 60) * 0.37
            }
        }

        expect(settledGrowth(write, FRACTION_BOUND * CALLS) / CALLS).toBeLessThan(FRACTION_BOUND)
    })
})
