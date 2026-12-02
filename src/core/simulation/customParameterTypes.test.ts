import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, WORLD, type Stage } from '../../characterization/harness'
import { animation, emitter, layer, type ParameterSpec } from '../../characterization/fixtures'
import { describeAllocation, rounds, settledGrowth } from '../../testSupport/allocation'
import { validateAnimationOptions } from '../serialization/validateAnimationOptions'
import { FakeRenderer, FakeTicker } from '../testing'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { PerseonIntegration } from './PerseonIntegration'
import type { CustomParameterType, GlobalParameterOption, ParticleAnimationOptions } from '../types'

/**
 * How a value of a custom parameter is made one it can hold, by what it holds and not by whether it is a
 * global or a local, on every path that writes one:
 *
 *  - `'continuous'`: a number clipped to its domain, as it always was;
 *  - `'discrete'`: a whole number. A number with decimals is rounded to the nearest (a half up), then clipped;
 *  - `'label'`: set by the name of one of its labels. A number from the game is not a label, and a name it
 *    does not declare is not one either: both are told once and the parameter keeps its value.
 *
 * Values that come from the config (a Fixed value, List values, Range ends) are indexes in a `'label'` one,
 * as the format stores them: with decimals there, they are rounded and told, and the file still loads. What a
 * Range draws or a Linked computes for a `'discrete'` or `'label'` one is a whole number inside its domain.
 *
 * Locals are observed through `param(id).current` (a `'playback'` one) or through what the particles show: a
 * rotation Linked to the local with an identity curve over [0, 6] shows its value in radians.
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

const LABELS = ['a', 'b', 'c', 'd']

type Scope = 'playback' | 'particle'

const spec = (type: CustomParameterType, value: ParameterSpec['value'], scope: Scope = 'playback'): ParameterSpec => ({
    id: 'k',
    type,
    label: 'k',
    domain: type === 'label' ? LABELS : { min: 0, max: 6 },
    value,
    sampleScope: scope,
})

/** One emitter, one particle per frame, whose rotation is the value of local `k`. */
const readerOf = (declared: ParameterSpec, globals: GlobalParameterOption[] = []): ParticleAnimationOptions => {
    const reads = { rotation: { value: identityUpTo6('k') } }
    const rate = { emission: { rate: 50 }, randomness: { seedMode: 'fixed' as const, seed: 7 } }
    const config =
        declared.sampleScope === 'particle'
            ? animation({
                  emitters: [
                      emitter({ id: 'a', ...rate, particles: layer({ ...reads, localParameters: [declared] }) }),
                  ],
              })
            : animation({
                  globalParameters: [declared],
                  emitters: [emitter({ id: 'a', ...rate, particles: layer(reads) })],
              })
    return globals.length > 0 ? { ...config, globalParameters: globals } : config
}

const global = (type: CustomParameterType, value = 0): GlobalParameterOption => ({
    id: 'g',
    type,
    label: 'g',
    domain: type === 'label' ? LABELS : { min: 0, max: 6 },
    value,
})

/** Play the stage's animation and give the rotation of every particle born in its first `frames` frames. */
const played = (stage: Stage, frames: number): number[] => {
    stage.play()
    return born(stage, frames)
}

/** The rotation of every particle born in the next `frames` frames, in order. */
const born = (stage: Stage, frames: number): number[] => {
    const seen = new Set(stage.snapshot().particles.map((particle) => particle.id))
    const rotations: number[] = []
    for (let frame = 0; frame < frames; frame++) {
        for (const particle of stage.pump(20, 1).particles) {
            if (seen.has(particle.id)) continue
            seen.add(particle.id)
            rotations.push(particle.rotation)
        }
    }
    return rotations
}

/** Play the stage's animation with `params`. */
const playWith = (stage: Stage, params: Record<string, number | string>) =>
    stage.animation.play({ parent: WORLD, params })

