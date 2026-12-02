import { describe, expect, test, vi } from 'vitest'
import { createDiagnostics } from '../utils/diagnostics'
import { SeededRNG } from '../utils/SeededRNG'
import { ParameterSampler } from './ParameterSampler'
import {
    customNumberSettler,
    customValueBoundsOf,
    sanitizeCustomValue,
    settleCustomNumber,
    wholeNumberStrategy,
    wholeRangeSampler,
    withWholeNumberParameters,
    type CustomValueResult,
} from './customValues'
import type { ParticleAnimationOptions } from '../types'

/**
 * The one sanitizer of a custom parameter's value, by what the parameter holds: a `'continuous'` number is
 * clipped; a `'discrete'` one is rounded to the nearest whole number (a half up) and then clipped; a `'label'`
 * one is set by name, and a number or a name it does not declare is refused, leaving the value as it was.
 */

const continuous = customValueBoundsOf({ type: 'continuous', domain: { min: 0, max: 6 } })
const discrete = customValueBoundsOf({ type: 'discrete', domain: { min: 0, max: 6 } })
const label = customValueBoundsOf({ type: 'label', domain: ['a', 'b', 'c'] })

const sanitized = (bounds: typeof continuous, value: unknown): CustomValueResult =>
    ({ ...sanitizeCustomValue(bounds, value, { value: -1, outcome: 'taken' }) }) as CustomValueResult

describe('customValueBoundsOf', () => {
    test("a label's bounds are the indexes of its labels, 0 with none", () => {
        expect(label).toEqual({ type: 'label', min: 0, max: 2, labels: ['a', 'b', 'c'] })
        expect(customValueBoundsOf({ type: 'label', domain: [] })).toMatchObject({ min: 0, max: 0 })
    })

    test('a discrete one is bounded by the whole numbers of its domain', () => {
        expect(customValueBoundsOf({ type: 'discrete', domain: { min: -0.5, max: 4.5 } })).toEqual({
            type: 'discrete',
            min: 0,
            max: 4,
            labels: null,
        })
    })

    test('a discrete domain with no whole number in it holds the one nearest to its min', () => {
        expect(customValueBoundsOf({ type: 'discrete', domain: { min: 0.2, max: 0.8 } })).toMatchObject({
            min: 0,
            max: 0,
        })
    })

    test('a continuous one keeps its domain as declared', () => {
        expect(customValueBoundsOf({ type: 'continuous', domain: { min: 0.5, max: 4.5 } })).toMatchObject({
            min: 0.5,
            max: 4.5,
        })
    })
})

describe('sanitizeCustomValue', () => {
    test('a continuous number keeps its decimals and is clipped to its domain', () => {
        expect(sanitized(continuous, 1.5)).toEqual({ value: 1.5, outcome: 'taken' })
        expect(sanitized(continuous, 7)).toEqual({ value: 6, outcome: 'clipped' })
        expect(sanitized(continuous, -1)).toEqual({ value: 0, outcome: 'clipped' })
    })

    test.each([
        [1.5, 2, 'rounded'],
        [2.5, 3, 'rounded'],
        [2.4, 2, 'rounded'],
        [-0.5, 0, 'rounded'],
        [-0.4, 0, 'rounded'],
        [3, 3, 'taken'],
        [6.4, 6, 'rounded'],
        [6.5, 6, 'clipped'],
        [-1.5, 0, 'clipped'],
    ])('a discrete %s holds %s (%s)', (given, held, outcome) => {
        const result = sanitized(discrete, given)
        expect(Object.is(result.value, held)).toBe(true)
        expect(result.outcome).toBe(outcome)
    })

    test('a label is held as its index', () => {
        expect(sanitized(label, 'c')).toEqual({ value: 2, outcome: 'taken' })
    })

    test('a number for a label one, or a label for a number one, is refused and leaves the value', () => {
        expect(sanitized(label, 1)).toEqual({ value: -1, outcome: 'wrongType' })
        expect(sanitized(discrete, 'a')).toEqual({ value: -1, outcome: 'wrongType' })
        expect(sanitized(continuous, 'a')).toEqual({ value: -1, outcome: 'wrongType' })
    })

    test('a label it does not declare is refused and leaves the value', () => {
        expect(sanitized(label, 'z')).toEqual({ value: -1, outcome: 'unknownLabel' })
    })

    test('a number that is not finite, or a value that is neither a number nor a string, is not finite', () => {
        for (const bounds of [continuous, discrete, label]) {
            for (const value of [Number.NaN, Number.POSITIVE_INFINITY, null, undefined, {}]) {
                expect(sanitized(bounds, value).outcome).toBe('notFinite')
            }
        }
    })

    test('writes into the object it is given and returns it', () => {
        const into: CustomValueResult = { value: 0, outcome: 'taken' }
        expect(sanitizeCustomValue(discrete, 4.6, into)).toBe(into)
        expect(into).toEqual({ value: 5, outcome: 'rounded' })
    })
})

