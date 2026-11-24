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

    test('[D09] a Fixed rate of 50 emits 26 particles in 25 frames (control)', () => {
        const trace = runTrace(singleLayer({}, { emission: { rate: 50 } }), { frames: 25 })

        expect(birthsOf(trace)).toBe(26)
        expect(trace.last.particles).toHaveLength(26)
    })

    test('[D09] a Linked rate (source 50) emits like the Fixed control: 26 particles in 25 frames', () => {
        const trace = runTrace(
            singleLayer(
                {},
                { emission: { rate: linkTo('rateSource', 100) } },
                { globalParameters: [source('rateSource', 50)] },
            ),
            { frames: 25 },
        )

        // formerly: 0 births, every frame empty (the cycle closed on the first frame).
        expect(birthsOf(trace)).toBe(26)
        expect(trace.last.particles).toHaveLength(26)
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
