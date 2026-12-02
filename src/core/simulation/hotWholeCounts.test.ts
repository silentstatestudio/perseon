import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { FakeRenderer } from '../testing'
import type { ParticleAnimationOptions } from '../types'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { PerseonAnimation } from './PerseonAnimation'

/**
 * The fields that count whole things, changed while a playback lives, and a Linked count. What these
 * tests SUPPOSE:
 *
 *  - `option(path).set` and the shortcuts that throw a `PerseonConfigError` for a value that is not finite
 *    (`emitter.spawnCount`, `repeat`, `ensureAliveCount`, `maxPoolSize`) throw one for a number with
 *    decimals too, whether fixed, a bound of a Range or a value of a List, naming the value and what the
 *    field takes; nothing is applied. A number out of the domain is still clipped, with a warning.
 *  - The shortcuts of the performance limits, which tell what they refuse by the diagnostics policy, tell a
 *    number with decimals the same way and do not apply it. `Infinity`, "no limit", is still taken.
 *  - A Linked value is worked out while it plays, and is never refused.
 *  - A Linked count (`emission.count`, `initialState.ensureAliveCount`, `playback.repeat`) is the whole
 *    number nearest to what its curve gives: 18.3 is 18, 18.5 and 18.6 are 19.
 *  - Nothing else changes: the rate, the durations and the other continuous fields take decimals.
 */

const renderer = new FakeRenderer()
const WORLD = { name: 'world' }
const LAYER = { texture: 't', lifetime: 100 }

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

const fileWith = (emitter: Record<string, unknown> = {}, root: Record<string, unknown> = {}) =>
    ({
        formatVersion: 3,
        ...root,
        emitters: [{ id: 'a', emission: { rate: 1 }, particles: LAYER, ...emitter }],
    }) as unknown as ParticleAnimationOptions

const playing = (config: ParticleAnimationOptions = fileWith()) => {
    const anim = new PerseonAnimation(config, renderer)
    const playback = anim.play({ parent: WORLD, autoRelease: false })
    return { anim, playback, emitter: playback.getEmitter('a')! }
}

const errorOf = (run: () => unknown): PerseonConfigError => {
    try {
        run()
    } catch (error) {
        expect(error).toBeInstanceOf(PerseonConfigError)
        return error as PerseonConfigError
    }
    throw new Error('expected a PerseonConfigError, and nothing was thrown')
}

const whole = (min: number, max: number, got: number) => `must be a whole number from ${min} to ${max} (got ${got})`

