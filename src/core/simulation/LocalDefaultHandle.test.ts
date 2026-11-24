import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Stage } from '../../characterization/harness'
import { animation, emitter, layer, type ParameterSpec } from '../../characterization/fixtures'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { ParticleAnimationOptions } from '../types'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * `animation.param(id)`, the `LocalDefaultHandle` over `localDefaults`. These
 * tests SUPPOSE the following declaration:
 *
 *  - `PerseonAnimation#param(id)` hands out `{ id, get(), set(value), reset() }`.
 *    `set` takes a number or a label (no config), `get()` is `undefined`
 *    without a default, `reset()` erases the entry. An id that is not a local
 *    of the animation throws a `PerseonConfigError` that names it.
 *  - A default is a table of values and compiles nothing. An instance copies
 *    the table when it is prepared (here, when `play()` makes it) as PINNED
 *    values: a Range, a List or a `'particle'` local stops being drawn in it,
 *    for the whole session and for every particle. An instance made before
 *    the default keeps what it had; the data is never written.
 *  - `pb.param(id).reset()` goes back to the default the instance COPIED (so
 *    not to one set later), or to the data if there was none.
 *  - Instances come from `stage.play()`, a fresh
 *    one each time unless a one-shot went back to the pool (the last block).
 *
 * Locals are observed through what the particles show: a rotation Linked to the
 * local with an identity curve over [0, 6] shows its value in radians.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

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
/** Ordered: 1, then 5, then 1... Never 3. */
const LIST_1_5 = { selectionMode: 'ordered' as const, values: [{ value: 1 }, { value: 5 }] }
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

/** Stop the session and start it with the emission open (a `reset()` would begin it again). */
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

describe('animation.param(id): the table of defaults', () => {
    test('a local without a default reads undefined; set writes it, get reads it, reset erases it', () => {
        const handle = stageOf(readerOf('playback', 2)).animation.param('k')

        const before = handle.get()
        handle.set(3)
        const after = handle.get()
        handle.reset()

        expect(handle.id).toBe('k')
        expect([before, after, handle.get()]).toEqual([undefined, 3, undefined])
    })

    test('two handles of one id read the same entry', () => {
        const stage = stageOf(readerOf('playback', 2))

        stage.animation.param('k').set(4)

        expect(stage.animation.param('k').get()).toBe(4)
    })

    test('an id the animation does not declare throws a PerseonConfigError that names it and lists the declared ones', () => {
        const animationOf = stageOf(readerOf('playback', 2)).animation

        const error = catchError(() => animationOf.param('kk'))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as Error).message).toMatch(/kk/)
        expect((error as Error).message).toMatch(/\bk\b/)
    })

    test('a number that is not finite throws a PerseonConfigError and leaves the entry as it was', () => {
        const handle = stageOf(readerOf('playback', 2)).animation.param('k')
        handle.set(3)

        const error = catchError(() => handle.set(Number.NaN))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect(handle.get()).toBe(3)
    })

    test('the data is not written: the options of the animation are the same after a default', () => {
        const stage = stageOf(readerOf('playback', RANGE_1_5))
        const before = JSON.stringify(stage.animation.options)

        stage.animation.param('k').set(3)

        expect(JSON.stringify(stage.animation.options)).toBe(before)
    })

    test('a global is not a local: param() on one throws a PerseonConfigError', () => {
        const stage = stageOf({
            ...readerOf('playback', 2),
            globalParameters: [
                { id: 'rain', type: 'continuous', label: 'rain', domain: { min: 0, max: 1 }, value: 0.25 },
            ],
        })

        const error = catchError(() => stage.animation.param('rain'))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as Error).message).toMatch(/rain/)
    })
})

// ── What a default does to the instances prepared after it ──────────────────

