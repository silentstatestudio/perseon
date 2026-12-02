// H09-shuffle.characterization.test.ts — H09 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status, type Trace } from './harness'
import { animation, emitter, layer, singleLayer } from './fixtures'
import type { ParticleAnimationOptions } from '../core/types'

export const status: Status = 'changed' // each particle draws from its own seed

const shuffleOf = (weights: Array<number | undefined> = [undefined, undefined, undefined]) => ({
    selectionMode: 'shuffle' as const,
    values: ['a', 'b', 'c'].map((value, i) => ({ value, weight: weights[i] })),
})

/** Textures in birth order, for a single-group single-emitter trace. */
const textures = (trace: Trace) => trace.last.particles.map((particle) => particle.texture).join('')

const burst = (config: ParticleAnimationOptions, seed = 1, deltaMS?: number) =>
    textures(runTrace(config, { seed, frames: 1, deltaMS }))

const textureBurst = (count: number, weights?: Array<number | undefined>, seed = 1, deltaMS?: number) =>
    burst(singleLayer({ texture: shuffleOf(weights) }, { emission: { count } }), seed, deltaMS)

/** Each run of three is a bag: it holds every item exactly once. */
const everyBagIsAPermutation = (sequence: string) =>
    sequence.match(/.{3}/g)?.every((bag) => [...bag].sort().join('') === 'abc')

describe('[H09] shuffle selection', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H09] without weights a shuffle deals bags of three: every item once per bag, in a fixed order', () => {
        const sequence = textureBurst(9)
        // formerly: 'cabacbbca' (one stream per emitter fed every draw; now each particle draws from its own seed).
        expect(sequence).toBe('bcaabcbca')
        expect(everyBagIsAPermutation(sequence)).toBe(true)
        // Derived invariant, not recorded: the bag belongs to the layer, so over 300 births every item
        // comes out exactly 100 times, in bags of three that are each a permutation.
        const long = textureBurst(300)
        expect(everyBagIsAPermutation(long)).toBe(true)
        expect(['a', 'b', 'c'].map((item) => long.split(item).length - 1)).toEqual([100, 100, 100])
        // The same births, whatever the length of the frame that gives them.
        expect(textureBurst(9, undefined, 1, 1000 / 60)).toBe(sequence)
    })

    test('[H09] weights reorder inside each bag but never change how many times an item appears', () => {
        const heavyLast = textureBurst(12, [1, 1, 10])
        // formerly: 'cabcabcbacba'
        expect(heavyLast).toBe('cbaacbcbabca')
        expect(everyBagIsAPermutation(heavyLast)).toBe(true)

        const heavyFirst = textureBurst(12, [10, 1, 1])
        // formerly: 'cabacbbacabc'
        expect(heavyFirst).toBe('abcabcabcbac')
        expect(everyBagIsAPermutation(heavyFirst)).toBe(true)

        // Derived invariant, not recorded: a bag opens with item i with probability w_i / Σw (the draws
        // are keyed by u^(1/w)). With weights 1:1:10 over 1000 bags, 'c' opens a bag with p = 10/12, so
        // the expected count is 833.3 and σ = √(1000 · p · (1 − p)) = 11.8: within 3σ means 798 to 869.
        const bags = textureBurst(3000, [1, 1, 10]).match(/.{3}/g) ?? []
        const opensWithC = bags.filter((bag) => bag[0] === 'c').length
        expect(Math.abs(opensWithC - 833.3)).toBeLessThanOrEqual(3 * 11.8)
    })

    test('[H09] the bag survives across frames: births spread over frames deal the same sequence', () => {
        // rate 150 → three births per 20 ms frame.
        const trace = runTrace(singleLayer({ texture: shuffleOf() }, { emission: { rate: 150 } }), { frames: 4 })
        expect(trace.frames.map((frame) => frame.particles.length)).toEqual([0, 3, 6, 9, 12])
        // formerly: 'cabacbbcabca'
        expect(textures(trace)).toBe('bcaabcbcabca')
        expect(textures(trace).slice(0, 9)).toBe(textureBurst(9))
    })

    test('[H09] the seed decides the order', () => {
        // formerly: seed 2 'cbabcaabc', seed 3 'acbacbbac'
        expect(textureBurst(9, undefined, 2)).toBe('abccabacb')
        expect(textureBurst(9, undefined, 3)).toBe('cababccab')
    })

    test('[H09] each emitter has its own bag', () => {
        const trace = runTrace(
            animation({
                emitters: ['x', 'y'].map((id) =>
                    emitter({
                        id,
                        emission: { count: 6 },
                        particles: layer({ texture: shuffleOf() }),
                    }),
                ),
            }),
            { frames: 1 },
        )
        const of = (index: number) =>
            trace.last.particles
                .filter((particle) => particle.emitter === index)
                .map((particle) => particle.texture)
                .join('')

        // formerly: 'acbcab' and 'abccab'
        expect(of(0)).toBe('acbacb')
        expect(of(1)).toBe('abcbac')
    })

    test('[H09] a shuffled list of layers deals every layer once per bag', () => {
        const trace = runTrace(
            animation({
                emitters: [
                    emitter({
                        emission: { count: 12 },
                        particles: {
                            selectionMode: 'shuffle',
                            values: ['A', 'B', 'C'].map((texture) => ({ value: layer({ texture }) })),
                        },
                    }),
                ],
            }),
            { frames: 1 },
        )
        const perLayer = [0, 1, 2].map(
            (group) => trace.last.particles.filter((particle) => particle.group === group).length,
        )
        expect(perLayer).toEqual([4, 4, 4])
    })
})
