import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Stage } from '../../characterization/harness'
import { singleLayer, type LayerSpec } from '../../characterization/fixtures'
import type { ParticleItem } from '../simulation/ParticleItem'
import type { PerseonPlayback } from '../simulation/PerseonPlayback'
import type { ModulatorOptions, ParameterModifier } from '../types'
import { expectedNoise, noiseOptions, noiseSalt, sineOptions } from './noiseTestSupport'

/**
 * `'noise'` in a simulation with a fixed seed.
 *
 * SPECIFICATION: `'noise'` has its own branch and does not fall into the `default → sine`
 * of `Modulator` (`Modulator.ts`), which would make every particle of a tick read the same
 * clock value. Each specification test checks it with a guard
 * (`expectPerParticle`: two particles of the same tick read different values) or with the
 * exact value of the internal helper (`sampleNoise`, with the salt of the node's real
 * path); none passes just because a sine is deterministic.
 *
 * CHARACTERIZATION (must stay green): what Noise cannot change: no new draw at birth,
 * strength 0 leaves the value, the warm-up equals advancing with a clock sine, and a
 * negative frequency is still rejected.
 *
 * Comparisons are made before the field's clamp (in `kinetics.position.x`, not in
 * `alpha`): the clamp would hide differences.
 */

const PX = 'kinetics.position.x'
const PY = 'kinetics.position.y'

const modulated = (modulator: ModulatorOptions, blend: ParameterModifier['blend'] = 'add', strength = 1) => ({
    source: { type: 'modulator' as const, modulator },
    blend,
    strength,
})

const stackOn = (base: number, ...modifiers: ParameterModifier[]) => ({ base, modifiers })

/** A layer whose `kinetics.position` axes are the given numbers (nothing integrates into them). */
const positionLayer = (x: unknown, y: unknown = 0, extra: Partial<LayerSpec> = {}): Partial<LayerSpec> => ({
    kinetics: { position: { x, y } as never },
    ...extra,
})

const stageOf = (layerSpec: Partial<LayerSpec>, count = 8, emitterExtra = {}, animationExtra = {}) =>
    createStage(singleLayer(layerSpec, { emission: { count }, ...emitterExtra }, animationExtra))

/** The engine's particles of the first emitter's first layer, in render order. */
const items = (stage: Stage): ParticleItem[] =>
    stage.renderer.nodes[0].children[0].groups[0].particles as unknown as ParticleItem[]

const clockOf = (playback: PerseonPlayback) => playback.instance.elapsedTotal

/** Same length and every value within `digits` decimals: the warm-up clock adds its steps in another order. */
const expectCloseArrays = (actual: number[], expected: number[], digits = 9) => {
    expect(actual).toHaveLength(expected.length)
    actual.forEach((value, index) => expect(value, `index ${index}`).toBeCloseTo(expected[index], digits))
}

/** The guard of every specification: in one tick, two particles do not read the same Noise. */
const expectPerParticle = (values: number[]) => {
    expect(values.length).toBeGreaterThanOrEqual(2)
    expect(new Set(values).size, 'all the particles of the tick read the same value (a shared sine)').toBe(
        values.length,
    )
}

beforeEach(() => expect.hasAssertions())

describe('spec · each particle has its own noise, also with the clock', () => {
    const options = noiseOptions({ frequency: 2, amplitude: 30, offset: 5 })

    test('two particles of the same tick, with clock Noise, read different values', () => {
        const stage = stageOf(positionLayer(stackOn(0, modulated(options))))
        stage.play()
        stage.pump(20, 5)
        expectPerParticle(items(stage).map((p) => p.x))
    })

    test('the value is offset + amplitude · noise(key, x) with the salt of "kinetics.position.x#0" and the tick clock', () => {
        const stage = stageOf(positionLayer(stackOn(0, modulated(options))))
        const playback = stage.play()
        for (let tick = 0; tick < 6; tick++) {
            stage.pump(20, 1)
            const time = clockOf(playback)
            for (const p of items(stage)) {
                expect(p.x - p['bornX']).toBeCloseTo(expectedNoise(options, p.seed, noiseSalt(PX, 0), time), 9)
            }
        }
    })

    test('with a particle source: two particles with the same source read different values', () => {
        const byLife = noiseOptions({ timeSource: 'lifeProgress', frequency: 3, amplitude: 30 })
        const stage = stageOf(positionLayer(stackOn(0, modulated(byLife)), 0, { lifetime: 2 }))
        stage.play()
        stage.pump(20, 4)
        // Born in the same tick: the same lifeProgress, so a shared waveform would give one value.
        expectPerParticle(items(stage).map((p) => p.x))
    })
})

