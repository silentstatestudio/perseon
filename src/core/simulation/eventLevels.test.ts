import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { WORLD } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { testAllocation } from '../../testSupport/allocation'
import { garbageCollector } from '../../testSupport/garbageCollector'
import { FakeRenderer, FakeTicker } from '../testing'
import type { DiagnosticsPolicy } from '../utils/diagnostics'
import type { ParticleAnimationOptions, ParticleSnapshot, PerseonEvent } from '../types'
import { PerseonIntegration } from './PerseonIntegration'
import type { PerseonAnimation } from './PerseonAnimation'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * Events in three levels with the copy of the particle (`PerseonEvent`,
 * `ParticleSnapshot`, `on`; D24 and DX4). What these
 * tests SUPPOSE is the following declaration:
 *
 *  - `pb.on(name, listener)`, `animation.on(name, listener)` and `perseon.on(name, listener)` (the
 *    last is `PerseonIntegration#on`) take a listener of ONE argument, a `PerseonEvent`, and return an
 *    `Unsubscribe`. The dispatch is synchronous, at the point of the loop where the trigger happens,
 *    and by levels: first the listeners of the playback, then those of the animation, then those of
 *    `Perseon`; inside a level, in the order they were registered.
 *  - `pb.on` and `animation.on` with a name the instance (the animation) does not register throw,
 *    and the message lists the names; `perseon.on` validates nothing (DX4).
 *  - The listeners of a playback are discarded when its instance goes back to the pool; those of
 *    the animation and of `Perseon` are not.
 *  - The `Unsubscribe` closes over its registration and over the generation of its handle: it takes
 *    out that registration and no other, and once the handle is dead it does nothing and says so by
 *    the diagnostics policy.
 *  - `event.particle` is a `ParticleSnapshot` taken at the trigger: a copy with the 13 fields of the
 *    interface (`parentX/Y` is `x/y` plus `pb.x/y`), built only if some level has a listener for
 *    that name; an emitter trigger carries none. `event.emitter` and `event.layer` are
 *    `{ id, index }`, `event.target` is the handle of the playback and `event.animation` its animation.
 *  - The events of the warm-up of `start()` are dispatched too.
 *  - `release()` ends the session with `reason: 'released'`: the `onFinished(listener)` of the
 *    playback are told so, and then dropped with the generation (before, they were
 *    dropped untold and `finished` answered `{ stopped: true }`); `finished` answers the same, and
 *    no emitter trigger (`onEmitStop`, `onFinished`) is fired by the cut.
 *
 * Left out: the `transform` option (here the playback is placed with `x`/`y`).
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

/** One emitter `a`, one particle `main` of 0.1 s moving at 100 px/s along +x: born, dead, and the emission started. */
const oneShot = (simulateTime?: number): ParticleAnimationOptions =>
    animation({
        events: ['started', 'born', 'gone'],
        emitters: [
            emitter({
                id: 'a',
                emission: { count: 1 },
                eventBindings: { started: { emitterTrigger: 'onEmitStart' } },
                ...(simulateTime === undefined ? {} : { initialState: { simulateTime } }),
                particles: layer({
                    id: 'main',
                    lifetime: 0.1,
                    kinetics: { velocity: { angle: 0, magnitude: 100 } },
                    events: { born: { particleTrigger: 'onSpawn' }, gone: { particleTrigger: 'onDeath' } },
                }),
            } as never),
        ],
    })

/** An emitter that never runs out, with the three emitter triggers bound. */
const endless = (): ParticleAnimationOptions =>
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
                particles: layer({ id: 'main', lifetime: 100 }),
            } as never),
        ],
    })

interface Rig {
    readonly renderer: FakeRenderer
    readonly perseon: PerseonIntegration
    readonly animation: PerseonAnimation
    /** Another animation of the same integration, same config. */
    other(config?: ParticleAnimationOptions): PerseonAnimation
    play(): PerseonPlayback
    pump(times: number): void
}

const rigOf = (config: ParticleAnimationOptions, policy: DiagnosticsPolicy = 'warn'): Rig => {
    const renderer = new FakeRenderer()
    const ticker = new FakeTicker()
    const perseon = new PerseonIntegration(renderer, ticker, policy)
    const created = perseon.createAnimation(config)
    return {
        renderer,
        perseon,
        animation: created,
        other: (otherConfig = config) => perseon.createAnimation(otherConfig),
        play: () => created.play({ parent: WORLD }),
        pump: (times) => {
            for (let i = 0; i < times; i++) ticker.pump(20)
        },
    }
}

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

const catchError = (run: () => void): unknown => {
    try {
        run()
    } catch (error) {
        return error
    }
    return undefined
}

