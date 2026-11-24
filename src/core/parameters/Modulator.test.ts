import { describe, expect, test, vi } from 'vitest'
import { Modulator, MODULATOR_TIME_ELAPSED_SOURCE } from './Modulator'
import type { Emitter } from '../simulation/Emitter'
import { ParticleItem } from '../simulation/ParticleItem'
import { createTestAnimation } from '../testing'
import type { TestAnimationOptions } from '../testing'
import type { ModulatorOptions, ParticleLayerOptions } from '../types'

const textureSource = '__test_texture__'

type CreateEmitterOptions = Omit<TestAnimationOptions, 'particles'> & {
    particle?: Partial<ParticleLayerOptions>
}

const createEmitter = (options: CreateEmitterOptions = {}) => {
    const { particle, ...rest } = options
    return createTestAnimation({
        ...rest,
        particles: {
            texture: textureSource,
            lifetime: 1000,
            ...particle,
        } as ParticleLayerOptions,
    })
}

/**
 * A modulator whose output is a fixed constant regardless of time: frequency 0
 * freezes the waveform, so `offset + amplitude * shape(phase)` is constant.
 * `shape: 'sine'` with `phase: 0.25` gives `sin(π/2) = 1`, so the output is
 * exactly `offset + amplitude`.
 */
const constantModulator = (value: number): ModulatorOptions => ({
    shape: 'sine',
    frequency: 0,
    amplitude: value,
    offset: 0,
    phase: 0.25,
})

/** A one-cycle-per-second sine driven by the engine clock. */
const engineClockSine = (): ModulatorOptions => ({
    shape: 'sine',
    frequency: 1,
    amplitude: 1,
    offset: 0,
    phase: 0,
})

describe('Modulator: waveform shapes', () => {
    const build = (overrides: Partial<ModulatorOptions>) =>
        new Modulator({ shape: 'sine', frequency: 1, amplitude: 1, offset: 0, phase: 0, ...overrides })

    test('sine spans [-1, 1] across one cycle', () => {
        const m = build({ shape: 'sine' })
        expect(m.evaluate(0)).toBeCloseTo(0, 6)
        expect(m.evaluate(0.25)).toBeCloseTo(1, 6)
        expect(m.evaluate(0.5)).toBeCloseTo(0, 6)
        expect(m.evaluate(0.75)).toBeCloseTo(-1, 6)
    })

    test('square is +1 in the first half-cycle, -1 in the second', () => {
        const m = build({ shape: 'square' })
        expect(m.evaluate(0.25)).toBe(1)
        expect(m.evaluate(0.75)).toBe(-1)
    })

    test('sawtooth ramps -1 → 1 within a cycle', () => {
        const m = build({ shape: 'sawtooth' })
        expect(m.evaluate(0)).toBeCloseTo(-1, 6)
        expect(m.evaluate(0.5)).toBeCloseTo(0, 6)
        expect(m.evaluate(0.999)).toBeCloseTo(0.998, 3)
    })

    test('triangle peaks at the cycle midpoint', () => {
        const m = build({ shape: 'triangle' })
        expect(m.evaluate(0)).toBeCloseTo(-1, 6)
        expect(m.evaluate(0.25)).toBeCloseTo(0, 6)
        expect(m.evaluate(0.5)).toBeCloseTo(1, 6)
    })

    test('custom remaps a [0,1] curve to [-1,1]', () => {
        const m = build({
            shape: 'custom',
            curve: {
                points: [
                    { x: 0, y: 0 },
                    { x: 1, y: 1 },
                ],
                segmentBends: [0],
            },
        })
        expect(m.evaluate(0)).toBeCloseTo(-1, 6)
        expect(m.evaluate(0.5)).toBeCloseTo(0, 6)
    })

    test('offset and amplitude scale and shift the waveform', () => {
        const m = build({ shape: 'sine', amplitude: 2, offset: 10 })
        expect(m.evaluate(0.25)).toBeCloseTo(12, 6)
        expect(m.evaluate(0.75)).toBeCloseTo(8, 6)
    })

    test('phase shifts the starting point of the cycle', () => {
        const m = build({ shape: 'sine', phase: 0.25 })
        expect(m.evaluate(0)).toBeCloseTo(1, 6)
    })

    test('loops indefinitely across cycle boundaries', () => {
        const m = build({ shape: 'sawtooth' })
        expect(m.evaluate(2)).toBeCloseTo(m.evaluate(0), 6)
        expect(m.evaluate(2.25)).toBeCloseTo(m.evaluate(0.25), 6)
    })
})