describe('spec · same seed, same result', () => {
    const options = noiseOptions({ frequency: 1.5, amplitude: 20 })
    const config = () => positionLayer(stackOn(0, modulated(options)), 0, { lifetime: 0.7 })
    const record = (stage: Stage, ticks: number) => {
        const frames: number[][] = []
        for (let tick = 0; tick < ticks; tick++) {
            stage.pump(20, 1)
            frames.push(items(stage).map((p) => p.x))
        }
        return frames
    }

    test('two playbacks with the same seed give the same sequence over 120 ticks', () => {
        const first = stageOf(config(), 0, { emission: { rate: 30 } })
        const second = stageOf(config(), 0, { emission: { rate: 30 } })
        first.play()
        second.play()
        const a = record(first, 120)
        const b = record(second, 120)
        expect(b).toEqual(a)
        expectPerParticle(a[60])
    })

    test('reset and playing again gives the same sequence', () => {
        const stage = stageOf(config(), 0, { emission: { rate: 30 } })
        const playback = stage.play()
        const before = record(stage, 120)
        playback.reset()
        const after = record(stage, 120)
        expect(after).toEqual(before)
        expectPerParticle(before[60])
    })
})

describe('spec · two Noise of the same particle do not coincide', () => {
    const options = noiseOptions({ frequency: 1, amplitude: 10 })

    test('Noise in position.x and in position.y: no diagonal appears', () => {
        const stage = stageOf(positionLayer(stackOn(0, modulated(options)), stackOn(0, modulated(options))))
        const playback = stage.play()
        stage.pump(20, 5)
        const time = clockOf(playback)
        for (const p of items(stage)) {
            expect(p.x - p['bornX'], 'x and y of the same particle are equal').not.toBeCloseTo(p.y - p['bornY'], 6)
            expect(p.y - p['bornY']).toBeCloseTo(expectedNoise(options, p.seed, noiseSalt(PY, 0), time), 9)
        }
    })

    test('two Noise in the same stack: the second does not repeat the first (salt by index)', () => {
        const single = stageOf(positionLayer(stackOn(0, modulated(options))))
        const double = stageOf(positionLayer(stackOn(0, modulated(options), modulated(options))))
        single.play()
        double.play()
        single.pump(20, 5)
        double.pump(20, 5)
        const first = items(single).map((p) => p.x)
        const both = items(double).map((p) => p.x)
        // No draw is added: the same seeds in the same order.
        expect(items(double).map((p) => p.seed)).toEqual(items(single).map((p) => p.seed))
        both.forEach((value, index) => {
            expect(value - first[index], 'the second Noise of the stack repeats the first').not.toBeCloseTo(
                first[index],
                6,
            )
        })
        expectPerParticle(first)
    })

    test('polar angle and magnitude do not coincide either', () => {
        const small = noiseOptions({ frequency: 1, amplitude: 0.5 })
        const stage = stageOf({
            kinetics: {
                velocity: { angle: stackOn(0, modulated(small)), magnitude: stackOn(100, modulated(small)) },
            },
        })
        stage.play()
        stage.pump(20, 5)
        const angles = items(stage).map((p) => Math.atan2(p.velocityY, p.velocityX))
        const magnitudes = items(stage).map((p) => Math.hypot(p.velocityX, p.velocityY) - 100)
        angles.forEach((angle, index) => {
            expect(angle, 'the angle and the magnitude read the same noise').not.toBeCloseTo(magnitudes[index], 6)
        })
        expectPerParticle(angles)
    })

    test('value, velocity and acceleration levels: each with the salt of its path', () => {
        const level = noiseOptions({ frequency: 1, amplitude: 1, offset: 3 })
        // Each level alone in its layer: `NumberOptions` asks for a `value`, the engine does not.
        const run = (rotation: object) => {
            const stage = stageOf({ rotation: rotation as never })
            const playback = stage.play()
            stage.pump(20, 5)
            return { particles: items(stage), time: clockOf(playback) }
        }
        const value = run({ value: stackOn(0, modulated(level)) })
        const velocity = run({ velocity: stackOn(0, modulated(level)) })
        const acceleration = run({ acceleration: stackOn(0, modulated(level)) })

        value.particles.forEach((p, index) => {
            const seed = p.seed
            expect(velocity.particles[index].seed).toBe(seed)
            expect(acceleration.particles[index].seed).toBe(seed)
            expect(p.rotation).toBeCloseTo(expectedNoise(level, seed, noiseSalt('rotation.value', 0), value.time), 9)
            expect(velocity.particles[index].rotationVelocity).toBeCloseTo(
                expectedNoise(level, seed, noiseSalt('rotation.velocity', 0), velocity.time),
                9,
            )
            expect(acceleration.particles[index].rotationAcceleration).toBeCloseTo(
                expectedNoise(level, seed, noiseSalt('rotation.acceleration', 0), acceleration.time),
                9,
            )
        })
    })
})

