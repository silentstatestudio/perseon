import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, WORLD, type Stage } from '../../characterization/harness'
import { animation, emitter, layer, type ParameterSpec } from '../../characterization/fixtures'
import type { ParticleAnimationOptions, PointForceConfig } from '../types'
import type { Emitter } from './Emitter'
import type { PerseonPlayback } from './PerseonPlayback'
import { PerseonConfigError } from '../utils/PerseonConfigError'

/**
 * The operations deferred to the end of the tick. What these tests SUPPOSE is the following declaration:
 *
 *  - A lifecycle operation (`stop`, `start`, `reset`, `pause`, `release`, `destroy`) or a
 *    `set` (`option().set`, `param().set` and the shortcuts) asked of the instance that is in its
 *    tick is queued and applied at the end of that tick, in the order it was asked. "In its tick"
 *    is every `update()` and every `beginSession` inside `start()` (draws, arming, warm-up and
 *    `ensureAliveCount`): what was queued during `start()` is applied when `start()` ends, with
 *    the session already running. Whoever asks (a listener, `onInit`, `onUpdate`) does not matter.
 *  - Reads are immediate, and so is any operation on ANOTHER instance.
 *  - `stop()`, `reset()` and `release()` fire neither `onEmitStop` nor `onFinished` of the emitter.
 *
 * The free list of an emitter is the one internal read (`_pool`): a double entry in it is what these
 * tests probe, and the renderer cannot tell it before a particle is born twice.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

const local = (id: string, value: ParameterSpec['value']): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 10 },
    value,
    sampleScope: 'playback',
})

interface DeathsOptions {
    simulateTime?: number
    onInit?: () => void
    /** A stream instead of one burst: the session does not end by itself, and deaths keep coming. */
    repeating?: boolean
}

/**
 * Five particles born together, dead together after 0.1 s: five `onDeath` in one tick. Being a
 * burst, the session also ends by itself at that tick, unless `repeating`.
 */
const deaths = ({ simulateTime, onInit, repeating }: DeathsOptions = {}): ParticleAnimationOptions =>
    animation({
        events: ['gone'],
        globalParameters: [local('k', 2)],
        emitters: [
            emitter({
                id: 'a',
                emission: repeating === true ? { rate: 50 } : { count: 5 },
                ...(simulateTime === undefined ? {} : { initialState: { simulateTime } }),
                particles: layer({
                    id: 'main',
                    lifetime: 0.1,
                    events: { gone: { particleTrigger: 'onDeath' } },
                    ...(onInit === undefined ? {} : { onInit }),
                }),
            }),
        ],
    })

/** One emitter that never runs out. */
const endless = (onUpdate?: () => void): ParticleAnimationOptions =>
    animation({
        events: ['started', 'stopped', 'done'],
        emitters: [
            emitter({
                id: 'a',
                emission: { rate: 50 },
                eventBindings: {
                    started: { emitterTrigger: 'onEmitStart' },
                    stopped: { emitterTrigger: 'onEmitStop' },
                    done: { emitterTrigger: 'onFinished' },
                },
                particles: layer({ id: 'main', lifetime: 100, ...(onUpdate === undefined ? {} : { onUpdate }) }),
            } as never),
        ],
    })

let stages: Stage[] = []
const stageOf = (config: ParticleAnimationOptions): Stage => {
    const stage = createStage(config)
    stages.push(stage)
    return stage
}

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    warn.mockRestore()
    stages.forEach((stage) => stage.destroy())
    stages = []
})

/** The particle objects the renderer holds live, in all the groups of the stage. */
const liveObjects = (stage: Stage) =>
    stage.renderer.nodes.flatMap((root) => root.children.flatMap((node) => node.groups.flatMap((g) => g.particles)))

/** How many entries of the live list are one same object seen twice. */
const sharedLive = (stage: Stage) => {
    const live = liveObjects(stage)
    return live.length - new Set(live).size
}

/** The free list of the emitter, read from the inside: its length and how many entries repeat. */
const freeList = (playback: PerseonPlayback) => {
    const emitter = playback.instance.getEmitter('a') as Emitter
    const pool = (emitter as unknown as { _pool: { _items: unknown[]; totalSize: number } })._pool
    return {
        free: pool._items.length,
        duplicates: pool._items.length - new Set(pool._items).size,
        created: pool.totalSize,
    }
}

