import { describe, expect, test } from 'vitest'
import type { Emitter } from '../simulation/Emitter'
import { assertEmitterOptions, assertShapeArea } from './parameterValidation'
import { ParameterTypeChecker } from './ParameterTypeChecker'
import { createTestAnimation } from '../testing'
import type { TestAnimationOptions } from '../testing'
import type {
    CapsuleArea,
    EmitterOptions,
    ParticleLayerOptions,
    RandomListSlotAllocator,
    RandomValueList,
} from '../types'
import { ParameterCompiler } from './ParameterCompiler'
import { SeededRNG } from '../utils/SeededRNG'

const textureSource = '__test_texture__'

const tick = (emitter: Emitter, deltaMS = 1000) => {
    emitter.playback.update(deltaMS)
}

type CreateEmitterOptions = Omit<TestAnimationOptions, 'particles'> & {
    particle?: Partial<ParticleLayerOptions>
    particles?: TestAnimationOptions['particles']
}

const createEmitter = (options: CreateEmitterOptions = {}) => {
    const { particle, particles, ...rest } = options
    return createTestAnimation({
        ...rest,
        particles:
            particles ??
            ({
                texture: textureSource,
                lifetime: 10,
                ...particle,
            } as ParticleLayerOptions),
    })
}

/**
 * Builds an `EmitterOptions` from a single `{particle: ...}` literal for use
 * with `assertEmitterOptions`. `ParticleClass` isn't inspected by the
 * validator, so it is left out.
 */
const buildEmitterOptions = (input: { particle: unknown } & Record<string, unknown>): EmitterOptions => {
    const { particle, ...rest } = input
    return {
        particles: particle as ParticleLayerOptions,
        ...rest,
    } as EmitterOptions
}

describe('Compiler: position separated mode', () => {
    test('compiles { x: range, y: fixed } and samples per-axis', () => {
        const samples: Array<{ x: number; y: number }> = []
        const emitter = createEmitter({
            emission: { count: 10 },
            randomness: { seed: 42 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                kinetics: { position: { x: { min: -50, max: 50 }, y: 100 } },
                onInit: ({ particle }) => samples.push({ x: particle.x, y: particle.y }),
            },
        })
        emitter.playback.start(true)
        tick(emitter, 1000)
        expect(samples).toHaveLength(10)
        samples.forEach((s) => {
            expect(s.x).toBeGreaterThanOrEqual(-50)
            expect(s.x).toBeLessThanOrEqual(50)
            expect(s.y).toBe(100)
        })
        emitter.playback.destroy()
    })
})

describe('Compiler: velocity separated mode', () => {
    test('fixed angle + fixed magnitude becomes a cartesian velocity', () => {
        const samples: Array<{ vx: number; vy: number }> = []
        const emitter = createEmitter({
            emission: { count: 3 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                kinetics: {
                    position: { x: 0, y: 0 },
                    velocity: { angle: 0, magnitude: 5 },
                },
                onInit: ({ particle }) => samples.push({ vx: particle.velocityX, vy: particle.velocityY }),
            },
        })
        emitter.playback.start(true)
        tick(emitter, 1000)
        samples.forEach((s) => {
            expect(s.vx).toBeCloseTo(5, 5)
            expect(s.vy).toBeCloseTo(0, 5)
        })
        emitter.playback.destroy()
    })

    test('linked magnitude with spawn-rolled angle recomposes cartesian each frame', () => {
        let lastVx = 0
        let lastVy = 0
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                kinetics: {
                    position: { x: 0, y: 0 },
                    velocity: {
                        angle: 0,
                        magnitude: {
                            sourceParameterId: 'lifeProgress',
                            transferFunction: {
                                points: [
                                    { x: 0, y: 10 },
                                    { x: 1, y: 20 },
                                ],
                                segmentBends: [0],
                            },
                        },
                    },
                },
                onUpdate: ({ particle }) => {
                    lastVx = particle.velocityX
                    lastVy = particle.velocityY
                },
            },
        })
        emitter.playback.start(true)
        tick(emitter, 1000)
        // angle is 0 rad → vx = magnitude, vy = 0.
        // Transfer function maps lifeProgress [0,1] → magnitude [10,20], so vx ∈ (10, 20).
        expect(lastVx).toBeGreaterThan(10)
        expect(lastVx).toBeLessThan(20)
        expect(Math.abs(lastVy)).toBeLessThan(1e-6)
        emitter.playback.destroy()
    })

    test('both angle and magnitude linked recompose cartesian each frame', () => {
        let lastVx = 0
        let lastVy = 0
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                kinetics: {
                    position: { x: 0, y: 0 },
                    velocity: {
                        angle: {
                            sourceParameterId: 'lifeProgress',
                            transferFunction: {
                                points: [
                                    { x: 0, y: 0 },
                                    { x: 1, y: Math.PI / 2 },
                                ],
                                segmentBends: [0],
                            },
                        },
                        magnitude: {
                            sourceParameterId: 'lifeProgress',
                            transferFunction: {
                                points: [
                                    { x: 0, y: 10 },
                                    { x: 1, y: 10 },
                                ],
                                segmentBends: [0],
                            },
                        },
                    },
                },
                onUpdate: ({ particle }) => {
                    lastVx = particle.velocityX
                    lastVy = particle.velocityY
                },
            },
        })
        emitter.playback.start(true)
        tick(emitter, 1000)
        // magnitude is constant 10; angle increases from 0 toward π/2 → vx decreases, vy increases
        expect(lastVx).toBeGreaterThanOrEqual(0)
        expect(lastVy).toBeGreaterThan(0)
        expect(Math.sqrt(lastVx * lastVx + lastVy * lastVy)).toBeCloseTo(10, 3)
        emitter.playback.destroy()
    })
})

describe('Compiler: scale dual nature', () => {
    test('SpawnNumber form applies uniformly to scaleX and scaleY', () => {
        const samples: Array<{ sx: number; sy: number }> = []
        const emitter = createEmitter({
            emission: { count: 3 },
            randomness: { seed: 7 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                scale: { value: 1.5 },
                onInit: ({ particle }) => samples.push({ sx: particle.scaleX, sy: particle.scaleY }),
            },
        })
        emitter.playback.start(true)
        tick(emitter, 1000)
        samples.forEach((s) => {
            expect(s.sx).toBe(1.5)
            expect(s.sy).toBe(1.5)
        })
        emitter.playback.destroy()
    })

    test('SpawnPoint separated form applies x and y independently', () => {
        const samples: Array<{ sx: number; sy: number }> = []
        const emitter = createEmitter({
            emission: { count: 3 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                scale: { value: { x: 0.5, y: 2 } },
                onInit: ({ particle }) => samples.push({ sx: particle.scaleX, sy: particle.scaleY }),
            },
        })
        emitter.playback.start(true)
        tick(emitter, 1000)
        samples.forEach((s) => {
            expect(s.sx).toBe(0.5)
            expect(s.sy).toBe(2)
        })
        emitter.playback.destroy()
    })
})