describe('settleCustomNumber and customNumberSettler', () => {
    test('settle a discrete or label number to a whole one inside its bounds', () => {
        expect(settleCustomNumber(discrete, 2.5)).toBe(3)
        expect(settleCustomNumber(label, 9)).toBe(2)
        expect(Object.is(settleCustomNumber(label, -0.2), 0)).toBe(true)
        expect(customNumberSettler(discrete)?.(5.7)).toBe(6)
        expect(customNumberSettler(label)?.(1.49)).toBe(1)
    })

    test('a continuous one is only clipped, and compiles no settler', () => {
        expect(settleCustomNumber(continuous, 2.5)).toBe(2.5)
        expect(customNumberSettler(continuous)).toBeNull()
    })
})

describe('wholeNumberStrategy', () => {
    test('rounds a Fixed value, List values and Range ends; keeps the rest of their fields', () => {
        expect(wholeNumberStrategy(discrete, 1.5)).toBe(2)
        expect(
            wholeNumberStrategy(discrete, {
                selectionMode: 'shuffle',
                values: [{ value: 1.4, weight: 2 }, { value: 3 }],
            }),
        ).toEqual({ selectionMode: 'shuffle', values: [{ value: 1, weight: 2 }, { value: 3 }] })
        const distribution = { points: [], segmentBends: [] }
        expect(wholeNumberStrategy(discrete, { min: 0.5, max: 2.4, distribution })).toEqual({
            min: 1,
            max: 2,
            distribution,
        })
    })

    test('gives back the very value when nothing changes, and a Linked as it is', () => {
        const list = { selectionMode: 'random', values: [{ value: 1 }] }
        const range = { min: 1, max: 2 }
        const linked = { sourceParameterId: 'g', transferFunction: { points: [], segmentBends: [] } }
        expect(wholeNumberStrategy(discrete, list)).toBe(list)
        expect(wholeNumberStrategy(discrete, range)).toBe(range)
        expect(wholeNumberStrategy(discrete, linked)).toBe(linked)
    })

    test('leaves a continuous value as it is', () => {
        const range = { min: 0.5, max: 2.5 }
        expect(wholeNumberStrategy(continuous, range)).toBe(range)
        expect(wholeNumberStrategy(continuous, 1.5)).toBe(1.5)
    })
})