const isWhole = (value: number) => Number.isInteger(value)

let stages: Stage[] = []
const stageOf = (config: ParticleAnimationOptions): Stage => {
    const stage = createStage(config)
    stages.push(stage)
    return stage
}

let warn: MockInstance
/** The warnings printed so far, as text. */
const warnings = () => warn.mock.calls.map((call) => String(call[0]))

beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    stages.forEach((stage) => stage.destroy())
    stages = []
    warn.mockRestore()
})

// ── Global set ──────────────────────────────────────────────────────────────

describe('setGlobalParameter', () => {
    const globalValue = (stage: Stage) => stage.play().instance.globalValues[0]

    test('a continuous global takes a number with its decimals, clipped to its domain', () => {
        const stage = stageOf(readerOf(spec('continuous', 0), [global('continuous')]))
        stage.perseon.setGlobalParameter('g', 1.5)
        expect(globalValue(stage)).toBe(1.5)
        stage.perseon.setGlobalParameter('g', 9.5)
        expect(globalValue(stage)).toBe(6)
    })

    test.each([
        [1.5, 2, false],
        [-0.5, 0, false],
        [2.5, 3, false],
        [2.4, 2, false],
        [9.5, 6, true],
        [-3, 0, true],
    ])('a discrete global takes %s as %s, telling only a clip (%s)', (given, held, clipped) => {
        const stage = stageOf(readerOf(spec('continuous', 0), [global('discrete')]))
        stage.perseon.setGlobalParameter('g', given)
        const value = globalValue(stage)
        expect(Object.is(value, held)).toBe(true)
        expect(warnings().some((text) => text.includes('clipped'))).toBe(clipped)
        expect(warnings()).toHaveLength(clipped ? 1 : 0)
    })

    test('a label global takes the name of one of its labels, as its index', () => {
        const stage = stageOf(readerOf(spec('continuous', 0), [global('label', 1)]))
        stage.perseon.setGlobalParameter('g', 'c')
        expect(globalValue(stage)).toBe(2)
        expect(warn).not.toHaveBeenCalled()
    })

    test('a number for a label global is told once and the global keeps its value', () => {
        const stage = stageOf(readerOf(spec('continuous', 0), [global('label', 1)]))
        stage.perseon.setGlobalParameter('g', 2)
        stage.perseon.setGlobalParameter('g', 3)
        expect(globalValue(stage)).toBe(1)
        expect(warnings()).toHaveLength(1)
        expect(warnings()[0]).toMatch(/setGlobalParameter\('g'\).*a number.*label/)
    })

    test('a name it does not declare is told once, naming the name given and the ones declared', () => {
        const stage = stageOf(readerOf(spec('continuous', 0), [global('label', 1)]))
        stage.perseon.setGlobalParameter('g', 'zz')
        stage.perseon.setGlobalParameter('g', 'yy')
        expect(globalValue(stage)).toBe(1)
        expect(warnings()).toHaveLength(1)
        expect(warnings()[0]).toContain("'zz'")
        expect(warnings()[0]).toContain('a, b, c, d')
    })
})

// ── Local set ───────────────────────────────────────────────────────────────

