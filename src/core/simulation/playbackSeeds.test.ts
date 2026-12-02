import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { animation, emitter, layer, type EmitterSpec } from '../../characterization/fixtures'
import { describeAllocation, rounds, settledGrowth } from '../../testSupport/allocation'
import { SimulationOnlyRenderer } from '../../testSupport/SimulationOnlyRenderer'
import { FakeRenderer, FakeTicker } from '../testing'
import type { ParticleAnimationOptions } from '../types'
import { createDiagnostics } from '../utils/diagnostics'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { PerseonAnimation } from './PerseonAnimation'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * The seed of a playback and of each of its emitters. What these tests SUPPOSE is the following declaration:
 *
 *  - A seeded animation is the same on every `play()` and every `reset()`, whether the instance is new or
 *    comes back from the pool; `play({ seed })` runs that one playback on another seed, and the next
 *    `play()` goes back to the animation's. `playback.seed` is the seed declared for the playback.
 *  - An animation without a seed varies on every `play()` and every `reset()`, and `playback.seed` stays
 *    `undefined`.
 *  - An emitter in `'fixed'` mode always runs its own seed. One that inherits runs a seed derived from the
 *    playback's, by its id: two emitters never share a stream. One in `'auto'` mode varies on every
 *    session, even inside a seeded animation.
 *  - A host that fixes the variation seed of a session makes the sessions that vary repeat.
 *  - A seed that is not valid (not a whole number from 0 to 4294967295) is ignored: the playback runs as if
 *    none had been passed, a new one and a recycled one alike, and it is told once per animation and place.
 *    A valid one, the ends of the range included, is never told.
 */

const WORLD = { name: 'world' }

/** What each emitter's particles drew at birth: their x and their lifetime, in birth order. */
type Drawn = Record<string, number[][]>

class Rig {
    public readonly renderer = new FakeRenderer()
    /** Read through `this` by every listener, so `take` can hand the lists over and start new ones. */
    protected _current: Drawn = {}

    /** A burst of six particles whose x and lifetime are draws. */
    public emitterOf(id: string, extra: Partial<EmitterSpec> = {}): EmitterSpec {
        this._current[id] = []
        return emitter({
            id,
            emission: { count: 6 },
            particles: layer({
                lifetime: { min: 50, max: 100 },
                kinetics: { position: { x: { min: 0, max: 1000 }, y: 0 } },
                onInit: ({ particle }) => {
                    this._current[id].push([particle.x, particle.lifetime])
                },
            }),
            ...extra,
        })
    }

    public config(seed: number | undefined, emitters: EmitterSpec[]): ParticleAnimationOptions {
        return animation({ ...(seed === undefined ? {} : { randomness: { seed } }), emitters })
    }

    /** The births since the last call. */
    public take(): Drawn {
        const taken = this._current
        this._current = Object.fromEntries(Object.keys(taken).map((id) => [id, [] as number[][]]))
        return taken
    }
}

/** One step, which gives birth to the burst, and what the particles drew in it. */
const session = (rig: Rig, playback: PerseonPlayback): Drawn => {
    playback.update(50)
    return rig.take()
}

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

const build = (rig: Rig, config: ParticleAnimationOptions) => new PerseonAnimation(config, rig.renderer)
const oneEmitter = (rig: Rig, seed: number | undefined, extra: Partial<EmitterSpec> = {}) =>
    build(rig, rig.config(seed, [rig.emitterOf('a', extra)]))

// ── 12. Memory ──────────────────────────────────────────────────────────────
// First in the file: how many numbers the engine boxes depends on how many shapes of closure have already
// gone through its paths, and the tests below send many.