describe('Validation: assertShapeArea capsule discrimination (bug #3)', () => {
    test('capsule passes capsule branch (not circle)', () => {
        const capsule: CapsuleArea = { center: { x: 0, y: 0 }, radius: 10, length: 40, rotation: 0 }
        // Should not throw: capsule has valid fields under capsule rules
        expect(() => assertShapeArea('test', capsule)).not.toThrow()
    })

    test('capsule with invalid length is rejected', () => {
        const bad = { center: { x: 0, y: 0 }, radius: 10, length: -1, rotation: 0 } as CapsuleArea
        expect(() => assertShapeArea('test', bad)).toThrow()
    })
})

describe('isSpawnNumber type guard', () => {
    test('discriminates SpawnNumber forms from SpawnPoint forms', () => {
        expect(ParameterTypeChecker.isSpawnNumber(5)).toBe(true)
        expect(ParameterTypeChecker.isSpawnNumber({ min: 0, max: 1 })).toBe(true)
        expect(ParameterTypeChecker.isSpawnNumber({ values: [{ value: 3 }], selectionMode: 'random' })).toBe(true)
        expect(
            ParameterTypeChecker.isSpawnNumber({
                sourceParameterId: 'x',
                transferFunction: { points: [], segmentBends: [] },
            }),
        ).toBe(true)
        // SpawnPoint separated form: NOT a SpawnNumber
        expect(ParameterTypeChecker.isSpawnNumber({ x: 1, y: 2 })).toBe(false)
        // RandomValueList<PointValue>: NOT a SpawnNumber (first value is object)
        expect(
            ParameterTypeChecker.isSpawnNumber({ values: [{ value: { x: 1, y: 2 } }], selectionMode: 'random' }),
        ).toBe(false)
    })
})