describe('playback.param(id).set(value)', () => {
    test('a continuous local takes a number with its decimals, clipped to its domain', () => {
        const playback = stageOf(readerOf(spec('continuous', 0))).play()
        playback.param('k').set(1.5)
        expect(playback.param('k').current).toBe(1.5)
        playback.param('k').set(7)
        expect(playback.param('k').current).toBe(6)
    })

    test.each([
        [1.5, 2],
        [-0.5, 0],
        [2.5, 3],
        [2.4, 2],
        [9.5, 6],
    ])('a discrete local takes %s as %s', (given, held) => {
        const playback = stageOf(readerOf(spec('discrete', 0))).play()
        playback.param('k').set(given)
        expect(Object.is(playback.param('k').current, held)).toBe(true)
        expect(playback.param('k').get()).toBe(held)
    })

    test('a rounding is not told, a clip is', () => {
        const playback = stageOf(readerOf(spec('discrete', 0))).play()
        playback.param('k').set(1.5)
        expect(warn).not.toHaveBeenCalled()
        playback.param('k').set(10)
        expect(warnings()).toHaveLength(1)
        expect(warnings()[0]).toMatch(/param\('k'\).*clipped/)
    })

    test('a discrete local pinned with decimals reaches the particles as a whole number', () => {
        const stage = stageOf(readerOf(spec('discrete', 0, 'particle')))
        const playback = stage.play()
        playback.param('k').set(3.6)
        const rotations = born(stage, 3)
        expect(rotations.length).toBeGreaterThan(0)
        expect(rotations.every((rotation) => rotation === 4)).toBe(true)
    })

    test('a label local takes the name of one of its labels, and current gives the name back', () => {
        const playback = stageOf(readerOf(spec('label', 0))).play()
        playback.param('k').set('c')
        expect(playback.param('k').current).toBe('c')
        expect(playback.param('k').get()).toBe(2)
        expect(warn).not.toHaveBeenCalled()
    })

    test('a number for a label local is told once and the local keeps its value', () => {
        const playback = stageOf(readerOf(spec('label', 1))).play()
        playback.param('k').set('c')
        playback.param('k').set(0)
        playback.param('k').set(3)
        expect(playback.param('k').current).toBe('c')
        expect(warnings()).toHaveLength(1)
        expect(warnings()[0]).toMatch(/param\('k'\): a number.*'label' local.*a, b, c, d/)
    })

    test('a name a label local does not declare is told once, naming it and the labels, and does not throw', () => {
        const playback = stageOf(readerOf(spec('label', 1))).play()
        expect(() => playback.param('k').set('zz')).not.toThrow()
        playback.param('k').set('yy')
        expect(playback.param('k').current).toBe('b')
        expect(playback.param('k').pinned).toBe(false)
        expect(warnings()).toHaveLength(1)
        expect(warnings()[0]).toContain("'zz'")
        expect(warnings()[0]).toContain('a, b, c, d')
    })

    test('a label for a number local is told once and the local keeps its value', () => {
        const playback = stageOf(readerOf(spec('discrete', 2))).play()
        expect(() => playback.param('k').set('a')).not.toThrow()
        expect(playback.param('k').current).toBe(2)
        expect(warnings()).toHaveLength(1)
        expect(warnings()[0]).toMatch(/param\('k'\): a label.*'discrete'/)
    })

    test("under diagnostics 'throw', a value the local cannot take throws a PerseonConfigError", () => {
        const perseon = new PerseonIntegration(new FakeRenderer(), new FakeTicker(), 'throw')
        const playback = perseon.createAnimation(readerOf(spec('label', 1))).play({ parent: {} })
        expect(() => playback.param('k').set('zz')).toThrow(PerseonConfigError)
        expect(() => playback.param('k').set(2)).toThrow(PerseonConfigError)
        perseon.destroy()
    })

    test('a number that is not finite still throws a PerseonConfigError', () => {
        const playback = stageOf(readerOf(spec('discrete', 0))).play()
        expect(() => playback.param('k').set(Number.NaN)).toThrow(PerseonConfigError)
        expect(() => playback.param('k').set(Number.POSITIVE_INFINITY)).toThrow(PerseonConfigError)
    })
})

// ── Default handle ──────────────────────────────────────────────────────────