// ── The three levels and their order ────────────────────────────────────────

describe('the three levels', () => {
    test('one event reaches the playback, then the animation, then Perseon, each in the order it was registered', () => {
        const rig = rigOf(oneShot())
        const order: string[] = []
        // Registered on purpose out of the order of the levels.
        rig.perseon.on('born', () => order.push('perseon'))
        rig.animation.on('born', () => order.push('animation 1'))
        const pb = rig.animation.prepare({ parent: WORLD })
        pb.on('born', () => order.push('playback 1'))
        rig.animation.on('born', () => order.push('animation 2'))
        pb.on('born', () => order.push('playback 2'))
        rig.perseon.on('born', () => order.push('perseon 2'))

        pb.start(true)
        rig.pump(1)

        expect(order).toEqual(['playback 1', 'playback 2', 'animation 1', 'animation 2', 'perseon', 'perseon 2'])
    })

    test('every level is handed a PerseonEvent with the same name, trigger, target and animation, and one argument', () => {
        const rig = rigOf(oneShot())
        const seen: PerseonEvent[] = []
        const calls: unknown[][] = []
        const pb = rig.animation.prepare({ parent: WORLD })
        const record = (...args: unknown[]) => {
            calls.push(args)
            seen.push(args[0] as PerseonEvent)
        }
        pb.on('born', record)
        rig.animation.on('born', record)
        rig.perseon.on('born', record)

        pb.start(true)
        rig.pump(1)

        expect(seen).toHaveLength(3)
        expect(calls.every((args) => args.length === 1)).toBe(true)
        for (const event of seen) {
            expect(event.name).toBe('born')
            expect(event.trigger).toBe('onSpawn')
            expect(event.target).toBe(pb)
            expect(event.animation).toBe(rig.animation)
            expect(event.emitter).toEqual({ id: 'a', index: 0 })
            expect(event.layer).toEqual({ id: 'main', index: 0 })
            expect(event.regionId).toBeUndefined()
        }
    })

    test('an emitter trigger carries no layer, no particle and no region', () => {
        const rig = rigOf(oneShot())
        const heard: PerseonEvent[] = []
        const pb = rig.animation.prepare({ parent: WORLD })
        pb.on('started', (event) => heard.push(event))

        pb.start(true)

        expect(heard).toHaveLength(1)
        expect(heard[0]).toMatchObject({ name: 'started', trigger: 'onEmitStart', target: pb })
        expect(heard[0].emitter).toEqual({ id: 'a', index: 0 })
        expect(heard[0].layer).toBeUndefined()
        expect(heard[0].particle).toBeUndefined()
        expect(heard[0].regionId).toBeUndefined()
    })

    test('the dispatch is synchronous: the listener runs inside start() and inside the tick, not after', () => {
        const rig = rigOf(oneShot())
        const log: string[] = []
        const pb = rig.animation.prepare({ parent: WORLD })
        pb.on('started', () => log.push('started'))
        pb.on('born', () => log.push('born'))

        pb.start(true)
        log.push('start() returned')
        rig.pump(1)
        log.push('tick returned')

        expect(log).toEqual(['started', 'start() returned', 'born', 'tick returned'])
    })

    test('a playback listener hears its playback only; the animation hears every playback of it, told apart by target', () => {
        const rig = rigOf(oneShot())
        const first = rig.play()
        const second = rig.play()
        const ofFirst: PerseonEvent[] = []
        const ofSecond: PerseonEvent[] = []
        const ofAnimation: PerseonEvent[] = []
        first.on('gone', (event) => ofFirst.push(event))
        second.on('gone', (event) => ofSecond.push(event))
        rig.animation.on('gone', (event) => ofAnimation.push(event))

        rig.pump(12)

        expect(ofFirst.map((event) => event.target)).toEqual([first])
        expect(ofSecond.map((event) => event.target)).toEqual([second])
        expect(ofAnimation).toHaveLength(2)
        expect(ofAnimation.map((event) => event.target)).toContain(first)
        expect(ofAnimation.map((event) => event.target)).toContain(second)
    })

    test('Perseon hears every animation of it, the animation hears only its own', () => {
        const rig = rigOf(oneShot())
        const other = rig.other()
        const ofPerseon: PerseonEvent[] = []
        const ofFirst: PerseonEvent[] = []
        const ofOther: PerseonEvent[] = []
        rig.perseon.on('gone', (event) => ofPerseon.push(event))
        rig.animation.on('gone', (event) => ofFirst.push(event))
        other.on('gone', (event) => ofOther.push(event))
        rig.play()
        other.play({ parent: WORLD })

        rig.pump(12)

        expect(ofPerseon).toHaveLength(2)
        expect(ofPerseon.map((event) => event.animation)).toContain(rig.animation)
        expect(ofPerseon.map((event) => event.animation)).toContain(other)
        expect(ofFirst.map((event) => event.animation)).toEqual([rig.animation])
        expect(ofOther.map((event) => event.animation)).toEqual([other])
    })

    test('Perseon also hears the animations it creates after the subscription', () => {
        const rig = rigOf(oneShot())
        const heard: PerseonEvent[] = []
        rig.perseon.on('born', (event) => heard.push(event))

        const later = rig.other()
        later.play({ parent: WORLD })
        rig.pump(1)

        expect(heard).toHaveLength(1)
        expect(heard[0].animation).toBe(later)
    })

    test('a region trigger carries the id of the region', () => {
        const rig = rigOf(
            animation({
                events: ['entered'],
                regions: [{ id: 'zone', area: { center: { x: 100, y: 0 }, width: 20, height: 20 } }],
                emitters: [
                    emitter({
                        emission: { count: 1 },
                        particles: layer({
                            kinetics: { velocity: { angle: 0, magnitude: 100 } },
                            region: { regionId: 'zone', behavior: 'killInside' },
                            events: { entered: { particleTrigger: 'onRegionEnter' } },
                        }),
                    }),
                ],
            }),
        )
        const heard: PerseonEvent[] = []
        rig.perseon.on('entered', (event) => heard.push(event))
        rig.play()

        rig.pump(80)

        expect(heard).toHaveLength(1)
        expect(heard[0]).toMatchObject({ name: 'entered', trigger: 'onRegionEnter', regionId: 'zone' })
        expect(heard[0].particle).toBeDefined()
    })
})

