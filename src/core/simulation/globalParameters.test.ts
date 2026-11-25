import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { compileLocalDeclarations } from '../parameters/localDeclarations'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { PerseonIntegration } from './PerseonIntegration'
import { PerseonPlayback } from './PerseonPlayback'
import { FakeRenderer, FakeTicker } from '../testing'
import type { CustomParameterOption, ParticleAnimationOptions } from '../types'

/**
 * The game's globals. What these tests SUPPOSE:
 *
 *  - `PerseonIntegration` (and so `Perseon` of v7 and v8) has `setGlobalParameter(id, value)` and
 *    `getGlobalParameter(id)`. The getter answers what the game set, as it set it (there is no one
 *    domain to clip to: each animation clips to its own), and `undefined` before the game sets it.
 *  - The effective value in an animation is the game's, clipped to the domain THAT animation
 *    declares, or its `value` if the game has not set it. It is read on every tick by whoever links it.
 *  - Setting an id no live animation declares is not told (it used to be
 *    reported through the diagnostics channel).
 *  - `new PerseonPlayback(options, renderer, ticker?, { globals })` reads the globals of that
 *    integration, live; without `{ globals }` every global holds the `value` the config declares.
 *  - The root `globalParameters` are not slots of the `'playback'` store any more: a global does
 *    not occupy the first slots of the locals.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

/** Identity transfer curve over [0, 500]: the link reads its source verbatim. */
const IDENTITY = {
    points: [
        { x: 0, y: 0 },
        { x: 500, y: 500 },
    ],
    segmentBends: [0],
}
const linkTo = (sourceParameterId: string) => ({ sourceParameterId, transferFunction: IDENTITY })

const globalOf = (id: string, max: number, value: number) => ({
    id,
    type: 'continuous' as const,
    label: id,
    domain: { min: 0, max },
    value,
})

/** One particle, born on the first frame, whose velocity magnitude (angle 0) is linked to `source`. */
const speedFx = (
    source: string,
    globals: ReturnType<typeof globalOf>[],
    locals: CustomParameterOption[] = [],
): ParticleAnimationOptions => ({
    ...animation({
        emitters: [
            emitter({
                id: 'a',
                emission: { count: 1 },
                particles: layer({ kinetics: { velocity: { angle: 0, magnitude: linkTo(source) } } }),
            }),
        ],
    }),
    globalParameters: globals,
    ...(locals.length > 0 ? { localParameters: locals } : {}),
})

const speedGlobal = (max = 500, value = 7) => globalOf('speed', max, value)

const world = { name: 'world' }

const host = (diagnostics?: 'warn' | 'throw' | 'silent') => {
    const ticker = new FakeTicker()
    const perseon = new PerseonIntegration(new FakeRenderer(), ticker, diagnostics)
    return { perseon, ticker }
}

/** Pump one frame and read the speed of the first particle of emitter `a`. */
const speedOf = (playback: PerseonPlayback, ticker: FakeTicker): number => {
    ticker.pump(20)
    return playback.instance.getEmitter('a')!.particles[0].velocityX
}

const catchError = (run: () => void): unknown => {
    try {
        run()
    } catch (error) {
        return error
    }
    return undefined
}

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

// ── The registry ────────────────────────────────────────────────────────────

describe('setGlobalParameter / getGlobalParameter', () => {
    test('the getter answers undefined until the game sets the global, then what it set', () => {
        const { perseon } = host()
        perseon.createAnimation(speedFx('speed', [speedGlobal()]))

        expect(perseon.getGlobalParameter('speed')).toBeUndefined()

        perseon.setGlobalParameter('speed', 120)

        expect(perseon.getGlobalParameter('speed')).toBe(120)
        perseon.destroy()
    })

    test('the getter does not clip: each animation clips to its own domain', () => {
        const { perseon } = host()
        perseon.createAnimation(speedFx('speed', [speedGlobal(50)]))

        perseon.setGlobalParameter('speed', 120)

        expect(perseon.getGlobalParameter('speed')).toBe(120)
        perseon.destroy()
    })

    test('the last value wins', () => {
        const { perseon } = host()
        perseon.createAnimation(speedFx('speed', [speedGlobal()]))

        perseon.setGlobalParameter('speed', 10)
        perseon.setGlobalParameter('speed', 30)

        expect(perseon.getGlobalParameter('speed')).toBe(30)
        perseon.destroy()
    })
})