describe('animation.param(id).set(value)', () => {
    test('a discrete default is rounded, then clipped', () => {
        const stage = stageOf(readerOf(spec('discrete', 0)))
        stage.animation.param('k').set(2.5)
        expect(stage.animation.param('k').get()).toBe(3)
        expect(stage.play().param('k').current).toBe(3)
        stage.animation.param('k').set(-0.5)
        expect(Object.is(stage.animation.param('k').get(), 0)).toBe(true)
    })

    test('a continuous default keeps its decimals', () => {
        const stage = stageOf(readerOf(spec('continuous', 0)))
        stage.animation.param('k').set(2.5)
        expect(stage.animation.param('k').get()).toBe(2.5)
    })

    test('a label default is set by name; a number or an unknown name is told and leaves the entry as it was', () => {
        const stage = stageOf(readerOf(spec('label', 0)))
        stage.animation.param('k').set('d')
        expect(stage.animation.param('k').get()).toBe('d')
        stage.animation.param('k').set(1)
        stage.animation.param('k').set('zz')
        expect(stage.animation.param('k').get()).toBe('d')
        expect(stage.play().param('k').current).toBe('d')
        expect(warnings()).toHaveLength(2)
    })
})

// ── Play params ─────────────────────────────────────────────────────────────

describe('play({ params })', () => {
    test('a discrete param is rounded, then clipped', () => {
        const stage = stageOf(readerOf(spec('discrete', 0)))
        expect(playWith(stage, { k: 1.5 }).param('k').current).toBe(2)
        expect(playWith(stage, { k: 8.2 }).param('k').current).toBe(6)
    })

    test('a label param is set by name', () => {
        const stage = stageOf(readerOf(spec('label', 0)))
        expect(playWith(stage, { k: 'b' }).param('k').current).toBe('b')
    })

    test('a number or an unknown name for a label param is told, pins nothing and plays', () => {
        const stage = stageOf(readerOf(spec('label', 2)))
        const byNumber = playWith(stage, { k: 1 })
        expect(byNumber.param('k').pinned).toBe(false)
        expect(byNumber.param('k').current).toBe('c')
        const byName = playWith(stage, { k: 'zz' })
        expect(byName.param('k').pinned).toBe(false)
        expect(byName.param('k').current).toBe('c')
        expect(warnings()).toHaveLength(2)
    })

    test('an id that is not a local still throws', () => {
        const stage = stageOf(readerOf(spec('label', 2)))
        expect(() => playWith(stage, { nope: 1 })).toThrow(PerseonConfigError)
    })
})

// ── Load ────────────────────────────────────────────────────────────────────

describe('a config whose discrete or label values have decimals', () => {
    test('a Fixed value is rounded at load, told once, and the file still loads', () => {
        const stage = stageOf(readerOf(spec('discrete', 2.5)))
        expect(stage.play().param('k').current).toBe(3)
        expect(stage.animation.options.localParameters?.[0].value).toBe(3)
        expect(warnings()).toHaveLength(1)
        expect(warnings()[0]).toMatch(/localParameters\['k'\].*whole numbers/)
    })

    test("a label's index is rounded too, and clipped to its labels", () => {
        const stage = stageOf(readerOf(spec('label', 2.6)))
        expect(stage.play().param('k').current).toBe('d')
    })

    test('List values and Range ends are rounded', () => {
        const list = { selectionMode: 'ordered' as const, values: [{ value: 0.6 }, { value: 4.5, weight: 2 }] }
        const listed = stageOf(readerOf(spec('discrete', list)))
        expect(listed.animation.options.localParameters?.[0].value).toEqual({
            selectionMode: 'ordered',
            values: [{ value: 1 }, { value: 5, weight: 2 }],
        })
        const ranged = stageOf(readerOf(spec('discrete', { min: 0.5, max: 2.5 })))
        expect(ranged.animation.options.localParameters?.[0].value).toEqual({ min: 1, max: 3 })
    })

    test("a discrete or label global's value is rounded", () => {
        const stage = stageOf(readerOf(spec('continuous', 0), [global('discrete', 1.5)]))
        expect(stage.play().instance.globalValues[0]).toBe(2)
    })

    test('the rounded config stays frozen, as a loaded config is', () => {
        const stage = stageOf(readerOf(spec('discrete', { min: 0.5, max: 2.5 })))
        const options = stage.animation.options
        expect(Object.isFrozen(options)).toBe(true)
        expect(Object.isFrozen(options.localParameters)).toBe(true)
        expect(Object.isFrozen(options.localParameters?.[0])).toBe(true)
        expect(Object.isFrozen(options.localParameters?.[0].value)).toBe(true)
    })

    test('validateAnimationOptions reports it as a warning and returns the rounded animation', () => {
        const result = validateAnimationOptions(readerOf(spec('discrete', 2.5)))
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0].path).toBe("ParticleAnimationOptions.localParameters['k'].value")
        expect(result.animation.localParameters?.[0].value).toBe(3)
    })

    test('a continuous one keeps its decimals and the very config object', () => {
        const result = validateAnimationOptions(readerOf(spec('continuous', 2.5)))
        expect(result.ok && result.warnings).toEqual([])
        expect(result.ok && result.animation.localParameters?.[0].value).toBe(2.5)
    })
})

