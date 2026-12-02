import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, runTrace, type Status } from './harness'
import { animation, emitter, singleLayer, type ParameterSpec } from './fixtures'
import { readEmitterParameter, readParameter } from './surface'
import { PerseonPlayback } from '../core/simulation/PerseonPlayback'
import { FakeRenderer, FakeTicker } from '../core/testing'

// Particle fields and locals (chain a→b→c) are evaluated in topological order, with this tick's values.
// Every case that changed carries a `formerly` comment.
export const status: Status = 'changed'

/** Identity transfer curve over [0, 500]: the link reads its source verbatim. */
const identity = {
    points: [
        { x: 0, y: 0 },
        { x: 500, y: 500 },
    ],
    segmentBends: [0],
}
const unit = {
    points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
    ],
    segmentBends: [0],
}

const parameter = (id: string, value: ParameterSpec['value']): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 500 },
    value,
})

/** The chain a → b → c = 100, declared in the order of `order` ('abc' or 'cba'). */
const chain = (order: string): ParameterSpec[] => {
    const all: Record<string, ParameterSpec> = {
        a: parameter('a', { sourceParameterId: 'b', transferFunction: identity }),
        b: parameter('b', { sourceParameterId: 'c', transferFunction: identity }),
        c: parameter('c', 100),
    }
    return order.split('').map((id) => all[id])
}

/**
 * An emitter node that reads `id` and changes nothing: the repeat interval,
 * written every tick as 0, which is its default.
 */
const emitterReader = (id: string) => ({
    playback: {
        interval: {
            sourceParameterId: id,
            transferFunction: {
                points: [
                    { x: 0, y: 0 },
                    { x: 500, y: 0 },
                ],
                segmentBends: [0],
            },
        },
    },
})

