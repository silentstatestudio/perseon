import { describe, expect, test } from 'vitest'
import type { ColorGradientSegment } from '../types/compiled'
import { ParameterSampler } from './ParameterSampler'

/** The gradient as it was written with `Math.round`, the reference its faster rounding must match. */
const withMathRound = (seg: ColorGradientSegment, x: number) => {
    const t = seg.range === 0 ? 0 : Math.min(Math.max((x - seg.startPos) / seg.range, 0), 1)
    const r = Math.round(seg.startR + seg.deltaR * t)
    const g = Math.round(seg.startG + seg.deltaG * t)
    const b = Math.round(seg.startB + seg.deltaB * t)
    return (r << 16) | (g << 8) | b
}

/** `value` moved by `ulps` units in the last place. */
const nudged = (value: number, ulps: number) => {
    const view = new DataView(new ArrayBuffer(8))
    view.setFloat64(0, value)
    view.setBigInt64(0, view.getBigInt64(0) + BigInt(ulps))
    return view.getFloat64(0)
}

const segmentBetween = (start: number, end: number): ColorGradientSegment => ({
    startPos: 0,
    endPos: 1,
    range: 1,
    startR: start,
    startG: end,
    startB: start,
    deltaR: end - start,
    deltaG: start - end,
    deltaB: 0,
})

describe('sampleColorFromGradient', () => {
    test('rounds every channel as Math.round does, also a hair either side of a half', () => {
        let compared = 0
        const mismatches: string[] = []
        for (let start = 0; start < 256; start++) {
            for (let end = 0; end < 256; end++) {
                const seg = segmentBetween(start, end)
                const delta = end - start
                const positions = [0, 1, 0.25, 0.5, 0.75, 1 / 3, 0.1 + 0.2]
                if (delta !== 0) {
                    // Where the red channel crosses the half nearest to the middle of the segment.
                    const half = (Math.floor(start + delta / 2) + 0.5 - start) / delta
                    for (let ulps = -3; ulps <= 3; ulps++) positions.push(nudged(half, ulps))
                }
                for (const x of positions) {
                    if (x < 0 || x > 1) continue
                    if (ParameterSampler.sampleColorFromGradient([seg], x) !== withMathRound(seg, x)) {
                        mismatches.push(`${start} → ${end} at ${x}`)
                    }
                    compared++
                }
            }
        }
        expect(mismatches).toEqual([])
        expect(compared).toBeGreaterThan(65536 * 7)
    })

    test('a value just under a half rounds down, as with Math.round', () => {
        const seg = segmentBetween(0, 1)
        const justUnderHalf = nudged(0.5, -1)

        expect(ParameterSampler.sampleColorFromGradient([seg], justUnderHalf)).toBe(withMathRound(seg, justUnderHalf))
        expect(ParameterSampler.sampleColorFromGradient([seg], justUnderHalf) >> 16).toBe(0)
        expect(ParameterSampler.sampleColorFromGradient([seg], 0.5) >> 16).toBe(1)
    })
})