/** Subscribe `react` to every death of `playback`'s tick; returns how many deaths were heard. */
const onDeath = (playback: PerseonPlayback, react: (playback: PerseonPlayback, nth: number) => void) => {
    let fired = 0
    playback.on('gone', (event) => {
        fired++
        react(event.target, fired)
    })
    return () => fired
}

// ── 1. An operation on the instance in its tick waits for the end of the tick ─

describe('a lifecycle operation asked from a listener of the instance own tick', () => {
    test('stop() waits: inside the listener the playback still runs, after the tick it is stopped and whole', () => {
        const stage = stageOf(deaths())
        const playback = stage.play()
        const seen: boolean[] = []
        const fired = onDeath(playback, (pb, nth) => {
            if (nth === 1) {
                pb.stop()
                seen.push(pb.isRunning, pb.alive)
            }
        })

        stage.pump(20, 12)

        expect(seen).toEqual([true, true])
        expect(fired()).toBe(5)
        expect(playback.isRunning).toBe(false)
        expect(stage.snapshot().particles).toHaveLength(0)
        expect(freeList(playback)).toEqual({ free: 5, duplicates: 0, created: 5 })
    })

    test('stop() leaves the pool whole: the next start() reuses the five, none twice', () => {
        const stage = stageOf(deaths())
        const playback = stage.play()
        onDeath(playback, (pb) => pb.stop())
        stage.pump(20, 12)

        playback.start(true)
        stage.pump(20, 1)

        expect(stage.snapshot().particles).toHaveLength(5)
        expect(sharedLive(stage)).toBe(0)
        expect(freeList(playback).created).toBe(5)
    })

    test('reset() waits, and the session then begins again with the pool whole', () => {
        const stage = stageOf(deaths())
        const playback = stage.play()
        const fired = onDeath(playback, (pb) => pb.reset())

        // The burst is born in tick 1 and dies in tick 5; the session begun again at its end bursts in tick 6 and
        // dies in tick 10, and the third one bursts in tick 11.
        expect(() => stage.pump(20, 10)).not.toThrow()

        // Before, the reset left the session stopped: five deaths, `isRunning` false, and a start(true)
        // before five were born again. Now each reset begins the session again, like stop() then start().
        expect(fired()).toBe(10)
        expect(playback.isRunning).toBe(true)
        expect(stage.snapshot().particles).toHaveLength(0)
        expect(freeList(playback)).toEqual({ free: 5, duplicates: 0, created: 5 })
        stage.pump(20, 1)
        expect(stage.snapshot().particles).toHaveLength(5)
        expect(sharedLive(stage)).toBe(0)
    })

    test('stop() then start() on every death: ten deaths in all, a running session and a pool without repeats', () => {
        const stage = stageOf(deaths())
        const playback = stage.play()
        const fired = onDeath(playback, (pb) => {
            pb.stop()
            pb.start(true)
        })

        // Deaths in ticks 5 and 10, as for reset() above.
        expect(() => stage.pump(20, 10)).not.toThrow()

        // The `stop+start-inside-onDeath` case: the session restarted at the end of the
        // first tick of deaths ran its own five before the pumps ran out.
        expect(fired()).toBe(10)
        expect(playback.isRunning).toBe(true)
        expect(stage.snapshot().particles).toHaveLength(0)
        expect(freeList(playback)).toEqual({ free: 5, duplicates: 0, created: 5 })
        expect(sharedLive(stage)).toBe(0)
    })

    test('stop() from one event and start() from another of the same tick: both wait, and a new session runs after it', () => {
        const stage = stageOf(deaths())
        const playback = stage.play()
        const seen: boolean[] = []
        const fired = onDeath(playback, (pb, nth) => {
            if (nth === 1) pb.stop()
            if (nth === 2) {
                pb.start(true)
                // Neither has been applied yet: the session of this tick still runs.
                seen.push(pb.isRunning)
            }
        })

        // Up to the tick of the five deaths, and that tick alone.
        while (fired() === 0) stage.pump(20, 1)

        expect(fired()).toBe(5)
        expect(seen).toEqual([true])
        // The queue was [stop(), start()]: nothing cancelled, the session stopped and began again.
        expect(playback.alive).toBe(true)
        expect(playback.isRunning).toBe(true)
        expect(stage.snapshot().particles).toHaveLength(0)
        expect(freeList(playback)).toEqual({ free: 5, duplicates: 0, created: 5 })

        // The new session runs its own burst out of the same five.
        stage.pump(20, 1)
        expect(stage.snapshot().particles).toHaveLength(5)
        expect(freeList(playback)).toEqual({ free: 0, duplicates: 0, created: 5 })
        expect(sharedLive(stage)).toBe(0)
        stage.pump(20, 6)
        expect(fired()).toBe(10)
    })

    test('a listener that does nothing is the control: five deaths, the session ends by itself, the same pool', () => {
        const stage = stageOf(deaths())
        const playback = stage.play()
        const fired = onDeath(playback, () => undefined)

        stage.pump(20, 12)

        expect(fired()).toBe(5)
        expect(playback.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
        expect(freeList(playback)).toEqual({ free: 5, duplicates: 0, created: 5 })
    })

    test('the operations apply in the order they were asked: pause then start leaves it running, then pause paused', () => {
        // Before, `resume` then `pause`; a start() on the running playback would only warn now.
        const run = (operations: ('pause' | 'start')[]) => {
            const stage = stageOf(deaths({ repeating: true }))
            const playback = stage.play()
            onDeath(playback, (pb, nth) => {
                if (nth !== 1) return
                for (const operation of operations) pb[operation]()
            })
            stage.pump(20, 12)
            return playback.isPaused
        }

        expect(run(['pause', 'start'])).toBe(false)
        expect(run(['pause', 'start', 'pause'])).toBe(true)
    })

    test('destroy() waits: inside the listener the playback is not destroyed, after the tick it is', () => {
        const stage = stageOf(deaths({ repeating: true }))
        const playback = stage.play()
        const inside: boolean[] = []
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            pb.destroy()
            inside.push(pb.isDestroyed)
        })

        expect(() => stage.pump(20, 12)).not.toThrow()

        expect(inside).toEqual([false])
        expect(playback.isDestroyed).toBe(true)
        expect(playback.alive).toBe(false)
    })
})

