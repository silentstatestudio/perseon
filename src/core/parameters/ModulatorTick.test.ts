import { beforeEach, describe, expect, test } from 'vitest'
import { createStage } from '../../characterization/harness'
import { animation, emitter, layer, singleLayer } from '../../characterization/fixtures'
import { countModulatorEvaluations } from '../../characterization/surface'
import type { ModulatorOptions } from '../types'

// Clock modulators are evaluated once per tick by the playback (the modulator phase of the tick);
// a modulator driven by a per-particle source is a pure function of that source.

const clockSine: ModulatorOptions = { shape: 'sine', frequency: 1, amplitude: 0.5, offset: 0, phase: 0 }

const alphaWith = (modulator: ModulatorOptions) => ({
    alpha: {
        value: {
            base: 0.5,
            modifiers: [{ source: { type: 'modulator' as const, modulator }, blend: 'add' as const, strength: 1 }],
        },
    },
})

describe('a clock modulator in the playback', () => {
    beforeEach(() => expect.hasAssertions())

    test('every read of one tick sees the same value, across emitters and particles', () => {
        const stage = createStage(
            animation({
                emitters: [
                    emitter({ emission: { count: 3 }, particles: layer(alphaWith(clockSine)) }),
                    emitter({ emission: { count: 2 }, particles: layer(alphaWith(clockSine)) }),
                ],
            }),
        )
        stage.play()

        const expected = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.04)
        const { particles } = stage.pump(20, 2)
        expect(particles).toHaveLength(5)
        for (const particle of particles) expect(particle.alpha).toBeCloseTo(expected, 6)
    })

    test('the waveform is evaluated once per tick, however many particles read the modulator', () => {
        const run = (count: number) => {
            const stage = createStage(singleLayer(alphaWith(clockSine), { emission: { count } }))
            stage.play()
            stage.pump(20, 1) // births
            return countModulatorEvaluations(() => stage.pump(20, 4))
        }

        expect(run(1)).toBe(4)
        expect(run(8)).toBe(4)
    })

    test('two emitters, each with its own modulator, evaluate once per tick each', () => {
        const stage = createStage(
            animation({
                emitters: [
                    emitter({ emission: { count: 3 }, particles: layer(alphaWith(clockSine)) }),
                    emitter({ emission: { count: 3 }, particles: layer(alphaWith(clockSine)) }),
                ],
            }),
        )
        stage.play()
        stage.pump(20, 1)

        expect(countModulatorEvaluations(() => stage.pump(20, 3))).toBe(6)
    })
})

describe('a modulator driven by a per-particle source', () => {
    beforeEach(() => expect.hasAssertions())

    const byLife: ModulatorOptions = {
        shape: 'sawtooth',
        timeSource: 'lifeProgress',
        frequency: 1,
        amplitude: 1,
        offset: 0,
        phase: 0,
    }
    // One birth per 20 ms tick, one second of life: lifeProgress differs by 0.02 between neighbours.
    const stream = () =>
        createStage(
            singleLayer(
                {
                    lifetime: 1,
                    rotation: {
                        value: {
                            base: 0,
                            modifiers: [
                                { source: { type: 'modulator', modulator: byLife }, blend: 'add', strength: 1 },
                            ],
                        },
                    },
                },
                { emission: { rate: 50, count: 0 } },
            ),
        )

    test('two particles with different sources in the same tick read different values', () => {
        const stage = stream()
        stage.play()
        const { particles } = stage.pump(20, 4)

        const rotations = particles.map((particle) => particle.rotation)
        expect(rotations.length).toBeGreaterThanOrEqual(3)
        expect(new Set(rotations).size).toBeGreaterThanOrEqual(3)
    })

    test('each particle keeps its own value tick after tick, and no read overwrites another', () => {
        const stage = stream()
        stage.play()

        const before = [...stage.pump(20, 4).particles].sort((a, b) => a.id - b.id)
        const after = [...stage.pump(20, 1).particles].sort((a, b) => a.id - b.id)
        // The youngest is 0.02 s of a 1 s life behind the oldest: sawtooth(lifeProgress) = 2 * lifeProgress - 1.
        expect(after[0].rotation - after[after.length - 1].rotation).toBeGreaterThan(0.04)
        // Everyone moved on by one tick of life.
        for (const particle of before) {
            const now = after.find((candidate) => candidate.id === particle.id)
            expect(now?.rotation).toBeCloseTo(particle.rotation + 0.04, 6)
        }
    })
})
