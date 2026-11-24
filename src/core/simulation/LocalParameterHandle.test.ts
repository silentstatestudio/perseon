import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Stage } from '../../characterization/harness'
import { describeAllocation, heapGrowth, median } from '../../testSupport/allocation'
import { animation, emitter, layer, type ParameterSpec } from '../../characterization/fixtures'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { SeededRNG } from '../utils/SeededRNG'
import type { ParticleAnimationOptions } from '../types'
import type { Emitter } from './Emitter'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * `pb.param(id)`, the handle of a local on an instance. These tests SUPPOSE the
 * following declaration:
 *
 *  - `PerseonPlayback#param(id)` hands out a handle with `get()`, `set(value)`,
 *    `reset()`, `current`, `overridden` and `pinned`, the members of
 *    `ParameterHandle` (the `option()` one). An unknown id throws a
 *    `PerseonConfigError` that names the id and lists the declared ones.
 *  - `set(number)` writes the value, clipped to the declared domain, and pins
 *    it: no draw or Linked evaluation overwrites it. `set(config)` replaces the
 *    local's strategy and unpins it. The last call wins. `reset()` drops both
 *    and goes back to the value the instance started from: the template's
 *    default if the animation had one when the instance was prepared, else the
 *    data. `animation.param(id)` is in `LocalDefaultHandle.test.ts`.
 *  - A pinned local takes its value in the act; a replaced strategy takes
 *    effect at the scope's next draw (session, cycle or birth).
 *    A pinned 'particle' local reaches only the
 *    particles born after it, and a replaced strategy keeps the local's value
 *    until that draw, a Linked one included.
 *  - `current` of a `'playback'` local is its value; of a `'particle'`
 *    one it is `undefined`. For an `'emitter'` local it is not specified
 *    which emitter's value it is: nothing here reads it.
 *  - Locals are observed through what the particles show: a rotation Linked to
 *    the local with an identity curve over [0, 6] shows its value in radians.
 *
 * Type checks are made by `pnpm typecheck`.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

/** Identity over [0, 6], inside the domain of a rotation. */
const identityUpTo6 = (sourceParameterId: string) => ({
    sourceParameterId,
    transferFunction: {
        points: [
            { x: 0, y: 0 },
            { x: 6, y: 6 },
        ],
        segmentBends: [0],
    },
})

const SCOPES = ['playback', 'emitter', 'particle'] as const
type Scope = (typeof SCOPES)[number]

const local = (id: string, scope: Scope, value: ParameterSpec['value']): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 6 },
    value,
    sampleScope: scope,
})

const RANGE_1_5 = { min: 1, max: 5 }
const RANGE_4_5 = { min: 4, max: 5 }

/** One emitter, one particle per frame, whose rotation is the value of local `k`, declared with `value` in `scope`. */
const readerOf = (scope: Scope, value: ParameterSpec['value']): ParticleAnimationOptions => {
    const reads = { rotation: { value: identityUpTo6('k') } }
    const declared = local('k', scope, value)
    const rate = { emission: { rate: 50 }, randomness: { seedMode: 'fixed' as const, seed: 7 } }
    switch (scope) {
        case 'playback':
            return animation({
                globalParameters: [declared],
                emitters: [emitter({ id: 'a', ...rate, particles: layer(reads) })],
            })
        case 'emitter':
            return animation({
                emitters: [{ ...emitter({ id: 'a', ...rate, particles: layer(reads) }), localParameters: [declared] }],
            })
        case 'particle':
            return animation({
                emitters: [emitter({ id: 'a', ...rate, particles: layer({ ...reads, localParameters: [declared] }) })],
            })
    }
}

const emitterOf = (playback: PerseonPlayback, id = 'a'): Emitter => playback.instance.getEmitter(id) as Emitter

/** Pump `frames` frames; the rotation of every particle born in them, in order, by the playback (root) that shows it. */
const bornByRoot = (stage: Stage, frames: number): Record<number, number[]> => {
    const seen = new Set(stage.snapshot().particles.map((particle) => particle.id))
    const rotations: Record<number, number[]> = {}
    for (let frame = 0; frame < frames; frame++) {
        for (const particle of stage.pump(20, 1).particles) {
            if (seen.has(particle.id)) continue
            seen.add(particle.id)
            ;(rotations[particle.root] ??= []).push(particle.rotation)
        }
    }
    return rotations
}

/** The rotation of every particle of the first playback born in the next `frames` frames. */
const born = (stage: Stage, frames: number): number[] => bornByRoot(stage, frames)[0] ?? []

/**
 * Stop the session of a playback and start it with the emission open: what `stop` keeps is what `reset`
 * keeps (a `reset()` would begin the session again with its emitters as they are).
 */
const restart = (playback: PerseonPlayback) => {
    playback.stop()
    playback.start(true)
}

const catchError = (run: () => void): unknown => {
    try {
        run()
    } catch (error) {
        return error
    }
    return undefined
}

const allEqual = (values: number[], expected: number) => values.every((value) => Math.abs(value - expected) < 1e-6)
const allWithin = (values: number[], range: { min: number; max: number }) =>
    values.every((value) => value >= range.min - 1e-6 && value <= range.max + 1e-6)

let stages: Stage[] = []
const stageOf = (config: ParticleAnimationOptions): Stage => {
    const stage = createStage(config)
    stages.push(stage)
    return stage
}

beforeEach(() => {
    expect.hasAssertions()
})
afterEach(() => {
    stages.forEach((stage) => stage.destroy())
    stages = []
})

// ── The handle ──────────────────────────────────────────────────────────────

describe('pb.param(id): which local', () => {
    test('an id the animation does not declare throws a PerseonConfigError that names it and lists the declared ones', () => {
        const playback = stageOf(readerOf('playback', 2)).play()

        const error = catchError(() => playback.param('kk'))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as Error).message).toMatch(/kk/)
        expect((error as Error).message).toMatch(/\bk\b/)
    })

    test('two handles of one id are two views of the same local', () => {
        const playback = stageOf(readerOf('playback', 2)).play()
        const first = playback.param('k')
        const second = playback.param('k')

        first.set(4)

        expect(second.current).toBe(4)
        expect(second.overridden).toBe(true)
    })

    test('a handle taken before a set of its local keeps working after it', () => {
        const stage = stageOf(readerOf('particle', 2))
        const playback = stage.play()
        const handle = playback.param('k')

        handle.set(RANGE_4_5)
        handle.set(3)

        expect(allEqual(born(stage, 4), 3)).toBe(true)
    })
})

