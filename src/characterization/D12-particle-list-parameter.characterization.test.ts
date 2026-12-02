import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer, type ParameterSpec } from './fixtures'

export const status: Status = 'changed' // the local's list memory belongs to the layer

const list = (selectionMode: 'ordered' | 'shuffle' | 'random') => ({
    values: [{ value: 10 }, { value: 20 }, { value: 30 }],
    selectionMode,
})

/** `count` particles (four by default) in one frame; their speed along +x is the particle parameter `pl`. */
const speedFromParameter = (selectionMode: 'ordered' | 'shuffle' | 'random', count = 4) =>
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
        { emission: { count } },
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

    test('[D12] shuffle deals a bag: the first three particles hold each value once (seed 1: [20, 30, 10, 10])', () => {
        // formerly: [30, 30, 10, 20] with seed 1 (it degenerated into a draw with repeats).
        // formerly: [30, 10, 20, 10] with seed 1, while one stream per emitter fed every draw; now each
        // particle draws from its own seed, so the particle that refills the bag and the order it deals change.
        const speeds = runTrace(speedFromParameter('shuffle'), { frames: 1 }).last.particles.map((p) => p.vx)
        // Derived invariant, independent of the recorded numbers: the bag belongs to the layer, not to the
        // particle, so every run of three births holds each value exactly once; the fourth starts a new bag.
        expect(speeds.slice(0, 3).sort((a, b) => a - b)).toEqual([10, 20, 30])
        expect([10, 20, 30]).toContain(speeds[3])
        expect(speeds).toEqual([20, 30, 10, 10])
    })

    test('[D12] shuffle: every bag of three holds each value once, whatever the frame length', () => {
        // Derived invariant over 30 births (ten bags), and the same particle number gets the same value at
        // 20 ms and at 1000 / 60 ms frames.
        const at = (deltaMS: number) =>
            runTrace(speedFromParameter('shuffle', 30), { frames: 1, deltaMS }).last.particles.map((p) => p.vx)
        const speeds = at(20)
        for (let bag = 0; bag < 10; bag++) {
            expect(speeds.slice(bag * 3, bag * 3 + 3).sort((a, b) => a - b)).toEqual([10, 20, 30])
        }
        expect(at(1000 / 60)).toEqual(speeds)
    })
})