// ── set(config) ─────────────────────────────────────────────────────────────

describe('playback.param(id).set(config) of a discrete local', () => {
    test('a Range with decimals is rounded and told; a List too', () => {
        const playback = stageOf(readerOf(spec('discrete', 0))).play()
        playback.param('k').set({ min: 0.5, max: 4.5 })
        expect(playback.param('k').get()).toEqual({ min: 1, max: 5 })
        playback.param('k').set({ selectionMode: 'random', values: [{ value: 1.2 }, { value: 2.5 }] })
        expect(playback.param('k').get()).toEqual({ selectionMode: 'random', values: [{ value: 1 }, { value: 3 }] })
        expect(warnings()).toHaveLength(1)
        expect(warnings()[0]).toMatch(/param\('k'\).*whole numbers/)
    })

    test('a continuous one keeps its decimals', () => {
        const playback = stageOf(readerOf(spec('continuous', 0))).play()
        playback.param('k').set({ min: 0.5, max: 4.5 })
        expect(playback.param('k').get()).toEqual({ min: 0.5, max: 4.5 })
    })
})

// ── Range ───────────────────────────────────────────────────────────────────

describe('a Range of a discrete or label local', () => {
    test('draws whole numbers only, inside its ends', () => {
        const discrete = played(stageOf(readerOf(spec('discrete', { min: 0, max: 6 }, 'particle'))), 10)
        expect(discrete.length).toBeGreaterThan(5)
        expect(discrete.every((value) => isWhole(value) && value >= 0 && value <= 6)).toBe(true)
    })

    test('asks the RNG for what a continuous Range asks: what is drawn after it is the same', () => {
        /** `k` (of `type`, read by the rotation) is drawn before `j` (continuous, read by the alpha) at each birth. */
        const twoDraws = (type: CustomParameterType): ParticleAnimationOptions =>
            animation({
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        randomness: { seedMode: 'fixed', seed: 7 },
                        particles: layer({
                            rotation: { value: identityUpTo6('k') },
                            alpha: {
                                value: {
                                    sourceParameterId: 'j',
                                    transferFunction: {
                                        points: [
                                            { x: 0, y: 0 },
                                            { x: 1, y: 1 },
                                        ],
                                        segmentBends: [0],
                                    },
                                },
                            },
                            localParameters: [
                                spec(type, { min: 0, max: 3 }, 'particle'),
                                {
                                    id: 'j',
                                    type: 'continuous',
                                    label: 'j',
                                    domain: { min: 0, max: 1 },
                                    value: { min: 0, max: 1 },
                                    sampleScope: 'particle',
                                },
                            ],
                        }),
                    }),
                ],
            })
        const alphas = (type: CustomParameterType) => {
            const stage = stageOf(twoDraws(type))
            stage.play()
            stage.pump(20, 10)
            return stage.snapshot().particles.map((particle) => [particle.id, particle.alpha, particle.x, particle.y])
        }
        const continuous = alphas('continuous')
        expect(continuous.length).toBeGreaterThan(5)
        expect(alphas('discrete')).toEqual(continuous)
        expect(alphas('label')).toEqual(continuous)
    })

    test("a label local's draw is one of its labels", () => {
        const stage = stageOf(readerOf(spec('label', { min: 0, max: 3 })))
        for (let i = 0; i < 5; i++) {
            const playback = stage.play()
            expect(LABELS).toContain(playback.param('k').current)
        }
    })

    test('a Range set on an instance draws whole numbers too', () => {
        const stage = stageOf(readerOf(spec('discrete', 0, 'particle')))
        const playback = stage.play()
        playback.param('k').set({ min: 1, max: 5 })
        const rotations = born(stage, 10)
        expect(rotations.length).toBeGreaterThan(0)
        expect(rotations.every((value) => isWhole(value) && value >= 1 && value <= 5)).toBe(true)
    })
})