describe('pb.param(id).set(number): fix the value', () => {
    for (const scope of SCOPES) {
        test(`a '${scope}' local drawn from a Range shows the value set in every particle born after it`, () => {
            const stage = stageOf(readerOf(scope, RANGE_1_5))
            const playback = stage.play()
            expect(born(stage, 4).length).toBeGreaterThan(1)

            playback.param('k').set(3)

            const after = born(stage, 6)
            expect(after.length).toBeGreaterThan(1)
            expect(allEqual(after, 3)).toBe(true)
        })
    }

    for (const scope of SCOPES) {
        test(`a '${scope}' local drawn from a Range and fixed before the first frame is never drawn`, () => {
            const stage = stageOf(readerOf(scope, RANGE_1_5))
            const playback = stage.play({ emit: false })

            playback.param('k').set(2)
            restart(playback)

            expect(allEqual(born(stage, 6), 2)).toBe(true)
        })
    }

    test('a Linked local takes the value set, whatever the source it reads', () => {
        const stage = stageOf(
            animation({
                globalParameters: [local('base', 'playback', 1), local('k', 'playback', identityUpTo6('base'))],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        particles: layer({ rotation: { value: identityUpTo6('k') } }),
                    }),
                ],
            }),
        )
        const playback = stage.play()
        stage.pump(20, 2)

        playback.param('k').set(4)
        const after = born(stage, 4)
        playback.param('base').set(2)
        const later = born(stage, 4)

        expect(allEqual(after, 4)).toBe(true)
        expect(allEqual(later, 4)).toBe(true)
    })

    test('a value outside the declared domain is clipped to it', () => {
        const stage = stageOf(readerOf('playback', 2))
        const playback = stage.play()

        playback.param('k').set(9)
        expect(playback.param('k').current).toBe(6)
        expect(allEqual(born(stage, 3), 6)).toBe(true)

        playback.param('k').set(-3)
        expect(playback.param('k').current).toBe(0)
    })

    test('a number that is not finite throws a PerseonConfigError and leaves the value as it was', () => {
        const playback = stageOf(readerOf('playback', 2)).play()
        const handle = playback.param('k')
        handle.set(3)

        const error = catchError(() => handle.set(Number.NaN))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect(handle.current).toBe(3)
    })

    test('the value survives the reset of the session: reset() of the playback keeps what is fixed', () => {
        const stage = stageOf(readerOf('playback', RANGE_1_5))
        const playback = stage.play()
        playback.param('k').set(3)

        restart(playback)

        expect(playback.param('k').current).toBe(3)
        expect(allEqual(born(stage, 4), 3)).toBe(true)
    })

    test('a fixed local does not reach another instance of the animation', () => {
        const stage = stageOf(readerOf('particle', 2))
        const first = stage.play()
        stage.play()

        first.param('k').set(5)
        const both = bornByRoot(stage, 4)

        expect(both[0].length).toBeGreaterThan(1)
        expect(both[1].length).toBeGreaterThan(1)
        expect(allEqual(both[0], 5)).toBe(true)
        expect(allEqual(both[1], 2)).toBe(true)
    })
})

describe('pb.param(id).set(config): replace the strategy', () => {
    test("a 'particle' local Fixed in the data draws from the Range set, a value per particle", () => {
        const stage = stageOf(readerOf('particle', 2))
        const playback = stage.play()
        expect(allEqual(born(stage, 3), 2)).toBe(true)

        playback.param('k').set({ min: 4, max: 5 })

        const after = born(stage, 8)
        expect(allWithin(after, RANGE_4_5)).toBe(true)
        expect(new Set(after).size).toBeGreaterThan(1)
    })

    test("a 'playback' local takes the strategy at the next session: one draw from the Range for the whole of it", () => {
        const stage = stageOf(readerOf('playback', 2))
        const playback = stage.play()

        playback.param('k').set({ min: 4, max: 5 })
        restart(playback)

        const after = born(stage, 4)
        expect(allWithin(after, RANGE_4_5)).toBe(true)
        expect(new Set(after).size).toBe(1)
    })

    test('get() returns a copy of the config set, not the object the host handed in', () => {
        const stage = stageOf(readerOf('particle', 2))
        const handle = stage.play().param('k')
        const config = { min: 4, max: 5 }

        handle.set(config)
        config.max = 1

        expect(handle.get()).toEqual({ min: 4, max: 5 })
        expect(handle.get()).not.toBe(handle.get())
    })

    test('a config that does not validate throws a PerseonConfigError and leaves the instance as it was', () => {
        const stage = stageOf(readerOf('particle', RANGE_1_5))
        const handle = stage.play().param('k')

        const error = catchError(() => handle.set({ min: 5, max: 4 }))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect(handle.get()).toEqual(RANGE_1_5)
        expect(handle.overridden).toBe(false)
    })
})

describe('precedence of a local on an instance: the last call wins', () => {
    test("'particle': a number, a config and a number again", () => {
        const stage = stageOf(readerOf('particle', 2))
        const handle = stage.play().param('k')

        handle.set(1)
        const first = born(stage, 4)
        handle.set({ min: 4, max: 5 })
        const second = born(stage, 8)
        handle.set(3)
        const third = born(stage, 4)

        expect(allEqual(first, 1)).toBe(true)
        expect(allWithin(second, RANGE_4_5)).toBe(true)
        expect(new Set(second).size).toBeGreaterThan(1)
        expect(allEqual(third, 3)).toBe(true)
    })

    test("'particle': a config set after a number draws again, the number is no longer fixed", () => {
        const stage = stageOf(readerOf('particle', 2))
        const handle = stage.play().param('k')

        handle.set(1)
        handle.set({ min: 4, max: 5 })

        const after = born(stage, 6)
        expect(after.length).toBeGreaterThan(1)
        expect(after.some((value) => Math.abs(value - 1) < 1e-6)).toBe(false)
        expect(allWithin(after, RANGE_4_5)).toBe(true)
    })

    test("'playback': a number set after a config that was waiting for the next session fixes the value in the act", () => {
        const stage = stageOf(readerOf('playback', 2))
        const playback = stage.play()
        const handle = playback.param('k')

        handle.set(RANGE_4_5)
        handle.set(1)

        expect(handle.current).toBe(1)
        restart(playback)
        expect(allEqual(born(stage, 3), 1)).toBe(true)
    })

    test('pinned: a number pins, a config unpins, a number pins again', () => {
        const handle = stageOf(readerOf('playback', 2)).play().param('k')
        expect(handle.pinned).toBe(false)

        handle.set(3)
        const afterNumber = handle.pinned
        handle.set(RANGE_4_5)
        const afterConfig = handle.pinned
        handle.set(4)

        expect([afterNumber, afterConfig, handle.pinned]).toEqual([true, false, true])
    })
})

