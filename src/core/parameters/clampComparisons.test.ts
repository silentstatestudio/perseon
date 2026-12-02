import { describe, expect, test } from 'vitest'
import type { ColorGradientSegment, NumericDomain } from '../types'
import { clamp } from '../utils'
import { buildGradientSegments } from './compiler/color'
import { ParameterSampler } from './ParameterSampler'
import { particleParameterSanitizer, sanitizeRuntimeValue } from './parameterValidation'
import { PARTICLE_OPTION_DOMAINS, PARTICLE_PARAMETER_DOMAINS } from './parametersDefinitions'

/**
 * The clamps of the hot paths are written as comparisons instead of `clamp` (`Math.max` and `Math.min`), which
 * is faster. They must give the very same number, bit for bit: `Object.is` tells -0 from 0 and NaN from itself.
 */

/** Numbers at and around the bounds of `domain`, and the ones `Math.max` and `Math.min` treat apart. */
const edges = (domain: NumericDomain): number[] => {
    const { min, max } = domain
    return [
        Number.NaN,
        0,
        -0,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
        min,
        max,
        min - 1,
        max + 1,
        min + (max - min) / 3,
        Number.MIN_VALUE,
        -Number.MIN_VALUE,
        Number.MAX_VALUE,
        -Number.MAX_VALUE,
        0.5,
        -0.5,
        1,
        -1,
    ]
}

describe('particleParameterSanitizer gives what clamping to the domain gives', () => {
    const domains = { ...PARTICLE_PARAMETER_DOMAINS, ...PARTICLE_OPTION_DOMAINS } as Record<string, NumericDomain>

    test.each(Object.keys(domains))('%s', (name) => {
        const sanitize = particleParameterSanitizer(name)
        // The domain the sanitizer uses: an option's before a parameter's.
        const domain = (PARTICLE_OPTION_DOMAINS as Record<string, NumericDomain>)[name] ?? domains[name]
        for (const value of edges(domain)) {
            expect(Object.is(sanitize(value), sanitizeRuntimeValue(value, domain)), `${value}`).toBe(true)
        }
    })
})

describe('a color gradient reads the same color for every position', () => {
    /** `sampleColorFromGradient` as it was, through `clamp`. */
    const reference = (segments: ColorGradientSegment[], x: number): number => {
        let seg = segments[segments.length - 1]
        for (let i = 0; i < segments.length; i++) {
            if (x <= segments[i].endPos) {
                seg = segments[i]
                break
            }
        }
        const t = seg.range === 0 ? 0 : clamp((x - seg.startPos) / seg.range, 0, 1)
        const channel = (value: number) => (value + 0.49999999999999994) | 0
        return (
            (channel(seg.startR + seg.deltaR * t) << 16) |
            (channel(seg.startG + seg.deltaG * t) << 8) |
            channel(seg.startB + seg.deltaB * t)
        )
    }

    test.each([
        [
            [
                [0, 0xff0000],
                [0.5, 0x00ff00],
                [1, 0x0000ff],
            ],
        ],
        [
            [
                [0.2, 0x123456],
                [0.2, 0xabcdef],
                [0.7, 0x000000],
            ],
        ],
        [
            [
                [0, 0xffffff],
                [0, 0x000000],
            ],
        ],
    ] as [[number, number][]][])('stops %j', (stops) => {
        const segments = buildGradientSegments(stops)
        const positions = [Number.NaN, 0, -0, -1, 2, 0.2, 0.7, 1, Number.MIN_VALUE, -Number.MIN_VALUE]
        for (let i = 0; i <= 200; i++) positions.push(i / 200 - 0.25)
        for (const x of positions) {
            expect(ParameterSampler.sampleColorFromGradient(segments, x), `${x}`).toBe(reference(segments, x))
        }
    })
})