describe('the effective value of a global in an animation', () => {
    test('is the value the config declares while the game has not set it', () => {
        const { perseon, ticker } = host()
        const playback = perseon.createAnimation(speedFx('speed', [speedGlobal(500, 40)])).play({ parent: world })

        expect(speedOf(playback, ticker)).toBeCloseTo(40, 6)
        perseon.destroy()
    })

    test('is the same whether the game set it before or after the animation was created', () => {
        const before = host()
        before.perseon.setGlobalParameter('speed', 120)
        const early = before.perseon.createAnimation(speedFx('speed', [speedGlobal()])).play({ parent: world })

        const after = host()
        const late = after.perseon.createAnimation(speedFx('speed', [speedGlobal()])).play({ parent: world })
        after.perseon.setGlobalParameter('speed', 120)

        expect(speedOf(early, before.ticker)).toBeCloseTo(120, 6)
        expect(speedOf(late, after.ticker)).toBeCloseTo(120, 6)
        before.perseon.destroy()
        after.perseon.destroy()
    })

    test('is the same when the game sets it after the animation is created but before it is played', () => {
        const { perseon, ticker } = host()
        const animationFx = perseon.createAnimation(speedFx('speed', [speedGlobal()]))
        perseon.setGlobalParameter('speed', 90)

        expect(speedOf(animationFx.play({ parent: world }), ticker)).toBeCloseTo(90, 6)
        perseon.destroy()
    })

    test('is clipped to the domain of each animation: two animations, two domains', () => {
        const { perseon, ticker } = host()
        const wide = perseon.createAnimation(speedFx('speed', [speedGlobal(500)])).play({ parent: world })
        const narrow = perseon.createAnimation(speedFx('speed', [speedGlobal(50)])).play({ parent: world })

        perseon.setGlobalParameter('speed', 120)

        expect(speedOf(wide, ticker)).toBeCloseTo(120, 6)
        expect(narrow.instance.getEmitter('a')!.particles[0].velocityX).toBeCloseTo(50, 6)
        perseon.destroy()
    })

    test('a playback in flight follows the game on the next tick', () => {
        const { perseon, ticker } = host()
        const playback = perseon.createAnimation(speedFx('speed', [speedGlobal()])).play({ parent: world })
        expect(speedOf(playback, ticker)).toBeCloseTo(7, 6)

        perseon.setGlobalParameter('speed', 200)

        expect(speedOf(playback, ticker)).toBeCloseTo(200, 6)
        perseon.destroy()
    })

    test('a global the game set is not shared with another Perseon', () => {
        const first = host()
        const second = host()
        const playback = second.perseon
            .createAnimation(speedFx('speed', [speedGlobal(500, 40)]))
            .play({ parent: world })

        first.perseon.setGlobalParameter('speed', 300)

        expect(speedOf(playback, second.ticker)).toBeCloseTo(40, 6)
        expect(second.perseon.getGlobalParameter('speed')).toBeUndefined()
        first.perseon.destroy()
        second.perseon.destroy()
    })
})

// ── The diagnostic ──────────────────────────────────────────────────────────