describe('a set asked from a listener of the instance own tick', () => {
    test('the gravity shortcut waits: it reads the old value inside and the new one after the tick', () => {
        const stage = stageOf(deaths({ repeating: true }))
        const playback = stage.play()
        const inside: number[] = []
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            pb.gravity = 300
            inside.push(pb.gravity)
        })

        stage.pump(20, 12)

        expect(inside).toEqual([0])
        expect(playback.gravity).toBe(300)
    })

    test("option('externalForces.gravity').set waits and is applied at the end of the tick", () => {
        const stage = stageOf(deaths({ repeating: true }))
        const playback = stage.play()
        const handle = playback.option('externalForces.gravity')
        const inside: unknown[] = []
        onDeath(playback, (_, nth) => {
            if (nth !== 1) return
            handle.set(300)
            inside.push(handle.current, handle.overridden)
        })

        stage.pump(20, 12)

        expect(inside).toEqual([0, false])
        expect(handle.current).toBe(300)
        expect(handle.overridden).toBe(true)
    })

    test("param('k').set waits and is applied at the end of the tick", () => {
        const stage = stageOf(deaths({ repeating: true }))
        const playback = stage.play()
        const inside: unknown[] = []
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            pb.param('k').set(7)
            inside.push(pb.param('k').current)
        })

        stage.pump(20, 12)

        expect(inside).toEqual([2])
        expect(playback.param('k').current).toBe(7)
    })

    test('two sets of the same node apply in order: the last one wins', () => {
        const stage = stageOf(deaths({ repeating: true }))
        const playback = stage.play()
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            pb.param('k').set(7)
            pb.param('k').set(4)
        })

        stage.pump(20, 12)

        expect(playback.param('k').current).toBe(4)
    })
})

// ── 2. From onUpdate and onInit ─────────────────────────────────────────────