// ── Reentrancy: what a listener changes while the event is dispatched ──────

describe('a listener that subscribes or unsubscribes during the dispatch', () => {
    /** Two particles born in the same tick: two `born` events, one after the other. */
    const twoBirths = (): ParticleAnimationOptions =>
        animation({
            events: ['born'],
            emitters: [
                emitter({
                    emission: { count: 2 },
                    particles: layer({ lifetime: 100, events: { born: { particleTrigger: 'onSpawn' } } }),
                }),
            ],
        })

    test.each(['playback', 'animation', 'perseon'] as const)(
        'at the %s level, one subscribed during an event is not called in it and is called in the next',
        (level) => {
            const rig = rigOf(twoBirths())
            const pb = rig.animation.prepare({ parent: WORLD })
            const on = (listener: (event: PerseonEvent) => void) =>
                level === 'playback'
                    ? pb.on('born', listener)
                    : level === 'animation'
                      ? rig.animation.on('born', listener)
                      : rig.perseon.on('born', listener)
            const log: string[] = []
            let subscribed = false
            on(() => {
                log.push('first')
                if (subscribed) return
                subscribed = true
                on(() => log.push('late'))
            })
            pb.start(true)

            // Both particles are born in the first tick, one event each.
            rig.pump(1)

            expect(log).toEqual(['first', 'first', 'late'])
        },
    )

    test('one unsubscribed by an earlier listener during an event is still called in that event, and not after', () => {
        const rig = rigOf(twoBirths())
        const log: string[] = []
        let off: () => void = () => undefined
        rig.animation.on('born', () => {
            log.push('first')
            off()
        })
        off = rig.animation.on('born', () => log.push('second'))
        rig.play()

        rig.pump(1)
        expect(log).toEqual(['first', 'second', 'first'])
    })
})

// ── Names: only the instance and the animation validate ─────────────────────

describe('which names each level accepts (DX4)', () => {
    test('pb.on and animation.on throw for a name that is not registered, and the message lists the registered ones', () => {
        const rig = rigOf(oneShot())
        const pb = rig.play()

        for (const on of [pb.on.bind(pb), rig.animation.on.bind(rig.animation)]) {
            const error = catchError(() => on('ghost', () => undefined))
            expect(error).toBeInstanceOf(Error)
            expect((error as Error).message).toContain('ghost')
            for (const name of ['started', 'born', 'gone']) expect((error as Error).message).toContain(name)
        }
    })

    test('pb.on accepts a name the host added to the playback, and refuses it once it is removed', () => {
        const rig = rigOf(oneShot())
        const pb = rig.play()

        expect(() => pb.on('late', () => undefined)).toThrow(/late/)
        pb.addEventName('late')
        expect(() => pb.on('late', () => undefined)).not.toThrow()
        pb.removeEventName('late')
        expect(() => pb.on('late', () => undefined)).toThrow(/late/)
    })

    test('perseon.on accepts any name, even one no animation declares, and it never fires', () => {
        const rig = rigOf(oneShot())
        const ghost = vi.fn()

        expect(() => rig.perseon.on('ghost', ghost)).not.toThrow()
        rig.play()
        rig.pump(12)

        expect(ghost).not.toHaveBeenCalled()
    })

    test('the name check does not depend on the diagnostics policy', () => {
        for (const policy of ['warn', 'throw', 'silent'] as const) {
            const pb = rigOf(oneShot(), policy).play()
            expect(() => pb.on('ghost', () => undefined)).toThrow(/ghost/)
        }
    })
})