describeAllocation('births in steady state', () => {
    const FRAMES = 3_000
    const FRAME_MS = 1000 / 60
    /** Particles born (and dying) a frame: 600 a second at 60 steps a second. */
    const PER_FRAME = 10

    /** An emitter that gives birth to `PER_FRAME` a frame and loses as many: births and deaths balance. */
    const churning = (random: boolean): ParticleAnimationOptions =>
        animation({
            performance: { maxUpdateRate: 60 },
            randomness: { seed: 3 },
            emitters: [
                emitter({
                    id: 'a',
                    emission: { rate: PER_FRAME * 60 },
                    capacity: { maxAlive: 200 },
                    particles: layer(
                        random
                            ? {
                                  lifetime: { min: 0.08, max: 0.12 },
                                  texture: {
                                      values: ['a', 'b', 'c'].map((value) => ({ value })),
                                      selectionMode: 'random',
                                  },
                                  kinetics: {
                                      position: { x: { min: 0, max: 500 }, y: { min: 0, max: 500 } },
                                      velocity: { angle: { min: 0, max: 6.28 }, magnitude: { min: 10, max: 100 } },
                                  },
                                  color: {
                                      value: {
                                          values: [0xff0000, 0x00ff00, 0x0000ff].map((value) => ({ value })),
                                          selectionMode: 'random',
                                      },
                                  },
                                  scale: { value: { min: 0.5, max: 1.5 } },
                                  rotation: { value: { min: 0, max: 6 } },
                              }
                            : {
                                  lifetime: 0.1,
                                  kinetics: { position: { x: 5, y: 5 }, velocity: { angle: 1, magnitude: 50 } },
                                  scale: { value: 1 },
                                  rotation: { value: 1 },
                              },
                    ),
                }),
            ],
        })

    /** Bytes a frame grows the heap by, once settled, and the live count that shows the path was the one asked for. */
    const perFrame = (config: ParticleAnimationOptions, limit: number) => {
        // A renderer that draws nothing: what is left is the births and the simulation.
        const anim = new PerseonAnimation(config, new SimulationOnlyRenderer(), new FakeTicker())
        const playback = anim.play({ parent: WORLD })
        const update = playback.instance.update.bind(playback.instance)
        const run = () => {
            for (let i = 0; i < FRAMES; i++) update(FRAME_MS)
        }
        const growth = settledGrowth(run, limit * FRAMES) / FRAMES
        const alive = playback.instance.emitters[0].numberOfParticles
        anim.destroy()
        return { growth, alive }
    }

    const control = () => {
        const sink: object[] = []
        const allocate = () => {
            sink.length = 0
            for (let i = 0; i < FRAMES; i++) sink.push({ a: i, b: i, c: i })
        }
        return Math.max(...rounds(allocate))
    }

    /**
     * Bytes a frame may allocate: the floor of a step, a few boxed numbers across calls (35 to 60 B on the
     * calibrated Node). A birth reseeds a generator that already exists, takes its numbers from it and
     * recycles a pooled particle, so what it adds must be nothing: not an object, a closure or an array.
     */
    const BOUND = 64

    test(`${FRAMES} frames of ${PER_FRAME} births and ${PER_FRAME} deaths, with values that draw nothing, allocate nothing per birth`, () => {
        const { growth, alive } = perFrame(churning(false), BOUND)
        expect(alive).toBeGreaterThan(20)
        expect(control()).toBeGreaterThan(100_000)
        expect(growth).toBeLessThan(BOUND)
    })

    /**
     * With ranges and lists on every value, each draw is a number that crosses a call and gets boxed by the
     * compiled closures, which is the same before and after the seed of each particle: about 1.1 KB a frame
     * (110 B a birth) measured, and 0.65 KB in the first rounds. The bound is above both and well below what an
     * object or an array per birth would add.
     */
    test(`${FRAMES} frames of ${PER_FRAME} births and ${PER_FRAME} deaths, with every value drawn, only box the draws`, () => {
        const RANDOM_BOUND = 1_800
        const { growth, alive } = perFrame(churning(true), RANDOM_BOUND)
        expect(alive).toBeGreaterThan(20)
        expect(growth).toBeLessThan(RANDOM_BOUND)
    })
})

// ── 7. An animation with a seed ─────────────────────────────────────────────