describe('pb.param(id).reset()', () => {
    for (const scope of SCOPES) {
        test(`a '${scope}' local goes back to the data: the fixed value and the replaced strategy both go`, () => {
            const stage = stageOf(readerOf(scope, 2))
            const playback = stage.play()
            const handle = playback.param('k')
            handle.set(5)
            handle.set(RANGE_4_5)
            handle.set(5)

            handle.reset()
            restart(playback)

            expect(allEqual(born(stage, 4), 2)).toBe(true)
        })
    }

    test('a Fixed playback local takes the value of the data in the act', () => {
        const playback = stageOf(readerOf('playback', 2)).play()
        const handle = playback.param('k')
        handle.set(5)
        expect(handle.current).toBe(5)

        handle.reset()

        expect(handle.current).toBe(2)
    })

    test('a local whose data is a Range is drawn again from it, no longer fixed', () => {
        const stage = stageOf(readerOf('particle', RANGE_1_5))
        const playback = stage.play()
        const handle = playback.param('k')
        handle.set(5)

        handle.reset()

        const after = born(stage, 8)
        expect(allWithin(after, RANGE_1_5)).toBe(true)
        expect(new Set(after).size).toBeGreaterThan(1)
        expect(handle.get()).toEqual(RANGE_1_5)
    })

    test('a local the instance never touched: reset() does nothing and does not throw', () => {
        const stage = stageOf(readerOf('particle', 2))
        const handle = stage.play().param('k')

        expect(() => handle.reset()).not.toThrow()

        expect(handle.overridden).toBe(false)
        expect(allEqual(born(stage, 3), 2)).toBe(true)
    })

    test('reset() also drops a substitution made with set(config): the strategy of the data is back', () => {
        const stage = stageOf(readerOf('particle', 2))
        const handle = stage.play().param('k')
        handle.set({ min: 4, max: 5 })

        handle.reset()

        expect(handle.get()).toBe(2)
        expect(allEqual(born(stage, 4), 2)).toBe(true)
    })
})

describe('get(), current, overridden and pinned, as in ParameterHandle', () => {
    test('before any call: get() is a copy of the data, current its value, nothing is overridden or pinned', () => {
        const data = { min: 1, max: 5 }
        const handle = stageOf(readerOf('playback', data)).play().param('k')

        expect(handle.get()).toEqual(data)
        expect(handle.get()).not.toBe(data)
        expect([handle.overridden, handle.pinned]).toEqual([false, false])
        expect(handle.current).toBeGreaterThanOrEqual(1)
        expect(handle.current).toBeLessThanOrEqual(5)
    })

    test("a 'playback' local shows its value as current, whatever the strategy: the draw, then the number set", () => {
        const stage = stageOf(readerOf('playback', RANGE_1_5))
        const playback = stage.play()
        stage.pump(20, 2)
        const handle = playback.param('k')
        const drawn = handle.current as number

        handle.set(4.5)

        expect(drawn).toBeGreaterThanOrEqual(1)
        expect(drawn).toBeLessThanOrEqual(5)
        expect(handle.current).toBe(4.5)
    })

    test("a 'particle' local has no value of its own, but a particle's: current is undefined", () => {
        const handle = stageOf(readerOf('particle', 2)).play().param('k')

        expect(handle.current).toBeUndefined()
    })

    test('overridden is true after a set of either kind and false after reset()', () => {
        const handle = stageOf(readerOf('playback', 2)).play().param('k')

        handle.set(3)
        const afterNumber = handle.overridden
        handle.reset()
        const afterReset = handle.overridden
        handle.set(RANGE_4_5)
        const afterConfig = handle.overridden
        handle.reset()

        expect([afterNumber, afterReset, afterConfig, handle.overridden]).toEqual([true, false, true, false])
    })
})

// ── The particles alive (a pinned value only affects those born after it) ────