describe('a global no animation declares', () => {
    test('is not told: the game sets its state, who reads it is not its business', () => {
        const { perseon } = host()
        perseon.createAnimation(speedFx('speed', [speedGlobal()]))

        perseon.setGlobalParameter('spede', 5)

        expect(warn).not.toHaveBeenCalled()
        expect(perseon.getGlobalParameter('spede')).toBe(5)
        perseon.destroy()
    })

    test('a declared global does not warn', () => {
        const { perseon } = host()
        perseon.createAnimation(speedFx('speed', [speedGlobal()]))

        perseon.setGlobalParameter('speed', 5)

        expect(warn).not.toHaveBeenCalled()
        perseon.destroy()
    })

    test("a global only one of several animations declares does not warn: it is somebody's", () => {
        const { perseon } = host()
        perseon.createAnimation(speedFx('speed', [speedGlobal()]))
        perseon.createAnimation(speedFx('other', [globalOf('other', 10, 1)]))

        perseon.setGlobalParameter('other', 5)

        expect(warn).not.toHaveBeenCalled()
        perseon.destroy()
    })

    test("with diagnostics: 'throw' it does not throw either", () => {
        const { perseon } = host('throw')
        perseon.createAnimation(speedFx('speed', [speedGlobal()]))

        expect(catchError(() => perseon.setGlobalParameter('spede', 5))).toBeUndefined()
        perseon.destroy()
    })

    test("with diagnostics: 'silent' it says nothing", () => {
        const { perseon } = host('silent')
        perseon.createAnimation(speedFx('speed', [speedGlobal()]))

        perseon.setGlobalParameter('spede', 5)

        expect(warn).not.toHaveBeenCalled()
        perseon.destroy()
    })
})

// ── The public fourth argument ──────────────────────────────────────────────

describe('new PerseonPlayback(options, renderer, ticker, { globals })', () => {
    test('without { globals } every global holds the value the config declares', () => {
        const ticker = new FakeTicker()
        const playback = new PerseonPlayback(speedFx('speed', [speedGlobal(500, 40)]), new FakeRenderer(), ticker)
        playback.start(true)

        expect(speedOf(playback, ticker)).toBeCloseTo(40, 6)
        playback.destroy()
    })

    test('with { globals } it reads what the game set in that integration, set before', () => {
        const { perseon } = host()
        perseon.setGlobalParameter('speed', 120)
        const ticker = new FakeTicker()
        const playback = new PerseonPlayback(speedFx('speed', [speedGlobal()]), new FakeRenderer(), ticker, {
            globals: perseon,
        })
        playback.start(true)

        expect(speedOf(playback, ticker)).toBeCloseTo(120, 6)
        playback.destroy()
        perseon.destroy()
    })

    test('with { globals } it follows the game after construction, clipped to its own domain', () => {
        const { perseon } = host()
        const ticker = new FakeTicker()
        const playback = new PerseonPlayback(speedFx('speed', [speedGlobal(50)]), new FakeRenderer(), ticker, {
            globals: perseon,
        })
        playback.start(true)
        expect(speedOf(playback, ticker)).toBeCloseTo(7, 6)

        perseon.setGlobalParameter('speed', 120)

        expect(speedOf(playback, ticker)).toBeCloseTo(50, 6)
        playback.destroy()
        perseon.destroy()
    })

    test('{} (no globals) is the same as no fourth argument', () => {
        const ticker = new FakeTicker()
        const playback = new PerseonPlayback(speedFx('speed', [speedGlobal(500, 40)]), new FakeRenderer(), ticker, {})
        playback.start(true)

        expect(speedOf(playback, ticker)).toBeCloseTo(40, 6)
        playback.destroy()
    })
})

// ── Linked from every scope ─────────────────────────────────────────────────

