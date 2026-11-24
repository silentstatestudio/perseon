import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { animation, emitter, layer, singleLayer, type ParameterSpec } from './fixtures'

// formerly 'as-is' (the emitter or layer that declared it drew the Range even if nobody read it)
// In format 2 the local is declared at the root and the adapter only registers it for its readers.
export const status: Status = 'changed'

const range = (id: string): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 500 },
    value: { min: 0, max: 10 },
})

/** Random speed: a change in the draw order shows in the numbers. */
const velocity = { angle: 0, magnitude: { min: 0, max: 400 } }
const speeds = (trace: ReturnType<typeof runTrace>) => trace.last.particles.map((particle) => particle.vx)

/** Today's draws without any declaration: what each test compares against. */
const baseline = () =>
    speeds(runTrace(singleLayer({ kinetics: { velocity } }, { emission: { count: 3 } }), { frames: 1 }))

describe('[D16] sampling a Range parameter nothing reads', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D16] baseline: three particles with a random speed, seed 1', () => {
        const trace = runTrace(singleLayer({ kinetics: { velocity } }, { emission: { count: 3 } }), { frames: 1 })
        const [first, second, third] = speeds(trace)
        for (const speed of [first, second, third]) {
            expect(speed).toBeGreaterThanOrEqual(0)
            expect(speed).toBeLessThanOrEqual(400)
        }
        expect(new Set([first, second, third]).size).toBe(3)
        expect(baseline()).toEqual([first, second, third])
    })

    test('[D16] a particle-scope Range declared by the layer but never read does not shift any draw', () => {
        const trace = runTrace(
            singleLayer({ kinetics: { velocity }, localParameters: [range('unread')] }, { emission: { count: 3 } }),
            { frames: 1 },
        )
        // formerly: the first the same, the second and third shifted
        expect(speeds(trace)).toEqual(baseline())
    })

    test('[D16] a Fixed one does not draw: the baseline sequence stays', () => {
        const trace = runTrace(
            singleLayer(
                { kinetics: { velocity }, localParameters: [{ ...range('unread'), value: 7 }] },
                { emission: { count: 3 } },
            ),
            { frames: 1 },
        )
        expect(speeds(trace)).toEqual(baseline())
    })

    test('[D16] with two layers, a Range declared by each and read by neither draws nothing', () => {
        const twoLayers = (declare: boolean) =>
            animation({
                emitters: [
                    emitter({
                        emission: { count: 2 },
                        particles: {
                            selectionMode: 'ordered',
                            values: [
                                {
                                    value: layer({
                                        kinetics: { velocity },
                                        localParameters: declare ? [range('unreadA')] : [],
                                    }),
                                },
                                {
                                    value: layer({
                                        kinetics: { velocity },
                                        localParameters: declare ? [range('unreadB')] : [],
                                    }),
                                },
                            ],
                        },
                    }),
                ],
            })

        const without = runTrace(twoLayers(false), { frames: 1 })
        const declared = runTrace(twoLayers(true), { frames: 1 })
        expect(without.last.particles.map((particle) => particle.group)).toEqual([0, 1])
        // formerly: the second layer's particle was shifted
        expect(speeds(declared)).toEqual(speeds(without))
    })

    test('[D16] an emitter-scope Range that no one reads does not shift even the first particle', () => {
        const trace = runTrace(
            singleLayer({ kinetics: { velocity } }, { emission: { count: 3 }, localParameters: [range('unreadE')] }),
            { frames: 1 },
        )
        // formerly: the first particle was already shifted
        expect(speeds(trace)).toEqual(baseline())
    })

    test('[D16] a Range that a layer does read still draws: the speeds move', () => {
        const identity = {
            points: [
                { x: 0, y: 0 },
                { x: 500, y: 1 },
            ],
            segmentBends: [0],
        }
        const trace = runTrace(
            singleLayer(
                {
                    kinetics: { velocity },
                    rotation: { value: { sourceParameterId: 'read', transferFunction: identity } },
                    localParameters: [range('read')],
                },
                { emission: { count: 3 } },
            ),
            { frames: 1 },
        )
        expect(speeds(trace)).not.toEqual(baseline())
        trace.last.particles.forEach((particle) => {
            expect(particle.rotation).toBeGreaterThanOrEqual(0)
            expect(particle.rotation).toBeLessThanOrEqual(1)
        })
    })
})
