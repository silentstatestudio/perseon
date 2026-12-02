// D25-lifecycle-inside-listener.characterization.test.ts — D25 is the file's id.
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { createStage, WORLD, type Status, type Stage } from './harness'
import { animation, emitter, layer } from './fixtures'
import { subscribe } from './surface'
import type { PerseonPlayback } from '../core/simulation/PerseonPlayback'

export const status: Status = 'changed'

// Five particles born together, dead together after 0.1 s: five `onDeath` in one tick.
// Timeline at 20 ms a frame: the burst is born on frame 1 with an age of 20 ms, and a particle is not drawn on
// the frame in which it completes its life (it is 0.02 × 5 = 0.1 s old at the end of frame 5), so it is on
// screen on frames 1 to 4 and dies, with its five `onDeath`, on frame 5.
const config = (simulateTime?: number) =>
    animation({
        events: ['gone'],
        emitters: [
            emitter({
                emission: { count: 5 },
                ...(simulateTime === undefined ? {} : { initialState: { simulateTime } }),
                particles: layer({ lifetime: 0.1, events: { gone: { particleTrigger: 'onDeath' } } }),
            }),
        ],
    })

// Formerly (status 'as-is'): a lifecycle operation from a listener applied on the spot, in the middle
// of the loop, and three of the cases below threw. Now it is queued and applied at the end of the
// tick (or of start()), in order, and the pool stays whole.

/** Play, subscribe `react` to every death, and return the pump that runs them. */
const dieInside = (react: (playback: PerseonPlayback) => void) => {
    const stage = createStage(config())
    const playback = stage.play()
    subscribe(playback, 'gone', () => react(playback))
    return { stage, playback, pump: () => stage.pump(20, 12) }
}

/** Particle objects the renderer holds live that appear more than once: a free-list item given out twice. */
const sharedLive = (stage: Stage) => {
    const live = stage.renderer.nodes.flatMap((root) =>
        root.children.flatMap((node) => node.groups.flatMap((group) => group.particles)),
    )
    return live.length - new Set(live).size
}

