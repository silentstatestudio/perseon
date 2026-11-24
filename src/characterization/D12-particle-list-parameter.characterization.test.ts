import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer, type ParameterSpec } from './fixtures'

export const status: Status = 'changed' // the local's list memory belongs to the layer

const list = (selectionMode: 'ordered' | 'shuffle' | 'random') => ({
    values: [{ value: 10 }, { value: 20 }, { value: 30 }],
    selectionMode,
})

/** Four particles in one frame; their speed along +x is the particle parameter `pl`. */
const speedFromParameter = (selectionMode: 'ordered' | 'shuffle' | 'random') =>
    singleLayer(
        {
            kinetics: {
                velocity: {
                    angle: 0,
                    magnitude: {
                        sourceParameterId: 'pl',
                        transferFunction: {
                            points: [
                                { x: 0, y: 0 },
                                { x: 500, y: 500 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
            localParameters: [
                {
                    id: 'pl',
                    type: 'continuous',
                    label: 'pl',
                    domain: { min: 0, max: 500 },
                    value: list(selectionMode),
                } satisfies ParameterSpec,
            ],
        },
        { emission: { count: 4 } },
    )

describe('[D12] a particle-scope custom parameter that is a list', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D12] ordered: the list advances per particle [10, 20, 30, 10]', () => {
        // formerly: [10, 10, 10, 10] (the list memory belonged to the birth: always the first value).
        const trace = runTrace(speedFromParameter('ordered'), { frames: 1 })
        expect(trace.last.particles.map((particle) => particle.vx)).toEqual([10, 20, 30, 10])
    })

    test('[D12] control: the same ordered list on the field itself advances [10, 20, 30, 10]', () => {
        const trace = runTrace(
            singleLayer(
                { kinetics: { velocity: { angle: 0, magnitude: list('ordered') } } },
                { emission: { count: 4 } },
            ),
            { frames: 1 },
        )
        expect(trace.last.particles.map((particle) => particle.vx)).toEqual([10, 20, 30, 10])
    })

    test('[D12] shuffle deals a bag: the first three particles hold each value once (seed 1: [30, 10, 20, 10])', () => {
        // formerly: [30, 30, 10, 20] with seed 1 (it degenerated into a draw with repeats).
        const speeds = runTrace(speedFromParameter('shuffle'), { frames: 1 }).last.particles.map((p) => p.vx)
        expect(speeds.slice(0, 3).sort((a, b) => a - b)).toEqual([10, 20, 30])
        expect(speeds).toEqual([30, 10, 20, 10])
    })
})
