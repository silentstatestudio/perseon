// D27-emitter-move-moves-live-particles.characterization.test.ts — D27 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'
import { moveEmitter } from './surface'

export const status: Status = 'changed'

describe('[D27] moving the emitter at runtime', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D27] a live particle at rest stays where it was born when the emitter origin moves', () => {
        const trace = runTrace(singleLayer(), {
            frames: 5,
            beforeFrame: (frame, playback) => {
                if (frame === 3) moveEmitter(playback, 0, 100, 50)
            },
        })

        const positions = trace.frames.slice(1).map((frame) => [frame.particles[0].x, frame.particles[0].y])
        // formerly: [[0, 0], [0, 0], [100, 50], [100, 50], [100, 50]] — the emitter node took the particle along.
        expect(positions).toEqual([
            [0, 0],
            [0, 0],
            [0, 0],
            [0, 0],
            [0, 0],
        ])
        // The same particle all along.
        expect(trace.frames.every((frame) => frame.particles.length <= 1)).toBe(true)
        expect(trace.last.particles[0].id).toBe(0)
    })

    test('[D27] only the particles born after the move take the new origin', () => {
        const trace = runTrace(singleLayer({}, { emission: { rate: 50 } }), {
            frames: 6,
            beforeFrame: (frame, playback) => {
                if (frame === 4) moveEmitter(playback, 0, -30, 20)
            },
        })

        const before = new Set(trace.frames[3].particles.map((particle) => particle.id))
        expect(trace.frames[3].particles.every((particle) => particle.x === 0 && particle.y === 0)).toBe(true)
        const old = trace.last.particles.filter((particle) => before.has(particle.id))
        const fresh = trace.last.particles.filter((particle) => !before.has(particle.id))
        expect(old.length).toBeGreaterThan(2)
        expect(fresh.length).toBeGreaterThan(1)
        // formerly: every particle, old and new, was at (-30, 20).
        expect(old.every((particle) => particle.x === 0 && particle.y === 0)).toBe(true)
        expect(fresh.every((particle) => particle.x === -30 && particle.y === 20)).toBe(true)
    })
})