describe('a lifecycle operation asked from onUpdate', () => {
    test('stop() lets every particle of the tick be updated and stops the playback after it', () => {
        const ref: { target?: PerseonPlayback } = {}
        let calls = 0
        let runningAtTheLastCall: boolean | undefined
        const stage = stageOf(
            animation({
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { count: 3 },
                        particles: layer({
                            id: 'main',
                            onUpdate: () => {
                                calls++
                                ref.target?.stop()
                                runningAtTheLastCall = ref.target?.isRunning
                            },
                        }),
                    }),
                ],
            }),
        )
        const playback = stage.play()
        ref.target = playback

        expect(() => stage.pump(20, 1)).not.toThrow()

        expect(calls).toBe(3)
        expect(runningAtTheLastCall).toBe(true)
        expect(playback.isRunning).toBe(false)
        expect(stage.snapshot().particles).toHaveLength(0)
    })

    test('release() hands the instance back at the end of the tick, not in the middle of the loop', () => {
        const ref: { target?: PerseonPlayback } = {}
        let calls = 0
        const stage = stageOf(
            animation({
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { count: 3 },
                        particles: layer({
                            id: 'main',
                            onUpdate: () => {
                                calls++
                                ref.target?.release()
                            },
                        }),
                    }),
                ],
            }),
        )
        const playback = stage.play()
        ref.target = playback

        expect(() => stage.pump(20, 2)).not.toThrow()

        expect(calls).toBe(3)
        expect(playback.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
        expect(stage.snapshot().particles).toHaveLength(0)
    })
})

describe('an operation asked from onInit inside start()', () => {
    test('stop() during the warm-up is not lost: it applies when start() ends, with the session running', () => {
        const ref: { target?: PerseonPlayback } = {}
        const stage = stageOf(deaths({ simulateTime: 0.5, onInit: () => ref.target?.stop() }))
        const target = stage.animation.prepare({ parent: WORLD })
        ref.target = target

        expect(() => target.start(true)).not.toThrow()

        expect(target.isRunning).toBe(false)
        expect(stage.snapshot().particles).toHaveLength(0)
    })

    test('pause() during the warm-up applies when start() ends: the playback ends paused', () => {
        const ref: { target?: PerseonPlayback } = {}
        const stage = stageOf(deaths({ simulateTime: 0.5, onInit: () => ref.target?.pause() }))
        const target = stage.animation.prepare({ parent: WORLD })
        ref.target = target

        target.start(true)

        expect(target.isRunning).toBe(true)
        expect(target.isPaused).toBe(true)
    })

    test('a set during the warm-up applies when start() ends', () => {
        const ref: { target?: PerseonPlayback } = {}
        const stage = stageOf(deaths({ simulateTime: 0.5, onInit: () => ref.target?.param('k').set(9) }))
        const target = stage.animation.prepare({ parent: WORLD })
        ref.target = target
        expect(target.param('k').current).toBe(2)

        target.start(true)

        expect(target.param('k').current).toBe(9)
    })
})

// ── 3. D25 inside the warm-up of start() ────────────────────────────────────

describe('a lifecycle operation from onDeath during the warm-up of a play()', () => {
    /**
     * A recycled playback, prepared with a listener before its start(): the one the warm-up fires. Before,
     * the listener went onto the bus of the first playback once it was over, and `play()` ran under it.
     */
    const pooled = (react: (playback: PerseonPlayback, nth: number) => void) => {
        const stage = stageOf(deaths({ simulateTime: 0.5 }))
        const first = stage.play()
        stage.pump(20, 3)
        expect(first.alive).toBe(false)
        const second = stage.animation.prepare({ parent: WORLD })
        expect(second.instance).toBe(first.instance)
        let fired = 0
        second.on('gone', (event) => {
            fired++
            react(event.target, fired)
        })
        return { stage, second, fired: () => fired }
    }

    test('stop() is not lost: the session that start() began is stopped when it ends, with the pool whole', () => {
        const { stage, second, fired } = pooled((pb) => pb.stop())

        second.start(true)

        expect(fired()).toBe(5)
        expect(second.isRunning).toBe(false)
        expect(stage.snapshot().particles).toHaveLength(0)
        expect(freeList(second)).toEqual({ free: 5, duplicates: 0, created: 5 })
        // Not "five born again" after a new start(): the burst (0.1 s of life) dies inside the 0.5 s warm-up of
        // every start(), and the listener of the playback is still there. What shows the stop is kept is that every start()
        // ends stopped, nothing is born after it and the pool stays whole.
        second.start(true)
        expect(fired()).toBe(10)
        expect(second.isRunning).toBe(false)
        stage.pump(20, 3)
        expect(stage.snapshot().particles).toHaveLength(0)
        expect(freeList(second)).toEqual({ free: 5, duplicates: 0, created: 5 })
    })

    test('reset() does not throw: each one begins the session again, up to the cap, with the pool whole', () => {
        const { stage, second, fired } = pooled((pb) => pb.reset())

        second.start(true)

        // Before, the reset left the session reset and stopped: five deaths and `isRunning` false. Now each
        // reset begins the session again, whose warm-up kills the burst and asks for another: deferral:runaway.
        expect(fired()).toBeGreaterThan(5)
        expect(second.isRunning).toBe(true)
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("asked from a playback's own tick"))
        expect(freeList(second)).toEqual({ free: 5, duplicates: 0, created: 5 })
        stage.pump(20, 1)
        expect(sharedLive(stage)).toBe(0)
    })

    test('stop() then start() does not recurse: the queue is applied once start() ends, and the session runs', () => {
        // Only on the first death: a restart on EVERY death would warm up, fire and queue again forever,
        // by its own definition and not by the engine's.
        const { stage, second, fired } = pooled((pb, nth) => {
            if (nth !== 1) return
            pb.stop()
            pb.start(true)
        })

        second.start(true)

        expect(fired()).toBe(10)
        expect(second.isRunning).toBe(true)
        expect(freeList(second).duplicates).toBe(0)
        stage.pump(20, 1)
        expect(sharedLive(stage)).toBe(0)
    })
})

