// H09-shuffle.characterization.test.ts — H09 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status, type Trace } from './harness'
import { animation, emitter, layer, singleLayer } from './fixtures'
import type { ParticleAnimationOptions } from '../core/types'

export const status: Status = 'as-is'

const shuffleOf = (weights: Array<number | undefined> = [undefined, undefined, undefined]) => ({
    selectionMode: 'shuffle' as const,
    values: ['a', 'b', 'c'].map((value, i) => ({ value, weight: weights[i] })),
})

/** Textures in birth order, for a single-group single-emitter trace. */
const textures = (trace: Trace) => trace.last.particles.map((particle) => particle.texture).join('')

const burst = (config: ParticleAnimationOptions, seed = 1) => textures(runTrace(config, { seed, frames: 1 }))

const textureBurst = (count: number, weights?: Array<number | undefined>, seed = 1) =>
    burst(singleLayer({ texture: shuffleOf(weights) }, { emission: { count } }), seed)

/** Each run of three is a bag: it holds every item exactly once. */
const everyBagIsAPermutation = (sequence: string) =>
    sequence.match(/.{3}/g)?.every((bag) => [...bag].sort().join('') === 'abc')

describe('[H09] shuffle selection', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H09] without weights a shuffle deals bags of three: every item once per bag, in a fixed order', () => {
        const sequence = textureBurst(9)
        expect(sequence).toBe('cabacbbca')
        expect(everyBagIsAPermutation(sequence)).toBe(true)
    })

    test('[H09] weights reorder inside each bag but never change how many times an item appears', () => {
        const heavyLast = textureBurst(12, [1, 1, 10])
        expect(heavyLast).toBe('cabcabcbacba')
        expect(everyBagIsAPermutation(heavyLast)).toBe(true)

        const heavyFirst = textureBurst(12, [10, 1, 1])
        expect(heavyFirst).toBe('cabacbbacabc')
        expect(everyBagIsAPermutation(heavyFirst)).toBe(true)
    })

    test('[H09] the bag survives across frames: births spread over frames deal the same sequence', () => {
        // rate 150 → three births per 20 ms frame.
        const trace = runTrace(singleLayer({ texture: shuffleOf() }, { emission: { rate: 150 } }), { frames: 4 })
        expect(trace.frames.map((frame) => frame.particles.length)).toEqual([0, 3, 6, 9, 12])
        expect(textures(trace)).toBe('cabacbbcabca')
        expect(textures(trace).slice(0, 9)).toBe(textureBurst(9))
    })

    test('[H09] the seed decides the order', () => {
        expect(textureBurst(9, undefined, 2)).toBe('cbabcaabc')
        expect(textureBurst(9, undefined, 3)).toBe('acbacbbac')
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

        expect(of(0)).toBe('acbcab')
        expect(of(1)).toBe('abccab')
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