describe('spec · the per-particle shift breaks the shared smoothstep rhythm', () => {
    test('with the same frequency and phase, the particles do not have their nodes at the same instant', () => {
        // f = 1 and phase 0: without the shift every particle would sit on a node at t = 1 s, slope 0.
        const options = noiseOptions({ frequency: 1, amplitude: 10 })
        const stage = stageOf(positionLayer(stackOn(0, modulated(options))), 50)
        const playback = stage.play()
        stage.pump(20, 49)
        expect(clockOf(playback)).toBeCloseTo(0.98, 9)
        const before = items(stage).map((p) => p.x)
        stage.pump(20, 2)
        expect(clockOf(playback)).toBeCloseTo(1.02, 9)
        const slopes = items(stage).map((p, index) => p.x - before[index])

        expectPerParticle(slopes)
        // Around a node the change over 0.04 cycles is ~0.02 at amplitude 10; most particles move far more.
        const moving = slopes.filter((slope) => Math.abs(slope) > 0.05).length
        expect(moving).toBeGreaterThan(slopes.length / 2)
    })
})

describe('spec · recycling, warm-up, frequency 0, blends', () => {
    test('recycling: the same pooled object is reborn with another seed and other noise', () => {
        const byLife = noiseOptions({ timeSource: 'lifeProgress', frequency: 1, amplitude: 10 })
        const stage = stageOf(positionLayer(stackOn(0, modulated(byLife)), 0, { lifetime: 0.1 }), 0, {
            emission: { rate: 50 },
            capacity: { maxAlive: 1, initialPoolSize: 1 },
        })
        stage.play()
        const lives: { object: ParticleItem; seed: number; value: number }[] = []
        for (let tick = 0; tick < 40 && lives.length < 3; tick++) {
            stage.pump(20, 1)
            const [p] = items(stage)
            if (p !== undefined && lives.at(-1)?.seed !== p.seed) lives.push({ object: p, seed: p.seed, value: p.x })
        }
        expect(lives.length).toBe(3)
        // Same pooled object, new seed each life.
        expect(lives[1].object).toBe(lives[0].object)
        expect(new Set(lives.map((life) => life.seed)).size).toBe(3)
        // Read at the same point of each life: a shared waveform of lifeProgress gives one value.
        expectPerParticle(lives.map((life) => life.value))
    })

    test('warm-up: simulateTime 0.2 s and 3 ticks give the same as 13 ticks without warm-up', () => {
        const options = noiseOptions({ frequency: 1.5, amplitude: 10 })
        const run = (warm: boolean, ticks: number) => {
            const stage = stageOf(
                positionLayer(stackOn(0, modulated(options))),
                0,
                { emission: { rate: 50 }, ...(warm ? { initialState: { simulateTime: 0.2 } } : {}) },
                { performance: { maxUpdateRate: 50 } },
            )
            stage.play()
            stage.pump(20, ticks)
            return items(stage).map((p) => p.x)
        }
        const warmed = run(true, 3)
        expectCloseArrays(warmed, run(false, 13))
        expectPerParticle(warmed)
    })

    test.each([
        ['the clock', undefined],
        ['lifeProgress', 'lifeProgress'],
    ])('frequency 0 with %s: a constant per particle', (_label, timeSource) => {
        const constant = noiseOptions({ frequency: 0, phase: 0.3, amplitude: 30, offset: 5, timeSource })
        const stage = stageOf(positionLayer(stackOn(0, modulated(constant)), 0, { lifetime: 5 }))
        stage.play()
        stage.pump(20, 2)
        const first = items(stage).map((p) => p.x)
        stage.pump(20, 10)
        expect(items(stage).map((p) => p.x)).toEqual(first)
        expectPerParticle(first)
        for (const p of items(stage)) {
            expect(p.x - p['bornX']).toBeCloseTo(expectedNoise(constant, p.seed, noiseSalt(PX, 0), 0), 9)
        }
    })

    const blendOptions = noiseOptions({ frequency: 2, amplitude: 4, offset: 1 })
    test.each([
        ['add', 0.5, (s: number) => 10 + 0.5 * s],
        ['multiply', 0.5, (s: number) => 10 * (1 + 0.5 * (s - 1))],
    ] as const)('blend %s with strength %s over a base of 10', (blend, strength, combine) => {
        const stage = stageOf(positionLayer(stackOn(10, modulated(blendOptions, blend, strength))))
        const playback = stage.play()
        stage.pump(20, 4)
        const time = clockOf(playback)
        expectPerParticle(items(stage).map((p) => p.x))
        for (const p of items(stage)) {
            const source = expectedNoise(blendOptions, p.seed, noiseSalt(PX, 0), time)
            expect(p.x - p['bornX']).toBeCloseTo(combine(source), 9)
        }
    })

    test.each([
        [1000, 1000],
        [-1000, -1000],
    ])('extreme allowed offsets: offset %s, amplitude %s, within offset ± |amplitude|', (offset, amplitude) => {
        const extreme = noiseOptions({ frequency: 3, offset, amplitude })
        const stage = stageOf(positionLayer(stackOn(0, modulated(extreme))))
        const playback = stage.play()
        stage.pump(20, 4)
        const time = clockOf(playback)
        expectPerParticle(items(stage).map((p) => p.x))
        for (const p of items(stage)) {
            const value = p.x - p['bornX']
            expect(Math.abs(value - offset)).toBeLessThanOrEqual(Math.abs(amplitude))
            expect(value).toBeCloseTo(expectedNoise(extreme, p.seed, noiseSalt(PX, 0), time), 6)
        }
    })
})