// ── 4. Release from onDeath ─────────────────────────────────────────────────

describe('release() from onDeath of the instance own tick', () => {
    test('the instance goes back to the pool at the end of the tick and the handle dies then, not before', () => {
        const stage = stageOf(deaths())
        const playback = stage.play()
        const inside: boolean[] = []
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            pb.release()
            inside.push(pb.alive)
        })

        expect(() => stage.pump(20, 12)).not.toThrow()

        expect(inside).toEqual([true])
        expect(playback.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
        expect(stage.animation.playbacks).toHaveLength(0)
        expect(stage.snapshot().particles).toHaveLength(0)
        expect(stage.renderer.nodes[0].parent).toBeUndefined()
    })

    test("finished answers { reason: 'released' } although the session was also about to end by itself", async () => {
        const stage = stageOf(deaths())
        const playback = stage.play()
        onDeath(playback, (pb) => pb.release())

        stage.pump(20, 12)

        await expect(playback.finished).resolves.toEqual({ reason: 'released' })
    })

    test('the next play() recycles it clean: the same instance, five particles, none shared, none new, no old listener', () => {
        const stage = stageOf(deaths())
        const first = stage.play()
        const instance = first.instance
        const fired = onDeath(first, (pb) => pb.release())
        stage.pump(20, 12)
        expect(fired()).toBe(5)

        const second = stage.play()
        stage.pump(20, 1)

        expect(second.instance).toBe(instance)
        expect(second.generation).toBe(first.generation + 1)
        expect(second.isRunning).toBe(true)
        expect(stage.snapshot().particles).toHaveLength(5)
        expect(sharedLive(stage)).toBe(0)
        expect(freeList(second)).toMatchObject({ duplicates: 0, created: 5 })
        // The listener of the first generation was discarded with it: the second one's deaths do not reach it.
        stage.pump(20, 12)
        expect(fired()).toBe(5)
        expect(stage.snapshot().particles).toHaveLength(0)
        expect(freeList(second)).toEqual({ free: 5, duplicates: 0, created: 5 })
    })
})

// ── 5. Reads and other instances are immediate ──────────────────────────────