describe('an animation with a seed', () => {
    const SEED = 4242

    test('two plays are the same, as new playbacks and as a recycled one', () => {
        const rig = new Rig()
        const anim = oneEmitter(rig, SEED)

        const first = anim.play({ parent: WORLD })
        const drawnFirst = session(rig, first)
        const second = anim.play({ parent: WORLD })
        const drawnSecond = session(rig, second)
        expect(second.instance).not.toBe(first.instance)
        expect(drawnFirst.a).toHaveLength(6)
        expect(new Set(drawnFirst.a.map(([x]) => x)).size).toBe(6)
        expect(drawnSecond).toEqual(drawnFirst)

        first.release()
        second.release()
        expect(anim.idleCount).toBe(2)
        const recycled = anim.play({ parent: WORLD })
        expect([first.instance, second.instance]).toContain(recycled.instance)
        expect(session(rig, recycled)).toEqual(drawnFirst)

        // Nor is it only the same within one animation.
        const other = new Rig()
        const twin = oneEmitter(other, SEED)
        expect(session(other, twin.play({ parent: WORLD }))).toEqual(drawnFirst)

        anim.destroy()
        twin.destroy()
    })

    test('a playback that is reset replays its session', () => {
        const rig = new Rig()
        const anim = oneEmitter(rig, SEED)
        const playback = anim.play({ parent: WORLD })
        const before = session(rig, playback)
        playback.reset()
        expect(session(rig, playback)).toEqual(before)
        anim.destroy()
    })

    test('play({ seed }) gives another take for that playback only, new or recycled', () => {
        const rig = new Rig()
        const anim = oneEmitter(rig, SEED)

        const plain = anim.play({ parent: WORLD })
        expect(plain.seed).toBe(SEED)
        const base = session(rig, plain)

        const picked = anim.play({ parent: WORLD, seed: 99 })
        expect(picked.seed).toBe(99)
        const drawnPicked = session(rig, picked)
        expect(drawnPicked).not.toEqual(base)
        // The playbacks that were already running are untouched.
        expect(plain.seed).toBe(SEED)

        plain.release()
        picked.release()
        // Both are idle now: the next two plays take them back, in whichever order, and each is its own.
        const again = anim.play({ parent: WORLD, seed: 99 })
        expect(again.seed).toBe(99)
        expect(session(rig, again)).toEqual(drawnPicked)

        const back = anim.play({ parent: WORLD })
        expect(back.seed).toBe(SEED)
        expect(session(rig, back)).toEqual(base)

        // And once more, so the instance that ran with seed 99 has been handed out as a default play.
        again.release()
        back.release()
        for (let i = 0; i < 2; i++) {
            const next = anim.play({ parent: WORLD })
            expect(next.seed).toBe(SEED)
            expect(session(rig, next)).toEqual(base)
        }
        anim.destroy()
    })

    test('the seed of the animation is the one of the playback, whatever number of play it is', () => {
        const rig = new Rig()
        const anim = oneEmitter(rig, SEED)
        const seeds: Array<number | undefined> = []
        for (let i = 0; i < 4; i++) {
            const playback = anim.play({ parent: WORLD })
            seeds.push(playback.seed)
            if (i % 2 === 0) playback.release()
        }
        expect(seeds).toEqual([SEED, SEED, SEED, SEED])
        anim.destroy()
    })
})

// ── 8. An animation without a seed ──────────────────────────────────────────

describe('an animation without a seed', () => {
    test('two plays differ, new or recycled, and the playback says it has no seed', () => {
        const rig = new Rig()
        const anim = oneEmitter(rig, undefined)

        const first = anim.play({ parent: WORLD })
        const second = anim.play({ parent: WORLD })
        expect(first.seed).toBeUndefined()
        const drawnFirst = session(rig, first)
        const drawnSecond = session(rig, second)
        expect(drawnSecond.a).not.toEqual(drawnFirst.a)

        first.release()
        const recycled = anim.play({ parent: WORLD })
        expect(recycled.instance).toBe(first.instance)
        const drawnRecycled = session(rig, recycled)
        expect(drawnRecycled.a).not.toEqual(drawnFirst.a)
        expect(drawnRecycled.a).not.toEqual(drawnSecond.a)
        expect(recycled.seed).toBeUndefined()
        anim.destroy()
    })

    test('reset() and starting the same playback over vary again, and the seed stays undefined', () => {
        const rig = new Rig()
        const anim = oneEmitter(rig, undefined)
        const playback = anim.play({ parent: WORLD })
        expect(playback.seed).toBeUndefined()
        const first = session(rig, playback)

        playback.reset()
        const afterReset = session(rig, playback)
        expect(afterReset.a).not.toEqual(first.a)
        expect(playback.seed).toBeUndefined()

        playback.stop()
        playback.start()
        const afterRestart = session(rig, playback)
        expect(afterRestart.a).not.toEqual(afterReset.a)
        expect(afterRestart.a).not.toEqual(first.a)
        expect(playback.seed).toBeUndefined()
        anim.destroy()
    })

    test('a play({ seed }) on it is repeatable, and the next plain play varies again', () => {
        const rig = new Rig()
        const anim = oneEmitter(rig, undefined)
        const a = anim.play({ parent: WORLD, seed: 7 })
        const b = anim.play({ parent: WORLD, seed: 7 })
        expect(session(rig, a)).toEqual(session(rig, b))
        expect(a.seed).toBe(7)
        a.release()
        b.release()
        const plain = anim.play({ parent: WORLD })
        expect(plain.seed).toBeUndefined()
        const x = session(rig, plain)
        plain.reset()
        expect(session(rig, plain).a).not.toEqual(x.a)
        anim.destroy()
    })
})

