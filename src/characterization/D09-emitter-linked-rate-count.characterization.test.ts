// D09-emitter-linked-rate-count.characterization.test.ts — D09 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'

// Emitter Linked values are evaluated before the scheduler runs.
// Every case that changed carries a `formerly` comment.
export const status: Status = 'changed'

/** Identity curve over [0, max]: the Linked value is the source verbatim. */
const linkTo = (sourceParameterId: string, max: number) => ({
    sourceParameterId,
    transferFunction: {
        points: [
            { x: 0, y: 0 },
            { x: max, y: max },
        ],
        segmentBends: [0],
    },
})

const source = (id: string, value: number) => ({
    id,
    type: 'continuous' as const,
    label: id,
    domain: { min: 0, max: 100 },
    value,
})

/** Particles that ever appeared on screen (ids are birth order). */
const birthsOf = (trace: ReturnType<typeof runTrace>) =>
    trace.frames.reduce((total, frame) => Math.max(total, ...frame.particles.map((particle) => particle.id + 1)), 0)

describe('[D09] rate / count Linked on the emitter', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D09] a Fixed rate of 50 emits 25 particles in 25 frames (control)', () => {
        const trace = runTrace(singleLayer({}, { emission: { rate: 50 } }), { frames: 25 })

        // formerly: 26 (the first particle of the cycle was born primed, on top of the 25 the clock gives).
        // Derived: a rate of 50 gives the instants k / 50 = 0, 0.02, 0.04 … 0.48 inside 25 frames of 20 ms
        // (0.5 s). The one at 0.5 s falls on the end of frame 25, so it belongs to frame 26; the one at 0 is
        // born on frame 1 (nothing is born with an age of 0). That is k = 0 … 24: 25 particles, one a frame.
        expect(birthsOf(trace)).toBe(25)
        expect(trace.last.particles).toHaveLength(25)
    })

    test('[D09] a cycle of 0.2 s at a rate of 50 emits the same 10 particles at 30, 60 and 144 steps a second', () => {
        // Derived: the instants k / 50 that fit in 0.2 s are 0 … 0.18 (the one at 0.2 s is not of the cycle):
        // k = 0 … 9, 10 particles, whatever the size of the step.
        for (const hz of [30, 60, 144]) {
            const trace = runTrace(singleLayer({}, { emission: { rate: 50, duration: 0.2 } }), {
                frames: Math.ceil(0.3 * hz),
                deltaMS: 1000 / hz,
            })
            expect(birthsOf(trace)).toBe(10)
        }
    })

    test('[D09] a Linked rate (source 50) emits like the Fixed control: 25 particles in 25 frames', () => {
        const trace = runTrace(
            singleLayer(
                {},
                { emission: { rate: linkTo('rateSource', 100) } },
                { globalParameters: [source('rateSource', 50)] },
            ),
            { frames: 25 },
        )

        // formerly: 0 births, every frame empty (the cycle closed on the first frame); and, once it emitted, 26
        // like the control of the time. The same derivation as the control: k = 0 … 24, 25 particles.
        expect(birthsOf(trace)).toBe(25)
        expect(trace.last.particles).toHaveLength(25)
    })

    test('[D09] a Linked count (source 3) emits 3 on frame 1, like the Fixed control', () => {
        const linked = runTrace(
            singleLayer(
                {},
                { emission: { count: linkTo('countSource', 100) } },
                { globalParameters: [source('countSource', 3)] },
            ),
            { frames: 10 },
        )
        const fixed = runTrace(singleLayer({}, { emission: { count: 3 } }), { frames: 10 })

        // formerly: 0 births.
        expect(linked.frames[1].particles).toHaveLength(3)
        expect(birthsOf(linked)).toBe(3)
        expect(fixed.frames[1].particles).toHaveLength(3)
        expect(birthsOf(fixed)).toBe(3)
    })
})