describe("a pinned 'particle' local reaches the particles born after it, not those alive", () => {
    /** The particles the first playback shows now. */
    const shown = (stage: Stage) => stage.snapshot().particles.filter((particle) => particle.root === 0)
    /** The rotation of the particles of `ids` the first playback shows now; one of them that died is left out. */
    const rotationsOf = (stage: Stage, ids: ReadonlySet<number>) =>
        shown(stage)
            .filter((particle) => ids.has(particle.id))
            .map((particle) => particle.rotation)
    /** The ids of the particles the first playback shows now that are not in any of `known`. */
    const newIds = (stage: Stage, ...known: ReadonlySet<number>[]) =>
        new Set(
            shown(stage)
                .map((particle) => particle.id)
                .filter((id) => known.every((set) => !set.has(id))),
        )

    const DATA: [string, ParameterSpec['value']][] = [
        ['Fixed', 1],
        ['a Range', RANGE_1_5],
        ['a Random list', { selectionMode: 'ordered', values: [{ value: 1 }, { value: 2 }] }],
    ]

    for (const [name, data] of DATA) {
        // Before: set(5) was seeded into the live ones and they showed it on the next frame.
        test(`${name}: after set(5) the particles alive keep the value they were born with, and those born after show 5`, () => {
            const stage = stageOf(readerOf('particle', data))
            const playback = stage.play()
            stage.pump(20, 4)
            const before = new Map(shown(stage).map((particle) => [particle.id, particle.rotation]))
            expect(before.size).toBeGreaterThan(1)

            playback.param('k').set(5)
            const frame = stage.pump(20, 2).particles.filter((particle) => particle.root === 0)
            const alive = frame.filter((particle) => before.has(particle.id))
            const newborn = frame.filter((particle) => !before.has(particle.id))

            expect(alive).toHaveLength(before.size)
            alive.forEach((particle) => expect(particle.rotation).toBeCloseTo(before.get(particle.id) as number, 9))
            expect(newborn.length).toBeGreaterThan(0)
            expect(
                allEqual(
                    newborn.map((particle) => particle.rotation),
                    5,
                ),
            ).toBe(true)
        })
    }

    // Before: the live ones at the pin also took the 5.
    test('reset(): those born while it was pinned keep 5, those born before keep 1, and those born after show the data', () => {
        const stage = stageOf(readerOf('particle', 1))
        const playback = stage.play()
        stage.pump(20, 3)
        const before = newIds(stage)
        playback.param('k').set(5)
        stage.pump(20, 3)
        const whilePinned = newIds(stage, before)

        playback.param('k').reset()
        const after = born(stage, 3)

        expect(before.size).toBeGreaterThan(1)
        expect(whilePinned.size).toBeGreaterThan(1)
        expect(allEqual(rotationsOf(stage, before), 1)).toBe(true)
        expect(rotationsOf(stage, whilePinned)).toHaveLength(whilePinned.size)
        expect(allEqual(rotationsOf(stage, whilePinned), 5)).toBe(true)
        expect(after.length).toBeGreaterThan(1)
        expect(allEqual(after, 1)).toBe(true)
    })

    // Before: once pinned, a Linked one stopped following its source in the live ones too.
    test('a Linked one: those alive at the pin go on following their source; those born while it is pinned keep the value, even after reset()', () => {
        const stage = stageOf(
            animation({
                globalParameters: [local('e', 'playback', 1)],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        particles: layer({
                            rotation: { value: identityUpTo6('k') },
                            localParameters: [local('k', 'particle', identityUpTo6('e'))],
                        }),
                    }),
                ],
            }),
        )
        const playback = stage.play()
        stage.pump(20, 3)
        const before = newIds(stage)
        playback.param('k').set(4)
        stage.pump(20, 3)
        playback.param('e').set(2)
        stage.pump(20, 2)
        const whilePinned = newIds(stage, before)
        const followed = rotationsOf(stage, before)
        const kept = rotationsOf(stage, whilePinned)
        playback.param('k').reset()
        playback.param('e').set(3)
        stage.pump(20, 2)
        const afterReset = newIds(stage, before, whilePinned)

        expect(before.size).toBeGreaterThan(1)
        expect(whilePinned.size).toBeGreaterThan(1)
        expect(allEqual(followed, 2)).toBe(true)
        expect(allEqual(kept, 4)).toBe(true)
        expect(allEqual(rotationsOf(stage, before), 3)).toBe(true)
        expect(rotationsOf(stage, whilePinned)).toHaveLength(whilePinned.size)
        expect(allEqual(rotationsOf(stage, whilePinned), 4)).toBe(true)
        expect(afterReset.size).toBeGreaterThan(0)
        expect(allEqual(rotationsOf(stage, afterReset), 3)).toBe(true)
    })
})

// ── set(number) is a knob: each node notices it at its stage ──

describe('set(number) moves a knob: each node that reads the local notices it at its stage', () => {
    const shown = (stage: Stage) => stage.snapshot().particles.filter((particle) => particle.root === 0)

    for (const scope of SCOPES) {
        // The rotation is a Linked of the tick; a 'particle' local is the particle's own, drawn at its birth.
        const what = scope === 'particle' ? 'keeps the value each was born with' : 'shows it at the next frame'
        test(`'${scope}', tick: the Linked rotation of every particle alive ${what}`, () => {
            const stage = stageOf(readerOf(scope, 1))
            const playback = stage.play()
            stage.pump(20, 4)
            const alive = new Set(shown(stage).map((particle) => particle.id))
            expect(alive.size).toBeGreaterThan(1)

            playback.param('k').set(5)
            const after = stage
                .pump(20, 1)
                .particles.filter((particle) => alive.has(particle.id))
                .map((particle) => particle.rotation)

            expect(after).toHaveLength(alive.size)
            expect(allEqual(after, scope === 'particle' ? 1 : 5)).toBe(true)
        })

        test(`'${scope}', birth: every particle born after the set shows it`, () => {
            const stage = stageOf(readerOf(scope, 1))
            const playback = stage.play()
            stage.pump(20, 4)

            playback.param('k').set(5)

            const after = born(stage, 4)
            expect(after.length).toBeGreaterThan(1)
            expect(allEqual(after, 5)).toBe(true)
        })
    }
})

// ── set(config) takes effect at the local's next draw ─────────