// ── Linked ──────────────────────────────────────────────────────────────────

describe('a Linked whose target is a discrete or label local', () => {
    const linkedTo = (type: CustomParameterType, scope: Scope, top = 6) =>
        readerOf(
            spec(
                type,
                {
                    sourceParameterId: 'g',
                    transferFunction: {
                        points: [
                            { x: 0, y: 0 },
                            { x: 6, y: top },
                        ],
                        segmentBends: [0],
                    },
                },
                scope,
            ),
            [global('continuous')],
        )

    test("a 'playback' discrete local follows its source in whole numbers", () => {
        const stage = stageOf(linkedTo('discrete', 'playback'))
        const playback = stage.play()
        stage.perseon.setGlobalParameter('g', 1.2)
        stage.pump(20, 1)
        expect(playback.param('k').current).toBe(1)
        stage.perseon.setGlobalParameter('g', 5.6)
        stage.pump(20, 1)
        expect(playback.param('k').current).toBe(6)
    })

    test("a 'particle' discrete local follows its source in whole numbers", () => {
        const stage = stageOf(linkedTo('discrete', 'particle'))
        stage.play()
        stage.perseon.setGlobalParameter('g', 2.7)
        const rotations = born(stage, 3)
        expect(rotations.length).toBeGreaterThan(0)
        expect(rotations.every((rotation) => rotation === 3)).toBe(true)
    })

    test('a label local shows the name of the label its source lands on', () => {
        // The curve maps the source's [0, 6] onto the indexes [0, 3].
        const stage = stageOf(linkedTo('label', 'playback', 3))
        const playback = stage.play()
        stage.perseon.setGlobalParameter('g', 1.4)
        stage.pump(20, 1)
        expect(playback.param('k').current).toBe('b')
        stage.perseon.setGlobalParameter('g', 6)
        stage.pump(20, 1)
        expect(playback.param('k').current).toBe('d')
    })

    test('a continuous one keeps the exact output of its curve', () => {
        const stage = stageOf(linkedTo('continuous', 'playback'))
        const playback = stage.play()
        stage.perseon.setGlobalParameter('g', 1.25)
        stage.pump(20, 1)
        expect(playback.param('k').current).toBe(1.25)
    })
})

// ── A continuous local, bit for bit ─────────────────────────────────────────

// A continuous local draws its Range as a plain value does: the test compares
// it directly with the same Range written in the rotation, in the same scene.
describe('a continuous local in a seeded scene', () => {
    test('draws exactly what its Range draws written in place of the local', () => {
        const rotations = played(stageOf(readerOf(spec('continuous', { min: 0, max: 6 }, 'particle'))), 5)
        const inPlace = animation({
            emitters: [
                emitter({
                    id: 'a',
                    emission: { rate: 50 },
                    randomness: { seedMode: 'fixed', seed: 7 },
                    particles: layer({ rotation: { value: { min: 0, max: 6 } } }),
                }),
            ],
        })
        expect(rotations.length).toBeGreaterThan(3)
        expect(rotations).toEqual(played(stageOf(inPlace), 5))
    })
})