// ── 9. The modes of an emitter ──────────────────────────────────────────────

describe('the seed mode of an emitter', () => {
    /** Two sessions of the same animation: two new playbacks. */
    const twoPlays = (rig: Rig, anim: PerseonAnimation, options: { seed?: number } = {}) => {
        const a = anim.play({ parent: WORLD, ...options })
        const b = anim.play({ parent: WORLD, ...options })
        return [session(rig, a), session(rig, b)] as const
    }

    test("'fixed' repeats with its own seed even when the animation has none, and is its own seed's", () => {
        const rig = new Rig()
        const anim = oneEmitter(rig, undefined, { randomness: { seedMode: 'fixed', seed: 5 } })
        const [a, b] = twoPlays(rig, anim)
        expect(b).toEqual(a)
        const playback = anim.play({ parent: WORLD })
        session(rig, playback)
        playback.reset()
        expect(session(rig, playback)).toEqual(a)

        const other = new Rig()
        const different = oneEmitter(other, undefined, { randomness: { seedMode: 'fixed', seed: 6 } })
        expect(session(other, different.play({ parent: WORLD })).a).not.toEqual(a.a)
        anim.destroy()
        different.destroy()
    })

    test("'fixed' does not follow the seed of the playback; an inheriting emitter does", () => {
        const rig = new Rig()
        const anim = build(
            rig,
            rig.config(10, [
                rig.emitterOf('fixed', { randomness: { seedMode: 'fixed', seed: 5 } }),
                rig.emitterOf('inherit'),
            ]),
        )
        const [one, two] = [anim.play({ parent: WORLD, seed: 1 }), anim.play({ parent: WORLD, seed: 2 })].map((p) =>
            session(rig, p),
        )
        expect(two.fixed).toEqual(one.fixed)
        expect(two.inherit).not.toEqual(one.inherit)
        anim.destroy()
    })

    test('inheriting repeats in an animation with a seed and varies in one without', () => {
        const seededRig = new Rig()
        const seeded = oneEmitter(seededRig, 31)
        const [s1, s2] = twoPlays(seededRig, seeded)
        expect(s2).toEqual(s1)

        const looseRig = new Rig()
        const loose = oneEmitter(looseRig, undefined)
        const [l1, l2] = twoPlays(looseRig, loose)
        expect(l2.a).not.toEqual(l1.a)
        seeded.destroy()
        loose.destroy()
    })

    test("'auto' varies on every session inside a seeded animation, while the others repeat", () => {
        const rig = new Rig()
        const anim = build(
            rig,
            rig.config(77, [rig.emitterOf('auto', { randomness: { seedMode: 'auto' } }), rig.emitterOf('inherit')]),
        )
        const plays = [0, 1, 2].map(() => session(rig, anim.play({ parent: WORLD })))
        expect(plays[1].inherit).toEqual(plays[0].inherit)
        expect(plays[2].inherit).toEqual(plays[0].inherit)
        const autos = plays.map((drawn) => JSON.stringify(drawn.auto))
        expect(new Set(autos).size).toBe(3)

        // A reset is a session too.
        const playback = anim.play({ parent: WORLD })
        const before = session(rig, playback)
        playback.reset()
        const after = session(rig, playback)
        expect(after.inherit).toEqual(before.inherit)
        expect(after.auto).not.toEqual(before.auto)
        anim.destroy()
    })

    test('two emitters that inherit from the same animation do not draw the same stream', () => {
        const rig = new Rig()
        const anim = build(rig, rig.config(5, [rig.emitterOf('a'), rig.emitterOf('b')]))
        const drawn = session(rig, anim.play({ parent: WORLD }))
        expect(drawn.a).toHaveLength(6)
        expect(drawn.b).toHaveLength(6)
        expect(drawn.a).not.toEqual(drawn.b)
        const xsOfA = new Set(drawn.a.map(([x]) => x))
        expect(drawn.b.some(([x]) => xsOfA.has(x))).toBe(false)
        anim.destroy()
    })

    test('an inheriting emitter gets its stream from its id, not from its place in the animation', () => {
        const apart = new Rig()
        const forward = build(apart, apart.config(5, [apart.emitterOf('a'), apart.emitterOf('b')]))
        const together = new Rig()
        const backward = build(together, together.config(5, [together.emitterOf('b'), together.emitterOf('a')]))
        const first = session(apart, forward.play({ parent: WORLD }))
        const second = session(together, backward.play({ parent: WORLD }))
        expect(second.a).toEqual(first.a)
        expect(second.b).toEqual(first.b)
        forward.destroy()
        backward.destroy()
    })
})