describe('[D11] the order Linked values are evaluated in', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D11] global chain a→b→c=100 declared abc: a is already 100 right after play()', () => {
        // Topological order in beginSession.
        // formerly: a was 0 after play() and 100 only on frame 2 (b: 0, 100, 100).
        const stage = createStage(animation({ globalParameters: chain('abc') }))
        const playback = stage.play()
        const read = () => [readParameter(playback, 'a'), readParameter(playback, 'b')]

        expect(read()).toEqual([100, 100])
        stage.pump()
        expect(read()).toEqual([100, 100])
        stage.pump()
        expect(read()).toEqual([100, 100])
    })

    test('[D11] global chain declared cba gives the same values as abc, after play() and every frame', () => {
        // formerly: they only matched from frame 1.
        const stage = createStage(animation({ globalParameters: chain('cba') }))
        const playback = stage.play()

        expect([readParameter(playback, 'a'), readParameter(playback, 'b')]).toEqual([100, 100])
        stage.pump()
        expect([readParameter(playback, 'a'), readParameter(playback, 'b')]).toEqual([100, 100])
    })

    test('[D11] emitter chain: abc and cba give the same values, with no frame of lag', () => {
        // Topological order when the emitter cycle is built.
        // formerly: abc gave [0, 100] after the first frame and a = 100 only on the second; cba, [100, 100].
        // The reader makes the local register (format 2, D16); it does not change what is measured
        for (const order of ['abc', 'cba']) {
            const stage = createStage(
                animation({ emitters: [emitter({ ...emitterReader('a'), localParameters: chain(order) })] }),
            )
            const playback = stage.play()
            const read = () => [readEmitterParameter(playback, 0, 'a'), readEmitterParameter(playback, 0, 'b')]
            expect(read()).toEqual([100, 100])
            stage.pump()
            expect(read()).toEqual([100, 100])
            stage.pump()
            expect(read()).toEqual([100, 100])
        }
    })

    test('[D11] between particle fields it depends on compile order: rotation reads the previous alpha', () => {
        // rotation is compiled before alpha: linked to it, it sees last tick's value.
        const trace = runTrace(
            singleLayer({
                alpha: { value: 1, velocity: -0.5 },
                rotation: { value: { sourceParameterId: 'alpha', transferFunction: unit } },
            }),
            { frames: 2 },
        )
        const [first, second] = [trace.frames[1].particles[0], trace.frames[2].particles[0]]
        expect(first.alpha).toBeCloseTo(0.99, 10)
        expect(first.rotation).toBeCloseTo(1, 10) // the initial alpha, not this tick's
        expect(second.alpha).toBeCloseTo(0.98, 10)
        expect(second.rotation).toBeCloseTo(0.99, 10)
    })

    test('[D11] the reverse link (alpha on an integrated rotation) sees the previous tick, as the integration runs after', () => {
        // Integrated values are read with the previous tick's value (integration is phase C, after phase B).
        // formerly: first.alpha 0.99 and second.alpha 0.98 (alpha saw this very tick's value).
        const trace = runTrace(
            singleLayer({
                rotation: { value: 1, velocity: -0.5 },
                alpha: { value: { sourceParameterId: 'rotation', transferFunction: unit } },
            }),
            { frames: 2 },
        )
        const [first, second] = [trace.frames[1].particles[0], trace.frames[2].particles[0]]
        expect(first.rotation).toBeCloseTo(0.99, 10)
        expect(first.alpha).toBeCloseTo(1, 10)
        expect(second.alpha).toBeCloseTo(0.99, 10)
    })

    test('[D11] a field linked to a position integrated by another block reads the previous tick (scale on positionX)', () => {
        // Integration (phase C) comes after the live bases (phase B).
        // formerly: scaleX 2 and 4 (kinetics was compiled first and scale saw the already integrated x).
        const trace = runTrace(
            singleLayer({
                kinetics: { position: { x: 0, y: 0 }, velocity: { angle: 0, magnitude: 100 } },
                scale: { value: { sourceParameterId: 'positionX', transferFunction: identity } },
            }),
            { frames: 2 },
        )
        const [first, second] = [trace.frames[1].particles[0], trace.frames[2].particles[0]]
        expect(first.x).toBeCloseTo(2, 10)
        expect(first.scaleX).toBeCloseTo(0, 10)
        expect(second.x).toBeCloseTo(4, 10)
        expect(second.scaleX).toBeCloseTo(2, 10)
    })

    test('[D11] inside kinetics, an acceleration linked to positionX reads the previous tick', () => {
        // The live acceleration is in phase B, before the position is integrated.
        // formerly: vx 100.04 and 100.120016, x 2 and 4.0008 (the acceleration read the already integrated x).
        const trace = runTrace(
            singleLayer({
                kinetics: {
                    position: { x: 0, y: 0 },
                    velocity: { angle: 0, magnitude: 100 },
                    acceleration: {
                        angle: 0,
                        magnitude: { sourceParameterId: 'positionX', transferFunction: identity },
                    },
                },
            }),
            { frames: 2 },
        )
        const [first, second] = [trace.frames[1].particles[0], trace.frames[2].particles[0]]
        expect(first.x).toBeCloseTo(2, 10)
        expect(first.vx).toBeCloseTo(100, 10)
        // The step is a → v → x, and x advances by the mean of the velocities at the start and at the
        // end of the step. a_2 = x_1 = 2, so v_2 = 100 + 2 · 0.02 = 100.04 (half the impulse before
        // the damping and half after, which add up to a · dt as there is no damping), from u_2 = 100:
        // x_2 = 2 + ½ · (100 + 100.04) · 0.02 = 4.0004.
        // formerly: x_2 = 4 (explicit Euler: x before v), then 4.0008 (x advanced by v_2 alone).
        expect(second.x).toBeCloseTo(4.0004, 10)
        expect(second.vx).toBeCloseTo(100.04, 10)
    })

    test('[D11] a cycle between live particle fields is a load error that names its path', () => {
        // The topological order of phase B rejects the cycle on load.
        // formerly: it loaded, and each field read the other's value depending on compile order.
        const cyclic = singleLayer({
            rotation: { value: { sourceParameterId: 'alpha', transferFunction: unit } },
            alpha: { value: { sourceParameterId: 'rotation', transferFunction: unit } },
        })
        const path = /rotation\.value -> alpha\.value -> rotation\.value/
        expect(() => createStage(cyclic)).toThrow(path)
        expect(() => new PerseonPlayback(cyclic, new FakeRenderer(), new FakeTicker())).toThrow(path)
    })

    test('[D11] rotation linked to a live alpha reads the alpha of this very tick, whichever block is declared first', () => {
        // alpha is a live base and comes first in the topological order.
        // formerly: rotation 1, 0.002, 0.004 (it read the previous tick's alpha; the first, the initial one).
        const rotationFirst = singleLayer({
            lifetime: 10,
            rotation: { value: { sourceParameterId: 'alpha', transferFunction: unit } },
            alpha: { value: { sourceParameterId: 'lifeProgress', transferFunction: unit } },
        })
        const alphaFirst = singleLayer({
            lifetime: 10,
            alpha: { value: { sourceParameterId: 'lifeProgress', transferFunction: unit } },
            rotation: { value: { sourceParameterId: 'alpha', transferFunction: unit } },
        })
        for (const config of [rotationFirst, alphaFirst]) {
            const trace = runTrace(config, { frames: 3 })
            for (const k of [1, 2, 3]) {
                const particle = trace.frames[k].particles[0]
                expect(particle.alpha).toBeCloseTo(0.002 * k, 10)
                expect(particle.rotation).toBeCloseTo(0.002 * k, 10)
            }
        }
    })
})
