import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { describeAllocation, rounds, settledGrowth } from '../../testSupport/allocation'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { PerseonIntegration } from './PerseonIntegration'
import { PerseonPlayback } from './PerseonPlayback'
import { FakeRenderer, FakeTicker } from '../testing'
import type { GlobalParameterOption, ParticleAnimationOptions } from '../types'

/**
 * `setGlobalParameter` is the game's, every frame,
 * so it is a plain write with nothing allocated, as
 * the shortcuts of `runtimeShortcutsPlain.test.ts`. And the three choices the
 * implementation makes: a label is resolved by each animation against its own
 * labels, and one it does not declare leaves its global at its `value`, told;
 * a number that is not finite throws.
 *
 * A global no animation declares is not told, before or
 * after any animation exists. What is told is a problem of the value, by the
 * animation that declares it and once per animation and global: a label in a
 * number global or a number in a label one (the global holds its `value`), a
 * label it does not know, and a clip to its domain.
 */

const IDENTITY = {
    points: [
        { x: 0, y: 0 },
        { x: 500, y: 500 },
    ],
    segmentBends: [0],
}

const speed: GlobalParameterOption = {
    id: 'speed',
    type: 'continuous',
    label: 'speed',
    domain: { min: 0, max: 500 },
    value: 7,
}
const mood = (labels: string[], value = 0): GlobalParameterOption => ({
    id: 'mood',
    type: 'label',
    label: 'mood',
    domain: labels,
    value,
})

const fx = (globals: GlobalParameterOption[]): ParticleAnimationOptions => ({
    ...animation({
        emitters: [
            emitter({
                id: 'a',
                emission: { rate: { sourceParameterId: 'speed', transferFunction: IDENTITY } as never },
                particles: layer({}),
            }),
        ],
    }),
    globalParameters: globals,
})

const host = (diagnostics?: 'warn' | 'throw' | 'silent') =>
    new PerseonIntegration(new FakeRenderer(), new FakeTicker(), diagnostics)

/** The warnings that name `setGlobalParameter('id')`. */
const toldAbout = (spy: MockInstance, id: string) =>
    spy.mock.calls.filter((call) => String(call[0]).includes(`setGlobalParameter('${id}')`))

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

