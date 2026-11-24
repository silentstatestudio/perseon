// D10-emitter-linked-session-values.characterization.test.ts — D10 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'

// Linked session nodes are evaluated in `beginSession`, after the locals.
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

const source = (id: string, value: number, max: number) => ({
    id,
    type: 'continuous' as const,
    label: id,
    domain: { min: 0, max },
    value,
})

/** Index of the first frame with a particle on screen. */
const firstFrameWithParticles = (trace: ReturnType<typeof runTrace>) =>
    trace.frames.findIndex((frame) => frame.particles.length > 0)

describe('[D10] startDelay / simulateTime / ensureAliveCount Linked', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D10] a Fixed startDelay of 0.2 s holds the first particle back until frame 11 (control)', () => {
        const trace = runTrace(singleLayer({}, { playback: { startDelay: 0.2 } }), { frames: 25 })

        expect(firstFrameWithParticles(trace)).toBe(11)
    })

    test('[D10] a Linked startDelay (source 0.2 s) holds the first particle back until frame 11, like the Fixed one', () => {
        const trace = runTrace(
            singleLayer(
                {},
                { playback: { startDelay: linkTo('delaySource', 1) } },
                { globalParameters: [source('delaySource', 0.2, 1)] },
            ),
            { frames: 25 },
        )

        // formerly: 1 (the Linked value was 0 on the first frame).
        expect(firstFrameWithParticles(trace)).toBe(11)
    })

    test('[D10] a Fixed simulateTime of 0.5 s warms up 25 particles before frame 0 (control)', () => {
        const trace = runTrace(singleLayer({}, { emission: { rate: 50 }, initialState: { simulateTime: 0.5 } }), {
            frames: 3,
        })

        expect(trace.frames[0].particles).toHaveLength(25)
    })

    test('[D10] a Linked simulateTime (source 0.5 s) warms up 25 particles before frame 0, like the Fixed one', () => {
        const trace = runTrace(
            singleLayer(
                {},
                { emission: { rate: 50 }, initialState: { simulateTime: linkTo('warmSource', 1) } },
                { globalParameters: [source('warmSource', 0.5, 1)] },
            ),
            { frames: 3 },
        )

        // formerly: frame 0 empty and 2 particles on frame 1.
        expect(trace.frames[0].particles).toHaveLength(25)
    })

    test('[D10] a Fixed ensureAliveCount of 5 has 5 particles at frame 0 (control)', () => {
        const trace = runTrace(singleLayer({}, { emission: { count: 0 }, initialState: { ensureAliveCount: 5 } }), {
            frames: 3,
        })

        expect(trace.frames[0].particles).toHaveLength(5)
    })

    test('[D10] a Linked ensureAliveCount (source 5) has 5 particles at frame 0, like the Fixed one', () => {
        const trace = runTrace(
            singleLayer(
                {},
                { emission: { count: 0 }, initialState: { ensureAliveCount: linkTo('aliveSource', 100) } },
                { globalParameters: [source('aliveSource', 5, 100)] },
            ),
            { frames: 3 },
        )

        // formerly: [0, 0, 0, 0].
        expect(trace.frames.map((frame) => frame.particles.length)).toEqual([5, 5, 5, 5])
    })

    test('[D10] a Linked startDelay reads a local that is itself Linked: it is evaluated after the locals', () => {
        // lag (local, playback scope) follows delaySource (0.2 s); startDelay follows lag.
        const trace = runTrace(
            singleLayer(
                {},
                { playback: { startDelay: linkTo('lag', 1) } },
                {
                    globalParameters: [
                        source('delaySource', 0.2, 1),
                        {
                            id: 'lag',
                            type: 'continuous',
                            label: 'lag',
                            domain: { min: 0, max: 1 },
                            value: linkTo('delaySource', 1),
                        },
                    ],
                },
            ),
            { frames: 25 },
        )

        expect(firstFrameWithParticles(trace)).toBe(11)
    })
})