describe('Full validation pipeline', () => {
    test('accepts new SpawnPosition separated shape', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                kinetics: { position: { x: { min: -10, max: 10 }, y: 0 } },
            },
        })
        expect(() => assertEmitterOptions(options)).not.toThrow()
    })

    test('accepts new SpawnVector separated shape with linked component', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                kinetics: {
                    velocity: {
                        angle: 0,
                        magnitude: {
                            sourceParameterId: 'lifeProgress',
                            transferFunction: {
                                points: [
                                    { x: 0, y: 1 },
                                    { x: 1, y: 5 },
                                ],
                                segmentBends: [0],
                            },
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).not.toThrow()
    })

    test('rejects self-referencing lifetime link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: {
                    sourceParameterId: 'lifetime',
                    transferFunction: {
                        points: [
                            { x: 0, y: 1 },
                            { x: 1, y: 5 },
                        ],
                        segmentBends: [0],
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing velocity magnitude link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                kinetics: {
                    velocity: {
                        angle: 0,
                        magnitude: {
                            sourceParameterId: 'velocityMagnitude',
                            transferFunction: {
                                points: [
                                    { x: 0, y: 1 },
                                    { x: 1, y: 5 },
                                ],
                                segmentBends: [0],
                            },
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing alpha link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                alpha: {
                    value: {
                        sourceParameterId: 'alpha',
                        transferFunction: {
                            points: [
                                { x: 0, y: 0 },
                                { x: 1, y: 1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing uniform scale link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                scale: {
                    value: {
                        sourceParameterId: 'scaleY',
                        transferFunction: {
                            points: [
                                { x: 0, y: 1 },
                                { x: 1, y: 2 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing positionX link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                kinetics: {
                    position: {
                        x: {
                            sourceParameterId: 'positionX',
                            transferFunction: {
                                points: [
                                    { x: 0, y: 0 },
                                    { x: 1, y: 100 },
                                ],
                                segmentBends: [0],
                            },
                        },
                        y: 0,
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing positionY link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                kinetics: {
                    position: {
                        x: 0,
                        y: {
                            sourceParameterId: 'positionY',
                            transferFunction: {
                                points: [
                                    { x: 0, y: 0 },
                                    { x: 1, y: 100 },
                                ],
                                segmentBends: [0],
                            },
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing rotationVelocity link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                rotation: {
                    velocity: {
                        sourceParameterId: 'rotationVelocity',
                        transferFunction: {
                            points: [
                                { x: 0, y: 0 },
                                { x: 1, y: 1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing rotationAcceleration link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                rotation: {
                    acceleration: {
                        sourceParameterId: 'rotationAcceleration',
                        transferFunction: {
                            points: [
                                { x: 0, y: 0 },
                                { x: 1, y: 1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing scale.value.x per-axis link (SpawnPoint form)', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                scale: {
                    value: {
                        x: {
                            sourceParameterId: 'scaleX',
                            transferFunction: {
                                points: [
                                    { x: 0, y: 1 },
                                    { x: 1, y: 2 },
                                ],
                                segmentBends: [0],
                            },
                        },
                        y: 1,
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing dampingFactor link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                externalForces: {
                    dampingFactor: {
                        sourceParameterId: 'dampingFactor',
                        transferFunction: {
                            points: [
                                { x: 0, y: 0 },
                                { x: 1, y: 1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('accepts valid cross-link: alpha.velocity driven by lifeProgress', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                alpha: {
                    velocity: {
                        sourceParameterId: 'lifeProgress',
                        transferFunction: {
                            points: [
                                { x: 0, y: -0.1 },
                                { x: 1, y: 0.1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).not.toThrow()
    })

    test('rejects color gradient with self-referencing tint source', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                color: {
                    value: {
                        sourceParameterId: 'tint',
                        stops: [
                            [0, 0xff0000],
                            [1, 0x0000ff],
                        ],
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot use itself as source/)
    })

    test('accepts color gradient with valid cross-link source', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                color: {
                    value: {
                        sourceParameterId: 'lifeProgress',
                        stops: [
                            [0, 0xff0000],
                            [1, 0x0000ff],
                        ],
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).not.toThrow()
    })

    test('accepts color gradient with stop positions in the source value space (not [0,1])', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                // A gradient over velocity magnitude: positions live in the
                // source's units (e.g. 0..6000 px/s), NOT normalized [0,1].
                color: {
                    value: {
                        sourceParameterId: 'velocityMagnitude',
                        stops: [
                            [0, 0xff0000],
                            [6000, 0x0000ff],
                        ],
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).not.toThrow()
    })

    test('rejects self-referencing alpha.velocity link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                alpha: {
                    velocity: {
                        sourceParameterId: 'alphaVelocity',
                        transferFunction: {
                            points: [
                                { x: 0, y: -0.1 },
                                { x: 1, y: 0.1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing alpha.acceleration link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                alpha: {
                    acceleration: {
                        sourceParameterId: 'alphaAcceleration',
                        transferFunction: {
                            points: [
                                { x: 0, y: -0.1 },
                                { x: 1, y: 0.1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing velocity.angle link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                kinetics: {
                    velocity: {
                        angle: {
                            sourceParameterId: 'velocityAngle',
                            transferFunction: {
                                points: [
                                    { x: 0, y: 0 },
                                    { x: 1, y: 1 },
                                ],
                                segmentBends: [0],
                            },
                        },
                        magnitude: 100,
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing velocity.magnitude link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                kinetics: {
                    velocity: {
                        angle: 0,
                        magnitude: {
                            sourceParameterId: 'velocityMagnitude',
                            transferFunction: {
                                points: [
                                    { x: 0, y: 0 },
                                    { x: 1, y: 100 },
                                ],
                                segmentBends: [0],
                            },
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing acceleration.angle link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                kinetics: {
                    acceleration: {
                        angle: {
                            sourceParameterId: 'accelerationAngle',
                            transferFunction: {
                                points: [
                                    { x: 0, y: 0 },
                                    { x: 1, y: 1 },
                                ],
                                segmentBends: [0],
                            },
                        },
                        magnitude: 10,
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing acceleration.magnitude link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                kinetics: {
                    acceleration: {
                        angle: 0,
                        magnitude: {
                            sourceParameterId: 'accelerationMagnitude',
                            transferFunction: {
                                points: [
                                    { x: 0, y: 0 },
                                    { x: 1, y: 1 },
                                ],
                                segmentBends: [0],
                            },
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing rotation.value link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                rotation: {
                    value: {
                        sourceParameterId: 'rotation',
                        transferFunction: {
                            points: [
                                { x: 0, y: 0 },
                                { x: 1, y: 1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing scale.velocity uniform link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                scale: {
                    velocity: {
                        sourceParameterId: 'scaleVelocityX',
                        transferFunction: {
                            points: [
                                { x: 0, y: 0 },
                                { x: 1, y: 1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing scale.acceleration per-axis link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
                lifetime: 5,
                scale: {
                    acceleration: {
                        x: 0,
                        y: {
                            sourceParameterId: 'scaleAccelerationY',
                            transferFunction: {
                                points: [
                                    { x: 0, y: 0 },
                                    { x: 1, y: 1 },
                                ],
                                segmentBends: [0],
                            },
                        },
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })

    test('rejects self-referencing emitter spawnRate link', () => {
        const options = buildEmitterOptions({
            particle: {
                texture: textureSource,
            },
            emission: {
                rate: {
                    sourceParameterId: 'spawnRate',
                    transferFunction: {
                        points: [
                            { x: 0, y: 1 },
                            { x: 1, y: 10 },
                        ],
                        segmentBends: [0],
                    },
                },
            },
        })
        expect(() => assertEmitterOptions(options)).toThrow(/cannot link to itself/)
    })
})

describe('TypeChecker: color random range', () => {
    test('detects a gradient without a source as a random range', () => {
        expect(
            ParameterTypeChecker.isColorRandomRange({
                stops: [
                    [0, 0xff0000],
                    [1, 0x0000ff],
                ],
            }),
        ).toBe(true)
    })

    test('a sourced gradient is NOT a random range', () => {
        expect(
            ParameterTypeChecker.isColorRandomRange({
                sourceParameterId: 'lifeProgress',
                stops: [
                    [0, 0xff0000],
                    [1, 0x0000ff],
                ],
            }),
        ).toBe(false)
    })
})

describe('Compiler: color random range', () => {
    // A red→blue gradient: every interpolated color has G === 0 and R + B ≈ 255,
    // so we can assert membership in the gradient without pinning exact rolls.
    const redToBlue = [
        [0, 0xff0000],
        [1, 0x0000ff],
    ] as [number, number][]
    const red = (tint: number) => (tint >> 16) & 0xff
    const green = (tint: number) => (tint >> 8) & 0xff
    const blue = (tint: number) => tint & 0xff

    const collectTints = (colorValue: unknown, count: number, seed = 7) => {
        const tints: number[] = []
        const emitter = createEmitter({
            emission: { count },
            randomness: { seed },
            particle: {
                texture: textureSource,
                lifetime: 10,
                color: { value: colorValue },
                onInit: ({ particle }) => tints.push(particle.tint),
            } as Partial<ParticleLayerOptions>,
        })
        emitter.playback.start(true)
        tick(emitter, 1000)
        emitter.playback.destroy()
        return tints
    }

    test('picks a color from the gradient once at spawn', () => {
        const tints = collectTints({ stops: redToBlue }, 200)

        expect(tints).toHaveLength(200)
        tints.forEach((tint) => {
            expect(green(tint)).toBe(0)
            expect(red(tint) + blue(tint)).toBeGreaterThanOrEqual(253)
            expect(red(tint) + blue(tint)).toBeLessThanOrEqual(255)
        })
        // Random: not every particle got the same color.
        expect(new Set(tints).size).toBeGreaterThan(1)
    })

    test('is deterministic for a fixed seed', () => {
        expect(collectTints({ stops: redToBlue }, 50, 123)).toEqual(collectTints({ stops: redToBlue }, 50, 123))
    })

    test('the frozen color does not drift over the particle life', () => {
        let particleRef: { tint: number } | undefined
        const emitter = createEmitter({
            emission: { count: 1 },
            randomness: { seed: 5 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                color: { value: { stops: redToBlue } },
                onInit: ({ particle }) => {
                    particleRef = particle
                },
            } as Partial<ParticleLayerOptions>,
        })
        emitter.playback.start(true)
        tick(emitter, 1000)
        const spawnTint = particleRef!.tint
        tick(emitter, 1000)
        tick(emitter, 1000)
        expect(particleRef!.tint).toBe(spawnTint)
        emitter.playback.destroy()
    })

    test('distribution biases the sampled position along the gradient', () => {
        const meanRed = (tints: number[]) => tints.reduce((sum, tint) => sum + red(tint), 0) / tints.length

        // Density decreasing 1→0 concentrates picks near position 0 (red).
        const lowBias = {
            stops: redToBlue,
            distribution: {
                points: [
                    { x: 0, y: 1 },
                    { x: 1, y: 0 },
                ],
                segmentBends: [0],
            },
        }
        // Density increasing 0→1 concentrates picks near position 1 (blue).
        const highBias = {
            stops: redToBlue,
            distribution: {
                points: [
                    { x: 0, y: 0 },
                    { x: 1, y: 1 },
                ],
                segmentBends: [0],
            },
        }

        const meanRedLow = meanRed(collectTints(lowBias, 400))
        const meanRedHigh = meanRed(collectTints(highBias, 400))

        expect(meanRedLow).toBeGreaterThan(meanRedHigh)
        expect(meanRedLow).toBeGreaterThan(128)
        expect(meanRedHigh).toBeLessThan(128)
    })

    test('accepts a random range and rejects stop positions outside [0,1]', () => {
        expect(() =>
            assertEmitterOptions(
                buildEmitterOptions({
                    particle: { texture: textureSource, lifetime: 5, color: { value: { stops: redToBlue } } },
                }),
            ),
        ).not.toThrow()

        expect(() =>
            assertEmitterOptions(
                buildEmitterOptions({
                    particle: {
                        texture: textureSource,
                        lifetime: 5,
                        color: {
                            value: {
                                stops: [
                                    [0, 0xff0000],
                                    [2, 0x0000ff],
                                ],
                            },
                        },
                    },
                }),
            ),
        ).toThrow()
    })
})

describe('Compiler: a force factor of 0 switches that force off', () => {
    const spawnOne = (options: CreateEmitterOptions) => {
        const emitter = createEmitter({ emission: { count: 1 }, ...options })
        emitter.playback.start(true)
        tick(emitter, 1000)
        return { emitter, particle: emitter.particles[0] }
    }

    test('gravityFactor 0 leaves the particle without gravity', () => {
        const { emitter, particle } = spawnOne({
            externalForces: { gravity: 10 },
            particle: { externalForces: { gravityFactor: 0 } },
        })
        expect(particle.velocityY).toBe(0)
        emitter.playback.destroy()
    })

    test('gravityFactor 1 still applies gravity', () => {
        const { emitter, particle } = spawnOne({
            externalForces: { gravity: 10 },
            particle: { externalForces: { gravityFactor: 1 } },
        })
        expect(particle.velocityY).toBeCloseTo(10, 6)
        emitter.playback.destroy()
    })

    test('windFactor 0 leaves the particle without wind', () => {
        const { emitter, particle } = spawnOne({
            externalForces: { wind: { angle: 0, magnitude: 10 } },
            particle: { externalForces: { windFactor: 0 } },
        })
        expect(particle.velocityX).toBe(0)
        emitter.playback.destroy()
    })

    test('dampingFactor 0 leaves the particle without damping', () => {
        const { emitter, particle } = spawnOne({
            externalForces: { damping: 0.01 },
            particle: {
                kinetics: { velocity: { angle: 0, magnitude: 100 } },
                externalForces: { dampingFactor: 0 },
            },
        })
        expect(particle.velocityX).toBeCloseTo(100, 6)
        emitter.playback.destroy()
    })

    const spawnWithPointForceFactor = (factor: number) =>
        spawnOne({
            pointForces: [
                {
                    id: 'force',
                    name: 'Force',
                    position: { x: 100, y: 0 },
                    mode: 'attract',
                    strength: 200,
                    radius: 200,
                    falloff: 'none',
                    enabled: true,
                },
            ],
            particle: { externalForces: { pointForceFactors: { force: factor } } },
        })

    test('pointForceFactors 1 still applies that point force', () => {
        const { emitter, particle } = spawnWithPointForceFactor(1)
        expect(particle.velocityX).toBeGreaterThan(0)
        emitter.playback.destroy()
    })

    test('pointForceFactors 0 leaves the particle without that point force', () => {
        const { emitter, particle } = spawnWithPointForceFactor(0)
        expect(particle.velocityX).toBe(0)
        emitter.playback.destroy()
    })
})

describe('Compiler: composition in rotation, scale and alpha', () => {
    // 25 ticks of 20 ms: the particle is born on the first one and integrated on every one.
    const run = (particle: Record<string, unknown>) => {
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: { lifetime: 100, ...(particle as Partial<ParticleLayerOptions>) },
        })
        emitter.playback.start(true)
        for (let i = 0; i < 25; i++) tick(emitter, 20)
        const p = emitter.particles[0]
        const state = {
            rotation: p.rotation,
            rotationVelocity: p.rotationVelocity,
            scaleX: p.scaleX,
            scaleY: p.scaleY,
            alpha: p.alpha,
        }
        emitter.playback.destroy()
        return state
    }

    /** A Linked base that is `value` whatever its source reads. */
    const linked = (value: number) => ({
        sourceParameterId: 'lifeProgress',
        transferFunction: {
            points: [
                { x: 0, y: value },
                { x: 1, y: value },
            ],
            segmentBends: [0],
        },
    })

    /** A stack that leaves `value` as it is: one `add` of strength 0. */
    const neutral = (value: number) => ({
        base: value,
        modifiers: [
            {
                source: {
                    type: 'modulator',
                    modulator: { shape: 'sine', frequency: 0, amplitude: 1, offset: 0, phase: 0.25 },
                },
                blend: 'add',
                strength: 0,
            },
        ],
    })

    test('a uniform scale with a Linked or neutral base composes each axis over its own accumulator', () => {
        // Per axis, exact for a constant acceleration, t = 0.5 s: 1 + v · t + ½ · 2 · t², x 1.75 (v = 1), y 2.25 (v = 2).
        const scale = (value: unknown) =>
            run({ scale: { value, velocity: { x: 1, y: 2 }, acceleration: { x: 2, y: 2 } } })
        const fixed = scale(1)
        expect(fixed.scaleX).toBeCloseTo(1.75, 9)
        expect(fixed.scaleY).toBeCloseTo(2.25, 9)
        for (const value of [linked(1), neutral(1)]) {
            const composed = scale(value)
            expect(composed.scaleX).toBeCloseTo(1.75, 9)
            expect(composed.scaleY).toBeCloseTo(2.25, 9)
        }
    })

    test('a Separated scale composes its dynamic axis and integrates the other in its field', () => {
        const scale = (value: unknown) =>
            run({ scale: { value, velocity: { x: 1, y: 2 }, acceleration: { x: 2, y: 2 } } })
        for (const value of [
            { x: 1, y: 1 },
            { x: linked(1), y: 1 },
            { x: 1, y: neutral(1) },
            { x: neutral(1), y: linked(1) },
        ]) {
            const composed = scale(value)
            expect(composed.scaleX).toBeCloseTo(1.75, 9)
            expect(composed.scaleY).toBeCloseTo(2.25, 9)
        }
    })

    test('maxVelocity on a Linked rotation velocity corrects its accumulator, as it corrects a fixed one', () => {
        // v starts at 4 over a cap of 2 and slows by 6/s: the step starts under the cap, the accumulator keeps -2,
        // and from there it is exact: rotation = 1 + 2 · 0.5 - ½ · 6 · 0.5² = 1.25, v = 2 - 6 · 0.5 = -1.
        // An accumulator left uncorrected would hold v at 2 until t = 1/3 s (about 1.92).
        const rotation = (velocity: unknown) =>
            run({ rotation: { value: 1, velocity, acceleration: -6, maxVelocity: 2 } })
        for (const velocity of [4, linked(4)]) {
            const state = rotation(velocity)
            expect(state.rotation).toBeCloseTo(1.25, 9)
            expect(state.rotationVelocity).toBeCloseTo(-1, 9)
        }
    })

    test('a Linked rotation velocity reaching its cap composes as the fixed one (H02)', () => {
        // v = min(2 + 6 · t, 3) reaches the cap at t = 1/6 s, inside the 9th step. Exact up to t = 0.16:
        // 2 · 0.16 + 3 · 0.16² = 0.3968; the 9th step, ½ · (2.96 + 3) · 0.02 = 0.0596; then 16 · 3 · 0.02 = 0.96:
        // 1 + 0.3968 + 0.0596 + 0.96 = 2.4164.
        const rotation = (velocity: unknown) =>
            run({ rotation: { value: 1, velocity, acceleration: 6, maxVelocity: 3 } })
        expect(rotation(2).rotation).toBeCloseTo(2.4164, 9)
        expect(rotation(linked(2)).rotation).toBeCloseTo(2.4164, 9)
    })

    test('maxVelocity on a Linked alpha velocity corrects its accumulator', () => {
        // v starts at 0.4 over a cap of 0.2 and slows by 0.6/s: from 0.2, exact,
        // alpha = 0.2 · 0.5 - ½ · 0.6 · 0.5² = 0.025 (about 0.09 with the accumulator uncorrected).
        const alpha = (velocity: unknown) =>
            run({ alpha: { value: 0, velocity, acceleration: -0.6, maxVelocity: 0.2 } })
        expect(alpha(0.4).alpha).toBeCloseTo(0.025, 9)
        expect(alpha(linked(0.4)).alpha).toBeCloseTo(0.025, 9)
    })

    test('maxVelocity on a uniform Linked scale velocity corrects the accumulator of each axis', () => {
        // x as the rotation above: 1.25. y slows by 3/s from the cap: 1 + 2 · 0.5 - ½ · 3 · 0.5² = 1.625
        // (2 with the accumulator uncorrected).
        const scale = (velocity: unknown) =>
            run({ scale: { value: 1, velocity, acceleration: { x: -6, y: -3 }, maxVelocity: 2 } })
        for (const velocity of [4, linked(4), { x: linked(4), y: 4 }]) {
            const state = scale(velocity)
            expect(state.scaleX).toBeCloseTo(1.25, 9)
            expect(state.scaleY).toBeCloseTo(1.625, 9)
        }
    })

    test('a Linked alpha held at 1 by its domain corrects its accumulator, as a fixed one', () => {
        // v = 0.2 - t: alpha stays at 1 while v > 0, up to t = 0.2 s (a step boundary), and then falls by
        // ∫ (t - 0.2) dt over [0.2, 0.5]: 1 - 0.3² / 2 = 0.955 (1 + 0.2 · 0.5 - 0.5² / 2 = 0.975 with the
        // accumulator uncorrected).
        const alpha = (value: unknown) => run({ alpha: { value, velocity: 0.2, acceleration: -1 } })
        expect(alpha(1).alpha).toBeCloseTo(0.955, 9)
        expect(alpha(linked(1)).alpha).toBeCloseTo(0.955, 9)
    })

    test('a Linked scale held at 0 by its domain corrects its accumulator, as a fixed one', () => {
        // v_k = -2 + 0.16 · k at the end of step k, and step k adds ½ · (v_{k-1} + v_k) · 0.02 = (0.16 · k - 2.08) · 0.02:
        // the scale reaches 0 at k = 7 and stays there while that is not positive (k <= 13), then
        // 0.02 · Σ_{k=14..25} (0.16 · k - 2.08) = 0.02 · 12.48 = 0.2496 (0.2 - 2 · 0.5 + 4 · 0.5² = 0.2 with the
        // accumulator uncorrected).
        const scale = (value: unknown) => run({ scale: { value, velocity: -2, acceleration: 8 } })
        for (const value of [0.2, linked(0.2), { x: linked(0.2), y: linked(0.2) }]) {
            const state = scale(value)
            expect(state.scaleX).toBeCloseTo(0.2496, 9)
            expect(state.scaleY).toBeCloseTo(0.2496, 9)
        }
    })

    test('the levels under a Linked value are drawn at birth in order: value, velocity, acceleration, maxVelocity', () => {
        // A Linked value draws nothing: the levels below draw exactly what they draw under a fixed one
        // (seed 7: velocity 1.285751, then acceleration 3.862081; maxVelocity is a plain number).
        // The figures are the draws of the particle's own generator, seeded from the emitter's seed and the birth number.
        const drawn = (value: unknown) => {
            const draws: number[] = []
            const emitter = createEmitter({
                emission: { count: 1 },
                randomness: { seed: 7 },
                particle: {
                    rotation: {
                        value,
                        velocity: { min: 1, max: 2 },
                        acceleration: { min: 3, max: 4 },
                        maxVelocity: 5,
                    } as ParticleLayerOptions['rotation'],
                    onInit: ({ particle }) =>
                        draws.push(
                            particle.rotationVelocity,
                            particle.rotationAcceleration,
                            particle.maxRotationVelocity,
                        ),
                },
            })
            emitter.playback.start(true)
            tick(emitter, 20)
            emitter.playback.destroy()
            return draws
        }
        const fixed = drawn(0)
        expect(drawn(linked(0))).toEqual(fixed)
        expect(fixed.map((value) => Number(value.toFixed(6)))).toEqual([1.285751, 3.862081, 5])
    })
})

describe('Compiler: composition in kinetics', () => {
    // 25 ticks of 20 ms: the particle is born on the first one and integrated on every one.
    const run = (particle: Record<string, unknown>, externalForces?: Record<string, unknown>, ticks = 25) => {
        const emitter = createEmitter({
            emission: { count: 1 },
            ...(externalForces ? { externalForces } : {}),
            particle: { lifetime: 100, ...(particle as Partial<ParticleLayerOptions>) },
        } as CreateEmitterOptions)
        emitter.playback.start(true)
        const speeds: number[] = []
        for (let i = 0; i < ticks; i++) {
            tick(emitter, 20)
            speeds.push(Math.hypot(emitter.particles[0].velocityX, emitter.particles[0].velocityY))
        }
        const p = emitter.particles[0]
        const state = { x: p.x, y: p.y, vx: p.velocityX, vy: p.velocityY, speeds }
        emitter.playback.destroy()
        return state
    }

    /** A Linked base that is `value` whatever its source reads. */
    const linked = (value: number) => ({
        sourceParameterId: 'lifeProgress',
        transferFunction: {
            points: [
                { x: 0, y: value },
                { x: 1, y: value },
            ],
            segmentBends: [0],
        },
    })

    /** A stack that leaves `value` as it is: one `add` of strength 0. */
    const neutral = (value: number) => ({
        base: value,
        modifiers: [
            {
                source: {
                    type: 'modulator',
                    modulator: { shape: 'sine', frequency: 0, amplitude: 1, offset: 0, phase: 0.25 },
                },
                blend: 'add',
                strength: 0,
            },
        ],
    })

    test('a Linked or neutral-stack magnitude accumulates gravity as the fixed one (LA)', () => {
        // Constant gravity integrates exactly, dt = 0.02 s, t = 0.5 s: vy = 500 · t = 250, y = ½ · 500 · t² = 62.5.
        for (const magnitude of [100, linked(100), neutral(100)]) {
            const state = run(
                { kinetics: { velocity: { angle: 0, magnitude } }, externalForces: { gravityFactor: 1 } },
                { gravity: 500 },
            )
            expect(state.vx).toBeCloseTo(100, 9)
            expect(state.x).toBeCloseTo(50, 9)
            expect(state.vy).toBeCloseTo(250, 9)
            expect(state.y).toBeCloseTo(62.5, 9)
        }
    })

    test('a Linked magnitude composes kinetics.acceleration over its base', () => {
        // Exact for a constant acceleration, t = 0.5 s: vx = 100 + 400 · t = 300, x = 100 · t + ½ · 400 · t² = 100
        // (as with a fixed 100).
        for (const magnitude of [100, linked(100), neutral(100)]) {
            const state = run({
                kinetics: { velocity: { angle: 0, magnitude }, acceleration: { angle: 0, magnitude: 400 } },
            })
            expect(state.vx).toBeCloseTo(300, 9)
            expect(state.x).toBeCloseTo(100, 9)
        }
    })

    test('forces move the position without a kinetics block, and with a kinetics of only a position', () => {
        const forces = { gravity: 500, wind: { angle: 0, magnitude: 100 } }
        const factors = { externalForces: { gravityFactor: 1, windFactor: 1 } }
        for (const particle of [factors, { ...factors, kinetics: { position: { x: 0, y: 0 } } }]) {
            const state = run(particle, forces)
            expect(state.vy).toBeCloseTo(250, 9)
            // Exact for constant forces, t = 0.5 s: y = ½ · 500 · t² = 62.5, x = ½ · 100 · t² = 12.5.
            expect(state.y).toBeCloseTo(62.5, 9)
            expect(state.vx).toBeCloseTo(50, 9)
            expect(state.x).toBeCloseTo(12.5, 9)
        }
    })

    test('no force and no velocity or acceleration: nothing moves', () => {
        const state = run({ kinetics: { position: { x: 3, y: 4 } } })
        expect([state.x, state.y, state.vx, state.vy]).toEqual([3, 4, 0, 0])
    })

    test('maxVelocity holds against gravity on every tick, whichever way the velocity is declared', () => {
        // vy_k = min(10 · k, 100), and each step advances by the mean of its start and end velocity: ticks 1..10
        // add 10 · k - 5 and ticks 11..25 add 100, so y = 0.02 · (500 + 1500) = 40.
        for (const magnitude of [0, linked(0), neutral(0)]) {
            const state = run(
                {
                    kinetics: { velocity: { angle: 0, magnitude }, maxVelocity: 100 },
                    externalForces: { gravityFactor: 1 },
                },
                { gravity: 500 },
            )
            expect(Math.max(...state.speeds)).toBeLessThanOrEqual(100 + 1e-9)
            expect(state.vy).toBeCloseTo(100, 9)
            expect(state.y).toBeCloseTo(40, 9)
        }
    })

    test('a particle born over maxVelocity is clamped from its first step', () => {
        for (const magnitude of [300, linked(300), neutral(300)]) {
            const state = run({ kinetics: { velocity: { angle: 0, magnitude }, maxVelocity: 100 } }, undefined, 1)
            expect(state.speeds[0]).toBeCloseTo(100, 9)
            expect(state.x).toBeCloseTo(2, 9)
        }
    })

    test('maxVelocity clamps the effective speed of a modulated velocity and the position integrates the clamped one', () => {
        const state = run({
            kinetics: {
                velocity: { angle: 0, magnitude: neutral(300) },
                acceleration: { angle: 0, magnitude: 400 },
                maxVelocity: 100,
            },
        })
        expect(state.vx).toBeCloseTo(100, 9)
        expect(state.x).toBeCloseTo(50, 9)
    })

    test('without a stack the clamp corrects the accumulator: a falling base slows the velocity at once', () => {
        // Linked magnitude toward -x (angle π): 0 until lifeProgress 0.5, then up to 300 at 1 (life 1 s, tick k:
        // p = 0.02 · k), so the base in x is 0 and then falls to -300.
        // Acceleration +8 per tick, maxVelocity 100. Up to k = 25 the base is 0: A = 8 · k, clamped to 100
        // from k = 13, which leaves A = 100. From k = 26 the base is -12 · (k - 25) and A = 100 + 8 · (k - 25):
        // vx = 100 - 4 · (k - 25), 96 at k = 26 and 80 at k = 30. An uncorrected A = 8 · k would give
        // vx = clamp(300 - 4 · k) = 100 until k = 50.
        const growing = {
            sourceParameterId: 'lifeProgress',
            transferFunction: {
                points: [
                    { x: 0, y: 0 },
                    { x: 0.5, y: 0 },
                    { x: 1, y: 300 },
                ],
                segmentBends: [0, 0],
            },
        }
        const state = run(
            {
                lifetime: 1,
                kinetics: {
                    velocity: { angle: Math.PI, magnitude: growing },
                    acceleration: { angle: 0, magnitude: 400 },
                    maxVelocity: 100,
                },
            },
            undefined,
            30,
        )
        expect(state.speeds[24]).toBeCloseTo(100, 9)
        expect(state.speeds[25]).toBeCloseTo(96, 6)
        expect(state.vx).toBeCloseTo(80, 6)
    })
})

describe('Compiler: polar vectors with a stack', () => {
    // dt = 0.02 s; the particle is integrated on every tick, k = 1..ticks.
    const run = (
        velocity: unknown,
        externalForces: Record<string, unknown> = {},
        ticks = 25,
        extra: Record<string, unknown> = {},
    ) => {
        const emitter = createEmitter({
            emission: { count: 1 },
            externalForces,
            // The layer declares the gravity factor: without it the project gravity does not reach it (FZ).
            particle: { lifetime: 100, externalForces: { gravityFactor: 1 }, kinetics: { velocity, ...extra } },
        } as CreateEmitterOptions)
        emitter.playback.start(true)
        const velocities: { vx: number; vy: number }[] = []
        for (let i = 0; i < ticks; i++) {
            tick(emitter, 20)
            velocities.push({ vx: emitter.particles[0].velocityX, vy: emitter.particles[0].velocityY })
        }
        emitter.playback.destroy()
        return velocities
    }

    /** A modifier that adds `strength` (the modulator is the constant sin(2π · 0.25) = 1). */
    const constantAdd = (strength: number) => ({
        source: {
            type: 'modulator',
            modulator: { shape: 'sine', frequency: 0, amplitude: 1, offset: 0, phase: 0.25 },
        },
        blend: 'add',
        strength,
    })

    /** A stack that leaves the value as it is, to make a component dynamic without changing it. */
    const neutral = (value: number) => ({ base: value, modifiers: [constantAdd(0)] })

    test('without modifiers the vector is B + A, whatever the angle (a stack of strength 0 gives the same)', () => {
        // B = 100 · (cos 0.7, sin 0.7); gravity 500 gives A = (0, 10 · k), so at k = 25: v = B + (0, 250).
        for (const velocity of [
            { angle: 0.7, magnitude: 100 },
            { angle: 0.7, magnitude: neutral(100) },
            { angle: neutral(0.7), magnitude: 100 },
        ]) {
            const velocities = run(velocity, { gravity: 500 }, 25)
            expect(velocities[24].vx).toBeCloseTo(100 * Math.cos(0.7), 9)
            expect(velocities[24].vy).toBeCloseTo(100 * Math.sin(0.7) + 250, 9)
        }
    })

    test('with a module of B + A of 0 the angle stack turns the direction of the base θb', () => {
        // B = 0 · (cos π/2, sin π/2) and A = 0, so mV = 0 and θV = θb = π/2. The magnitude stack gives m = 10 (add 10)
        // and the angle stack turns θb by +0.5: v = 10 · (cos(π/2 + 0.5), sin(π/2 + 0.5)) = (-4.794, 8.776).
        const velocities = run(
            {
                angle: { base: Math.PI / 2, modifiers: [constantAdd(0.5)] },
                magnitude: { base: 0, modifiers: [constantAdd(10)] },
            },
            {},
            5,
            { acceleration: { angle: 0, magnitude: 0 } },
        )
        for (const { vx, vy } of velocities) {
            expect(vx).toBeCloseTo(10 * Math.cos(Math.PI / 2 + 0.5), 9)
            expect(vy).toBeCloseTo(10 * Math.sin(Math.PI / 2 + 0.5), 9)
        }
    })

    test('with an angle stack the clamp applies to the final vector and does not correct the accumulator', () => {
        // Base 300 at angle 0, the angle stack adds π; acceleration 400 at angle π gives A = (−8 · k, 0), so the
        // turned vector is V = −(300 − 8 · k) on x. maxVelocity 100 clips it to −100 while |V| > 100; the
        // accumulator keeps integrating (there is a stack), so once 300 − 8 · k < 100 the clip lets go:
        // k = 24 → −100, k = 26 → −92, k = 30 → −60. Correcting the accumulator would hold it at −100.
        const velocities = run({ angle: { base: 0, modifiers: [constantAdd(Math.PI)] }, magnitude: 300 }, {}, 30, {
            acceleration: { angle: Math.PI, magnitude: 400 },
            maxVelocity: 100,
        })
        expect(velocities[23].vx).toBeCloseTo(-100, 6)
        expect(velocities[25].vx).toBeCloseTo(-92, 6)
        expect(velocities[29].vx).toBeCloseTo(-60, 6)
    })

    test('the list form has no stack: the list picks a vector and v = B + A', () => {
        // A single-vector list (angle 0.5, magnitude 100) under gravity 500: v = (100 · cos 0.5, 100 · sin 0.5 + 10 · k).
        const velocities = run(
            { values: [{ value: { angle: 0.5, magnitude: 100 } }], selectionMode: 'random' },
            { gravity: 500 },
            25,
        )
        for (const k of [1, 10, 25]) {
            expect(velocities[k - 1].vx).toBeCloseTo(100 * Math.cos(0.5), 9)
            expect(velocities[k - 1].vy).toBeCloseTo(100 * Math.sin(0.5) + 10 * k, 9)
        }
    })

    test('an angle wobble makes the fall under gravity sway: it turns the pure gravity vector', () => {
        // B = 0, A = (0, 10 · k): V points down (θV = π/2) with module 10 · k; the wobble 0.5 · sin(2π · t) turns it.
        // The module is kept (rotation); vx changes sign with the wobble (positive angle: vx < 0, then > 0).
        const wobble = {
            angle: {
                base: 0,
                modifiers: [
                    {
                        source: {
                            type: 'modulator',
                            modulator: { shape: 'sine', frequency: 1, amplitude: 1, offset: 0, phase: 0 },
                        },
                        blend: 'add',
                        strength: 0.5,
                    },
                ],
            },
            magnitude: 0,
        }
        const sway = run(wobble, { gravity: 500 }, 40)
        const still = run({ angle: 0, magnitude: 0 }, { gravity: 500 }, 40)
        for (const k of [10, 30, 40]) {
            expect(Math.hypot(sway[k - 1].vx, sway[k - 1].vy)).toBeCloseTo(10 * k, 9)
            expect(still[k - 1].vx).toBeCloseTo(0, 9)
        }
        expect(sway[9].vx).toBeLessThan(-1) // t ~ 0.2 s: sin(2π · 0.2) > 0
        expect(sway[29].vx).toBeGreaterThan(1) // t ~ 0.6 s: sin(2π · 0.6) < 0
        expect(sway[9].vy).toBeLessThan(still[9].vy)
    })
})

describe('ParameterCompiler: the pieces it compiles on their own', () => {
    const layerOptions = (extra: Record<string, unknown> = {}): ParticleLayerOptions =>
        ({ texture: textureSource, lifetime: 2, ...extra }) as unknown as ParticleLayerOptions
    const listOf = (...layers: ParticleLayerOptions[]): RandomValueList<ParticleLayerOptions> => ({
        values: layers.map((value) => ({ value, weight: 1 })),
        selectionMode: 'ordered',
    })
    const emitterOptions = (particles: EmitterOptions['particles'], extra: Record<string, unknown> = {}) =>
        ({ particles, ...extra }) as unknown as EmitterOptions

    describe('compileParticleLayer', () => {
        test('compiles one layer into spawn setters and a program layout', () => {
            const compiled = ParameterCompiler.compileParticleLayer(layerOptions({ alpha: { value: 0.5 } }))
            expect(compiled.onSpawnSetters.length).toBeGreaterThan(0)
            expect(compiled.layout.size).toBe(0)
            expect(compiled.listStateSlotCount).toBe(0)
        })

        test('a layer that keeps list memory counts its slots', () => {
            const compiled = ParameterCompiler.compileParticleLayer(
                layerOptions({
                    alpha: {
                        value: {
                            values: [
                                { value: 0.2, weight: 1 },
                                { value: 0.8, weight: 1 },
                            ],
                            selectionMode: 'shuffle',
                        },
                    },
                }),
            )
            expect(compiled.listStateSlotCount).toBe(1)
        })
    })

    describe('compileLayerSelection', () => {
        const indices = (mode: 'ordered' | 'random', count: number) => {
            const slots: RandomListSlotAllocator = { listStateSlotCount: 0 }
            const select = ParameterCompiler.compileLayerSelection(
                {
                    values: [
                        { value: 0, weight: 1 },
                        { value: 1, weight: 1 },
                        { value: 2, weight: 1 },
                    ],
                    selectionMode: mode,
                },
                slots,
            )
            const state = Array.from({ length: slots.listStateSlotCount }, () => [] as number[])
            const rng = new SeededRNG(7)
            return { slots, picks: Array.from({ length: count }, () => select(rng, state)) }
        }

        test('an ordered selection walks the layers in turn and keeps its own memory slot', () => {
            const { slots, picks } = indices('ordered', 6)
            expect(slots.listStateSlotCount).toBe(1)
            expect(picks).toEqual([0, 1, 2, 0, 1, 2])
        })

        test('a random selection keeps no memory and only ever picks a layer index', () => {
            const { slots, picks } = indices('random', 60)
            expect(slots.listStateSlotCount).toBe(0)
            expect(new Set(picks)).toEqual(new Set([0, 1, 2]))
        })
    })

    describe('compileParticleLayers', () => {
        test('a single layer is one compiled layer that is always the one selected', () => {
            const { layers, selectLayerIndex } = ParameterCompiler.compileParticleLayers(layerOptions(), {
                listStateSlotCount: 0,
            })
            expect(layers).toHaveLength(1)
            expect(selectLayerIndex(new SeededRNG(1), [])).toBe(0)
        })

        test('a list gives one compiled layer per entry, in order, and a selector over their indices', () => {
            const slots: RandomListSlotAllocator = { listStateSlotCount: 0 }
            const { layers, selectLayerIndex } = ParameterCompiler.compileParticleLayers(
                listOf(layerOptions(), layerOptions({ lifetime: 5 })),
                slots,
            )
            expect(layers).toHaveLength(2)
            const state = Array.from({ length: slots.listStateSlotCount }, () => [] as number[])
            const rng = new SeededRNG(3)
            expect([0, 1, 2, 3].map(() => selectLayerIndex(rng, state))).toEqual([0, 1, 0, 1])
        })
    })

    describe('compileEmitterParameters', () => {
        test('an emitter with nothing to emit compiles no setter', () => {
            const slots: RandomListSlotAllocator = { listStateSlotCount: 0 }
            const compiled = ParameterCompiler.compileEmitterParameters(emitterOptions(layerOptions()), slots)
            expect(compiled.onStartSetters).toHaveLength(0)
            expect(compiled.onEmitSetters).toHaveLength(0)
            expect(compiled.onUpdateSetters).toHaveLength(0)
            expect(compiled.linkedRate).toBe(false)
            expect(slots.listKeys).toBeDefined()
        })

        test('the emission parameters it declares compile into setters', () => {
            const slots: RandomListSlotAllocator = { listStateSlotCount: 0 }
            const compiled = ParameterCompiler.compileEmitterParameters(
                emitterOptions(layerOptions(), { emission: { count: 4, rate: 10, duration: 2 } }),
                slots,
            )
            expect(compiled.onStartSetters.length + compiled.onEmitSetters.length).toBeGreaterThan(0)
        })
    })

    describe('compileEmitter', () => {
        test('compiles its layers, its parameters and the selector together', () => {
            const options = emitterOptions(layerOptions(), { emission: { count: 3 } })
            const compiled = ParameterCompiler.compileEmitter(options)
            expect(compiled.options).toBe(options)
            expect(compiled.particleOptions).toEqual([options.particles])
            expect(compiled.layers).toHaveLength(1)
            expect(compiled.selectLayerIndex(new SeededRNG(1), [])).toBe(0)
            expect(compiled.layerSelectionSlotCount).toBe(0)
            expect(compiled.parameters.listKeys).toBeDefined()
        })

        test('an emitter of a list of layers keeps their selection memory apart from its own', () => {
            const options = emitterOptions(listOf(layerOptions(), layerOptions()), { emission: { count: 3 } })
            const compiled = ParameterCompiler.compileEmitter(options)
            expect(compiled.layers).toHaveLength(2)
            expect(compiled.particleOptions).toHaveLength(2)
            expect(compiled.layerSelectionSlotCount).toBe(1)
            expect(compiled.listStateSlotCount).toBe(0)
        })
    })
})
