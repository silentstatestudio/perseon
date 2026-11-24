import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, runTrace, type Status } from './harness'
import { animation, emitter, layer, singleLayer, type ParameterSpec } from './fixtures'
import { setParameter } from './surface'

export const status: Status = 'changed' // a particle Linked value is evaluated in the values phase

const parameter = (id: string, value: ParameterSpec['value']): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 500 },
    value,
})

/**
 * A layer node that reads `id` and changes nothing: the wind factor, held at 1
 * (its default) with no wind declared.
 */
const layerReader = (id: string) => ({
    externalForces: {
        windFactor: {
            sourceParameterId: id,
            transferFunction: {
                points: [
                    { x: 0, y: 1 },
                    { x: 500, y: 1 },
                ],
                segmentBends: [0],
            },
        },
    },
})

/** Reads `id` as a rotation: 100 on a 0-500 domain gives 1 radian. */
const rotationReader = (id: string) => ({
    rotation: {
        value: {
            sourceParameterId: id,
            transferFunction: {
                points: [
                    { x: 0, y: 0 },
                    { x: 500, y: 5 },
                ],
                segmentBends: [0],
            },
        },
    },
})

const identity = {
    points: [
        { x: 0, y: 0 },
        { x: 500, y: 500 },
    ],
    segmentBends: [0],
}

describe('[D13] a particle-scope custom parameter in Linked mode', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D13] the config is accepted, play() works and so does the first pump: the particle holds the value', () => {
        // formerly: play() did not throw, but the first pump that spawned particles threw
        // "Particle-scope custom parameter 'lk' uses Linked mode, which is not yet supported at particle scope."
        const stage = createStage(
            singleLayer(
                {
                    ...rotationReader('lk'),
                    localParameters: [parameter('lk', { sourceParameterId: 'c', transferFunction: identity })],
                },
                {},
                { globalParameters: [parameter('c', 100)] },
            ),
        )

        expect(() => stage.play()).not.toThrow()
        const frame = stage.pump()
        expect(frame.particles).toHaveLength(1)
        expect(frame.particles[0].rotation).toBeCloseTo(1, 9)
    })

    test('[D13] a Linked particle local follows its source every tick', () => {
        const trace = runTrace(
            singleLayer(
                {
                    ...rotationReader('lk'),
                    localParameters: [parameter('lk', { sourceParameterId: 'c', transferFunction: identity })],
                },
                {},
                { globalParameters: [parameter('c', 100)] },
            ),
            { frames: 3, beforeFrame: (frame, playback) => frame === 3 && setParameter(playback, 'c', 200) },
        )
        expect(trace.frames[2].particles[0].rotation).toBeCloseTo(1, 9)
        expect(trace.frames[3].particles[0].rotation).toBeCloseTo(2, 9)
    })

    test('[D13] a cycle between particle locals is rejected on load, not on the first pump', () => {
        const link = (source: string) => ({ sourceParameterId: source, transferFunction: identity })
        const config = animation({
            emitters: [
                emitter({
                    particles: layer({
                        ...rotationReader('a'),
                        localParameters: [parameter('a', link('b')), parameter('b', link('a'))],
                    }),
                }),
            ],
        })
        expect(() => createStage(config)).toThrow(/cycle/i)
    })

    test('[D13] control: the same parameter Fixed does not throw', () => {
        // The reader makes the local register (format 2, D16); it does not change what is measured
        const stage = createStage(singleLayer({ ...layerReader('lk'), localParameters: [parameter('lk', 100)] }))
        stage.play()
        expect(stage.pump().particles).toHaveLength(1)
    })
})