describe('option().set on a field that counts whole things', () => {
    const VALUES: Array<[string, number]> = [
        ['emission.count', 0],
        ['initialState.ensureAliveCount', 0],
        ['playback.repeat', 0],
    ]

    describe.each(VALUES)('%s', (path, min) => {
        const MAX = 1_000_000
        const handle = (emitter: ReturnType<typeof playing>['emitter']) =>
            emitter.option(path as 'emission.count') as unknown as { set(value: unknown): void; get(): unknown }

        test('a fixed number with decimals is refused, and nothing is applied', () => {
            const { anim, emitter } = playing(fileWith({ emission: { count: 3 }, playback: { repeat: 1 } }))
            const before = handle(emitter).get()
            const error = errorOf(() => handle(emitter).set(2.5))
            expect(error.message).toBe(`Parameter ${path}: ${whole(min, MAX, 2.5)}`)
            expect(handle(emitter).get()).toEqual(before)
            anim.destroy()
        })

        test('a Range with decimals in a bound, and a List with decimals in a value, are refused', () => {
            const { anim, emitter } = playing()
            expect(errorOf(() => handle(emitter).set({ min: 1.5, max: 3 })).message).toContain(whole(min, MAX, 1.5))
            expect(errorOf(() => handle(emitter).set({ min: 1, max: 3.25 })).path).toMatch(/\.max$/)
            const list = { selectionMode: 'random', values: [{ value: 2 }, { value: 0.5 }] }
            expect(errorOf(() => handle(emitter).set(list)).path).toMatch(/\.values\[1\]\.value$/)
            anim.destroy()
        })

        test('a decimal out of the domain is refused too, not clipped to a whole number', () => {
            const { anim, emitter } = playing()
            expect(errorOf(() => handle(emitter).set(-0.5)).message).toContain(whole(min, MAX, -0.5))
            anim.destroy()
        })

        test('whole numbers are taken as before; one out of the domain is clipped, with a warning', () => {
            const { anim, emitter } = playing()
            handle(emitter).set(4)
            expect(handle(emitter).get()).toBe(4)
            handle(emitter).set({ min: 1, max: 20 })
            handle(emitter).set({ selectionMode: 'random', values: [{ value: 1 }, { value: 2 }] })
            expect(warn).not.toHaveBeenCalled()
            handle(emitter).set(MAX + 5)
            expect(handle(emitter).get()).toBe(MAX)
            expect(warn).toHaveBeenCalledTimes(1)
            anim.destroy()
        })

        test('a Linked one is taken whatever its curve gives', () => {
            const { anim, emitter } = playing(
                fileWith(
                    {},
                    {
                        globalParameters: [
                            { id: 'g', label: 'g', type: 'continuous', value: 1, domain: { min: 0, max: 1 } },
                        ],
                    },
                ),
            )
            const linked = {
                sourceParameterId: 'g',
                transferFunction: {
                    points: [
                        { x: 0, y: 0.5 },
                        { x: 1, y: 3.7 },
                    ],
                    segmentBends: [0],
                },
            }
            expect(() => handle(emitter).set(linked)).not.toThrow()
            anim.destroy()
        })
    })

    test('capacity.maxAlive, by option() and by the maxPoolSize shortcut', () => {
        const { anim, emitter } = playing(fileWith({ capacity: { maxAlive: 10 } }))
        expect(errorOf(() => emitter.option('capacity.maxAlive').set(10.5)).message).toBe(
            `Parameter capacity.maxAlive: ${whole(1, 1_000_000, 10.5)}`,
        )
        expect(errorOf(() => (emitter.maxPoolSize = 7.5)).message).toContain(whole(1, 1_000_000, 7.5))
        expect(emitter.maxPoolSize).toBe(10)
        emitter.maxPoolSize = 12
        expect(emitter.maxPoolSize).toBe(12)
        anim.destroy()
    })

    test('the shortcuts spawnCount, repeat and ensureAliveCount refuse decimals and take whole numbers', () => {
        const { anim, emitter } = playing(fileWith({ emission: { count: 3 } }))
        expect(errorOf(() => (emitter.spawnCount = 2.5)).message).toContain(whole(0, 1_000_000, 2.5))
        expect(errorOf(() => (emitter.repeat = 1.5)).message).toContain(whole(0, 1_000_000, 1.5))
        expect(errorOf(() => (emitter.ensureAliveCount = 0.5)).message).toContain(whole(0, 1_000_000, 0.5))
        expect(emitter.spawnCount).toBe(3)
        emitter.spawnCount = 5
        emitter.repeat = 2
        emitter.ensureAliveCount = 1
        expect([emitter.spawnCount, emitter.repeat, emitter.ensureAliveCount]).toEqual([5, 2, 1])
        anim.destroy()
    })

    test.each(['maxUpdateRate', 'warmUpMaxTicks'] as const)(
        'performance.%s: option() throws, and the shortcuts tell it and do not apply it',
        (name) => {
            const { anim, playback, emitter } = playing()
            expect(errorOf(() => playback.option(`performance.${name}`).set(30.5)).message).toBe(
                `Parameter performance.${name}: ${whole(1, 1_000_000, 30.5)}`,
            )
            expect(errorOf(() => emitter.option(`performance.${name}`).set(30.5)).path).toBe(`performance.${name}`)

            const before = playback[name]
            playback[name] = 30.5
            expect(playback[name]).toBe(before)
            expect(warn).toHaveBeenCalledWith(
                `Perseon - ${name} = 30.5 is not a whole number from 1 to 1000000: it was not applied.`,
            )
            emitter[name] = 20.5
            expect(emitter[name]).toBeUndefined()
            playback[name] = 30
            expect(playback[name]).toBe(30)
            emitter[name] = 20
            expect(emitter[name]).toBe(20)
            anim.destroy()
        },
    )

    test('maxUpdateRate = Infinity is still "no limit"', () => {
        const { anim, playback, emitter } = playing()
        playback.maxUpdateRate = Number.POSITIVE_INFINITY
        expect(playback.maxUpdateRate).toBe(1_000_000)
        emitter.maxUpdateRate = Number.POSITIVE_INFINITY
        expect(emitter.maxUpdateRate).toBe(1_000_000)
        expect(warn).not.toHaveBeenCalled()
        anim.destroy()
    })

    test("a sprite's animationFPS and startFrame, set through texture", () => {
        const { anim, emitter } = playing()
        const layer = emitter.layers[0]
        const set = (value: unknown) => (layer.option('texture') as unknown as { set(v: unknown): void }).set(value)
        expect(errorOf(() => set({ textures: ['a', 'b'], animationFPS: 29.97 })).message).toContain(
            whole(1, 1_000_000, 29.97),
        )
        expect(errorOf(() => set({ textures: ['a', 'b'], startFrame: -1.5 })).message).toContain(
            whole(-1, 1_000_000, -1.5),
        )
        expect(() => set({ textures: ['a', 'b'], animationFPS: 24, startFrame: -1 })).not.toThrow()
        anim.destroy()
    })

    test('the continuous fields still take decimals', () => {
        const { anim, playback, emitter } = playing()
        emitter.option('emission.rate').set(2.5)
        emitter.option('emission.duration').set({ min: 0.5, max: 1.5 })
        emitter.option('playback.interval').set(0.25)
        emitter.option('playback.startDelay').set(0.1)
        emitter.option('initialState.simulateTime').set(0.5)
        emitter.spawnRate = 3.5
        playback.option('externalForces.gravity').set(9.8)
        expect(emitter.spawnRate).toBe(3.5)
        expect(warn).not.toHaveBeenCalled()
        anim.destroy()
    })
})

