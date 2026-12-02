// H12-weighted-list-in-layer.characterization.test.ts — H12 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status, type TraceFrame } from './harness'
import { animation, emitter, layer, singleLayer } from './fixtures'
import type { ParticleLayerOptions } from '../core/types'

export const status: Status = 'changed' // each particle draws from its own seed

const weighted = (weights: Array<number | undefined>) => ({
    selectionMode: 'random' as const,
    values: ['a', 'b', 'c'].map((value, i) => ({ value, weight: weights[i] })),
})

const burst = (particles: Partial<ParticleLayerOptions>, count: number, seed = 1, deltaMS?: number): TraceFrame =>
    runTrace(singleLayer(particles, { emission: { count } }), { seed, frames: 1, deltaMS }).last

const picks = (weights: Array<number | undefined>, count: number, seed = 1, deltaMS?: number) =>
    burst({ texture: weighted(weights) }, count, seed, deltaMS)
        .particles.map((particle) => particle.texture)
        .join('')

const tally = (sequence: string) => ['a', 'b', 'c'].map((letter) => sequence.split(letter).length - 1)

/**
 * Derived invariant, which holds whatever the seed: the picks of an item with weight `w` out of a total `W`
 * over `n` births are binomial, expected at `n · w / W` with a standard deviation of
 * `√(n · p · (1 − p))`; every count must lie within 3 of them.
 */
const expectTallyWithin3Sigma = (tallies: number[], weights: number[]) => {
    const n = tallies.reduce((sum, count) => sum + count, 0)
    const total = weights.reduce((sum, weight) => sum + weight, 0)
    weights.forEach((weight, i) => {
        const p = weight / total
        expect(Math.abs(tallies[i] - n * p)).toBeLessThanOrEqual(3 * Math.sqrt(n * p * (1 - p)))
    })
}

describe('[H12] weighted list integrated in a layer', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H12] weights 1:3:6 over 1000 births pick 111, 308 and 581 times', () => {
        const sequence = picks([1, 3, 6], 1000)
        // formerly: [96, 293, 611] and 'bccccabccacccbaccccb' (one stream per emitter fed every draw; now
        // each particle draws from its own seed).
        expect(tally(sequence)).toEqual([111, 308, 581])
        expect(sequence.slice(0, 20)).toBe('bcbccbcbcabbabbccccc')
        // Expected 100, 300 and 600 with σ = 9.5, 14.5 and 15.5: the recorded counts are 1.2 σ above,
        // 0.6 σ above and 1.2 σ below.
        expectTallyWithin3Sigma(tally(sequence), [1, 3, 6])
        // The same births whatever the length of the frame that gives them.
        expect(picks([1, 3, 6], 1000, 1, 1000 / 60)).toBe(sequence)
    })

    test('[H12] a missing weight is 1: it equals giving every item weight 1, or any equal weight', () => {
        const unweighted = picks([undefined, undefined, undefined], 12)
        // formerly: 'acbcbaabbabb'
        expect(unweighted).toBe('abacbbbabaab')
        expect(picks([1, 1, 1], 12)).toBe(unweighted)
        // The cumulative table is normalized by the total: equal weights are the same list.
        expect(picks([5, 5, 5], 12)).toBe(unweighted)
    })

    test('[H12] the seed decides the picks', () => {
        const first = picks([1, 3, 6], 30, 1)
        const second = picks([1, 3, 6], 30, 2)
        // formerly: seed 1 'bccccabccacccbaccccbcbccbccccc', seed 2 'ccbbcccbbbcbcbabcbccbccbcccbbb'
        expect(first).toBe('bcbccbcbcabbabbccccccbbcccccac')
        expect(second).not.toBe(first)
        expect(second).toBe('cbabbccccbccbccbabbacccccccabc')
    })

    test('[H12] a weighted list of numbers feeds a node', () => {
        const rotations = burst(
            {
                rotation: {
                    value: {
                        selectionMode: 'random',
                        values: [
                            { value: 1, weight: 1 },
                            { value: 2, weight: 1 },
                        ],
                    },
                },
            },
            8,
        ).particles.map((particle) => particle.rotation)
        // formerly: [1, 2, 2, 2, 2, 1, 1, 2]
        expect(rotations).toEqual([1, 2, 1, 2, 2, 1, 2, 1])
        // Derived: only the two listed values come out.
        expect(rotations.every((rotation) => rotation === 1 || rotation === 2)).toBe(true)
    })

    test('[H12] a weighted list of layers picks the layer of each birth by its weight', () => {
        const trace = runTrace(
            animation({
                emitters: [
                    emitter({
                        emission: { count: 1000 },
                        particles: {
                            selectionMode: 'random',
                            values: [1, 3, 6].map((weight, i) => ({
                                weight,
                                value: layer({ texture: ['A', 'B', 'C'][i] }),
                            })),
                        },
                    }),
                ],
            }),
            { frames: 1 },
        )
        const perLayer = [0, 1, 2].map(
            (group) => trace.last.particles.filter((particle) => particle.group === group).length,
        )
        // formerly: [122, 296, 582]
        expect(perLayer).toEqual([98, 299, 603])
        // Expected 100, 300 and 600 with σ = 9.5, 14.5 and 15.5: the recorded counts are 0.2 σ below,
        // 0.1 σ below and 0.2 σ above.
        expectTallyWithin3Sigma(perLayer, [1, 3, 6])
    })
})