describe('withWholeNumberParameters', () => {
    const options = (value: unknown, type = 'discrete'): ParticleAnimationOptions =>
        Object.freeze({
            emitters: [],
            globalParameters: [{ id: 'g', type: 'continuous', label: 'g', domain: { min: 0, max: 1 }, value: 0.5 }],
            localParameters: [{ id: 'k', type, label: 'k', domain: { min: 0, max: 6 }, value }],
        }) as unknown as ParticleAnimationOptions

    test('gives back the very config when every value is whole, and tells nothing', () => {
        const diagnostics = { policy: 'warn' as const, warnOnce: vi.fn() }
        const config = options(2)
        expect(withWholeNumberParameters(config, diagnostics)).toBe(config)
        expect(withWholeNumberParameters(options(2.5, 'continuous'), diagnostics).localParameters?.[0].value).toBe(2.5)
        expect(diagnostics.warnOnce).not.toHaveBeenCalled()
    })

    test('rounds a value with decimals, tells it once with its path, and shares what it does not change', () => {
        const diagnostics = { policy: 'warn' as const, warnOnce: vi.fn() }
        const config = options(2.5)
        const settled = withWholeNumberParameters(config, diagnostics)
        expect(settled.localParameters?.[0].value).toBe(3)
        expect(settled.globalParameters).toBe(config.globalParameters)
        expect(settled.emitters).toBe(config.emitters)
        expect(diagnostics.warnOnce).toHaveBeenCalledTimes(1)
        expect(diagnostics.warnOnce.mock.calls[0][2]).toBe("ParticleAnimationOptions.localParameters['k'].value")
    })

    test("under 'throw' the rounding is a PerseonConfigError", () => {
        expect(() => withWholeNumberParameters(options(2.5), createDiagnostics('throw'))).toThrow(
            /localParameters\['k'\]/,
        )
    })
})

describe('wholeRangeSampler', () => {
    const DRAWS = 30_000

    test('draws each whole number of 0..2 about as often, and only those', () => {
        const draw = wholeRangeSampler({ min: 0, max: 2 })
        const rng = new SeededRNG(11)
        const counts = new Map<number, number>()
        for (let i = 0; i < DRAWS; i++) {
            const value = draw(rng)
            counts.set(value, (counts.get(value) ?? 0) + 1)
        }
        expect([...counts.keys()].sort()).toEqual([0, 1, 2])
        for (const count of counts.values()) expect(Math.abs(count / DRAWS - 1 / 3)).toBeLessThan(0.02)
    })

    test('asks the RNG for exactly what the continuous draw of the same Range asks', () => {
        const distribution = {
            points: [
                { x: 0, y: 0.2 },
                { x: 1, y: 1 },
            ],
            segmentBends: [0],
        }
        for (const range of [
            { min: 0, max: 2 },
            { min: -3, max: 4, distribution },
            { min: 5, max: 5 },
        ]) {
            const whole = new SeededRNG(3)
            const continuous = new SeededRNG(3)
            const drawWhole = wholeRangeSampler(range)
            const drawContinuous = ParameterSampler.randomValueFromRange(range)
            for (let i = 0; i < 100; i++) {
                drawWhole(whole)
                drawContinuous(continuous)
            }
            expect(whole.next()).toBe(continuous.next())
        }
    })

    test('stays within its ends, a single value when they are the same', () => {
        const rng = new SeededRNG(5)
        const draw = wholeRangeSampler({ min: -2, max: 1 })
        for (let i = 0; i < 1000; i++) {
            const value = draw(rng)
            expect(Number.isInteger(value) && value >= -2 && value <= 1).toBe(true)
        }
        expect(wholeRangeSampler({ min: 4, max: 4 })(rng)).toBe(4)
    })

    test('a draw of u close to 1 never goes past the upper end', () => {
        const almostOne = { next: () => 1 - Number.EPSILON / 4 } as unknown as SeededRNG
        expect(wholeRangeSampler({ min: 0, max: 2 })(almostOne)).toBe(2)
    })
})

describe('withWholeNumberParameters and a discrete domain with no whole number', () => {
    test('tells it once with the path of the domain, and does not refuse it', () => {
        const diagnostics = { policy: 'warn' as const, warnOnce: vi.fn() }
        const config = Object.freeze({
            emitters: [],
            localParameters: [{ id: 'k', type: 'discrete', label: 'k', domain: { min: 0.2, max: 0.8 }, value: 0.5 }],
        }) as unknown as ParticleAnimationOptions
        const settled = withWholeNumberParameters(config, diagnostics)
        expect(settled.localParameters?.[0].value).toBe(0)
        const paths = diagnostics.warnOnce.mock.calls.map((call) => call[2])
        expect(paths).toContain("ParticleAnimationOptions.localParameters['k'].domain")
    })
})