describe('a Linked count is the whole number nearest to its curve', () => {
    /** A Linked value that is `y` whatever its source gives. */
    const constant = (y: number) => ({
        sourceParameterId: 'g',
        transferFunction: {
            points: [
                { x: 0, y },
                { x: 1, y },
            ],
            segmentBends: [0],
        },
    })
    const GLOBAL = {
        globalParameters: [{ id: 'g', label: 'g', type: 'continuous', value: 0.5, domain: { min: 0, max: 1 } }],
    }

    const aliveAfter = (emitter: Record<string, unknown>, ms = 50) => {
        const anim = new PerseonAnimation(fileWith(emitter, GLOBAL), renderer)
        const playback = anim.play({ parent: WORLD })
        for (let t = 0; t < ms; t += 50) playback.update(50)
        const alive = playback.numberOfParticles
        anim.destroy()
        return alive
    }

    test.each([
        [18.3, 18],
        [18.5, 19],
        [18.6, 19],
        [18, 18],
    ])('emission.count %s gives a burst of %s', (y, born) => {
        expect(aliveAfter({ emission: { count: constant(y) } })).toBe(born)
    })

    test.each([
        [18.3, 18],
        [18.5, 19],
        [18.6, 19],
        [18, 18],
    ])('initialState.ensureAliveCount %s tops up to %s', (y, alive) => {
        expect(aliveAfter({ emission: { rate: 0 }, initialState: { ensureAliveCount: constant(y) } })).toBe(alive)
    })

    test.each([
        [2.3, 3],
        [2.5, 4],
        [2.6, 4],
        [2, 3],
    ])('playback.repeat %s runs a burst of one %s times', (y, runs) => {
        expect(aliveAfter({ emission: { count: 1 }, playback: { repeat: constant(y), interval: 0.05 } }, 1000)).toBe(
            runs,
        )
    })

    test('a Linked count set while the playback lives rounds the same way', () => {
        const anim = new PerseonAnimation(fileWith({ emission: { count: 1 } }, GLOBAL), renderer)
        const playback = anim.prepare({ parent: WORLD })
        playback
            .getEmitter('a')!
            .option('emission.count')
            .set(constant(7.4) as never)
        playback.start()
        playback.update(50)
        expect(playback.numberOfParticles).toBe(7)
        anim.destroy()
    })

    test('the rate, Linked, keeps its decimals', () => {
        const anim = new PerseonAnimation(fileWith({ emission: { rate: constant(2.5) } }, GLOBAL), renderer)
        const playback = anim.play({ parent: WORLD })
        playback.update(50)
        expect(playback.getEmitter('a')!.spawnRate).toBe(2.5)
        anim.destroy()
    })
})