// ── Unsubscribe ─────────────────────────────────────────────────────────────

describe('the Unsubscribe of each level', () => {
    test('takes out its listener and no other, at every level, and is harmless the second time', () => {
        const rig = rigOf(oneShot())
        const pb = rig.animation.prepare({ parent: WORLD })
        const kept = { playback: vi.fn(), animation: vi.fn(), perseon: vi.fn() }
        const removed = { playback: vi.fn(), animation: vi.fn(), perseon: vi.fn() }
        pb.on('born', kept.playback)
        rig.animation.on('born', kept.animation)
        rig.perseon.on('born', kept.perseon)
        const offs = [
            pb.on('born', removed.playback),
            rig.animation.on('born', removed.animation),
            rig.perseon.on('born', removed.perseon),
        ]

        offs.forEach((off) => off())
        offs.forEach((off) => off())
        pb.start(true)
        rig.pump(1)

        for (const listener of Object.values(removed)) expect(listener).not.toHaveBeenCalled()
        for (const listener of Object.values(kept)) expect(listener).toHaveBeenCalledTimes(1)
    })

    test('the same function registered twice is two registrations: each Unsubscribe takes out its own', () => {
        const rig = rigOf(oneShot())
        const pb = rig.animation.prepare({ parent: WORLD })
        const listener = vi.fn()
        const offFirst = pb.on('born', listener)
        pb.on('born', listener)

        offFirst()
        offFirst()
        pb.start(true)
        rig.pump(1)

        expect(listener).toHaveBeenCalledTimes(1)
    })

    test('a late off() of a dead generation does not remove the listener the next owner registered', () => {
        const rig = rigOf(oneShot(), 'silent')
        const first = rig.play()
        const listener = vi.fn()
        const off = first.on('gone', listener)
        rig.pump(12)
        expect(first.alive).toBe(false)
        expect(listener).toHaveBeenCalledTimes(1)
        const owner = rig.play()
        expect(owner.instance).toBe(first.instance)
        owner.on('gone', listener)
        listener.mockClear()

        off()
        off()
        rig.pump(12)

        expect(listener).toHaveBeenCalledTimes(1)
        expect(listener.mock.calls[0][0]).toMatchObject({ target: owner })
    })

    test('a late off() under the throw policy does not touch the next owner either', () => {
        const rig = rigOf(oneShot(), 'throw')
        const first = rig.play()
        const listener = vi.fn()
        const off = first.on('gone', listener)
        rig.pump(12)
        const owner = rig.play()
        owner.on('gone', listener)

        catchError(off)
        rig.pump(12)

        expect(listener).toHaveBeenCalledTimes(2)
    })
})

describe('on a playback that is over', () => {
    const over = (policy: DiagnosticsPolicy) => {
        const rig = rigOf(oneShot(), policy)
        const dead = rig.play()
        dead.release()
        warn.mockClear()
        return { rig, dead }
    }

    test('under warn: it does nothing, warns once, and hands back an Unsubscribe that can be called', () => {
        const { rig, dead } = over('warn')
        const listener = vi.fn()

        const off = dead.on('born', listener)

        expect(warn).toHaveBeenCalledTimes(1)
        expect(() => off()).not.toThrow()
        rig.play()
        rig.pump(12)
        expect(listener).not.toHaveBeenCalled()
    })

    test('under throw: it throws; under silent: it does nothing and says nothing', () => {
        expect(catchError(() => over('throw').dead.on('born', () => undefined))).toBeInstanceOf(Error)

        const { rig, dead } = over('silent')
        const listener = vi.fn()
        expect(() => dead.on('born', listener)).not.toThrow()
        rig.play()
        rig.pump(12)
        expect(listener).not.toHaveBeenCalled()
        expect(warn).not.toHaveBeenCalled()
    })
})

// ── Back to the pool: what each level keeps ─────────────────────────────────