describe("set(config) takes effect at the local's next draw, by its scope", () => {
    const shown = (stage: Stage) => stage.snapshot().particles.filter((particle) => particle.root === 0)

    /** `k`, declared in `scope` as a Fixed 1, read by the rotation; `e`, a 'playback' Fixed 5 nobody reads. */
    const fixedK = (scope: Scope, emission: Record<string, unknown> = { emission: { rate: 50 } }) => {
        const reads = { rotation: { value: identityUpTo6('k') } }
        const k = local('k', scope, 1)
        const e = local('e', 'playback', 5)
        const base = { id: 'a', ...emission, randomness: { seedMode: 'fixed' as const, seed: 7 } }
        switch (scope) {
            case 'playback':
                return animation({
                    globalParameters: [e, k],
                    emitters: [emitter({ ...base, particles: layer(reads) })],
                })
            case 'emitter':
                return animation({
                    globalParameters: [e],
                    emitters: [{ ...emitter({ ...base, particles: layer(reads) }), localParameters: [k] }],
                })
            case 'particle':
                return animation({
                    globalParameters: [e],
                    emitters: [emitter({ ...base, particles: layer({ ...reads, localParameters: [k] }) })],
                })
        }
    }

    test("'playback': a Linked set in the middle of a session waits for the next one; until then the local keeps its value", () => {
        const stage = stageOf(fixedK('playback'))
        const playback = stage.play()
        stage.pump(20, 2)

        playback.param('k').set(identityUpTo6('e'))
        const during = born(stage, 4)
        const alive = shown(stage).map((particle) => particle.rotation)
        restart(playback)
        const next = born(stage, 4)

        expect(during.length).toBeGreaterThan(1)
        expect(allEqual(during, 1)).toBe(true)
        expect(allEqual(alive, 1)).toBe(true)
        expect(next.length).toBeGreaterThan(1)
        expect(allEqual(next, 5)).toBe(true)
    })

    test("'emitter': a Linked set in the middle of a cycle waits for the next cycle the emitter arms", () => {
        // Cycles of 0.2 s, a particle every 20 ms, 0.1 s apart: births in frames 0–9, 15–24, 30–39…
        const stage = stageOf(
            fixedK('emitter', { emission: { rate: 50, duration: 0.2 }, playback: { repeat: 10, interval: 0.1 } }),
        )
        const playback = stage.play()
        stage.pump(20, 2)

        playback.param('k').set(identityUpTo6('e'))
        const during = born(stage, 4)
        stage.pump(20, 10)
        const next = born(stage, 4)

        expect(during.length).toBeGreaterThan(1)
        expect(allEqual(during, 1)).toBe(true)
        expect(next.length).toBeGreaterThan(1)
        expect(allEqual(next, 5)).toBe(true)
    })

    test("'emitter': a Range set in the middle of a cycle also waits for the next cycle", () => {
        const stage = stageOf(
            fixedK('emitter', { emission: { rate: 50, duration: 0.2 }, playback: { repeat: 10, interval: 0.1 } }),
        )
        const playback = stage.play()
        stage.pump(20, 2)

        playback.param('k').set(RANGE_4_5)
        const during = born(stage, 4)
        stage.pump(20, 10)
        const next = born(stage, 4)

        expect(allEqual(during, 1)).toBe(true)
        expect(next.length).toBeGreaterThan(1)
        expect(allWithin(next, RANGE_4_5)).toBe(true)
    })

    test("'particle': a Linked set reaches the particles born after it; those alive keep their value and do not follow it", () => {
        const stage = stageOf(fixedK('particle'))
        const playback = stage.play()
        stage.pump(20, 4)
        const alive = new Set(shown(stage).map((particle) => particle.id))
        expect(alive.size).toBeGreaterThan(1)

        playback.param('k').set(identityUpTo6('e'))
        const after = born(stage, 4)
        const kept = shown(stage)
            .filter((particle) => alive.has(particle.id))
            .map((particle) => particle.rotation)

        expect(kept).toHaveLength(alive.size)
        expect(allEqual(kept, 1)).toBe(true)
        expect(after.length).toBeGreaterThan(1)
        expect(allEqual(after, 5)).toBe(true)
    })

    test("'particle': a Linked replaced by another Linked: those alive go on following theirs, those born after follow the new one", () => {
        const stage = stageOf(
            animation({
                globalParameters: [local('e1', 'playback', 2), local('e2', 'playback', 5)],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        particles: layer({
                            rotation: { value: identityUpTo6('k') },
                            localParameters: [local('k', 'particle', identityUpTo6('e1'))],
                        }),
                    }),
                ],
            }),
        )
        const playback = stage.play()
        stage.pump(20, 4)
        const alive = new Set(shown(stage).map((particle) => particle.id))
        expect(alive.size).toBeGreaterThan(1)

        playback.param('k').set(identityUpTo6('e2'))
        playback.param('e1').set(3)
        const after = born(stage, 4)
        const kept = shown(stage)
            .filter((particle) => alive.has(particle.id))
            .map((particle) => particle.rotation)

        expect(kept).toHaveLength(alive.size)
        expect(allEqual(kept, 3)).toBe(true)
        expect(after.length).toBeGreaterThan(1)
        expect(allEqual(after, 5)).toBe(true)
    })

    test("'particle': a set(config) on another local of the layer leaves a Linked one as it was: those alive go on following it", () => {
        const stage = stageOf(
            animation({
                globalParameters: [local('e', 'playback', 2)],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        particles: layer({
                            rotation: { value: identityUpTo6('k') },
                            // `j` over [0, 6] as an alpha over [0, 1].
                            alpha: {
                                value: {
                                    sourceParameterId: 'j',
                                    transferFunction: {
                                        points: [
                                            { x: 0, y: 0 },
                                            { x: 6, y: 1 },
                                        ],
                                        segmentBends: [0],
                                    },
                                },
                            },
                            localParameters: [local('k', 'particle', identityUpTo6('e')), local('j', 'particle', 0.5)],
                        }),
                    }),
                ],
            }),
        )
        const playback = stage.play()
        stage.pump(20, 4)
        const alive = new Set(shown(stage).map((particle) => particle.id))
        expect(alive.size).toBeGreaterThan(1)

        playback.param('j').set({ min: 0.2, max: 0.3 })
        playback.param('e').set(3)
        stage.pump(20, 1)
        const followed = shown(stage)
            .filter((particle) => alive.has(particle.id))
            .map((particle) => particle.rotation)

        expect(followed).toHaveLength(alive.size)
        expect(allEqual(followed, 3)).toBe(true)
    })

    test("'particle': a Linked replaced by a Range: those alive go on following their Linked, those born after draw from the Range", () => {
        const stage = stageOf(
            animation({
                globalParameters: [local('e', 'playback', 2)],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        randomness: { seedMode: 'fixed', seed: 7 },
                        particles: layer({
                            rotation: { value: identityUpTo6('k') },
                            localParameters: [local('k', 'particle', identityUpTo6('e'))],
                        }),
                    }),
                ],
            }),
        )
        const playback = stage.play()
        stage.pump(20, 4)
        const alive = new Set(shown(stage).map((particle) => particle.id))

        playback.param('k').set(RANGE_4_5)
        playback.param('e').set(3)
        const after = born(stage, 6)
        const kept = shown(stage)
            .filter((particle) => alive.has(particle.id))
            .map((particle) => particle.rotation)

        expect(kept).toHaveLength(alive.size)
        expect(allEqual(kept, 3)).toBe(true)
        expect(after.length).toBeGreaterThan(1)
        expect(allWithin(after, RANGE_4_5)).toBe(true)
    })
})

// ── A particle alive follows the Linked it was born with ──────