describe('what is not an operation on the instance in its tick', () => {
    /** Another animation on the same ticker, one that does not end: its instance is never in its tick. */
    const neighbour = (stage: Stage) => stage.perseon.createAnimation(endless()).play({ parent: WORLD })

    test('reads are immediate inside the listener', () => {
        const stage = stageOf(deaths())
        const playback = stage.play()
        const seen: unknown[] = []
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            seen.push(pb.isRunning, pb.isPaused, pb.alive, pb.param('k').current, pb.gravity)
        })

        stage.pump(20, 12)

        expect(seen).toEqual([true, false, true, 2, 0])
    })

    test('stop() of another playback is immediate', () => {
        const stage = stageOf(deaths())
        const other = neighbour(stage)
        const playback = stage.play()
        const seen: boolean[] = []
        onDeath(playback, (_, nth) => {
            if (nth !== 1) return
            other.stop()
            seen.push(other.isRunning)
        })

        stage.pump(20, 12)

        expect(seen).toEqual([false])
    })

    test('a set on another playback is immediate', () => {
        const stage = stageOf(deaths())
        const other = neighbour(stage)
        const playback = stage.play()
        const seen: number[] = []
        onDeath(playback, (_, nth) => {
            if (nth !== 1) return
            other.gravity = 77
            seen.push(other.gravity)
        })

        stage.pump(20, 12)

        expect(seen).toEqual([77])
    })

    test('release() of another playback is immediate', () => {
        const stage = stageOf(deaths())
        const other = neighbour(stage)
        const playback = stage.play()
        const seen: boolean[] = []
        onDeath(playback, (_, nth) => {
            if (nth !== 1) return
            other.release()
            seen.push(other.alive)
        })

        stage.pump(20, 12)

        expect(seen).toEqual([false])
    })

    test('outside any tick an operation is immediate, as always', () => {
        const stage = stageOf(deaths())
        const playback = stage.play()

        playback.pause()
        expect(playback.isPaused).toBe(true)
        playback.start()
        expect(playback.isPaused).toBe(false)
        playback.gravity = 5
        expect(playback.gravity).toBe(5)
        playback.stop()
        expect(playback.isRunning).toBe(false)
    })
})

// ── 6. Emitter triggers at the cuts ─────────────────────────────────────────

describe('emitter triggers at the cuts (as today)', () => {
    type Cut = 'stop' | 'reset' | 'release'
    const CUTS: Cut[] = ['stop', 'reset', 'release']

    /** Play an endless emitter, count `onEmitStop` and `onFinished`, and make the cut `how`. */
    const cutAnd = (cut: Cut, how: 'outside the tick' | 'from onUpdate') => {
        const ref: { target?: PerseonPlayback } = {}
        let asked = false
        const stage = stageOf(
            endless(() => {
                if (how !== 'from onUpdate' || asked) return
                asked = true
                ref.target?.[cut]()
            }),
        )
        const playback = stage.play()
        ref.target = playback
        const heard: string[] = []
        ;['started', 'stopped', 'done'].forEach((name) => playback.on(name, () => heard.push(name)))

        stage.pump(20, 3)
        if (how === 'outside the tick') playback[cut]()
        stage.pump(20, 3)
        return heard
    }

    // Before, a reset() heard nothing either. It begins the session again now, and its emitter opens its
    // emission anew (`onEmitStart`), as at a start().
    const heardAt = (cut: Cut) => (cut === 'reset' ? ['started'] : [])

    CUTS.forEach((cut) => {
        test(`${cut}() outside the tick fires neither onEmitStop nor onFinished`, () => {
            expect(cutAnd(cut, 'outside the tick')).toEqual(heardAt(cut))
        })

        test(`${cut}() deferred from onUpdate fires neither onEmitStop nor onFinished`, () => {
            expect(cutAnd(cut, 'from onUpdate')).toEqual(heardAt(cut))
        })
    })
})

// ── 7. Order, owner and validation of what waits ────────────────────────────

