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
        // formerly (as it stood before the births moved to their exact instants): 7, the first particle of each
        // cycle born primed on top of the ones the clock gives.
        // Derived: the three cycles open at 0, 0.3 and 0.6 s (0.2 s of emission + 0.1 s between them) and each
        // gives rate × duration = 10 × 0.2 = 2 particles (instants 0 and 0.1 after the opening): 3 × 2 = 6,
        // the last one at 0.7 s, inside the 40 frames (0.8 s).
        expect(birthsOf(patched)).toBe(6)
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

    test('[D22] a config that does not declare rate: spawnRate = 10 survives every re-arming (6 births in 3 cycles)', () => {
        const trace = runTrace(cycles({}), {
            frames: 40,
            beforeFrame: (frame, playback) => {
                if (frame === 1) setEmission(playback, 0, 'emission.rate', 10)
            },
        })

        // formerly: 7. Derived as in the first case: 3 cycles × (10 × 0.2 s) = 6.
        expect(birthsOf(trace)).toBe(6)
    })

    test('[D22] a rate of 10 for 0.2 s emits the same 2 particles per cycle at 30, 60 and 144 steps a second', () => {
        // Derived: the instants 0 and 0.1 s of each of the three cycles (opening at 0, 0.3 and 0.6 s), whatever the step.
        for (const hz of [30, 60, 144]) {
            const trace = runTrace(cycles({ rate: 10 }), { frames: Math.ceil(0.8 * hz), deltaMS: 1000 / hz })
            expect(birthsOf(trace)).toBe(6)
        }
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

        // formerly: 12 and 26 (the first particle of the cycle was born primed, on top of the ones the clock gives).
        // Derived: a cycle of 0.2 s at 50 a second gives the instants k / 50 for k = 0 … 9 (the one at 0.2 s is not
        // of the cycle): 10 births. At 0.5 s, k = 0 … 24: 25 births, the last one at 0.48 s (frame 25 of 30).
        expect(birthsOf(control)).toBe(10)
        expect(birthsOf(buffed)).toBe(25)
    })
})