describe('a default fixes the local in the instances prepared after it', () => {
    const DATA = [
        ['a Range', RANGE_1_5],
        ['a Random list', LIST_1_5],
    ] as const

    for (const scope of SCOPES) {
        for (const [name, data] of DATA) {
            test(`a '${scope}' local whose data is ${name} shows the default in every particle of the instance`, () => {
                const stage = stageOf(readerOf(scope, data))
                stage.animation.param('k').set(3)
                stage.play()

                const shown = bornByRoot(stage, 6)[0]

                expect(shown.length).toBeGreaterThan(1)
                expect(allEqual(shown, 3)).toBe(true)
            })
        }
    }

    test('a Linked local takes the default and does not follow the source it reads', () => {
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
        stage.animation.param('k').set(4)
        const playback = stage.play()
        stage.pump(20, 2)

        playback.param('base').set(2)

        expect(allEqual(bornByRoot(stage, 4)[0], 4)).toBe(true)
    })

    test('the instance copied it as a fixed value: it is pinned from the start, and current reads the default', () => {
        const stage = stageOf(readerOf('playback', RANGE_1_5))
        stage.animation.param('k').set(3)
        const handle = stage.play().param('k')

        expect(handle.pinned).toBe(true)
        expect(handle.current).toBe(3)
    })

    test('a local with no default keeps being drawn in the same animation: the other instances are not touched', () => {
        const stage = stageOf(readerOf('particle', RANGE_1_5))
        stage.play()

        const shown = bornByRoot(stage, 8)[0]

        expect(allWithin(shown, RANGE_1_5)).toBe(true)
        expect(new Set(shown.map((value) => value.toFixed(9))).size).toBeGreaterThan(1)
    })

    test('the default is clipped to the domain by the instance that copies it', () => {
        const stage = stageOf(readerOf('playback', RANGE_1_5))
        stage.animation.param('k').set(9)
        const handle = stage.play().param('k')

        expect(handle.current).toBe(6)
    })
})

describe('a default does not reach the instances that are alive', () => {
    for (const scope of SCOPES) {
        test(`a '${scope}' local: the instance made before keeps drawing from the data, the one made after shows the default`, () => {
            const stage = stageOf(readerOf(scope, RANGE_1_5))
            stage.play()
            stage.animation.param('k').set(3)
            stage.play()

            const shown = bornByRoot(stage, 8)

            expect(shown[0].length).toBeGreaterThan(1)
            expect(shown[1].length).toBeGreaterThan(1)
            expect(allWithin(shown[0], RANGE_1_5)).toBe(true)
            expect(shown[0].some((value) => Math.abs(value - 3) < 1e-6)).toBe(false)
            expect(allEqual(shown[1], 3)).toBe(true)
        })
    }

    test('the live instance is not pinned by a default set after it, and its current is what it had', () => {
        const stage = stageOf(readerOf('playback', 2))
        const live = stage.play()

        stage.animation.param('k').set(5)

        expect(live.param('k').pinned).toBe(false)
        expect(live.param('k').current).toBe(2)
    })

    test("a default changed after an instance copied it does not reach it: the copy is the instance's", () => {
        const stage = stageOf(readerOf('playback', RANGE_1_5))
        stage.animation.param('k').set(3)
        const first = stage.play()

        stage.animation.param('k').set(5)
        const second = stage.play()

        expect(first.param('k').current).toBe(3)
        expect(second.param('k').current).toBe(5)
    })

    test('reset() of the default: the next instances draw from the data again, the live ones keep the copy', () => {
        const stage = stageOf(readerOf('particle', RANGE_1_5))
        stage.animation.param('k').set(3)
        stage.play()

        stage.animation.param('k').reset()
        stage.play()

        const shown = bornByRoot(stage, 8)
        expect(allEqual(shown[0], 3)).toBe(true)
        expect(allWithin(shown[1], RANGE_1_5)).toBe(true)
        expect(new Set(shown[1].map((value) => value.toFixed(9))).size).toBeGreaterThan(1)
    })
})

// ── The instance on top of the default ──────────────────────────────────────