// ── 10. The variation seed of a host ────────────────────────────────────────

describe('a host that fixes the variation seed of the session', () => {
    const emitters = (rig: Rig) => [
        rig.emitterOf('inherit'),
        rig.emitterOf('auto', { randomness: { seedMode: 'auto' } }),
    ]

    /** A playback of `anim` whose session begins again on the variation seed `value`. */
    const fixed = (anim: PerseonAnimation, value: number | undefined) => {
        const playback = anim.play({ parent: WORLD })
        playback.instance.hostVariationSeed = value
        playback.reset()
        return playback
    }

    test('an animation without a seed repeats, in its emitters that inherit and in those on auto', () => {
        const rig = new Rig()
        const anim = build(rig, rig.config(undefined, emitters(rig)))
        const playback = fixed(anim, 777)
        rig.take()
        const first = session(rig, playback)
        playback.reset()
        const second = session(rig, playback)
        expect(second).toEqual(first)
        expect(first.inherit).toHaveLength(6)

        // Another playback with the same value is the same take; another value is another.
        const twin = fixed(anim, 777)
        rig.take()
        expect(session(rig, twin)).toEqual(first)
        const other = fixed(anim, 778)
        rig.take()
        const different = session(rig, other)
        expect(different.inherit).not.toEqual(first.inherit)
        expect(different.auto).not.toEqual(first.auto)
        anim.destroy()
    })

    test('inside a seeded animation only the emitters on auto follow it', () => {
        const rig = new Rig()
        const anim = build(rig, rig.config(8, emitters(rig)))
        const plain = session(rig, anim.play({ parent: WORLD }))
        const one = fixed(anim, 1)
        rig.take()
        const withOne = session(rig, one)
        const two = fixed(anim, 2)
        rig.take()
        const withTwo = session(rig, two)
        expect(withOne.inherit).toEqual(plain.inherit)
        expect(withTwo.inherit).toEqual(plain.inherit)
        expect(withTwo.auto).not.toEqual(withOne.auto)
        // The same value repeats.
        one.reset()
        expect(session(rig, one).auto).toEqual(withOne.auto)
        anim.destroy()
    })

    test('it does not outlive the playback: a recycled one varies again', () => {
        const rig = new Rig()
        const anim = build(rig, rig.config(undefined, emitters(rig)))
        const playback = fixed(anim, 777)
        rig.take()
        const held = session(rig, playback)
        const { instance } = playback
        playback.release()
        expect(instance.hostVariationSeed).toBeUndefined()

        const recycled = anim.play({ parent: WORLD })
        expect(recycled.instance).toBe(instance)
        const next = session(rig, recycled)
        expect(next.inherit).not.toEqual(held.inherit)
        expect(next.auto).not.toEqual(held.auto)
        anim.destroy()
    })
})

// ── 11. A seed that is not valid ────────────────────────────────────────────

