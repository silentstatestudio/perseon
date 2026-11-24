// DX5-modulator-memo-shared.characterization.test.ts — DX5 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Status } from './harness'
import { singleLayer } from './fixtures'
import { countModulatorEvaluations } from './surface'

export const status: Status = 'changed' // the modulator's memo belongs to each instance

// alpha = 0.5 + 0.5 * sin(2π · t), driven by the engine clock.
const pulsing = () =>
    singleLayer({
        alpha: {
            value: {
                base: 0.5,
                modifiers: [
                    {
                        source: {
                            type: 'modulator',
                            modulator: { shape: 'sine', frequency: 1, amplitude: 0.5, offset: 0, phase: 0 },
                        },
                        blend: 'add',
                        strength: 1,
                    },
                ],
            },
        },
    })

const at = (seconds: number) => 0.5 + 0.5 * Math.sin(2 * Math.PI * seconds)

describe('[DX5] the memo of a clock modulator belongs to each playback, not to the animation', () => {
    beforeEach(() => expect.hasAssertions())

    test('[DX5] two playbacks at the same time evaluate the waveform once per tick each', () => {
        const stage = createStage(pulsing())
        stage.play()
        stage.play()

        // formerly: 1 and 3 (the second playback read the first one's memo).
        expect(countModulatorEvaluations(() => stage.pump(20, 1))).toBe(2)
        expect(countModulatorEvaluations(() => stage.pump(20, 3))).toBe(6)
    })

    test('[DX5] advancing one playback does not change what the other reads', () => {
        const stage = createStage(pulsing())
        stage.play()
        stage.pump(20, 5) // the first playback is at 0.1 s
        stage.play()

        // The first is at 0.12 s, the second at 0.02 s, in the same tick.
        const { particles } = stage.pump(20, 1)
        expect(particles.find((particle) => particle.root === 0)?.alpha).toBeCloseTo(at(0.12), 6)
        expect(particles.find((particle) => particle.root === 1)?.alpha).toBeCloseTo(at(0.02), 6)

        const next = stage.pump(20, 1).particles
        expect(next.find((particle) => particle.root === 0)?.alpha).toBeCloseTo(at(0.14), 6)
        expect(next.find((particle) => particle.root === 1)?.alpha).toBeCloseTo(at(0.04), 6)
    })

    test('[DX5] two playbacks advanced alike read the same, whatever the other did meanwhile', () => {
        const stage = createStage(pulsing())
        stage.play()
        stage.pump(20, 5)
        stage.play()
        stage.pump(20, 5) // the second now has the clock the first had at its fifth tick

        const alone = createStage(pulsing())
        alone.play()
        const expected = alone.pump(20, 5).particles[0].alpha

        const second = stage.snapshot().particles.find((particle) => particle.root === 1)
        expect(second?.alpha).toBeCloseTo(expected, 6)
    })

    test('[DX5] both playbacks still read the right value', () => {
        const stage = createStage(pulsing())
        stage.play()
        stage.play()

        const { particles } = stage.pump(20, 1)

        const expected = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.02)
        expect(particles).toHaveLength(2)
        expect(particles[0].alpha).toBeCloseTo(expected, 6)
        expect(particles[1].alpha).toBeCloseTo(expected, 6)
    })
})