describe('what waits for the end of the tick', () => {
    test('what the tick of a deferred start() asks is applied right after it, before the next of the queue', () => {
        // The restart's warm-up asks for k = 9 (onInit, once); the listener asked for k = 4 after the restart.
        // In order, 9 goes right after the start() that asked it and 4 after that: 4 is what stays.
        const armed = { on: false }
        const ref: { target?: PerseonPlayback } = {}
        const stage = stageOf(
            deaths({
                repeating: true,
                simulateTime: 0.05,
                onInit: () => {
                    // The births of the tick of the death come after it, past 0.1 s: only those of the restart's
                    // warm-up, within its 0.05 s, ask for 9.
                    if (!armed.on || (ref.target?.elapsedTotal ?? 0) > 0.06) return
                    armed.on = false
                    ref.target?.param('k').set(9)
                },
            }),
        )
        const playback = stage.play()
        ref.target = playback
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            pb.stop()
            armed.on = true
            pb.start(true)
            pb.param('k').set(4)
        })

        stage.pump(20, 12)

        expect(armed.on).toBe(false)
        expect(playback.param('k').current).toBe(4)
    })

    test('a set asked after release() in the same tick does not reach the next owner of the instance', () => {
        const stage = stageOf(deaths())
        const playback = stage.play()
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            pb.release()
            pb.gravity = 200
        })

        stage.pump(20, 12)
        expect(playback.alive).toBe(false)

        const next = stage.play()
        expect(next.instance).toBe(playback.instance)
        expect(next.gravity).toBe(0)
        expect(next.option('externalForces.gravity').overridden).toBe(false)
    })

    test('a set by the plain path waits too: gravity 100 to 200 reads 100 inside the listener and 200 after', () => {
        const stage = stageOf(deaths({ repeating: true }))
        const playback = stage.play()
        playback.gravity = 100
        const inside: number[] = []
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            pb.gravity = 200
            inside.push(pb.gravity)
        })

        stage.pump(20, 12)

        expect(inside).toEqual([100])
        expect(playback.gravity).toBe(200)
    })

    test('an invalid set throws where it was asked, inside the listener, and the valid ones still apply', () => {
        const stage = stageOf(deaths({ repeating: true }))
        const playback = stage.play()
        const errors: unknown[] = []
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            for (const invalid of [
                () => (pb.gravity = Number.NaN),
                () => pb.option('externalForces.gravity').set('strong' as never),
                () => pb.param('k').set({ bogus: true } as never),
            ]) {
                try {
                    invalid()
                } catch (error) {
                    errors.push(error)
                }
            }
            pb.param('k').set(7)
        })

        expect(() => stage.pump(20, 12)).not.toThrow()

        expect(errors).toHaveLength(3)
        errors.forEach((error) => expect(error).toBeInstanceOf(PerseonConfigError))
        expect(playback.gravity).toBe(0)
        expect(playback.param('k').current).toBe(7)
    })
})

// ── 8. A tick that throws, dependent operations, the limit ──────────────────

const FORCE: PointForceConfig = {
    id: 'p',
    name: 'P',
    position: { x: 10, y: 20 },
    mode: 'attract',
    strength: 100,
    radius: 100,
    falloff: 'none',
    enabled: true,
}

/** The warnings of the limit of rounds (`deferral:runaway`) printed so far. */
const runawayWarnings = () => warn.mock.calls.filter((call) => String(call[0]).includes('the rest was dropped'))

describe('the end of a tick a listener threw in', () => {
    test('what the listener asked before throwing is applied at the end of that tick, not by the next start()', () => {
        const stage = stageOf(deaths({ repeating: true }))
        const playback = stage.play()
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            pb.stop()
            throw new Error('host bug')
        })

        expect(() => stage.pump(20, 12)).toThrow('host bug')
        expect(playback.isRunning).toBe(false)

        playback.reset()
        playback.start(true)
        expect(playback.isRunning).toBe(true)
        stage.pump(20, 2)
        expect(playback.isRunning).toBe(true)
    })

    test('an operation that throws when applied does not keep the natural end of the session from being told', () => {
        const stage = stageOf(deaths())
        const playback = stage.play()
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            pb.param('k').set(3)
            // Behind another operation: checked whole when applied, and there is no point force 'nope'.
            pb.option('pointForces.nope.strength').set(5)
        })

        expect(() => stage.pump(20, 12)).toThrow(PerseonConfigError)

        expect(playback.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
    })
})