describe('a seed that is not valid in play({ seed })', () => {
    /** Every kind of value that is not a seed, and how the report names it. */
    const INVALID: Array<[string, unknown, string]> = [
        ['NaN', Number.NaN, 'NaN'],
        ['negative', -5, '-5'],
        ['negative fraction', -0.5, '-0.5'],
        ['one past the top', 2 ** 32, '4294967296'],
        ['huge', 1e300, '1e+300'],
        ['beyond the safe integers', 2 ** 60, '1152921504606847000'],
        ['not whole', 3.7, '3.7'],
        ['infinite', Number.POSITIVE_INFINITY, 'Infinity'],
        ['minus infinite', Number.NEGATIVE_INFINITY, '-Infinity'],
        ['a numeric string', '42', '"42"'],
        ['a string', 'abc', '"abc"'],
        ['a boolean', true, 'true'],
        ['an object', { seed: 1 }, 'an object'],
        ['a bigint', BigInt(7), '7n'],
    ]

    const reportOf = (what: string, shown: string) =>
        `Perseon - ${what}: the seed ${shown} was ignored, because a seed is a whole number from 0 to 4294967295. ` +
        "The playback runs as if no seed had been passed: on the animation's randomness.seed, or on a new one " +
        'every session when it declares none.'

    /** `play` with a value the types do not allow: what a game written in plain JavaScript can pass. */
    const playWith = (anim: PerseonAnimation, seed: unknown) => anim.play({ parent: WORLD, seed: seed as number })

    test.each(INVALID)('%s: is told, and the playback runs on the seed of the animation', (_name, seed, shown) => {
        const rig = new Rig()
        const anim = oneEmitter(rig, 12)
        const expected = session(rig, anim.play({ parent: WORLD }))
        expect(warn).not.toHaveBeenCalled()

        const playback = playWith(anim, seed)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(warn).toHaveBeenCalledWith(reportOf('play({ seed })', shown))
        expect(playback.seed).toBe(12)
        expect(session(rig, playback)).toEqual(expected)
        anim.destroy()
    })

    test.each(INVALID)('%s: on an animation without a seed, the playback runs as one with no seed', (_name, seed) => {
        const rig = new Rig()
        const anim = oneEmitter(rig, undefined)
        /** A playback whose session begins again on a variation seed the test fixes. */
        const onVariation = (playback: PerseonPlayback) => {
            playback.instance.hostVariationSeed = 777
            playback.reset()
            rig.take()
            return playback
        }
        const expected = session(rig, onVariation(anim.play({ parent: WORLD })))
        const playback = onVariation(playWith(anim, seed))
        expect(playback.seed).toBeUndefined()
        expect(session(rig, playback)).toEqual(expected)
        expect(warn).toHaveBeenCalledTimes(1)
        anim.destroy()
    })

    test.each(INVALID)('%s: a new playback and a recycled one behave the same', (_name, seed) => {
        const fresh = new Rig()
        const freshAnim = oneEmitter(fresh, 12)
        const newOne = playWith(freshAnim, seed)
        const fromNew = session(fresh, newOne)
        const warnedNew = warn.mock.calls.length

        const pooled = new Rig()
        const pooledAnim = oneEmitter(pooled, 12)
        const warmup = pooledAnim.play({ parent: WORLD })
        session(pooled, warmup)
        warmup.release()
        warn.mockClear()
        const recycled = playWith(pooledAnim, seed)
        expect(recycled.instance).toBe(warmup.instance)

        expect(session(pooled, recycled)).toEqual(fromNew)
        expect(recycled.seed).toBe(newOne.seed)
        expect(warn.mock.calls.length).toBe(warnedNew)
        freshAnim.destroy()
        pooledAnim.destroy()
    })

    test('an unseeded animation given values that are not seeds still varies on every play', () => {
        const rig = new Rig()
        const anim = oneEmitter(rig, undefined)
        const takes = [3.7, -5, Number.NaN, 2 ** 32].map((seed) => session(rig, playWith(anim, seed)).a)
        expect(new Set(takes.map((take) => JSON.stringify(take))).size).toBe(takes.length)
        anim.destroy()
    })

    test('is told once per animation and place, whatever the value and however many plays', () => {
        const rig = new Rig()
        const anim = oneEmitter(rig, 12)
        for (const seed of [3.7, 3.7, -1, 'x', {}]) playWith(anim, seed)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(warn).toHaveBeenCalledWith(reportOf('play({ seed })', '3.7'))

        // `prepare` is another place, told once too; another animation has a memory of its own.
        anim.prepare({ parent: WORLD, seed: -1 })
        anim.prepare({ parent: WORLD, seed: 9.5 })
        expect(warn).toHaveBeenCalledTimes(2)
        expect(warn).toHaveBeenLastCalledWith(reportOf('prepare({ seed })', '-1'))
        const other = oneEmitter(new Rig(), 12)
        playWith(other, 3.7)
        expect(warn).toHaveBeenCalledTimes(3)
        anim.destroy()
        other.destroy()
    })

    test('reseed() on a playback ignores it the same way', () => {
        const rig = new Rig()
        const anim = oneEmitter(rig, 12)
        const playback = anim.prepare({ parent: WORLD, seed: 99 })
        playback.reseed(1.5)
        expect(playback.seed).toBe(12)
        expect(warn).toHaveBeenCalledWith(reportOf('reseed()', '1.5'))
        playback.reseed(99)
        expect(playback.seed).toBe(99)
        anim.destroy()
    })

    test("under diagnostics 'throw' it is a PerseonConfigError, before any instance is taken", () => {
        const rig = new Rig()
        const config = rig.config(12, [rig.emitterOf('a')])
        const anim = new PerseonAnimation(config, rig.renderer, undefined, undefined, createDiagnostics('throw'))
        const warmup = anim.play({ parent: WORLD })
        warmup.release()
        expect(() => playWith(anim, -1)).toThrow(PerseonConfigError)
        expect(() => playWith(anim, -1)).toThrow(reportOf('play({ seed })', '-1'))
        // The idle instance is still there for the next play.
        expect(anim.play({ parent: WORLD }).instance).toBe(warmup.instance)
        anim.destroy()
    })

    test("under diagnostics 'silent' it is not told, and is still ignored", () => {
        const rig = new Rig()
        const config = rig.config(12, [rig.emitterOf('a')])
        const anim = new PerseonAnimation(config, rig.renderer, undefined, undefined, createDiagnostics('silent'))
        expect(playWith(anim, 3.7).seed).toBe(12)
        expect(warn).not.toHaveBeenCalled()
        anim.destroy()
    })
})