describe('Modulator: time source and per-tick sampling', () => {
    test('timeSource defaults to the engine clock', () => {
        const m = new Modulator(engineClockSine())
        expect(m.timeSource).toBe(MODULATOR_TIME_ELAPSED_SOURCE)
    })

    test('an explicit timeSource is exposed as-is', () => {
        const m = new Modulator({ ...engineClockSine(), timeSource: 'lifeProgress' })
        expect(m.timeSource).toBe('lifeProgress')
    })

    // The memo `sampleAtTime` kept in the shared compilation became one value
    // per layer of each playback, written once per tick (DX5).
    const clockSineOn = (count: number) =>
        createEmitter({
            emission: { count },
            performance: { maxUpdateRate: 1000 },
            particle: {
                rotation: {
                    value: {
                        base: 0,
                        modifiers: [
                            { source: { type: 'modulator', modulator: engineClockSine() }, blend: 'add', strength: 1 },
                        ],
                    },
                } as never,
            },
        })

    test('a clock modulator is evaluated once per tick, however many particles read it', () => {
        const emitter = clockSineOn(4)
        emitter.playback.start(true)
        emitter.playback.update(100)
        expect(emitter.particles).toHaveLength(4)

        const evaluate = vi.spyOn(emitter.layers[0].compiledParameters.clockModulators[0], 'evaluate')
        emitter.playback.update(100)
        expect(evaluate).toHaveBeenCalledTimes(1)
        emitter.playback.update(100)
        expect(evaluate).toHaveBeenCalledTimes(2)
        evaluate.mockRestore()
        emitter.playback.destroy()
    })

    test('what the layer samples for a time matches evaluate for that time', () => {
        const emitter = clockSineOn(1)
        const layer = emitter.layers[0]
        layer.sampleClockModulators(0.25)
        expect(layer.clockModulatorValues[0]).toBeCloseTo(new Modulator(engineClockSine()).evaluate(0.25), 6)
        emitter.playback.destroy()
    })
})

/**
 * Spawns exactly one particle and returns it. Emits a single particle on the
 * first tick, then stops emission so later ticks only update the live particle.
 */
const spawnOne = (emitter: Emitter, firstTickMS: number): ParticleItem => {
    emitter.playback.start(true)
    emitter.playback.update(firstTickMS)
    emitter.spawn = false
    return emitter.particles[0] as ParticleItem
}