describe('the return to the pool', () => {
    test('the listeners of the playback are discarded and those of the animation and Perseon stay', () => {
        const rig = rigOf(oneShot())
        const first = rig.play()
        const ofPlayback = vi.fn()
        const ofAnimation = vi.fn()
        const ofPerseon = vi.fn()
        first.on('born', ofPlayback)
        rig.animation.on('born', ofAnimation)
        rig.perseon.on('born', ofPerseon)
        rig.pump(12)
        expect([ofPlayback.mock.calls.length, ofAnimation.mock.calls.length, ofPerseon.mock.calls.length]).toEqual([
            1, 1, 1,
        ])

        const second = rig.play()
        expect(second.instance).toBe(first.instance)
        rig.pump(12)

        expect(ofPlayback).toHaveBeenCalledTimes(1)
        expect(ofAnimation).toHaveBeenCalledTimes(2)
        expect(ofPerseon).toHaveBeenCalledTimes(2)
    })

    test('stop() and reset() keep the listeners of the playback', () => {
        const rig = rigOf(oneShot())
        const pb = rig.play()
        const listener = vi.fn()
        pb.on('born', listener)

        pb.stop()
        pb.start(true)
        pb.reset()
        rig.pump(1)

        expect(listener).toHaveBeenCalledTimes(1)
    })

    test('a destroyed animation lets go of its listeners, and Perseon keeps hearing the others', async () => {
        const rig = rigOf(oneShot())
        const other = rig.other()
        const ofPerseon = vi.fn()
        rig.perseon.on('born', ofPerseon)
        // Registered from a scope of its own: once the animation lets go of it, nothing holds it.
        const kept = ((): WeakRef<object> => {
            const listener = () => undefined
            rig.animation.on('born', listener)
            return new WeakRef(listener)
        })()

        rig.animation.destroy()
        other.play({ parent: WORLD })
        rig.pump(1)
        // A WeakRef holds its target until the job that read it ends: the collection comes after.
        await new Promise((resolve) => setTimeout(resolve, 0))
        garbageCollector()?.()

        // `rig.animation` is still referenced here: only the destroy can have dropped the listener.
        expect(rig.animation.isDestroyed).toBe(true)
        expect(kept.deref()).toBeUndefined()
        expect(ofPerseon).toHaveBeenCalledTimes(1)
    })
})

// ── The particle snapshot ───────────────────────────────────────────────────