describe('no seed in play({ seed })', () => {
    test.each([undefined, null])('%s: is not told, and runs on the seed of the animation', (seed) => {
        const rig = new Rig()
        const anim = oneEmitter(rig, 12)
        const playback = anim.play({ parent: WORLD, seed: seed as undefined })
        expect(playback.seed).toBe(12)
        expect(warn).not.toHaveBeenCalled()
        anim.destroy()
    })
})

describe('a valid seed in play({ seed })', () => {
    /** The ends of the range and a few inside it. */
    const VALID = [0, 1, 12, 2 ** 31, 2 ** 32 - 2, 2 ** 32 - 1]

    test.each(VALID)('%s: is not told, and runs as the animation declaring it does', (seed) => {
        const rig = new Rig()
        const declared = oneEmitter(rig, seed)
        const expected = session(rig, declared.play({ parent: WORLD }))

        const anim = oneEmitter(rig, 7)
        const playback = anim.play({ parent: WORLD, seed })
        expect(playback.seed).toBe(seed)
        expect(session(rig, playback)).toEqual(expected)
        expect(warn).not.toHaveBeenCalled()
        declared.destroy()
        anim.destroy()
    })

    test('undefined is no seed, and is not told', () => {
        const rig = new Rig()
        const anim = oneEmitter(rig, 12)
        expect(anim.play({ parent: WORLD, seed: undefined }).seed).toBe(12)
        expect(anim.prepare({ parent: WORLD, seed: undefined }).seed).toBe(12)
        expect(warn).not.toHaveBeenCalled()
        anim.destroy()
    })

    test('the two ends of the range are two different takes', () => {
        const rig = new Rig()
        const anim = oneEmitter(rig, undefined)
        const bottom = session(rig, anim.play({ parent: WORLD, seed: 0 }))
        const top = session(rig, anim.play({ parent: WORLD, seed: 2 ** 32 - 1 }))
        expect(top.a).not.toEqual(bottom.a)
        anim.destroy()
    })
})