describeAllocation('setGlobalParameter allocates nothing', () => {
    const CALLS = 10_000
    const BOUND = 50_000
    // These tests measure heap growth, and the coverage instrumentation allocates on every call it counts: with
    // coverage on they would fail for a reason that has nothing to do with the code under test.
    const underCoverage = Boolean(
        (globalThis as { __vitest_worker__?: { config?: { coverage?: { enabled?: boolean } } } }).__vitest_worker__
            ?.config?.coverage?.enabled,
    )
    const heapTest = underCoverage ? test.skip : test

    const LABELS = ['calm', 'storm', 'fog']
    const UNKNOWN = ['mist', 'hail', 'snow']
    const cases: [string, (perseon: PerseonIntegration, i: number) => void][] = [
        ['a number', (perseon, i) => perseon.setGlobalParameter('speed', 100 + (i % 60))],
        ['a number out of the domain', (perseon, i) => perseon.setGlobalParameter('speed', 600 + (i % 60))],
        ['a label', (perseon, i) => perseon.setGlobalParameter('mood', LABELS[i % 3])],
        ['a label the animations do not know', (perseon, i) => perseon.setGlobalParameter('mood', UNKNOWN[i % 3])],
        ['a number to a label global', (perseon, i) => perseon.setGlobalParameter('mood', i % 60)],
        ['a label to a number global', (perseon, i) => perseon.setGlobalParameter('speed', LABELS[i % 3])],
        ['a global no animation declares', (perseon, i) => perseon.setGlobalParameter('nobody', i % 60)],
    ]

    heapTest.each(cases)(`${CALLS} writes of %s to a global three animations declare`, (_, set) => {
        const perseon = host()
        for (let i = 0; i < 3; i++) perseon.createAnimation(fx([speed, mood(LABELS)])).play({ parent: {} })
        // Small integers, so that the value itself is not boxed.
        const write = () => {
            for (let i = 0; i < CALLS; i++) set(perseon, i)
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
        perseon.destroy()
    })
})

describe('a global no animation declares', () => {
    test('is not told: any id may be an animation that is still to come', () => {
        const perseon = host()

        perseon.setGlobalParameter('speed', 40)
        const playback = perseon.createAnimation(fx([speed])).play({ parent: {} })

        expect(warn).not.toHaveBeenCalled()
        expect(playback.instance.globalValues[0]).toBe(40)
        perseon.destroy()
    })

    test('is not told either once an animation lives: the game sets its state, who reads it is not its business', () => {
        const perseon = host()
        perseon.createAnimation(fx([speed]))

        perseon.setGlobalParameter('sped', 40)
        perseon.setGlobalParameter('sped', 'calm')

        expect(warn).not.toHaveBeenCalled()
        expect(perseon.getGlobalParameter('sped')).toBe('calm')
        perseon.destroy()
    })

    test("is not told under diagnostics: 'throw' either", () => {
        const perseon = host('throw')
        perseon.createAnimation(fx([speed]))

        expect(() => perseon.setGlobalParameter('sped', 40)).not.toThrow()
        perseon.destroy()
    })

    test('after the last animation is destroyed, nothing is told again', () => {
        const perseon = host()
        perseon.createAnimation(fx([speed])).destroy()

        perseon.setGlobalParameter('sped', 40)

        expect(warn).not.toHaveBeenCalled()
        perseon.destroy()
    })
})

describe('a label global set by its label', () => {
    test('each animation takes the index of the label in its own labels', () => {
        const perseon = host()
        const first = perseon.createAnimation(fx([speed, mood(['calm', 'storm'])])).play({ parent: {} })
        const second = perseon.createAnimation(fx([speed, mood(['storm', 'fog', 'calm'])])).play({ parent: {} })

        perseon.setGlobalParameter('mood', 'calm')

        expect(first.instance.globalValues[1]).toBe(0)
        expect(second.instance.globalValues[1]).toBe(2)
        expect(perseon.getGlobalParameter('mood')).toBe('calm')
        perseon.destroy()
    })

    test('an animation that does not declare the label holds its value and says so, once per animation and global', () => {
        const perseon = host()
        const first = perseon.createAnimation(fx([speed, mood(['calm', 'storm'], 1)])).play({ parent: {} })
        const second = perseon.createAnimation(fx([speed, mood(['calm'], 0)])).play({ parent: {} })
        perseon.setGlobalParameter('mood', 'calm')

        perseon.setGlobalParameter('mood', 'fog')
        perseon.setGlobalParameter('mood', 'mist')
        perseon.setGlobalParameter('mood', 'fog')

        expect(first.instance.globalValues[1]).toBe(1)
        expect(second.instance.globalValues[1]).toBe(0)
        const told = toldAbout(warn, 'mood')
        expect(told).toHaveLength(2)
        expect(String(told[0][0])).toMatch(/^Perseon - .*mood.*calm, storm/)
        perseon.destroy()
    })
})

describe('a value of the wrong type for the global an animation declares', () => {
    test('a number to a label global: the animation holds its value and says so, once per animation and global', () => {
        const perseon = host()
        const playback = perseon.createAnimation(fx([speed, mood(['calm', 'storm'], 1)])).play({ parent: {} })
        perseon.setGlobalParameter('mood', 'calm')

        perseon.setGlobalParameter('mood', 9)
        perseon.setGlobalParameter('mood', 0)

        expect(playback.instance.globalValues[1]).toBe(1)
        const told = toldAbout(warn, 'mood')
        expect(told).toHaveLength(1)
        expect(String(told[0][0])).toMatch(/^Perseon - .*mood.*label/)
        perseon.destroy()
    })

    test('a label to a number global: the animation holds its value and says so, once per animation and global', () => {
        const perseon = host()
        const first = perseon.createAnimation(fx([speed])).play({ parent: {} })
        const second = perseon.createAnimation(fx([{ ...speed, value: 3 }])).play({ parent: {} })
        perseon.setGlobalParameter('speed', 40)

        perseon.setGlobalParameter('speed', 'fast')
        perseon.setGlobalParameter('speed', 'slow')

        expect(first.instance.globalValues[0]).toBe(7)
        expect(second.instance.globalValues[0]).toBe(3)
        const told = toldAbout(warn, 'speed')
        expect(told).toHaveLength(2)
        expect(String(told[0][0])).toMatch(/^Perseon - .*speed.*number/)
        perseon.destroy()
    })

    test('an animation that does not declare the global is not told, while the one that does is', () => {
        const perseon = host()
        perseon.createAnimation(fx([]))
        perseon.createAnimation(fx([speed]))

        perseon.setGlobalParameter('speed', 'fast')

        expect(toldAbout(warn, 'speed')).toHaveLength(1)
        perseon.destroy()
    })

    test('set before the animation exists, it is told when the animation takes it', () => {
        const perseon = host()
        perseon.setGlobalParameter('speed', 'fast')
        expect(warn).not.toHaveBeenCalled()

        const playback = perseon.createAnimation(fx([speed])).play({ parent: {} })

        expect(playback.instance.globalValues[0]).toBe(7)
        expect(toldAbout(warn, 'speed')).toHaveLength(1)
        perseon.destroy()
    })

    test("with diagnostics: 'throw' it throws a PerseonConfigError that names the global", () => {
        const perseon = host('throw')
        perseon.createAnimation(fx([speed]))

        expect(() => perseon.setGlobalParameter('speed', 'fast')).toThrow(PerseonConfigError)
        expect(() => perseon.setGlobalParameter('speed', 'fast')).toThrow(/speed/)
        perseon.destroy()
    })
})

describe('a value that is not finite', () => {
    test.each([NaN, Infinity, -Infinity])('%s throws a PerseonConfigError and changes nothing', (bad) => {
        const perseon = host()
        const playback = perseon.createAnimation(fx([speed])).play({ parent: {} })
        perseon.setGlobalParameter('speed', 30)

        expect(() => perseon.setGlobalParameter('speed', bad)).toThrow(PerseonConfigError)
        expect(perseon.getGlobalParameter('speed')).toBe(30)
        expect(playback.instance.globalValues[0]).toBe(30)
        perseon.destroy()
    })
})

describe('a destroyed playback a host built with { globals }', () => {
    test('is no longer written, and no longer counts as declaring', () => {
        const perseon = host()
        perseon.createAnimation(fx([]))
        const ticker = new FakeTicker()
        const playback = new PerseonPlayback(fx([speed]), new FakeRenderer(), ticker, { globals: perseon })
        const values = playback.instance.globalValues
        playback.destroy()

        perseon.setGlobalParameter('speed', 99)

        expect(values[0]).toBe(7)
        // 'speed' is now nobody's, which is not told.
        expect(toldAbout(warn, 'speed')).toHaveLength(0)
        perseon.destroy()
    })
})

describe('a number out of the domain of an animation', () => {
    test('is clipped and told once per animation and global', () => {
        const perseon = host()
        const wide = perseon.createAnimation(fx([speed])).play({ parent: {} })
        const narrow = perseon.createAnimation(fx([{ ...speed, domain: { min: 0, max: 50 } }])).play({ parent: {} })

        perseon.setGlobalParameter('speed', 120)
        perseon.setGlobalParameter('speed', 130)
        perseon.setGlobalParameter('speed', 600)

        expect(narrow.instance.globalValues[0]).toBe(50)
        expect(wide.instance.globalValues[0]).toBe(500)
        const told = toldAbout(warn, 'speed')
        expect(told).toHaveLength(2)
        expect(String(told[0][0])).toMatch(/^Perseon - .*clipped/)
        perseon.destroy()
    })

    test("with diagnostics: 'throw' it throws a PerseonConfigError that names the global", () => {
        const perseon = host('throw')
        perseon.createAnimation(fx([{ ...speed, domain: { min: 0, max: 50 } }]))

        expect(() => perseon.setGlobalParameter('speed', 120)).toThrow(PerseonConfigError)
        expect(() => perseon.setGlobalParameter('speed', 120)).toThrow(/speed/)
        perseon.destroy()
    })

    test('a number on the bounds of the domain is not told', () => {
        const perseon = host()
        perseon.createAnimation(fx([speed]))

        perseon.setGlobalParameter('speed', 500)
        perseon.setGlobalParameter('speed', 0)

        expect(warn).not.toHaveBeenCalled()
        perseon.destroy()
    })
})

describe('the registry follows the animations that declare a global', () => {
    test('once the only animation that declares it is destroyed, setting it again is not told', () => {
        const perseon = host()
        perseon.createAnimation(fx([]))
        const declaring = perseon.createAnimation(fx([speed]))
        perseon.setGlobalParameter('speed', 10)
        expect(toldAbout(warn, 'speed')).toHaveLength(0)

        declaring.destroy()
        perseon.setGlobalParameter('speed', 20)

        expect(toldAbout(warn, 'speed')).toHaveLength(0)
        expect(perseon.getGlobalParameter('speed')).toBe(20)
        perseon.destroy()
    })

    test('a destroyed Perseon keeps no value for a playback built with { globals } afterwards', () => {
        const perseon = host()
        perseon.setGlobalParameter('speed', 99)
        perseon.destroy()

        const playback = new PerseonPlayback(fx([speed]), new FakeRenderer(), new FakeTicker(), { globals: perseon })

        expect(playback.instance.globalValues[0]).toBe(7)
        playback.destroy()
    })

    test('a playback whose constructor throws leaves no table in the registry', () => {
        const perseon = host()
        const renderer = new FakeRenderer()
        ;(renderer as { ticker: unknown }).ticker = undefined

        expect(() => new PerseonPlayback(fx([speed]), renderer, undefined, { globals: perseon })).toThrow(/ticker/)
        perseon.setGlobalParameter('anything', 1)

        expect(warn).not.toHaveBeenCalled()
        perseon.destroy()
    })
})

// ── Stages: a global reaches a node when the engine reads it ────────────────

describe('a node of the session or of the cycle linked to a global', () => {
    const linked = (sourceParameterId: string) => ({ sourceParameterId, transferFunction: IDENTITY }) as never
    const global = (id: string, value: number): GlobalParameterOption => ({ ...speed, id, label: id, value })
    const stage = (config: ParticleAnimationOptions) => {
        const perseon = host()
        const ticker = new FakeTicker()
        const playback = new PerseonPlayback(config, new FakeRenderer(), ticker, { globals: perseon })
        const pump = (frames: number) => {
            for (let i = 0; i < frames; i++) ticker.pump(20)
        }
        return { perseon, playback, pump }
    }

    test('startDelay takes the global at start: a change in the session waits for the next one', () => {
        const config: ParticleAnimationOptions = {
            ...animation({
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        playback: { startDelay: linked('delay') },
                        particles: layer({ lifetime: 100 }),
                    }),
                ],
            }),
            globalParameters: [global('delay', 0)],
        }
        const { perseon, playback, pump } = stage(config)
        perseon.setGlobalParameter('delay', 100)
        playback.start(true)
        pump(10)
        expect(playback.numberOfParticles).toBe(0)

        perseon.setGlobalParameter('delay', 0)
        pump(10)
        expect(playback.numberOfParticles).toBe(0)

        playback.reset()
        pump(10)
        expect(playback.numberOfParticles).toBeGreaterThan(0)
        playback.destroy()
        perseon.destroy()
    })

    test('emission.count takes the global when a cycle is armed: a change shows in the next cycle', () => {
        const config: ParticleAnimationOptions = {
            ...animation({
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { count: linked('burst') },
                        playback: { repeat: 5, interval: 0.2 },
                        particles: layer({ lifetime: 100 }),
                    }),
                ],
            }),
            globalParameters: [global('burst', 1)],
        }
        const { perseon, playback, pump } = stage(config)
        playback.start(true)
        pump(1)
        expect(playback.numberOfParticles).toBe(1)

        perseon.setGlobalParameter('burst', 5)
        pump(1)
        expect(playback.numberOfParticles).toBe(1)

        pump(15)
        expect(playback.numberOfParticles).toBe(6)
        playback.destroy()
        perseon.destroy()
    })
})