describe('operations of one tick that depend on each other', () => {
    test('addPointForce() then a set of the force it adds: both apply, as outside the tick', () => {
        const stage = stageOf(deaths({ repeating: true }))
        const playback = stage.play()
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            pb.addPointForce(FORCE)
            pb.option('pointForces.p.strength').set(50)
        })

        expect(() => stage.pump(20, 12)).not.toThrow()

        expect(playback.getPointForce('p')?.strength).toBe(50)
    })

    test('a set of a force not added yet throws in the listener, as outside the tick, and the add applies', () => {
        const stage = stageOf(deaths({ repeating: true }))
        const playback = stage.play()
        const errors: unknown[] = []
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            try {
                pb.option('pointForces.p.strength').set(50)
            } catch (error) {
                errors.push(error)
            }
            pb.addPointForce(FORCE)
        })

        expect(() => stage.pump(20, 12)).not.toThrow()

        expect(errors).toHaveLength(1)
        expect(errors[0]).toBeInstanceOf(PerseonConfigError)
        expect(playback.getPointForce('p')?.strength).toBe(100)
    })

    test('a set behind a removePointForce() of its force is checked when applied: it throws at the end of the tick', () => {
        const stage = stageOf(deaths({ repeating: true }))
        const playback = stage.play()
        playback.addPointForce(FORCE)
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            pb.removePointForce('p')
            pb.option('pointForces.p.strength').set(50)
        })

        expect(() => stage.pump(20, 12)).toThrow(PerseonConfigError)

        expect(playback.getPointForce('p')).toBeUndefined()
        expect(playback.option('pointForces.p.strength').overridden).toBe(false)
    })

    test('behind other operations, what does not depend on them is still checked in the act', () => {
        const stage = stageOf(deaths({ repeating: true }))
        const playback = stage.play()
        const errors: unknown[] = []
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            pb.param('k').set(3)
            for (const invalid of [
                () => (pb.gravity = Number.NaN),
                () => pb.option('externalForces.gravity').set('strong' as never),
                () => pb.param('k').set({ bogus: true } as never),
            ]) {
                try {
                    invalid()
                } catch (error) {
                    errors.push(error)
                }
            }
        })

        expect(() => stage.pump(20, 12)).not.toThrow()

        expect(errors).toHaveLength(3)
        errors.forEach((error) => expect(error).toBeInstanceOf(PerseonConfigError))
        expect(playback.param('k').current).toBe(3)
        expect(playback.gravity).toBe(0)
    })

    test('two addPointForce() in one tick: both wait, and both are there after it', () => {
        const stage = stageOf(deaths({ repeating: true }))
        const playback = stage.play()
        const inside: unknown[] = []
        onDeath(playback, (pb, nth) => {
            if (nth !== 1) return
            pb.addPointForce(FORCE)
            pb.addPointForce({ ...FORCE, id: 'q' })
            inside.push(pb.getPointForce('p'), pb.getPointForce('q'))
        })

        stage.pump(20, 12)

        expect(inside).toEqual([undefined, undefined])
        expect(playback.getPointForce('p')).toBeDefined()
        expect(playback.getPointForce('q')).toBeDefined()
    })
})

describe('the limit of rounds (MAX_DEFERRAL_ROUNDS)', () => {
    /** A recycled playback, prepared, whose warm-up fires `react` on every death of its start(). */
    const restartingWarmUp = (react: (playback: PerseonPlayback, nth: number) => void) => {
        const stage = stageOf(deaths({ simulateTime: 0.5 }))
        const first = stage.play()
        stage.pump(20, 3)
        const second = stage.animation.prepare({ parent: WORLD })
        expect(second.instance).toBe(first.instance)
        let fired = 0
        second.on('gone', (event) => {
            fired++
            react(event.target, fired)
        })
        return { stage, second, fired: () => fired }
    }

    test('a restart on every death of the warm-up stops at the limit: no throw, running, one warning, a whole pool', () => {
        const { second, fired } = restartingWarmUp((pb) => {
            pb.stop()
            pb.start(true)
        })

        expect(() => second.start(true)).not.toThrow()

        const playback = second
        // Five deaths per warm-up: play()'s, one restart per round of the 64 and the one past the limit (whose
        // asks are dropped), and the four restarts play()'s warm-up asked itself, which are still applied.
        expect(fired()).toBe(5 * (1 + 64 + 1 + 4))
        expect(playback.isRunning).toBe(true)
        expect(runawayWarnings()).toHaveLength(1)
        expect(freeList(playback)).toEqual({ free: 5, duplicates: 0, created: 5 })
    })

    test('the warning names the emitters, the event, the operations of the round and how to fix it', () => {
        const { second } = restartingWarmUp((pb) => {
            pb.stop()
            pb.start(true)
        })

        second.start(true)

        const [message] = runawayWarnings()[0] as [string]
        expect(message).toContain("emitters 'a'")
        expect(message).toContain("Its last event was 'gone'")
        expect(message).toContain('(stop() + start())')
        expect(message).toContain('more 64 times')
        expect(message).toContain('with a flag')
        expect(message).toContain('do not restart')
    })

    test('past the limit only what the operations asked goes: what was asked in the tick itself is applied', () => {
        const { second } = restartingWarmUp((pb, nth) => {
            pb.stop()
            pb.start(true)
            if (nth === 1) pb.param('k').set(7)
        })

        second.start(true)

        expect(runawayWarnings()).toHaveLength(1)
        expect(second.param('k').current).toBe(7)
    })
})
