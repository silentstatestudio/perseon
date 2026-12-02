import { describe, expect, test } from 'vitest'
import type { RandomListState, RandomValueList } from '../../types'
import type { SeededRNG } from '../../utils/SeededRNG'
import { compileRandomValueList } from './lists'

/** A generator that returns `draws` in turn: the unit draw a weighted pick scales by the total weight. */
const rngOf = (...draws: number[]) => {
    let at = 0
    return { next: () => draws[at++] } as unknown as SeededRNG
}

const pick = <T>(list: RandomValueList<T>, draw: number): T => {
    const sample = compileRandomValueList(list, { listStateSlotCount: 0 })
    return sample(rngOf(draw), [] as RandomListState)
}

describe('a weighted random list', () => {
    test('shares out weights of 1, 2 and 3 as before, for fixed draws', () => {
        const list: RandomValueList<string> = {
            selectionMode: 'random',
            values: [
                { value: 'a', weight: 1 },
                { value: 'b', weight: 2 },
                { value: 'c', weight: 3 },
            ],
        }
        // The total is 6, so the draws land on 0.6, 1.2, 1.8, 3 (the edge of b and c), 3.6 and 5.4.
        const picked = [0.1, 0.2, 0.3, 0.5, 0.6, 0.9].map((draw) => pick(list, draw))
        expect(picked).toEqual(['a', 'b', 'b', 'b', 'c', 'c'])
    })

    // A synthetic list: three weights make the loss plain. Weights a config may declare reach the same
    // sum, beyond 2^24, only with many heavy entries.
    describe('with a sum beyond what single precision holds', () => {
        const HUGE = 2 ** 25
        const list: RandomValueList<string> = {
            selectionMode: 'random',
            values: [
                { value: 'huge-first', weight: HUGE },
                { value: 'tiny', weight: 1 },
                { value: 'huge-last', weight: HUGE },
            ],
        }
        const total = 2 * HUGE + 1

        test('single precision cannot tell the tiny weight from the one before it (the control)', () => {
            const cumulative = new Float32Array([HUGE, HUGE + 1, total])
            expect(cumulative[1]).toBe(cumulative[0])
            // A copy of the search the sampler makes, over single precision: it can never stop on the tiny one.
            const searched = (random: number) => {
                let left = 0
                let right = cumulative.length - 1
                while (left < right) {
                    const mid = (left + right) >>> 1
                    if (cumulative[mid] < random) left = mid + 1
                    else right = mid
                }
                return left
            }
            const inside = (HUGE + 0.5) / total
            expect(searched(inside * total)).toBe(2)
        })

        test('the tiny weight is picked by the draws that fall in its own width', () => {
            expect(pick(list, (HUGE + 0.5) / total)).toBe('tiny')
            expect(pick(list, (HUGE - 0.5) / total)).toBe('huge-first')
            expect(pick(list, (HUGE + 1.5) / total)).toBe('huge-last')
        })

        test('and each element has the share it is due, to the draw', () => {
            // The edges of the three intervals, in units of weight.
            expect(pick(list, HUGE / total)).toBe('huge-first')
            expect(pick(list, (HUGE + 1) / total)).toBe('tiny')
            expect(pick(list, 0.999999999)).toBe('huge-last')
        })
    })
})
