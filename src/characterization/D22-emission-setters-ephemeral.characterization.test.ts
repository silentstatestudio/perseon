// D22-emission-setters-ephemeral.characterization.test.ts — D22 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'
import { setEmission } from './surface'

// D22 changed in two steps. First, `rate`/`duration` are read on the tick: a setter takes
// effect on the next tick, also in the middle of a cycle. Second, they became persistent
// (`set`: the next re-arming and a `reset()` no longer restore the config). Every case that
// changed carries a `formerly` comment.
export const status: Status = 'changed'

/** Particles that ever appeared on screen (ids are birth order). */
const birthsOf = (trace: ReturnType<typeof runTrace>) =>
    trace.frames.reduce((total, frame) => Math.max(total, ...frame.particles.map((particle) => particle.id + 1)), 0)

/** Three cycles of 0.2 s of emission with 0.1 s between them; short-lived particles. */
const cycles = (emission: { rate?: number }) =>
    singleLayer({ lifetime: 0.1 }, { emission: { ...emission, duration: 0.2 }, playback: { repeat: 2, interval: 0.1 } })

describe('[D22] emission setters at runtime', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D22] a config that declares rate 50: spawnRate = 10 survives every re-arming, like one that does not declare it', () => {
        const patched = runTrace(cycles({ rate: 50 }), {
            frames: 40,
            beforeFrame: (frame, playback) => {
                if (frame === 1) setEmission(playback, 0, 'emission.rate', 10)
            },
        })

        // formerly: 23 births (the first cycle with 1 and the next two with the config's 50, 11 each)
        // and, from the second cycle on, the same live particles as the control without a setter.
        expect(birthsOf(patched)).toBe(7)
    })

    test('[D22] spawnRate = 10 survives a reset() that begins the session again', () => {
        const born = (rate: number, thin: boolean) => {
            const stage = createStage(singleLayer({ lifetime: 0.1 }, { emission: { rate, duration: 0.2 } }))
            // formerly: play({ emit: false }), reset() and start(true); reset() left the session stopped. Now it
            // begins again with the emit of its start(), and a later start(true) would do nothing.
            const playback = stage.play()
            if (thin) setEmission(playback, 0, 'emission.rate', 10)
            playback.reset()
            const frames = [stage.snapshot()]
            for (let i = 0; i < 20; i++) frames.push(stage.pump(20))
            return frames.reduce((total, frame) => Math.max(total, ...frame.particles.map((p) => p.id + 1)), 0)
        }

        // formerly: reset() restored the config's 50 and as many were born as in `born(50, false)`.
        expect(born(50, true)).toBe(born(10, false))
        expect(born(50, true)).toBeLessThan(born(50, false))
    })

    test('[D22] a config that does not declare rate: spawnRate = 10 survives every re-arming (7 births in 3 cycles)', () => {
        const trace = runTrace(cycles({}), {
            frames: 40,
            beforeFrame: (frame, playback) => {
                if (frame === 1) setEmission(playback, 0, 'emission.rate', 10)
            },
        })

        expect(birthsOf(trace)).toBe(7)
    })

    test('[D22] spawnDuration changed during the cycle lengthens the cycle in course', () => {
        const config = singleLayer({ lifetime: 0.05 }, { emission: { rate: 50, duration: 0.2 } })
        const control = runTrace(config, { frames: 30 })
        const buffed = runTrace(config, {
            frames: 30,
            beforeFrame: (frame, playback) => {
                if (frame === 5) setEmission(playback, 0, 'emission.duration', 0.5)
            },
        })

        // The 0.2 s cycle ends on frame 11 (12 births, the first one on frame 0); at 0.5 s it ends on frame 26.
        expect(birthsOf(control)).toBe(12)
        expect(birthsOf(buffed)).toBe(26)
    })
})
