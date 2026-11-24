// H12-weighted-list-in-layer.characterization.test.ts — H12 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status, type TraceFrame } from './harness'
import { animation, emitter, layer, singleLayer } from './fixtures'
import type { ParticleLayerOptions } from '../core/types'

export const status: Status = 'as-is'

const weighted = (weights: Array<number | undefined>) => ({
    selectionMode: 'random' as const,
    values: ['a', 'b', 'c'].map((value, i) => ({ value, weight: weights[i] })),
})

const burst = (particles: Partial<ParticleLayerOptions>, count: number, seed = 1): TraceFrame =>
    runTrace(singleLayer(particles, { emission: { count } }), { seed, frames: 1 }).last

const picks = (weights: Array<number | undefined>, count: number, seed = 1) =>
    burst({ texture: weighted(weights) }, count, seed)
        .particles.map((particle) => particle.texture)
        .join('')

const tally = (sequence: string) => ['a', 'b', 'c'].map((letter) => sequence.split(letter).length - 1)

describe('[H12] weighted list integrated in a layer', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H12] weights 1:3:6 over 1000 births pick 96, 293 and 611 times', () => {
        const sequence = picks([1, 3, 6], 1000)
        expect(tally(sequence)).toEqual([96, 293, 611])
        expect(sequence.slice(0, 20)).toBe('bccccabccacccbaccccb')
    })

    test('[H12] a missing weight is 1: it equals giving every item weight 1, or any equal weight', () => {
        const unweighted = picks([undefined, undefined, undefined], 12)
        expect(unweighted).toBe('acbcbaabbabb')
        expect(picks([1, 1, 1], 12)).toBe(unweighted)
        // The cumulative table is normalized by the total: equal weights are the same list.
        expect(picks([5, 5, 5], 12)).toBe(unweighted)
    })

    test('[H12] the seed decides the picks', () => {
        const first = picks([1, 3, 6], 30, 1)
        const second = picks([1, 3, 6], 30, 2)
        expect(first).toBe('bccccabccacccbaccccbcbccbccccc')
        expect(second).not.toBe(first)
        expect(second).toBe('ccbbcccbbbcbcbabcbccbccbcccbbb')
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
        expect(rotations).toEqual([1, 2, 2, 2, 2, 1, 1, 2])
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
        expect(perLayer).toEqual([122, 296, 582])
    })
})