describe('the ParticleSnapshot', () => {
    const snapshots = (rig: Rig, play: () => PerseonPlayback, name: string) => {
        const taken: ParticleSnapshot[] = []
        rig.perseon.on(name, (event) => taken.push(event.particle as ParticleSnapshot))
        const pb = play()
        rig.pump(1)
        return { taken, pb }
    }

    test('parentX and parentY are x and y plus the position of the playback', () => {
        const rig = rigOf(oneShot())
        const { taken } = snapshots(rig, () => rig.animation.play({ parent: WORLD, x: 30, y: 40 }), 'born')

        expect(taken).toHaveLength(1)
        expect(taken[0].parentX - taken[0].x).toBeCloseTo(30, 9)
        expect(taken[0].parentY - taken[0].y).toBeCloseTo(40, 9)
    })

    test('parentX and parentY follow pb.x and pb.y when the host moves the playback', () => {
        const rig = rigOf(oneShot(), 'warn')
        const pb = rig.animation.prepare({ parent: WORLD, x: 10, y: 20 })
        const taken: ParticleSnapshot[] = []
        pb.on('gone', (event) => taken.push(event.particle as ParticleSnapshot))
        pb.start(true)
        rig.pump(2)
        pb.x = 500
        pb.y = -300

        rig.pump(10)

        expect(taken).toHaveLength(1)
        expect(taken[0].parentX - taken[0].x).toBeCloseTo(500, 9)
        expect(taken[0].parentY - taken[0].y).toBeCloseTo(-300, 9)
    })

    test('it carries what the particle was at the trigger: velocity, life and a plain number in every field', () => {
        const rig = rigOf(oneShot())
        const { taken } = snapshots(rig, () => rig.play(), 'born')
        const [born] = taken

        expect(born.velocityX).toBeCloseTo(100, 6)
        expect(born.velocityY).toBeCloseTo(0, 6)
        expect(born.lifetime).toBeCloseTo(0.1, 6)
        expect(born.currentLife).toBeLessThan(born.lifetime)
        // Before, `Object.values(born)`: the snapshot was a plain object; now its fields are getters.
        expect(SNAPSHOT_FIELDS.every((field) => Number.isFinite(born[field]))).toBe(true)
    })

    test('each event has a snapshot of its own: two particles of one tick are two objects with their own values', () => {
        const rig = rigOf(
            animation({
                events: ['born'],
                emitters: [
                    emitter({
                        emission: { count: 2 },
                        particles: layer({
                            lifetime: 0.1,
                            kinetics: { velocity: { angle: 0, magnitude: 100 } },
                            events: { born: { particleTrigger: 'onSpawn' } },
                        }),
                    }),
                ],
            }),
        )
        const taken: ParticleSnapshot[] = []
        rig.animation.on('born', (event) => taken.push(event.particle as ParticleSnapshot))
        rig.play()

        rig.pump(1)
        rig.pump(1)

        expect(taken).toHaveLength(2)
        expect(taken[0]).not.toBe(taken[1])
    })

    /** A burst of `DEATHS` particles that die together, announced by `gone` or not (`bound`). */
    const DEATHS = 4000
    const burst = (bound: boolean): ParticleAnimationOptions =>
        animation({
            events: ['gone'],
            emitters: [
                emitter({
                    emission: { count: DEATHS },
                    capacity: { maxAlive: DEATHS, initialPoolSize: DEATHS },
                    particles: layer({
                        lifetime: 0.1,
                        ...(bound ? { events: { gone: { particleTrigger: 'onDeath' } } } : {}),
                    }),
                }),
            ],
        })

    /**
     * Heap bytes allocated by the ticks in which the burst dies (it lives 5 frames of 20 ms), from a clean
     * heap and with no collection inside them.
     */
    const allocated = (bound: boolean, listen?: (rig: Rig) => void): number => {
        const rig = rigOf(burst(bound))
        listen?.(rig)
        const pb = rig.animation.prepare({ parent: WORLD })
        pb.start(true)
        rig.pump(4)
        garbageCollector()?.()
        const before = process.memoryUsage().heapUsed
        rig.pump(6)
        const bytes = process.memoryUsage().heapUsed - before
        pb.release()
        return bytes
    }

    test('the burst of the measurement does kill DEATHS particles and tells every one', () => {
        const rig = rigOf(burst(true))
        let deaths = 0
        rig.perseon.on('gone', () => deaths++)

        rig.play()
        rig.pump(10)

        expect(deaths).toBe(DEATHS)
    })

    testAllocation(
        'it is built only if some level listens: an event nobody hears allocates what an unbound one does',
        () => {
            const noop = () => undefined
            const ROUNDS = 7
            const QUIET = 3
            const MAX_WARM_ROUNDS = 30
            /** What a death may allocate over the unbound burst when nobody hears it: 16 B. */
            const BOUND = DEATHS * 16
            const median = (values: number[]): number =>
                [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
            // All four bursts in one round, on a collected heap each (see `allocated`): what moves a round (the
            // optimizing compiler, a collection the host does not let us force) moves the four, and the differences
            // between them cancel it.
            const round = () => ({
                unbound: allocated(false),
                unheard: allocated(true),
                heardByPerseon: allocated(true, (rig) => rig.perseon.on('gone', noop)),
                heardByAnimation: allocated(true, (rig) => rig.animation.on('gone', noop)),
            })

            // Warm until `QUIET` rounds in a row show nothing built for the unheard, or `MAX_WARM_ROUNDS` went by.
            // Until the compiler has compiled the death path, it allocates temporaries its code does not: that is the
            // compiler, not the event. A payload the compiled code keeps is never under the bound, and fails below.
            let quiet = 0
            for (let warm = 0; warm < MAX_WARM_ROUNDS && quiet < QUIET; warm++) {
                const { unbound, unheard } = round()
                quiet = unheard - unbound < BOUND ? quiet + 1 : 0
            }

            const measured = Array.from({ length: ROUNDS }, round)
            const over = (variant: 'unheard' | 'heardByPerseon' | 'heardByAnimation') =>
                median(measured.map((one) => one[variant] - one.unbound))

            // Nothing is built for the 4000 deaths nobody hears: under 16 bytes a death over the unbound burst.
            expect(over('unheard')).toBeLessThan(BOUND)
            // A snapshot per death costs a lot more than that, whichever level holds the listener.
            expect(over('heardByPerseon')).toBeGreaterThan(DEATHS * 64)
            expect(over('heardByAnimation')).toBeGreaterThan(DEATHS * 64)
        },
    )

    test('a listener on another name does not make the snapshot of a name nobody listens to', () => {
        const rig = rigOf(oneShot())
        const heard: PerseonEvent[] = []
        rig.perseon.on('born', (event) => heard.push(event))
        rig.play()

        rig.pump(12)

        expect(heard.map((event) => event.name)).toEqual(['born'])
        expect(heard[0].particle).toBeDefined()
    })
})

// ── A snapshot that is read-only ──────────────────────────────

/** The 13 fields of `ParticleSnapshot`. */
const SNAPSHOT_FIELDS = [
    'x',
    'y',
    'parentX',
    'parentY',
    'velocityX',
    'velocityY',
    'rotation',
    'scaleX',
    'scaleY',
    'alpha',
    'tint',
    'lifetime',
    'currentLife',
] as const satisfies readonly (keyof ParticleSnapshot)[]

describe('the ParticleSnapshot is read-only for real', () => {
    test.each(SNAPSHOT_FIELDS)('assigning %s throws a TypeError and leaves the value as it was', (field) => {
        const rig = rigOf(oneShot())
        const taken: ParticleSnapshot[] = []
        rig.perseon.on('born', (event) => taken.push(event.particle as ParticleSnapshot))
        rig.play()
        rig.pump(1)
        const [snapshot] = taken
        const before = snapshot[field]

        // A test module is strict, as a host's module is.
        expect(() => {
            ;(snapshot as unknown as Record<string, number>)[field] = 12345
        }).toThrow(TypeError)
        expect(snapshot[field]).toBe(before)
    })

    test('toObject() is a new plain object with every field, mutable, and toJSON() writes the same', () => {
        const rig = rigOf(oneShot())
        const taken: ParticleSnapshot[] = []
        rig.perseon.on('born', (event) => taken.push(event.particle as ParticleSnapshot))
        rig.play()
        rig.pump(1)
        const [snapshot] = taken

        const copy = snapshot.toObject()
        const again = snapshot.toObject()

        expect(Object.getPrototypeOf(copy)).toBe(Object.prototype)
        expect(Object.keys(copy).sort()).toEqual([...SNAPSHOT_FIELDS].sort())
        for (const field of SNAPSHOT_FIELDS) expect([field, copy[field]]).toEqual([field, snapshot[field]])
        expect(again).not.toBe(copy)
        copy.x = 12345
        expect(copy.x).toBe(12345)
        expect(snapshot.x).not.toBe(12345)
        expect(snapshot.toJSON()).toEqual(again)
        expect(JSON.parse(JSON.stringify({ particle: snapshot }))).toEqual({ particle: again })
    })

    test('every listener of a trigger, at the three levels and for every name it fires, is handed the same object', () => {
        const rig = rigOf(
            animation({
                events: ['born', 'alsoBorn'],
                emitters: [
                    emitter({
                        emission: { count: 1 },
                        particles: layer({
                            lifetime: 0.1,
                            events: { born: { particleTrigger: 'onSpawn' }, alsoBorn: { particleTrigger: 'onSpawn' } },
                        }),
                    }),
                ],
            }),
        )
        const handed: unknown[] = []
        const keep = (event: PerseonEvent) => handed.push(event.particle)
        const pb = rig.animation.prepare({ parent: WORLD })
        for (const name of ['born', 'alsoBorn']) {
            pb.on(name, keep)
            pb.on(name, keep)
            rig.animation.on(name, keep)
            rig.perseon.on(name, keep)
        }

        pb.start(true)
        rig.pump(1)

        expect(handed).toHaveLength(8)
        expect(handed[0]).toBeDefined()
        expect(handed.every((particle) => particle === handed[0])).toBe(true)
    })

    test('its values are those of the particle at the trigger', () => {
        const rig = rigOf(oneShot())
        const pb = rig.animation.prepare({ parent: WORLD, x: 13, y: -21 })
        const pairs: { snapshot: ParticleSnapshot; live: Record<string, number> }[] = []
        pb.on('gone', (event) => {
            // At `onDeath` the particle is still live: what it is now is what the copy has to hold.
            const particle = pb.instance.getEmitter('a')!.particles[0]
            const live: Record<string, number> = {
                parentX: particle.x + pb.x,
                parentY: particle.y + pb.y,
            }
            for (const field of SNAPSHOT_FIELDS)
                if (!(field in live)) live[field] = (particle as unknown as Record<string, number>)[field]
            pairs.push({ snapshot: event.particle as ParticleSnapshot, live })
        })
        pb.start(true)

        rig.pump(12)

        expect(pairs).toHaveLength(1)
        const { snapshot, live } = pairs[0]
        expect(live.x).toBeGreaterThan(0)
        for (const field of SNAPSHOT_FIELDS) expect([field, snapshot[field]]).toEqual([field, live[field]])
    })
})

// ── Warm-up ─────────────────────────────────────────────────────────────────

describe('the events of the warm-up', () => {
    test('are dispatched, at the three levels, before start() returns', () => {
        const rig = rigOf(oneShot(0.5))
        const pb = rig.animation.prepare({ parent: WORLD })
        const heard: Record<string, string[]> = { playback: [], animation: [], perseon: [] }
        const targets: PerseonPlayback[] = []
        for (const name of ['started', 'born', 'gone']) {
            pb.on(name, (event) => {
                heard.playback.push(event.name)
                targets.push(event.target)
            })
            rig.animation.on(name, (event) => heard.animation.push(event.name))
            rig.perseon.on(name, (event) => heard.perseon.push(event.name))
        }

        pb.start(true)

        // One particle is born and dies inside the 0.5 s of warm-up; nothing has been ticked yet.
        for (const level of Object.values(heard)) expect(level.sort()).toEqual(['born', 'gone', 'started'])
        expect(targets.every((target) => target === pb)).toBe(true)
        expect(pb.numberOfParticles).toBe(0)
    })

    test('the snapshot of a particle of the warm-up is the particle as it was then', () => {
        const rig = rigOf(oneShot(0.5))
        const pb = rig.animation.prepare({ parent: WORLD, x: 7, y: 9 })
        const gone: ParticleSnapshot[] = []
        pb.on('gone', (event) => gone.push(event.particle as ParticleSnapshot))

        pb.start(true)

        expect(gone).toHaveLength(1)
        expect(gone[0].lifetime).toBeCloseTo(0.1, 6)
        expect(gone[0].currentLife).toBeGreaterThanOrEqual(gone[0].lifetime)
        expect(gone[0].parentX - gone[0].x).toBeCloseTo(7, 9)
        expect(gone[0].parentY - gone[0].y).toBeCloseTo(9, 9)
    })
})

// ── The end of a session and the events of the playback ─────────────────────

describe('the end of the session: natural end, stop() and release()', () => {
    test("the natural end tells onFinished({ reason: 'completed' }) once, and the emitter onFinished event reaches the listeners first", async () => {
        const rig = rigOf(
            animation({
                events: ['done'],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { count: 1 },
                        eventBindings: { done: { emitterTrigger: 'onFinished' } },
                        particles: layer({ lifetime: 0.1 }),
                    } as never),
                ],
            }),
        )
        const order: string[] = []
        const pb = rig.play()
        pb.on('done', () => order.push('event'))
        rig.animation.on('done', () => order.push('animation event'))
        pb.onFinished((result) => order.push(`onFinished ${result.reason}`))

        rig.pump(20)

        expect(pb.alive).toBe(false)
        expect(order.filter((entry) => entry === 'event')).toEqual(['event'])
        expect(order.filter((entry) => entry.startsWith('onFinished'))).toEqual(['onFinished completed'])
        expect(order).toContain('animation event')
        await expect(pb.finished).resolves.toEqual({ reason: 'completed' })
    })

    test("stop() tells the onFinished listeners { reason: 'stopped' } and the playback keeps its listeners", () => {
        const rig = rigOf(endless())
        const pb = rig.play()
        const finished = vi.fn()
        pb.onFinished(finished)

        pb.stop()

        expect(finished).toHaveBeenCalledTimes(1)
        expect(finished).toHaveBeenCalledWith({ reason: 'stopped' })
        expect(pb.alive).toBe(true)
    })

    test("release() tells the onFinished listeners of its generation { reason: 'released' }, and finished answers the same", async () => {
        const rig = rigOf(endless())
        const pb = rig.play()
        const finished = vi.fn()
        pb.onFinished(finished)
        rig.pump(2)

        pb.release()
        rig.pump(2)

        // Told once, and then discarded with the generation. Before, they were not called and
        // `finished` answered `{ stopped: true }`.
        expect(finished).toHaveBeenCalledTimes(1)
        expect(finished).toHaveBeenCalledWith({ reason: 'released' })
        expect(pb.alive).toBe(false)
        await expect(pb.finished).resolves.toEqual({ reason: 'released' })
    })

    test('release() fires no event at any level: neither onEmitStop nor onFinished of the emitter, nor anything else', () => {
        const rig = rigOf(endless())
        const heard: string[] = []
        const pb = rig.animation.prepare({ parent: WORLD })
        for (const name of ['started', 'stopped', 'done']) {
            pb.on(name, (event) => heard.push(`playback ${event.name}`))
            rig.animation.on(name, (event) => heard.push(`animation ${event.name}`))
            rig.perseon.on(name, (event) => heard.push(`perseon ${event.name}`))
        }
        pb.start(true)
        rig.pump(2)
        heard.length = 0

        pb.release()
        rig.pump(3)

        expect(heard).toEqual([])
    })

    test('the next owner hears its own end and only that', () => {
        const rig = rigOf(endless())
        const first = rig.play()
        const stale = vi.fn()
        first.onFinished(stale)
        first.release()
        const owner = rig.play()
        const current = vi.fn()
        owner.onFinished(current)

        owner.stop()

        // The first heard its own end, the release, and not the owner's stop.
        expect(stale).toHaveBeenCalledTimes(1)
        expect(stale).toHaveBeenCalledWith({ reason: 'released' })
        expect(current).toHaveBeenCalledTimes(1)
        expect(current).toHaveBeenCalledWith({ reason: 'stopped' })
    })
})