describe('a particle alive follows the Linked it was born with, whatever set(config) does after', () => {
    const shown = (stage: Stage) => stage.snapshot().particles.filter((particle) => particle.root === 0)
    /** The ids of the particles shown now that are in none of `known`. */
    const newIds = (stage: Stage, ...known: ReadonlySet<number>[]) =>
        new Set(
            shown(stage)
                .map((particle) => particle.id)
                .filter((id) => known.every((set) => !set.has(id))),
        )
    const rotationsOf = (stage: Stage, ids: ReadonlySet<number>) =>
        shown(stage)
            .filter((particle) => ids.has(particle.id))
            .map((particle) => particle.rotation)
    /** The layer program the emitter runs. */
    const layerProgram = (playback: PerseonPlayback) => emitterOf(playback).programs.layers[0]

    /** `k`, per particle, Linked to `e1`; `e1`, `e2` and `e3`, per playback, at 1, 2 and 3. */
    const threeSources = (
        lifetime?: number,
        k: ParameterSpec['value'] = identityUpTo6('e1'),
        extra: ParameterSpec[] = [],
    ) =>
        animation({
            globalParameters: [local('e1', 'playback', 1), local('e2', 'playback', 2), local('e3', 'playback', 3)],
            emitters: [
                emitter({
                    id: 'a',
                    emission: { rate: 50 },
                    randomness: { seedMode: 'fixed', seed: 7 },
                    particles: layer({
                        ...(lifetime !== undefined && { lifetime }),
                        rotation: { value: identityUpTo6('k') },
                        localParameters: [local('k', 'particle', k), ...extra],
                    }),
                }),
            ],
        })

    test('two substitutions in a row: each of the three generations alive follows its own Linked', () => {
        const stage = stageOf(threeSources())
        const playback = stage.play()
        stage.pump(20, 3)
        const first = newIds(stage)
        playback.param('k').set(identityUpTo6('e2'))
        stage.pump(20, 3)
        const second = newIds(stage, first)
        playback.param('k').set(identityUpTo6('e3'))
        stage.pump(20, 3)
        const third = newIds(stage, first, second)

        playback.param('e1').set(4)
        playback.param('e2').set(5)
        playback.param('e3').set(6)
        stage.pump(20, 1)

        expect([first.size, second.size, third.size].every((size) => size > 1)).toBe(true)
        expect(rotationsOf(stage, first)).toHaveLength(first.size)
        expect(allEqual(rotationsOf(stage, first), 4)).toBe(true)
        expect(rotationsOf(stage, second)).toHaveLength(second.size)
        expect(allEqual(rotationsOf(stage, second), 5)).toBe(true)
        expect(rotationsOf(stage, third)).toHaveLength(third.size)
        expect(allEqual(rotationsOf(stage, third), 6)).toBe(true)
    })

    test("reset() back to the data: those born with the instance's Linked go on following it, the others the data's", () => {
        const stage = stageOf(threeSources())
        const playback = stage.play()
        stage.pump(20, 3)
        const first = newIds(stage)
        playback.param('k').set(identityUpTo6('e2'))
        stage.pump(20, 3)
        const second = newIds(stage, first)
        playback.param('k').reset()
        stage.pump(20, 3)
        const third = newIds(stage, first, second)

        playback.param('e1').set(4)
        playback.param('e2').set(5)
        stage.pump(20, 1)

        expect([first.size, second.size, third.size].every((size) => size > 1)).toBe(true)
        expect(allEqual(rotationsOf(stage, first), 4)).toBe(true)
        expect(rotationsOf(stage, second)).toHaveLength(second.size)
        expect(allEqual(rotationsOf(stage, second), 5)).toBe(true)
        expect(allEqual(rotationsOf(stage, third), 4)).toBe(true)
    })

    test('a retired Linked whose particles died is let go at the next rebuild, and with it the local only it read', () => {
        // `k` reads `j`, a 'particle' local nobody else reads; the particles live 0.1 s, five frames.
        const stage = stageOf(threeSources(0.1, identityUpTo6('j'), [local('j', 'particle', 1)]))
        const playback = stage.play()
        stage.pump(20, 3)
        playback.param('k').set(identityUpTo6('e2'))
        const whileAlive = layerProgram(playback)
        stage.pump(20, 8)
        playback.param('k').set(identityUpTo6('e3'))
        const afterDeath = layerProgram(playback)

        // While those born with it live, the Linked of the data and the `j` it reads stay.
        expect(whileAlive.particleLinks.get('k')).toHaveLength(2)
        expect(whileAlive.layout.slotOf('localParameters.j', 'local')).not.toBeUndefined()
        // Once they died, only the Linked in force and the one of the particles alive, born with `e2`.
        expect(afterDeath.particleLinks.get('k')).toHaveLength(2)
        expect(afterDeath.particleLinks.get('k')?.map((link) => link.sourceParameterId)).toEqual(['e3', 'e2'])
        expect(afterDeath.layout.slotOf('localParameters.j', 'local')).toBeUndefined()
    })

    // The empty overlay kept for the live ones used to stay until another rebuild.
    test.each(['stop', 'reset'] as const)(
        'the empty overlay kept for those alive goes with them when the session is cleared by %s()',
        (way) => {
            const stage = stageOf(threeSources())
            const playback = stage.play()
            stage.pump(20, 3)
            playback.param('k').set(identityUpTo6('e2'))
            stage.pump(20, 3)
            playback.param('k').reset()
            // Those born with `e2` are alive: the empty overlay keeps their Linked.
            expect(playback.instance.overlay).toEqual({ holders: [] })

            playback[way]()

            expect(playback.instance.overlay).toBeNull()
        },
    )

    test('an overlay with holders is not dropped when the session is cleared', () => {
        const stage = stageOf(threeSources())
        const playback = stage.play()
        stage.pump(20, 3)
        playback.param('k').set(identityUpTo6('e2'))

        playback.reset()

        expect(playback.instance.overlay).not.toBeNull()
    })

    test('a particle born under the new strategy follows no retired Linked, though the pool hands it a used one', () => {
        // The particles live 0.1 s: those born after the set reuse the ones that died following `e1`, which the
        // pool hands back cleared.
        const stage = stageOf(threeSources(0.1))
        const playback = stage.play()
        stage.pump(20, 8)
        playback.param('k').set(RANGE_4_5)
        stage.pump(20, 2)
        const after = newIds(stage)
        stage.pump(20, 4)
        const later = newIds(stage, after)
        stage.pump(20, 1)

        expect(later.size).toBeGreaterThan(1)
        expect(allWithin(rotationsOf(stage, later), RANGE_4_5)).toBe(true)
    })

    test('a rebuild for another local lets a retired Linked go too, once its particles died', () => {
        const stage = stageOf(threeSources(0.1))
        const playback = stage.play()
        stage.pump(20, 3)
        playback.param('k').set(identityUpTo6('e2'))
        const whileAlive = layerProgram(playback).particleLinks.get('k')
        const localsUnit = layerProgram(playback).units.get('localParameters')
        stage.pump(20, 8)

        // `e3` is per playback: its substitution rebuilds the layer, though `k` keeps the holder it had.
        playback.param('e3').set({ min: 1, max: 2 })

        expect(whileAlive).toHaveLength(2)
        expect(
            layerProgram(playback)
                .particleLinks.get('k')
                ?.map((link) => link.sourceParameterId),
        ).toEqual(['e2'])
        // Compiled again without it: what evaluated it goes with it.
        expect(layerProgram(playback).units.get('localParameters')).not.toBe(localsUnit)
    })

    test('set(config) in a loop does not grow the chain: a Linked nobody was born with is not kept', () => {
        const stage = stageOf(threeSources())
        const playback = stage.play()
        stage.pump(20, 3)

        for (let i = 0; i < 20; i++) playback.param('k').set(identityUpTo6(i % 2 === 0 ? 'e2' : 'e3'))

        // The one in force and the data's, which the particles alive were born with.
        expect(layerProgram(playback).particleLinks.get('k')).toHaveLength(2)
    })

    test('the return to the pool takes the chain away: the next play runs the data and its particles follow it', () => {
        const stage = stageOf(threeSources())
        const first = stage.play()
        stage.pump(20, 3)
        first.param('k').set(identityUpTo6('e2'))
        stage.pump(20, 3)
        const instance = first.instance

        first.release()
        const again = stage.play()
        stage.pump(20, 3)

        expect(again.instance).toBe(instance)
        expect(layerProgram(again)).toBe(instance.data.emitters[0].layers[0])
        expect(allEqual(rotationsOf(stage, newIds(stage)), 1)).toBe(true)
    })
})