describe('[D25] lifecycle operations from a listener apply at the end of the tick', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D25] control: a listener that only counts sees the five deaths and nothing breaks', () => {
        const stage = createStage(config())
        const playback = stage.play()
        let fired = 0
        subscribe(playback, 'gone', () => fired++)

        stage.pump(20, 12)

        expect(fired).toBe(5)
        expect(stage.snapshot().particles).toHaveLength(0)
    })

    test('[D25] stop() inside onDeath does not throw: five deaths, stopped, nothing alive, five born again on start()', () => {
        // formerly: threw a TypeError
        let fired = 0
        const { stage, playback, pump } = dieInside((pb) => {
            fired++
            pb.stop()
        })

        expect(pump).not.toThrow()

        expect(fired).toBe(5)
        expect(playback.isRunning).toBe(false)
        expect(stage.snapshot().particles).toHaveLength(0)
        playback.start(true)
        stage.pump(20, 1)
        expect(stage.snapshot().particles).toHaveLength(5)
        expect(sharedLive(stage)).toBe(0)
    })

    test('[D25] reset() inside onDeath does not throw: the session begins again, nothing alive, five born on the next frame', () => {
        // formerly: threw a TypeError
        const { stage, playback, pump } = dieInside((pb) => pb.reset())

        expect(pump).not.toThrow()

        // formerly: isRunning false (reset() left the session stopped) and a start(true) was needed for
        // five to be born. Now it begins again and keeps running: the burst is reborn and, when it dies, restarts again.
        // formerly: 0 alive after the 12 pumps (a particle was still drawn on the frame it completed its life, so a
        // burst lasted 6 frames: born on 1, 7, 13). Now it lasts 5: the deaths are on frames 5 and 10 and the burst
        // born on frame 11 is alive on frame 12.
        expect(playback.isRunning).toBe(true)
        expect(stage.snapshot().particles).toHaveLength(5)
        expect(sharedLive(stage)).toBe(0)

        // The death frame itself: nothing alive, the session begun again, and five born on the next frame.
        const again = dieInside((pb) => pb.reset())
        again.stage.pump(20, 5)
        expect(again.playback.isRunning).toBe(true)
        expect(again.stage.snapshot().particles).toHaveLength(0)
        again.stage.pump(20, 1)
        expect(again.stage.snapshot().particles).toHaveLength(5)
        expect(sharedLive(again.stage)).toBe(0)
    })

    test('[D25] stop() then start() inside onDeath does not throw: ten deaths in all, running, no object shared', () => {
        // formerly: threw a TypeError
        let fired = 0
        const { stage, playback, pump } = dieInside((pb) => {
            fired++
            pb.stop()
            pb.start(true)
        })

        expect(pump).not.toThrow()

        // formerly: 0 alive (the deaths were on frames 6 and 12). Now the deaths are on frames 5 and 10 (ten
        // `onDeath` in all) and the burst restarted on frame 10 is born on 11 and alive on frame 12.
        expect(fired).toBe(10)
        expect(playback.isRunning).toBe(true)
        expect(stage.snapshot().particles).toHaveLength(5)
        expect(sharedLive(stage)).toBe(0)
    })

    describe('inside the warm-up of start()', () => {
        // A listener is attached to the playback the pool hands out before its start(): `prepare()` is the way
        // to have one on the object while the warm-up of start() runs. Formerly the listener went onto the
        // bus of the first playback after it was over, and the next `play()` ran its warm-up under it.
        // It reacts on the playback the event names, the one that owns the instance now.
        const pooled = (react: (playback: PerseonPlayback, nth: number) => void) => {
            const stage = createStage(config(0.5))
            const first = stage.play()
            stage.pump(20, 3)
            const second = stage.animation.prepare({ parent: WORLD })
            let fired = 0
            subscribe(second, 'gone', (event) => {
                fired++
                react(event.target, fired)
            })
            return { stage, first, second, fired: () => fired }
        }

        test('[D25] stop() from onDeath during the warm-up is kept: the session starts and is stopped when start() ends', () => {
            // formerly: the stop was lost and the session started anyway (isRunning true)
            const { stage, first, second, fired } = pooled((playback) => playback.stop())
            expect(first.isRunning).toBe(false)

            second.start(true)

            expect(fired()).toBe(5)
            expect(second.isRunning).toBe(false)
            expect(stage.snapshot().particles).toHaveLength(0)
            // Not "five born again": the burst (0.1 s of life) dies inside the 0.5 s warm-up of every start(), and
            // the listener of the playback is still there. What shows the stop is kept is that every start() ends stopped
            // and nothing is born after it.
            second.start(true)
            expect(fired()).toBe(10)
            expect(second.isRunning).toBe(false)
            stage.pump(20, 3)
            expect(stage.snapshot().particles).toHaveLength(0)
            expect(sharedLive(stage)).toBe(0)
        })

        test('[D25] reset() from onDeath during the warm-up does not throw: each one begins the session again, up to the deferral cap', () => {
            // formerly: threw a TypeError
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const { second, fired } = pooled((playback) => playback.reset())

            second.start(true)

            // formerly: fired 5 and isRunning false (reset() left the session stopped). Now each reset() begins
            // the session again, whose warm-up kills the burst and asks for another: the queue cuts it off with deferral:runaway.
            expect(fired()).toBeGreaterThan(5)
            expect(second.isRunning).toBe(true)
            expect(warn).toHaveBeenCalledWith(expect.stringContaining("asked from a playback's own tick"))
            warn.mockRestore()
            expect(() => createStage(config(0.5)).play()).not.toThrow()
        })

        test('[D25] stop() then start() from onDeath during the warm-up applies once start() ends and does not recurse', () => {
            // formerly: recursed until the stack overflowed (RangeError).
            // Only on the first death: a restart on every death would warm up, fire and queue again forever.
            const { stage, second, fired } = pooled((playback, nth) => {
                if (nth !== 1) return
                playback.stop()
                playback.start(true)
            })

            second.start(true)

            expect(fired()).toBe(10)
            expect(second.isRunning).toBe(true)
            stage.pump(20, 1)
            expect(sharedLive(stage)).toBe(0)
        })

        test('[D25] stop() then start() on every death of the warm-up stops at the limit of rounds with one warning', () => {
            // formerly: recursed until the stack overflowed (RangeError), the case this file characterized.
            // Now each restart's warm-up asks for another one: past MAX_DEFERRAL_ROUNDS the rest is
            // dropped with one `deferral:runaway` warning, and start() returns with the session running.
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            try {
                const { stage, second, fired } = pooled((playback) => {
                    playback.stop()
                    playback.start(true)
                })

                expect(() => second.start(true)).not.toThrow()

                expect(fired()).toBeGreaterThan(10)
                expect(second.isRunning).toBe(true)
                const runaway = warn.mock.calls.filter((call) => String(call[0]).includes('the rest was dropped'))
                expect(runaway).toHaveLength(1)
                stage.pump(20, 1)
                expect(sharedLive(stage)).toBe(0)
            } finally {
                warn.mockRestore()
            }
        })
    })
})
