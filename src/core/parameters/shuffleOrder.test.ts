import { describe, expect, test } from 'vitest'
import type { RandomListState, RandomValueList } from '../types'
import { SeededRNG } from '../utils/SeededRNG'
import { compileRandomValueList } from './compiler/lists'

/**
 * A `shuffle` list draws its items in the same order as when its bag was sorted with `Array.prototype.sort`:
 * the reference below is that sampler as it was, and every draw of the engine's must match it, from the same
 * generator, with the generator left at the same place. A short bag is sorted in place by insertion; a long
 * one still with `sort`; both are covered.
 */

/** The shuffle sampler as it was written with `Array.prototype.sort`. */
const referenceShuffle = <T>(list: RandomValueList<T>) => {
    const bag: number[] = []
    return (rng: SeededRNG): T => {
        if (bag.length === 0) {
            const keys = new Float64Array(list.values.length)
            for (let i = 0; i < list.values.length; i++) {
                keys[i] = rng.next() ** (1 / (list.values[i].weight ?? 1))
                bag[i] = i
            }
            bag.sort((a, b) => keys[a] - keys[b])
        }
        return list.values[bag.pop() as number].value
    }
}

const shuffleOf = (length: number, weighted: boolean): RandomValueList<number> => ({
    selectionMode: 'shuffle',
    values: Array.from({ length }, (_, i) => (weighted ? { value: i, weight: 1 + ((i * 7) % 5) } : { value: i })),
})

/** The engine's sampler for `list`, with a list memory of its own. */
const engineShuffle = (list: RandomValueList<number>) => {
    const draw = compileRandomValueList(list, { listStateSlotCount: 0 })
    const state: RandomListState = []
    return (rng: SeededRNG) => draw(rng, state)
}

/** A generator that hands out `values` in turn, so that keys can tie. */
const scripted = (values: number[]): SeededRNG => {
    let index = 0
    return { next: () => values[index++ % values.length] } as SeededRNG
}

describe('a shuffle list draws in the order the sorted bag gave', () => {
    const LENGTHS = [1, 2, 3, 5, 8, 31, 64, 65, 130]

    test.each(LENGTHS.flatMap((length) => [[length, false] as const, [length, true] as const]))(
        'a list of %i items (weighted: %s), over several refills and seeds',
        (length, weighted) => {
            const list = shuffleOf(length, weighted)
            for (const seed of [1, 42, 20261128]) {
                const engineRng = new SeededRNG(seed)
                const referenceRng = new SeededRNG(seed)
                const engine = engineShuffle(list)
                const reference = referenceShuffle(list)
                const drawn: number[] = []
                const expected: number[] = []
                for (let i = 0; i < length * 4 + 1; i++) {
                    drawn.push(engine(engineRng))
                    expected.push(reference(referenceRng))
                }
                expect(drawn).toEqual(expected)
                // The same draws of the generator: what comes next is the same.
                expect(engineRng.next()).toBe(referenceRng.next())
            }
        },
    )

    test.each([3, 8, 64, 65])(
        'keys that tie keep the order of the list, as the stable sort did (%i items)',
        (length) => {
            const list = shuffleOf(length, false)
            // Every key equal, then two values in turn: ties everywhere.
            for (const script of [[0.5], [0.25, 0.75], [0.75, 0.75, 0.25]]) {
                const engine = engineShuffle(list)
                const reference = referenceShuffle(list)
                const engineRng = scripted(script)
                const referenceRng = scripted(script)
                const drawn = Array.from({ length: length * 2 }, () => engine(engineRng))
                const expected = Array.from({ length: length * 2 }, () => reference(referenceRng))
                expect(drawn).toEqual(expected)
            }
        },
    )
})