// ── A new reader in an instance ─────────────────────────────────────────────

describe("a new reader of an 'emitter' local: drawn in the act, unless it is fixed", () => {
    /**
     * The rotation reads `p`, a 'particle' local that reads `k1`, a Fixed 1 of the emitter; `k2`, a Range [2, 4] of
     * the emitter, nobody reads. An 'emitter' local set to read `k2` waits for the next cycle, so
     * what reads `k2` at once is `p`, a local of a narrower scope, at the births after the set.
     */
    const unreadK2 = () =>
        animation({
            emitters: [
                {
                    ...emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        randomness: { seedMode: 'fixed', seed: 7 },
                        particles: layer({
                            rotation: { value: identityUpTo6('p') },
                            localParameters: [local('p', 'particle', identityUpTo6('k1'))],
                        }),
                    }),
                    localParameters: [local('k1', 'emitter', 1), local('k2', 'emitter', { min: 2, max: 4 })],
                },
            ],
        })

    // Before: the new reader was the emitter's `k1`, which took its Linked at once.
    test('a set(config) that makes the particles read `k2` draws it at once: every particle after it shows the one draw, not 0', () => {
        const stage = stageOf(unreadK2())
        const playback = stage.play()
        expect(allEqual(born(stage, 3), 1)).toBe(true)

        playback.param('p').set(identityUpTo6('k2'))

        const after = born(stage, 6)
        expect(after.length).toBeGreaterThan(1)
        expect(allWithin(after, { min: 2, max: 4 })).toBe(true)
        // One draw, not one per frame: the cycle was armed long before.
        expect(new Set(after.map((value) => value.toFixed(9))).size).toBe(1)
    })

    // Before: the new reader was the emitter's `k1`.
    test("the draw is the emitter's own: the next its RNG gives at the set, and nothing more", () => {
        const stage = stageOf(unreadK2())
        const playback = stage.play()
        born(stage, 2)
        // Births consume the emitter's RNG too, so the draw is checked against a replica of it.
        const replica = new SeededRNG()
        replica.setState(emitterOf(playback).getRng().getState())
        const expected = replica.nextRange(2, 4)

        playback.param('p').set(identityUpTo6('k2'))

        // Exactly one draw, from the emitter's own RNG.
        expect(Array.from(emitterOf(playback).getRng().getState())).toEqual(Array.from(replica.getState()))
        const after = born(stage, 2)
        expect(after.length).toBeGreaterThan(0)
        after.forEach((value) => expect(value).toBeCloseTo(expected, 9))
    })

    // Before: the new reader was the emitter's `k1`.
    test('a `k2` fixed before is not drawn: the new reader shows the number', () => {
        const stage = stageOf(unreadK2())
        const playback = stage.play()
        stage.pump(20, 2)
        playback.param('k2').set(5.5)

        playback.param('p').set(identityUpTo6('k2'))

        const after = born(stage, 4)
        expect(after.length).toBeGreaterThan(1)
        expect(allEqual(after, 5.5)).toBe(true)
    })

    test('the read of the number set also holds after the next cycle arms: a fixed local is never drawn', () => {
        const stage = stageOf(unreadK2())
        const playback = stage.play()
        playback.param('k2').set(5.5)
        playback.param('k1').set(identityUpTo6('k2'))

        restart(playback)

        expect(allEqual(born(stage, 4), 5.5)).toBe(true)
    })

    test("an 'emitter' local set to read `k2` keeps its value until the next cycle, which draws `k2` again", () => {
        const stage = stageOf(unreadK2())
        const playback = stage.play()
        stage.pump(20, 2)

        playback.param('k1').set(identityUpTo6('k2'))
        const during = born(stage, 4)
        restart(playback)
        const next = born(stage, 4)

        expect(during.length).toBeGreaterThan(1)
        expect(allEqual(during, 1)).toBe(true)
        expect(next.length).toBeGreaterThan(1)
        expect(allWithin(next, { min: 2, max: 4 })).toBe(true)
    })
})

// ── No memory: it creates nothing and allocates no memory ───────────────────

