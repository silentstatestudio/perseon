import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { WORLD } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { FakeRenderer, FakeTicker } from '../testing'
import type { ParticleAnimationOptions } from '../types'
import { createDiagnostics, type DiagnosticsPolicy } from '../utils/diagnostics'
import { PerseonAnimation } from './PerseonAnimation'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * `update(deltaMS)` ignores a delta that is not a finite, non-negative number: nothing advances, the
 * misuse is reported once, and the next good delta finds the instance exactly as a twin that never
 * got the bad one. 0 is no misuse and is ignored in silence.
 */

const falling = (): ParticleAnimationOptions =>
    animation({
        performance: { maxUpdateRate: 1000 },
        emitters: [
            emitter({
                emission: { rate: 40 },
                particles: layer({ lifetime: 100, kinetics: { velocity: { angle: 0, magnitude: 100 } } }),
            }),
        ],
    })

interface Rig {
    renderer: FakeRenderer
    ticker: FakeTicker
    animation: PerseonAnimation
    pb: PerseonPlayback
    /** Update the instance directly, as a ticker would. */
    update: (deltaMS: unknown) => void
}

const rig = (policy: DiagnosticsPolicy = 'warn'): Rig => {
    const renderer = new FakeRenderer()
    const ticker = new FakeTicker()
    const built = new PerseonAnimation(falling(), renderer, ticker, undefined, createDiagnostics(policy))
    const pb = built.play({ parent: WORLD })
    return { renderer, ticker, animation: built, pb, update: (deltaMS) => ticker.pump(deltaMS as number) }
}

/** Everything the renderer shows: how many particles, where, and the playback's own clock. */
const stateOf = ({ renderer, pb }: Rig) => ({
    particles: renderer.nodes.flatMap((root) =>
        root.children.flatMap((node) =>
            node.groups.flatMap((group) => group.particles.map((p) => [p.x, p.y, p.alpha, p.scaleX])),
        ),
    ),
    elapsed: pb.elapsedTotal,
})

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    warn.mockRestore()
})

describe('a delta that is not a finite, non-negative number', () => {
    test.each([
        ['NaN', NaN],
        ['Infinity', Infinity],
        ['-Infinity', -Infinity],
        ['a negative delta', -16],
        ['undefined', undefined],
        ['an object (a Ticker handed over instead of its deltaMS)', { deltaMS: 16 }],
    ])('%s is ignored: the next update(16) leaves what a twin that only got it leaves', (_name, bad) => {
        const hurt = rig()
        const twin = rig()
        hurt.update(16)
        twin.update(16)

        hurt.update(bad)
        hurt.update(bad)
        hurt.update(16)
        twin.update(16)

        const state = stateOf(hurt)
        expect(state.particles.length).toBeGreaterThan(0)
        expect(state.particles.flat().every(Number.isFinite)).toBe(true)
        expect(state).toEqual(stateOf(twin))
    })

    test('a delta of 0 is ignored in silence', () => {
        const hurt = rig()
        const twin = rig()

        hurt.update(0)
        hurt.update(16)
        twin.update(16)

        expect(stateOf(hurt)).toEqual(stateOf(twin))
        expect(warn).not.toHaveBeenCalled()
    })

    test("is told once however many bad deltas come, under 'warn'", () => {
        const hurt = rig()

        hurt.update(NaN)
        hurt.update(-16)
        hurt.update(Infinity)

        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toContain('update(NaN)')
    })

    test("is not told under 'silent', and still changes nothing", () => {
        const hurt = rig('silent')
        const twin = rig('silent')

        hurt.update(NaN)
        hurt.update(16)
        twin.update(16)

        expect(warn).not.toHaveBeenCalled()
        expect(stateOf(hurt)).toEqual(stateOf(twin))
    })

    test("under 'throw' it throws once, and the instance stays healthy", () => {
        const hurt = rig('throw')
        const twin = rig('throw')
        hurt.update(16)
        twin.update(16)

        expect(() => hurt.update(NaN)).toThrow(/update\(NaN\)/)
        // The second bad delta is ignored with no new report: it is the same misuse.
        expect(() => hurt.update(-16)).not.toThrow()
        hurt.update(16)
        twin.update(16)

        expect(stateOf(hurt)).toEqual(stateOf(twin))
        expect(stateOf(hurt).particles.flat().every(Number.isFinite)).toBe(true)
    })
})

describe('an instance that goes back to the pool is a new one for the report', () => {
    test("under 'throw', a reused instance throws again once for a bad delta", () => {
        const first = rig('throw')
        first.update(16)
        expect(() => first.update(NaN)).toThrow(/update\(NaN\)/)
        expect(() => first.update(NaN)).not.toThrow()

        first.pb.release()
        const reused = first.animation.prepare({ parent: WORLD })
        reused.start()

        expect(() => first.update(-16)).toThrow(/update\(-16\)/)
        expect(() => first.update(-16)).not.toThrow()
    })

    test("under 'warn', a reused instance does not tell again: the animation already did", () => {
        const first = rig()
        first.update(NaN)
        first.pb.release()
        first.animation.prepare({ parent: WORLD }).start()

        first.update(NaN)

        expect(warn).toHaveBeenCalledTimes(1)
    })
})