describe('Modifier stack: blend math', () => {
    const rotationWith = (modifier: object, base = 1) =>
        createEmitter({
            emission: { count: 1 },
            particle: { rotation: { value: { base, modifiers: [modifier] } } as never },
        })

    test('add with strength 0 leaves the base unchanged', () => {
        const emitter = rotationWith(
            { source: { type: 'modulator', modulator: constantModulator(3) }, blend: 'add', strength: 0 },
            1,
        )
        const p = spawnOne(emitter, 1000)
        expect(p.rotation).toBeCloseTo(1, 6)
        emitter.playback.destroy()
    })

    test('multiply with strength 0 leaves the base unchanged', () => {
        const emitter = rotationWith(
            { source: { type: 'modulator', modulator: constantModulator(3) }, blend: 'multiply', strength: 0 },
            2,
        )
        const p = spawnOne(emitter, 1000)
        expect(p.rotation).toBeCloseTo(2, 6)
        emitter.playback.destroy()
    })

    test('add applies base + k * s', () => {
        const emitter = rotationWith(
            { source: { type: 'modulator', modulator: constantModulator(3) }, blend: 'add', strength: 1 },
            1,
        )
        const p = spawnOne(emitter, 1000)
        expect(p.rotation).toBeCloseTo(1 + 1 * 3, 6)
        emitter.playback.destroy()
    })

    test('multiply applies base * (1 + k * (s - 1))', () => {
        const emitter = rotationWith(
            { source: { type: 'modulator', modulator: constantModulator(3) }, blend: 'multiply', strength: 1 },
            2,
        )
        const p = spawnOne(emitter, 1000)
        expect(p.rotation).toBeCloseTo(2 * (1 + 1 * (3 - 1)), 6)
        emitter.playback.destroy()
    })

    test('negative strength inverts the contribution', () => {
        const emitter = rotationWith(
            { source: { type: 'modulator', modulator: constantModulator(3) }, blend: 'add', strength: -1 },
            1,
        )
        const p = spawnOne(emitter, 1000)
        expect(p.rotation).toBeCloseTo(1 - 3, 6)
        emitter.playback.destroy()
    })

    test('stack applies in order', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: {
                rotation: {
                    value: {
                        base: 2,
                        modifiers: [
                            {
                                source: { type: 'modulator', modulator: constantModulator(1) },
                                blend: 'add',
                                strength: 1,
                            },
                            {
                                source: { type: 'modulator', modulator: constantModulator(2) },
                                blend: 'multiply',
                                strength: 1,
                            },
                        ],
                    },
                } as never,
            },
        })
        const p = spawnOne(emitter, 1000)
        // (2 + 1*1) = 3, then 3 * (1 + 1*(2-1)) = 6
        expect(p.rotation).toBeCloseTo(6, 6)
        emitter.playback.destroy()
    })
})