// ── No memory ───────────────────────────────────────────────────────────────

describeAllocation('a write of a discrete or label value allocates nothing', () => {
    const CALLS = 10_000
    const BOUND = 50_000
    // These tests measure heap growth, and the coverage instrumentation allocates on every call it counts: with
    // coverage on they would fail for a reason that has nothing to do with the code under test.
    const underCoverage = Boolean(
        (globalThis as { __vitest_worker__?: { config?: { coverage?: { enabled?: boolean } } } }).__vitest_worker__
            ?.config?.coverage?.enabled,
    )
    const heapTest = underCoverage ? test.skip : test
    // Small integers, so that the value itself is not boxed: a number with decimals is boxed by the call that
    // passes it, before the engine sees it, whatever the parameter's type.

    const cases: [string, GlobalParameterOption, ParameterSpec, (stage: Stage, i: number) => void][] = [
        [
            'a number to a discrete global, some out of its domain',
            global('discrete'),
            spec('continuous', 0),
            (stage, i) => stage.perseon.setGlobalParameter('g', i % 9),
        ],
        [
            'a number to a label global',
            global('label'),
            spec('continuous', 0),
            (stage, i) => stage.perseon.setGlobalParameter('g', i % 4),
        ],
    ]

    heapTest.each(cases)(`${CALLS} writes of %s`, (_, declared, local, set) => {
        const stage = stageOf(readerOf(local, [declared]))
        stage.play()
        const write = () => {
            for (let i = 0; i < CALLS; i++) set(stage, i)
        }
        // The control: the same loop allocating one small object per call.
        const sink: object[] = []
        const allocate = () => {
            sink.length = 0
            for (let i = 0; i < CALLS; i++) sink.push({ a: i, b: i, c: i })
        }

        const growth = settledGrowth(write, BOUND)
        const control = Math.max(...rounds(allocate))

        expect(control).toBeGreaterThan(200_000)
        expect(growth).toBeLessThan(BOUND)
    })

    heapTest(`${CALLS} calls of set() on a discrete local, and of a number on a label one`, () => {
        const discrete = stageOf(readerOf(spec('discrete', 0)))
            .play()
            .param('k')
        const label = stageOf(readerOf(spec('label', 0)))
            .play()
            .param('k')
        const write = () => {
            for (let i = 0; i < CALLS; i++) {
                discrete.set(i % 9)
                label.set(i % 4)
            }
        }
        const sink: object[] = []
        const allocate = () => {
            sink.length = 0
            for (let i = 0; i < CALLS; i++) sink.push({ a: i, b: i, c: i })
        }

        const growth = settledGrowth(write, BOUND)
        const control = Math.max(...rounds(allocate))

        expect(control).toBeGreaterThan(200_000)
        expect(growth).toBeLessThan(BOUND)
    })
})

// ── More paths ──────────────────────────────────────────────────────────────