describe('characterization · what Noise does not change', () => {
    const randomFields: Partial<LayerSpec> = {
        rotation: { value: { min: 0, max: 6 } },
        alpha: { value: { min: 0.2, max: 0.9 } },
        scale: { value: { min: 0.5, max: 2 } },
    }

    test('no new draws: with noise or with sine in a field, the other random fields are born the same', () => {
        const born = (modulator: ModulatorOptions) => {
            const stage = stageOf(
                positionLayer(stackOn(0, modulated(modulator)), { min: -50, max: 50 }, randomFields),
                6,
            )
            stage.play()
            stage.pump(20, 1)
            return items(stage).map((p) => ({
                seed: p.seed,
                y: p.y,
                rotation: p.rotation,
                alpha: p.alpha,
                scaleX: p.scaleX,
            }))
        }
        expect(born(noiseOptions())).toEqual(born(sineOptions()))
    })

    test('strength 0: the value does not change, with noise as with sine', () => {
        for (const modulator of [noiseOptions({ amplitude: 50 }), sineOptions({ amplitude: 50 })]) {
            const stage = stageOf(positionLayer(stackOn(10, modulated(modulator, 'add', 0))))
            stage.play()
            stage.pump(20, 4)
            for (const p of items(stage)) expect(p.x - p['bornX']).toBe(10)
        }
    })

    test('warm-up with a clock sine: simulateTime 0.2 s and 3 ticks = 13 ticks without warm-up', () => {
        const run = (warm: boolean, ticks: number) => {
            const stage = stageOf(
                positionLayer(stackOn(0, modulated(sineOptions({ frequency: 1.5, amplitude: 10 })))),
                0,
                { emission: { rate: 50 }, ...(warm ? { initialState: { simulateTime: 0.2 } } : {}) },
                { performance: { maxUpdateRate: 50 } },
            )
            stage.play()
            stage.pump(20, ticks)
            return items(stage).map((p) => p.x)
        }
        const warmed = run(true, 3)
        expect(warmed.length).toBeGreaterThan(10)
        // Not bit for bit: the warm-up clock reaches the same time through other sums (1e-15 apart).
        expectCloseArrays(warmed, run(false, 13))
    })

    test('a negative frequency is still rejected with noise (domain [0, 100])', () => {
        expect(() => stageOf(positionLayer(stackOn(0, modulated(noiseOptions({ frequency: -1 })))))).toThrow(
            /frequency/,
        )
    })
})