describeAllocation('set(number) allocates nothing', () => {
    // These tests measure heap growth, and the coverage instrumentation allocates on every call it counts: with
    // coverage on they would fail for a reason that has nothing to do with the code under test.
    const underCoverage = Boolean(
        (globalThis as { __vitest_worker__?: { config?: { coverage?: { enabled?: boolean } } } }).__vitest_worker__
            ?.config?.coverage?.enabled,
    )
    const heapTest = underCoverage ? test.skip : test
    const CALLS = 10_000
    const ROUNDS = 7
    /** What a round of writes may grow the heap by: 5 B a call. */
    const BOUND = 50_000
    const QUIET = 3
    const MAX_WARM_ROUNDS = 30
    /**
     * Each round measures the writes and then the control, on the same heap and at the same moment of the run: what
     * moves one round (the worker, the compiler, a collection the host does not let us force) moves the two. The
     * writes are judged by their median round, and so is the control: one round out of shape cannot hide an
     * allocation that shows in the others, nor make the control look as if the measure saw one.
     */
    const rounds = (write: () => void, control: () => void): { writes: number[]; controls: number[] } => {
        const writes: number[] = []
        const controls: number[] = []
        for (let round = 0; round < ROUNDS; round++) {
            writes.push(heapGrowth(write))
            controls.push(heapGrowth(control))
        }
        return { writes, controls }
    }

    for (const scope of SCOPES) {
        heapTest(`${CALLS} calls on a '${scope}' local grow the heap by less than a small allocation each`, () => {
            const playback = stageOf(readerOf(scope, RANGE_1_5)).play()
            const handle = playback.param('k')
            // Small integers, so that the value itself is not boxed.
            const write = () => {
                for (let i = 0; i < CALLS; i++) handle.set((i % 6) + 1)
            }
            // The control: the same loop allocating one small object per call. It is what makes the number below mean something.
            const sink: object[] = []
            const allocate = () => {
                sink.length = 0
                for (let i = 0; i < CALLS; i++) sink.push({ a: i, b: i, c: i })
            }
            // Warm until `QUIET` rounds of writes in a row are under the bound, or `MAX_WARM_ROUNDS` went by. Until
            // the optimizing compiler, which runs beside the test and takes longer under the load of the whole suite,
            // has compiled them, the calls allocate temporaries its code does not: that is the compiler, not the
            // write. An allocation the compiled code keeps (an object per pin) is never under it, and fails below.
            allocate()
            let quiet = 0
            for (let warm = 0; warm < MAX_WARM_ROUNDS && quiet < QUIET; warm++) {
                quiet = heapGrowth(write) < BOUND ? quiet + 1 : 0
            }

            const { writes, controls } = rounds(write, allocate)

            // The median round of the control shows its allocation (some 78 B a call): the measure sees one.
            expect(median(controls)).toBeGreaterThan(200_000)
            // One small object a call (a pin, a holder) would be 160 000 B or more.
            expect(median(writes)).toBeLessThan(BOUND)
        })
    }
})

// ── Live adjustment ─────────────────────────────────────────────────────────

describe('live adjustment: every declared local can be written with the value of a slider, whatever its scope', () => {
    /** The rotation reads `k` (per particle), which reads `e` (per emitter), which reads `p` (per playback): all three are read. */
    const everyScope = () =>
        animation({
            globalParameters: [local('p', 'playback', 1)],
            emitters: [
                {
                    ...emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        particles: layer({
                            rotation: { value: identityUpTo6('k') },
                            localParameters: [local('k', 'particle', identityUpTo6('e'))],
                        }),
                    }),
                    localParameters: [local('e', 'emitter', identityUpTo6('p'))],
                },
            ],
        })

    test('for each local of the animation, param(id).set(v) takes the value of the slider, whatever its scope', () => {
        const stage = stageOf(everyScope())
        const playback = stage.play()
        const declared = stage.animation.options.localParameters ?? []

        for (const parameter of declared) {
            const domain = parameter.domain as { min: number; max: number }
            const slider = domain.max
            const handle = playback.param(parameter.id)

            handle.set(slider)

            expect(handle.overridden, parameter.id).toBe(true)
            if (parameter.sampleScope === 'playback') expect(handle.current, parameter.id).toBe(slider)
        }
        expect(declared.map((parameter) => parameter.id).sort()).toEqual(['e', 'k', 'p'])
        expect(allEqual(born(stage, 3), 6)).toBe(true)
    })
})

// ── Globals are not locals ──────────────────────────────────────

describe('a global is not set from the instance', () => {
    const withGlobal = (): ParticleAnimationOptions => ({
        ...readerOf('playback', 2),
        globalParameters: [{ id: 'rain', type: 'continuous', label: 'rain', domain: { min: 0, max: 1 }, value: 0.25 }],
    })

    test("pb.param('rain') on a global throws a PerseonConfigError that names it: the game sets globals on Perseon", () => {
        const playback = stageOf(withGlobal()).play()

        const error = catchError(() => playback.param('rain'))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as Error).message).toMatch(/rain/)
    })

    test('the locals of the same animation are still reachable', () => {
        const playback = stageOf(withGlobal()).play()

        expect(() => playback.param('k').set(3)).not.toThrow()
    })

    test("a local without sampleScope is a 'playback' one: it is drawn once per session and param() fixes it", () => {
        const base = readerOf('playback', RANGE_1_5)
        const implicit = {
            ...base,
            localParameters: base.localParameters?.map(({ sampleScope: _scope, ...rest }) => rest),
        } as ParticleAnimationOptions
        const stage = stageOf(implicit)
        const playback = stage.play()
        const drawn = born(stage, 4)
        expect(new Set(drawn.map((value) => value.toFixed(9))).size).toBe(1)

        playback.param('k').set(3)

        expect(allEqual(born(stage, 3), 3)).toBe(true)
    })

    test("'global' is not a scope of the format: the name is 'playback'", () => {
        const base = readerOf('playback', 2)
        const config = {
            ...base,
            localParameters: base.localParameters?.map((parameter) => ({ ...parameter, sampleScope: 'global' })),
        } as unknown as ParticleAnimationOptions

        expect(() => createStage(config).destroy()).toThrow(/sampleScope/)
    })
})

// ── The calls retired with it ───────────────────────────────────────────────

describe('updateGlobalParameter and getGlobalParameter are retired from the playback and the emitter', () => {
    test('neither one is a member of the playback', () => {
        const playback = stageOf(readerOf('playback', 2)).play()

        expect('updateGlobalParameter' in playback).toBe(false)
        expect('getGlobalParameter' in playback).toBe(false)
    })

    test('neither one is a member of the emitter', () => {
        const playback = stageOf(readerOf('emitter', 2)).play()

        expect('updateGlobalParameter' in emitterOf(playback)).toBe(false)
        expect('getGlobalParameter' in emitterOf(playback)).toBe(false)
    })
})