describe('Modifier stack: source kinds and timing', () => {
    test('paramRef reads another live particle value', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            performance: { maxUpdateRate: 1000 },
            particle: {
                lifetime: 10,
                rotation: {
                    value: {
                        base: 0,
                        modifiers: [
                            {
                                source: { type: 'paramRef', sourceParameterId: 'lifeProgress' },
                                blend: 'add',
                                strength: 1,
                            },
                        ],
                    },
                } as never,
            },
        })
        const p = spawnOne(emitter, 1000)
        // lifeProgress after 1s of a 10s lifetime ≈ 0.1, rotation = base(0) + lifeProgress
        expect(p.rotation).toBeCloseTo(p.lifeProgress, 6)
        expect(p.lifeProgress).toBeGreaterThan(0)
        emitter.playback.destroy()
    })

    test('base is frozen at spawn while a time-driven modulator stays live per frame', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            performance: { maxUpdateRate: 1000 },
            particle: {
                lifetime: 1000,
                rotation: {
                    value: {
                        base: { min: 5, max: 5 }, // Range, but degenerate → frozen at 5
                        modifiers: [
                            { source: { type: 'modulator', modulator: engineClockSine() }, blend: 'add', strength: 1 },
                        ],
                    },
                } as never,
            },
        })
        const p = spawnOne(emitter, 250) // t = 0.25 → wave = 1
        expect(p.rotation).toBeCloseTo(5 + 1, 5)
        emitter.playback.update(250) // t = 0.5 → wave = 0
        expect(p.rotation).toBeCloseTo(5 + 0, 5)
        emitter.playback.update(250) // t = 0.75 → wave = -1
        expect(p.rotation).toBeCloseTo(5 - 1, 5)
        emitter.playback.destroy()
    })

    test('stop rewinds the clock a time-driven modulator samples against', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            performance: { maxUpdateRate: 1000 },
            particle: {
                lifetime: 1000,
                rotation: {
                    value: {
                        base: 5,
                        modifiers: [
                            { source: { type: 'modulator', modulator: engineClockSine() }, blend: 'add', strength: 1 },
                        ],
                    },
                } as never,
            },
        })
        const first = spawnOne(emitter, 250) // t = 0.25 → wave = 1
        expect(first.rotation).toBeCloseTo(5 + 1, 5)
        // It used to be a reset(); now it would begin the session again with the emitter closed by spawnOne.
        emitter.playback.stop()
        const second = spawnOne(emitter, 250) // clock rewound: t = 0.25 again
        expect(second.rotation).toBeCloseTo(5 + 1, 5)
        emitter.playback.destroy()
    })

    test('a lifeProgress-driven modulator tracks the particle, not the engine clock', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            performance: { maxUpdateRate: 1000 },
            particle: {
                lifetime: 10,
                rotation: {
                    value: {
                        base: 0,
                        modifiers: [
                            {
                                source: {
                                    type: 'modulator',
                                    // Sawtooth over one full lifetime: 2 * lifeProgress - 1.
                                    modulator: {
                                        shape: 'sawtooth',
                                        timeSource: 'lifeProgress',
                                        frequency: 1,
                                        amplitude: 1,
                                        offset: 0,
                                        phase: 0,
                                    },
                                },
                                blend: 'add',
                                strength: 1,
                            },
                        ],
                    },
                } as never,
            },
        })
        const p = spawnOne(emitter, 1000)
        // Engine clock says sawtooth(1) = -1; lifeProgress ≈ 0.1 says -0.8.
        expect(p.rotation).toBeCloseTo(2 * p.lifeProgress - 1, 6)
        expect(p.rotation).toBeGreaterThan(-1)
        emitter.playback.update(1000)
        expect(p.rotation).toBeCloseTo(2 * p.lifeProgress - 1, 6)
        emitter.playback.destroy()
    })

    test('a custom local parameter can drive the modulator', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            performance: { maxUpdateRate: 1000 },
            localParameters: [
                {
                    id: 'cyclePosition',
                    type: 'continuous',
                    label: 'Cycle position',
                    domain: { min: 0, max: 1 },
                    value: 0.25,
                    sampleScope: 'particle',
                },
            ],
            particle: {
                lifetime: 1000,
                rotation: {
                    value: {
                        base: 0,
                        modifiers: [
                            {
                                source: {
                                    type: 'modulator',
                                    modulator: {
                                        shape: 'sine',
                                        timeSource: 'cyclePosition',
                                        frequency: 1,
                                        amplitude: 1,
                                        offset: 0,
                                        phase: 0,
                                    },
                                },
                                blend: 'add',
                                strength: 1,
                            },
                        ],
                    },
                } as never,
            },
        })
        const p = spawnOne(emitter, 250)
        // sin(2π * 0.25) = 1 regardless of engine time.
        expect(p.rotation).toBeCloseTo(1, 5)
        emitter.playback.destroy()
    })

    test('modulated alpha is clamped to its domain', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: {
                alpha: {
                    value: {
                        base: 0.5,
                        modifiers: [
                            {
                                source: { type: 'modulator', modulator: constantModulator(3) },
                                blend: 'add',
                                strength: 2,
                            },
                        ],
                    },
                } as never,
            },
        })
        const p = spawnOne(emitter, 1000)
        // 0.5 + 2*3 = 6.5, clamped to the alpha domain max (1).
        expect(p.alpha).toBeLessThanOrEqual(1)
        expect(p.alpha).toBeCloseTo(1, 6)
        emitter.playback.destroy()
    })

    test('empty modifier list behaves as a plain base value', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            performance: { maxUpdateRate: 1000 },
            particle: {
                rotation: { value: { base: 1, modifiers: [] } } as never,
            },
        })
        const p = spawnOne(emitter, 250)
        expect(p.rotation).toBeCloseTo(1, 6)
        emitter.playback.destroy()
    })
})