describe('more paths of a discrete or label value', () => {
    test("an 'emitter' local with a Range draws whole numbers", () => {
        const stage = stageOf(
            animation({
                emitters: [
                    {
                        ...emitter({
                            id: 'a',
                            emission: { rate: 50 },
                            randomness: { seedMode: 'fixed', seed: 7 },
                            particles: layer({ rotation: { value: identityUpTo6('k') } }),
                        }),
                        localParameters: [{ ...spec('discrete', { min: 0, max: 6 }), sampleScope: 'emitter' }],
                    },
                ],
            }),
        )
        const values: number[] = []
        for (let play = 0; play < 8; play++) {
            stage.play()
            values.push(...born(stage, 2))
        }
        expect(values.length).toBeGreaterThan(5)
        expect(values.every((value) => isWhole(value) && value >= 0 && value <= 6)).toBe(true)
    })

    test('a retired Linked of a discrete local keeps its particles on whole numbers', () => {
        const linked = (top: number) => ({
            sourceParameterId: 'g',
            transferFunction: {
                points: [
                    { x: 0, y: 0 },
                    { x: 6, y: top },
                ],
                segmentBends: [0],
            },
        })
        const stage = stageOf(readerOf(spec('discrete', linked(6), 'particle'), [global('continuous')]))
        const playback = stage.play()
        stage.perseon.setGlobalParameter('g', 1)
        born(stage, 3)
        const followers = new Set(stage.snapshot().particles.map((particle) => particle.id))
        expect(followers.size).toBeGreaterThan(0)
        // A new Linked for the particles born after: the ones alive follow the one they were born with, now retired.
        playback.param('k').set(linked(3))
        stage.perseon.setGlobalParameter('g', 2.7)
        const shown = stage.pump(20, 1).particles.filter((particle) => followers.has(particle.id))
        expect(shown.length).toBeGreaterThan(0)
        expect(shown.every((particle) => particle.rotation === 3)).toBe(true)
    })

    test("a discrete value with decimals in a file does not load under diagnostics 'throw': it throws", () => {
        const perseon = new PerseonIntegration(new FakeRenderer(), new FakeTicker(), 'throw')
        expect(() => perseon.createAnimation(readerOf(spec('discrete', 2.5)))).toThrow(PerseonConfigError)
        expect(() => perseon.createAnimation(readerOf(spec('discrete', 2.5)))).toThrow(/localParameters\['k'\]/)
        perseon.destroy()
    })

    test('an instance taken back from the pool starts unpinned, and a discrete value set on it is rounded', () => {
        const stage = stageOf(readerOf(spec('discrete', 1)))
        const first = stage.animation.prepare({ parent: WORLD })
        first.param('k').set(4.4)
        expect(first.param('k').current).toBe(4)
        const instance = first.instance
        first.release()
        const second = stage.animation.prepare({ parent: WORLD })
        expect(second.instance).toBe(instance)
        expect(second.param('k').pinned).toBe(false)
        second.start()
        expect(second.param('k').current).toBe(1)
        second.param('k').set(1.6)
        expect(second.param('k').current).toBe(2)
    })

    test('a label sent to a number global is told once and the global goes back to its declared value', () => {
        const stage = stageOf(readerOf(spec('continuous', 0), [global('discrete', 2)]))
        const playback = stage.play()
        stage.perseon.setGlobalParameter('g', 5)
        stage.perseon.setGlobalParameter('g', 'a')
        stage.perseon.setGlobalParameter('g', 'b')
        expect(playback.instance.globalValues[0]).toBe(2)
        expect(warnings()).toHaveLength(1)
        expect(warnings()[0]).toMatch(
            /setGlobalParameter\('g'\): a label.*goes back to the value this animation declares/,
        )
    })

    test('prepare() takes a discrete param rounded before the session starts', () => {
        const stage = stageOf(readerOf(spec('discrete', 0)))
        const playback = stage.animation.prepare({ parent: WORLD, params: { k: 1.5 } })
        expect(playback.param('k').pinned).toBe(true)
        expect(playback.param('k').current).toBe(2)
        playback.start()
        expect(playback.param('k').current).toBe(2)
    })

    test('a discrete domain with no whole number in it is told once at load, and the file loads', () => {
        const declared = { ...spec('discrete', 0.5), domain: { min: 0.2, max: 0.8 } }
        const result = validateAnimationOptions(readerOf(declared))
        expect(result.ok).toBe(true)
        expect(result.warnings.map((warning) => warning.path)).toContain(
            "ParticleAnimationOptions.localParameters['k'].domain",
        )
        expect(result.ok && result.animation.localParameters?.[0].value).toBe(0)
    })
})