describe('a Linked of any scope reads the global, and a change shows from the next tick', () => {
    const middle = (sampleScope: 'playback' | 'emitter' | 'particle'): CustomParameterOption => ({
        id: 'middle',
        type: 'continuous',
        label: 'middle',
        domain: { min: 0, max: 500 },
        value: linkTo('speed') as never,
        sampleScope,
    })

    test.each(['playback', 'emitter', 'particle'] as const)(
        "a '%s' local linked to the global feeds the layer, before and after a change",
        (scope) => {
            const { perseon, ticker } = host()
            perseon.setGlobalParameter('speed', 60)
            const playback = perseon
                .createAnimation(speedFx('middle', [speedGlobal()], [middle(scope)]))
                .play({ parent: world })
            expect(speedOf(playback, ticker)).toBeCloseTo(60, 6)

            perseon.setGlobalParameter('speed', 250)
            ticker.pump(20)

            expect(speedOf(playback, ticker)).toBeCloseTo(250, 6)
            perseon.destroy()
        },
    )

    test("an emitter's own node linked to the global follows it every tick", () => {
        const { perseon, ticker } = host()
        const config = {
            ...animation({
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { count: 1 },
                        particles: layer({ kinetics: { velocity: { angle: 0, magnitude: 1 } } }),
                    }),
                ],
            }),
            globalParameters: [speedGlobal()],
        }
        // rate Linked to the global: 0 births while the game says 0, births once it moves.
        config.emitters[0].emission = { rate: linkTo('speed') } as never
        const playback = perseon.createAnimation(config).play({ parent: world })
        perseon.setGlobalParameter('speed', 0)
        ticker.pump(20)
        const quiet = playback.instance.getEmitter('a')!.particles.length

        perseon.setGlobalParameter('speed', 500)
        for (let frame = 0; frame < 10; frame++) ticker.pump(20)

        expect(playback.instance.getEmitter('a')!.particles.length).toBeGreaterThan(quiet)
        perseon.destroy()
    })
})

// ── A global is not a local ─────────────────────────────────────────────────

describe('a global is the game’s: an instance cannot set it', () => {
    test('pb.param(id) on a global throws a PerseonConfigError that names it', () => {
        const { perseon } = host()
        perseon.setGlobalParameter('speed', 20)
        const playback = perseon.createAnimation(speedFx('speed', [speedGlobal()])).play({ parent: world })

        const error = catchError(() => playback.param('speed'))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as Error).message).toMatch(/speed/)
        expect(perseon.getGlobalParameter('speed')).toBe(20)
        perseon.destroy()
    })
})

// ── Globals are not slots of the locals' store ──────────────────────────────

describe('the root globals are not slots of the locals', () => {
    const local = (id: string): CustomParameterOption => ({
        id,
        type: 'continuous',
        label: id,
        domain: { min: 0, max: 10 },
        value: 1,
        sampleScope: 'playback',
    })
    const compiled = () =>
        compileLocalDeclarations({
            formatVersion: 3,
            globalParameters: [globalOf('rain', 10, 1), globalOf('wind', 10, 2)],
            localParameters: [local('first'), local('second')],
            emitters: [],
        } as unknown as ParticleAnimationOptions)

    test("the 'playback' scope holds the locals only, so the first local is slot 0", () => {
        const declarations = compiled()

        expect(declarations.order('playback')).toEqual(['first', 'second'])
        expect(declarations.size('playback')).toBe(2)
        expect(declarations.slotOf('first')).toEqual({ scope: 'playback', slot: 0 })
        expect(declarations.slotOf('second')).toEqual({ scope: 'playback', slot: 1 })
    })

    test('a global has no slot in any scope', () => {
        const declarations = compiled()

        expect(declarations.slotOf('rain')).toBeUndefined()
        expect(declarations.slotOf('wind')).toBeUndefined()
    })

    test('a local linked to a global still resolves it by name', () => {
        const warnings = vi.fn()
        const declarations = compileLocalDeclarations(
            {
                formatVersion: 3,
                globalParameters: [globalOf('rain', 500, 1)],
                localParameters: [{ ...local('mirror'), domain: { min: 0, max: 500 }, value: linkTo('rain') as never }],
                emitters: [],
            } as unknown as ParticleAnimationOptions,
            { policy: 'warn', warnOnce: warnings },
        )

        expect(declarations.order('playback')).toEqual(['mirror'])
        expect(warnings).not.toHaveBeenCalled()
    })
})