describe('the instance customizes a local that has a default', () => {
    test('set(number) overrides the default; the last call wins', () => {
        const stage = stageOf(readerOf('particle', 2))
        stage.animation.param('k').set(3)
        const handle = stage.play().param('k')

        handle.set(5)

        expect(allEqual(bornByRoot(stage, 4)[0], 5)).toBe(true)
    })

    test('set(config) unpins the default: the local is drawn again, from the strategy of the instance', () => {
        const stage = stageOf(readerOf('particle', 2))
        stage.animation.param('k').set(3)
        const handle = stage.play().param('k')

        handle.set(RANGE_4_5)

        const shown = bornByRoot(stage, 8)[0]
        expect(handle.pinned).toBe(false)
        expect(allWithin(shown, RANGE_4_5)).toBe(true)
        expect(new Set(shown.map((value) => value.toFixed(9))).size).toBeGreaterThan(1)
    })

    for (const scope of SCOPES) {
        test(`reset() of a '${scope}' local goes back to the default of the template, not to the data`, () => {
            const stage = stageOf(readerOf(scope, 2))
            stage.animation.param('k').set(3)
            const playback = stage.play()
            const handle = playback.param('k')
            handle.set(5)
            handle.set(RANGE_4_5)

            handle.reset()
            restart(playback)

            expect(allEqual(bornByRoot(stage, 4)[0], 3)).toBe(true)
        })
    }

    test('reset() goes to the default the instance copied, not to one set after it', () => {
        const stage = stageOf(readerOf('playback', 2))
        stage.animation.param('k').set(3)
        const handle = stage.play().param('k')
        handle.set(5)

        stage.animation.param('k').set(4)
        handle.reset()

        expect(handle.current).toBe(3)
    })

    test('reset() with the default erased after the copy still goes to the copy', () => {
        const stage = stageOf(readerOf('playback', 2))
        stage.animation.param('k').set(3)
        const handle = stage.play().param('k')
        handle.set(5)

        stage.animation.param('k').reset()
        handle.reset()

        expect(handle.current).toBe(3)
    })

    test('a local with no default goes back to the data', () => {
        const stage = stageOf(readerOf('playback', 2))
        stage.animation.param('k').set(3)
        stage.animation.param('k').reset()
        const handle = stage.play().param('k')
        handle.set(5)

        handle.reset()

        expect(handle.current).toBe(2)
    })
})

// ── An instance recycled by the pool (the copy is made when it is prepared) ──

describe('an instance the pool recycles copies the defaults again', () => {
    /** One burst of particles that live 0.1 s: the playback runs out and goes back to the pool. */
    const oneShot = () =>
        animation({
            emitters: [
                emitter({
                    id: 'a',
                    emission: { count: 4 },
                    randomness: { seedMode: 'fixed', seed: 7 },
                    particles: layer({
                        lifetime: 0.1,
                        rotation: { value: identityUpTo6('k') },
                        localParameters: [local('k', 'particle', RANGE_1_5)],
                    }),
                }),
            ],
        })

    /** Play, read what the burst shows, and run it out until the pool has it back. */
    const playOut = (stage: Stage) => {
        const playback = stage.play()
        const pinned = playback.param('k').pinned
        const rotations = stage.pump(20, 1).particles.map((particle) => particle.rotation)
        stage.pump(20, 20)
        expect(stage.animation.idleCount).toBe(1)
        return { playback, pinned, rotations }
    }

    test('a default erased with reset() before the reuse: the recycled instance draws again and is not pinned', () => {
        const stage = stageOf(oneShot())
        stage.animation.param('k').set(3)
        const first = playOut(stage)

        stage.animation.param('k').reset()
        const second = playOut(stage)

        expect(second.playback.instance).toBe(first.playback.instance)
        expect(first.pinned).toBe(true)
        expect(allEqual(first.rotations, 3)).toBe(true)
        expect(second.pinned).toBe(false)
        expect(second.rotations.length).toBeGreaterThan(1)
        expect(allWithin(second.rotations, RANGE_1_5)).toBe(true)
        expect(new Set(second.rotations.map((value) => value.toFixed(9))).size).toBeGreaterThan(1)
    })

    test('a default changed before the reuse: the recycled instance copies the new one', () => {
        const stage = stageOf(oneShot())
        stage.animation.param('k').set(3)
        const first = playOut(stage)

        stage.animation.param('k').set(4)
        const second = playOut(stage)

        expect(second.playback.instance).toBe(first.playback.instance)
        expect(allEqual(second.rotations, 4)).toBe(true)
    })
})
