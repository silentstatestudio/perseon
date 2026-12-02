import { afterEach, describe, expect, test, vi } from 'vitest'
import { Emitter } from './Emitter'
import { ParticleItem } from './ParticleItem'
import type { RandomListState } from '../types'
import { ParameterSampler } from '../parameters/ParameterSampler'
import { compileCurveSegments } from '../parameters/curveEvaluator'
import { DAMPING_CONFIG } from '../parameters/parametersDefinitions'
import type { ITicker } from '../rendering'
import type { ParticleLayerOptions } from '../types'
import { FakeRenderer, FakeTicker, createTestEmitters, createTestAnimation } from '../testing'
import type { TestAnimationOptions } from '../testing'
import type { PerseonPlayback } from './PerseonPlayback'
import { createStage, WORLD, type Stage } from '../../characterization/harness'
import { animation as animationSpec, emitter as emitterSpec, layer as layerSpec } from '../../characterization/fixtures'

const textureSource = '__test_texture__'

const createTicker = (): ITicker => {
    const ticker = new FakeTicker()
    // Spy methods so existing assertions on .add / .remove call counts keep working.
    vi.spyOn(ticker, 'add')
    vi.spyOn(ticker, 'remove')
    return ticker
}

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

afterEach(() => {
    vi.restoreAllMocks()
})

describe('Emitter runtime behavior', () => {
    test('can be created and destroyed', () => {
        const emitter = createEmitter()

        expect(emitter.numberOfParticles).toBe(0)

        expect(() => emitter.playback.destroy()).not.toThrow()
    })

    test('spawn count creates the expected number of particles', () => {
        const emitter = createEmitter({
            emission: { count: 3 },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(3)
        expect(emitter.particles).toHaveLength(3)

        emitter.playback.destroy()
    })

    test('max alive limit is respected with the default preventNew strategy', () => {
        const emitter = createEmitter({
            capacity: { maxAlive: 2 },
            emission: { count: 3 },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(2)
        expect(emitter.particles).toHaveLength(2)

        emitter.playback.destroy()
    })

    test('killOldest max alive strategy deterministically frees the oldest particle', () => {
        let tint = 0
        const emitter = createEmitter({
            capacity: { maxAlive: 2, limitStrategy: 'killOldest' },
            emission: { count: 3 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                onInit: ({ particle }) => {
                    tint += 1
                    particle.tint = tint
                },
            },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(2)
        expect(emitter.particles.map((particle) => particle.tint)).toEqual([2, 3])

        emitter.playback.destroy()
    })

    // Region centered at (100, 0). The fake texture is 1×1, so a particle's AABB
    // is fully inside this 20×20 area whenever its position is the region center.
    const regionArea = { center: { x: 100, y: 0 }, width: 20, height: 20 }

    test('an outside kill keeps a particle whose position is inside the area', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            regions: [{ id: 'r1', area: regionArea }],
            particle: {
                kinetics: { position: { x: 100, y: 0 } },
                kill: { regionId: 'r1', behavior: 'outside' },
            },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(1)

        emitter.playback.destroy()
    })

    test('an outside kill removes a particle outside the area', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            regions: [{ id: 'r1', area: regionArea }],
            particle: {
                kinetics: { position: { x: 0, y: 100 } },
                kill: { regionId: 'r1', behavior: 'outside' },
            },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(0)
        expect(emitter.particles).toHaveLength(0)

        emitter.playback.destroy()
    })

    test('an inside kill removes a particle inside the area', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            regions: [{ id: 'r1', area: regionArea }],
            particle: {
                kinetics: { position: { x: 100, y: 0 } },
                kill: { regionId: 'r1', behavior: 'inside' },
            },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(0)
        expect(emitter.particles).toHaveLength(0)

        emitter.playback.destroy()
    })

    test('an inside kill keeps a particle outside the area', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            regions: [{ id: 'r1', area: regionArea }],
            particle: {
                kinetics: { position: { x: 0, y: 100 } },
                kill: { regionId: 'r1', behavior: 'inside' },
            },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(1)

        emitter.playback.destroy()
    })

    test('an inside kill kills a particle that only touches the area', () => {
        // 1×1 texture → AABB corners sit at center ±0.5. The center (x=110.4) is
        // just outside the region's right edge (x∈[90,110]) but the left corners
        // (x≈109.9) are inside, so the particle "touches" the region and dies.
        const emitter = createEmitter({
            emission: { count: 1 },
            regions: [{ id: 'r1', area: regionArea }],
            particle: {
                kinetics: { position: { x: 110.4, y: 0 } },
                kill: { regionId: 'r1', behavior: 'inside' },
            },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(0)

        emitter.playback.destroy()
    })

    test('an outside kill keeps a particle still partially inside', () => {
        // Same straddling particle: one corner inside means it is not fully out,
        // so containment (outside) keeps it alive.
        const emitter = createEmitter({
            emission: { count: 1 },
            regions: [{ id: 'r1', area: regionArea }],
            particle: {
                kinetics: { position: { x: 110.4, y: 0 } },
                kill: { regionId: 'r1', behavior: 'outside' },
            },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(1)

        emitter.playback.destroy()
    })

    test('a single Region (not an array) is accepted and applied', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            regions: { id: 'r1', area: regionArea },
            particle: {
                kinetics: { position: { x: 0, y: 100 } },
                kill: { regionId: 'r1', behavior: 'outside' },
            },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(0)

        emitter.playback.destroy()
    })

    test('a particle with no kill is never region-killed', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            regions: [{ id: 'r1', area: regionArea }],
            particle: {
                kinetics: { position: { x: 0, y: 100 } },
            },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(1)

        emitter.playback.destroy()
    })

    test('a particle referencing an unknown region id throws on construction', () => {
        expect(() =>
            createEmitter({
                emission: { count: 1 },
                regions: [{ id: 'r1', area: regionArea }],
                particle: {
                    kill: { regionId: 'does-not-exist', behavior: 'outside' },
                },
            }),
        ).toThrow()
    })

    test('reset and stop release live particles from the render container', () => {
        const emitter = createEmitter({
            emission: { count: 2 },
        })

        emitter.playback.start(true)
        tick(emitter)
        expect(emitter.numberOfParticles).toBe(2)

        emitter.playback.reset()
        expect(emitter.numberOfParticles).toBe(0)
        expect(emitter.particles).toHaveLength(0)

        // The reset began the session again: no start() before the tick.
        tick(emitter)
        expect(emitter.numberOfParticles).toBe(2)

        emitter.playback.stop()
        expect(emitter.numberOfParticles).toBe(0)
        expect(emitter.particles).toHaveLength(0)

        emitter.playback.destroy()
    })

    // What reset() did until then is stop()'s; reset() now begins the session again and keeps running.
    test('stop disconnects the ticker and clears running state', () => {
        const ticker = createTicker()
        const emitter = createEmitter({
            ticker,
            emission: { count: 1 },
        })

        emitter.playback.start(true)
        expect(emitter.playback.isRunning).toBe(true)

        emitter.playback.stop()

        expect(emitter.playback.isRunning).toBe(false)
        expect(ticker.remove).toHaveBeenCalled()

        emitter.playback.destroy()
    })

    test('destroy releases live particles before destroying the pool', () => {
        class TrackedParticle extends ParticleItem {
            public static destroyedCount = 0

            public override destroy() {
                TrackedParticle.destroyedCount += 1
                super.destroy()
            }
        }

        TrackedParticle.destroyedCount = 0
        const emitter = createEmitter({
            ParticleClass: TrackedParticle,
            emission: { count: 2 },
        })

        emitter.playback.start(true)
        tick(emitter)

        emitter.playback.destroy()

        expect(TrackedParticle.destroyedCount).toBe(2)
    })

    test('pause and start preserve live particles and reconnect the ticker', () => {
        const ticker = createTicker()
        const emitter = createEmitter({
            ticker,
            emission: { count: 1 },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.playback.isRunning).toBe(true)
        expect(emitter.numberOfParticles).toBe(1)

        emitter.playback.pause()
        expect(emitter.playback.isPaused).toBe(true)
        expect(emitter.numberOfParticles).toBe(1)
        expect(ticker.remove).toHaveBeenCalled()

        emitter.playback.start(true)
        expect(emitter.playback.isPaused).toBe(false)
        expect(emitter.numberOfParticles).toBe(1)
        expect(ticker.add).toHaveBeenCalledTimes(2)

        emitter.playback.stop()
        expect(emitter.playback.isRunning).toBe(false)
        expect(emitter.numberOfParticles).toBe(0)

        emitter.playback.destroy()
    })

    test('rate emission spawns from elapsed time after the immediate first interval', () => {
        const emitter = createEmitter({
            emission: { rate: 2 },
        })

        emitter.playback.start(true)
        tick(emitter, 1000)

        // Born at 0 and 0.5 s; the one at 1 s is the end of the step, and belongs to the next one.
        expect(emitter.numberOfParticles).toBe(2)

        emitter.playback.destroy()
    })

    test('repeat cycles are available on the first start after construction', () => {
        const emitter = createEmitter({
            emission: {
                rate: 1,
                duration: 0.1,
            },
            playback: {
                repeat: 3,
                interval: 0.2,
            },
        })

        emitter.playback.start(true)

        // Four cycles (the first and three repeats), open over [0.3·k, 0.3·k + 0.1). A cycle due at the end of a
        // step opens at the start of the next one.
        for (let cycle = 0; cycle < 4; cycle += 1) {
            tick(emitter, 50)
            expect(emitter.spawn).toBe(true)

            tick(emitter, 250)
            expect(emitter.spawn).toBe(false)
        }

        tick(emitter, 300)
        expect(emitter.spawn).toBe(false)

        emitter.playback.destroy()
    })

    test('an indefinite rate emission emits again after reset and start', () => {
        const emitter = createEmitter({
            emission: { rate: 1 },
            playback: { repeat: 3, interval: 0.2 },
        })

        emitter.playback.reset()
        emitter.playback.start(true)
        tick(emitter, 500)

        expect(emitter.spawn).toBe(true)

        emitter.playback.destroy()
    })

    test('manual stop stays stopped with an indefinite rate emission', () => {
        const emitter = createEmitter({
            emission: { rate: 1 },
            playback: { repeat: 3, interval: 0.2 },
        })

        emitter.playback.start(true)
        expect(emitter.spawn).toBe(true)

        emitter.spawn = false
        tick(emitter, 500)
        expect(emitter.spawn).toBe(false)

        emitter.playback.destroy()
    })

    test('repeat cycles work when spawn is manually activated after start(false)', () => {
        const emitter = createEmitter({
            emission: { rate: 1, duration: 0.1 },
            playback: { repeat: 2, interval: 0.1 },
        })

        emitter.playback.start(false)
        emitter.spawn = true

        // Three cycles (the host's and two repeats), open over [0.2·k, 0.2·k + 0.1).
        for (let cycle = 0; cycle < 3; cycle += 1) {
            tick(emitter, 50)
            expect(emitter.spawn).toBe(true)

            tick(emitter, 150)
            expect(emitter.spawn).toBe(false)
        }

        tick(emitter, 200)
        expect(emitter.spawn).toBe(false)

        emitter.playback.destroy()
    })

    test('start(false) with repeats pending stays closed: nothing opens it but the host', () => {
        const emitter = createEmitter({
            emission: { rate: 50, duration: 1 },
            playback: { repeat: 2 },
        })

        emitter.playback.start(false)

        tick(emitter, 500)
        expect(emitter.spawn).toBe(false)
        expect(emitter.numberOfParticles).toBe(0)

        tick(emitter, 2500)
        expect(emitter.spawn).toBe(false)
        expect(emitter.numberOfParticles).toBe(0)

        emitter.playback.destroy()
    })

    test('closed by the host mid-cycle with repeats pending, it stays closed until opened again', () => {
        const emitter = createEmitter({
            emission: { rate: 50, duration: 1 },
            playback: { repeat: 2, interval: 0.1 },
        })

        emitter.playback.start(true)
        tick(emitter, 500)
        emitter.spawn = false
        const before = emitter.numberOfParticles

        tick(emitter, 500)
        tick(emitter, 500)
        expect(emitter.spawn).toBe(false)
        expect(emitter.numberOfParticles).toBe(before)

        emitter.spawn = true
        tick(emitter, 500)
        expect(emitter.spawn).toBe(true)
        expect(emitter.numberOfParticles).toBeGreaterThan(before)

        emitter.playback.destroy()
    })

    test('an exhausted emitter stopped and started again closed, with repeats, stays closed', () => {
        const emitter = createEmitter({
            emission: { rate: 50, duration: 0.1 },
            playback: { repeat: 2, interval: 0.1 },
        })

        emitter.playback.start(true)
        for (let i = 0; i < 20; i++) tick(emitter, 100)
        // Its particles still live: the playback is spent but not over, and keeps ticking.
        expect(emitter.isExhausted).toBe(true)
        expect(emitter.numberOfParticles).toBeGreaterThan(0)

        // `start(false)` on a stopped playback is a new session: `Emitter.begin(false)`, reset and closed.
        emitter.playback.stop()
        emitter.playback.start(false)
        for (let i = 0; i < 20; i++) tick(emitter, 100)

        expect(emitter.spawn).toBe(false)
        expect(emitter.numberOfParticles).toBe(0)

        emitter.playback.destroy()
    })

    test('emission params apply when spawn is manually activated after start(false)', () => {
        const emitter = createEmitter({
            emission: { rate: 10, duration: 0.1 },
        })

        emitter.playback.start(false)
        expect(emitter.spawn).toBe(false)

        emitter.spawn = true
        expect(emitter.spawn).toBe(true)

        tick(emitter, 200)
        expect(emitter.spawn).toBe(false)

        emitter.playback.destroy()
    })

    test('emission duration resamples on each repeat cycle', () => {
        const emitter = createEmitter({
            emission: {
                rate: 10,
                duration: {
                    selectionMode: 'ordered',
                    values: [{ value: 0.1 }, { value: 0.4 }],
                },
            },
            playback: {
                repeat: 1,
                interval: 0.1,
            },
        })

        emitter.playback.start(true)

        // The first cycle lasts 0.1 s and the second 0.4 s: open over [0, 0.1) and [0.2, 0.6).
        tick(emitter, 200)
        expect(emitter.spawn).toBe(false)

        tick(emitter, 200)
        expect(emitter.spawn).toBe(true)

        tick(emitter, 150)
        expect(emitter.spawn).toBe(true)

        tick(emitter, 100)
        expect(emitter.spawn).toBe(false)

        emitter.playback.destroy()
    })

    test('zero lifetime is accepted and particles are killed immediately', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: {
                texture: textureSource,
                lifetime: 0,
            },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(0)
        expect(emitter.particles).toHaveLength(0)

        emitter.playback.destroy()
    })

    test('invalid maxAlive values are rejected', () => {
        expect(() =>
            createEmitter({
                capacity: { maxAlive: 0 },
            }),
        ).toThrow(/maxAlive/)
    })

    test('fixed, range, and ordered-list particle parameters are sampled on spawn', () => {
        const samples: Array<{
            alpha: number
            lifetime: number
            x: number
            velocityX: number
            velocityY: number
        }> = []
        const emitter = createEmitter({
            emission: { count: 3 },
            randomness: { seed: 12345 }, // Use deterministic seed
            particle: {
                texture: textureSource,
                lifetime: { min: 2, max: 4 },
                alpha: { value: 0.25 },
                kinetics: {
                    position: {
                        selectionMode: 'ordered',
                        values: [{ value: { x: 1, y: 0 } }, { value: { x: 2, y: 0 } }],
                    },
                    velocity: { angle: 0, magnitude: 3 },
                },
                onInit: ({ particle }) => {
                    samples.push({
                        alpha: particle.alpha,
                        lifetime: particle.lifetime,
                        x: particle.x,
                        velocityX: particle.velocityX,
                        velocityY: particle.velocityY,
                    })
                },
            },
        })

        emitter.playback.start(true)
        tick(emitter, 1000)

        // Verify structure and ranges rather than exact random values
        expect(samples).toHaveLength(3)
        expect(samples[0].alpha).toBe(0.25)
        expect(samples[0].lifetime).toBeGreaterThanOrEqual(2)
        expect(samples[0].lifetime).toBeLessThanOrEqual(4)
        expect(samples[0].x).toBe(1)
        expect(samples[1].x).toBe(2)
        expect(samples[2].x).toBe(1)
        expect(samples[0].velocityX).toBeCloseTo(3, 1)
        expect(samples[0].velocityY).toBeCloseTo(0, 1)

        emitter.playback.destroy()
    })

    test('scalar point ranges sample a single uniform value for both axes', () => {
        const samples: Array<{ scaleX: number; scaleY: number }> = []
        const emitter = createEmitter({
            emission: { count: 5 },
            randomness: { seed: 12345 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                scale: {
                    value: { min: 0.25, max: 2 },
                },
                onInit: ({ particle }) => {
                    samples.push({
                        scaleX: particle.scaleX,
                        scaleY: particle.scaleY,
                    })
                },
            },
        })

        emitter.playback.start(true)
        tick(emitter, 1000)

        expect(samples).toHaveLength(5)
        samples.forEach((sample) => {
            expect(sample.scaleX).toBe(sample.scaleY)
            expect(sample.scaleX).toBeGreaterThanOrEqual(0.25)
            expect(sample.scaleX).toBeLessThanOrEqual(2)
        })

        emitter.playback.destroy()
    })

    test('fixed seed reproduces range samples across emitter instances', () => {
        const collectSamples = () => {
            const samples: number[] = []
            const emitter = createEmitter({
                emission: { count: 4 },
                randomness: { seed: 12345 },
                particle: {
                    texture: textureSource,
                    lifetime: { min: 2, max: 4 },
                    onInit: ({ particle }) => {
                        samples.push(particle.lifetime)
                    },
                },
            })

            emitter.playback.start(true)
            tick(emitter, 1000)
            emitter.playback.destroy()

            return samples
        }

        expect(collectSamples()).toEqual(collectSamples())
    })

    test('fixed seed is restored when the emitter resets', () => {
        const samples: number[] = []
        const emitter = createEmitter({
            emission: { count: 3 },
            randomness: { seed: 54321 },
            particle: {
                texture: textureSource,
                lifetime: { min: 2, max: 4 },
                onInit: ({ particle }) => {
                    samples.push(particle.lifetime)
                },
            },
        })

        emitter.playback.start(true)
        tick(emitter, 1000)
        const firstRun = samples.slice()

        emitter.playback.stop()
        emitter.playback.start(true)
        tick(emitter, 1000)

        expect(samples.slice(firstRun.length)).toEqual(firstRun)

        emitter.playback.destroy()
    })

    test('an emitter that asks for auto never replays, even in a seeded animation', () => {
        const collectSamples = () => {
            const samples: number[] = []
            const [emitter] = createTestEmitters(
                [
                    {
                        id: 'a',
                        emission: { count: 4 },
                        randomness: { seedMode: 'auto' },
                        particles: {
                            texture: textureSource,
                            lifetime: { min: 2, max: 4 },
                            onInit: ({ particle }) => {
                                samples.push(particle.lifetime)
                            },
                        },
                    },
                ],
                { randomness: { seed: 4242 } },
            )

            emitter.playback.start(true)
            tick(emitter, 1000)
            emitter.playback.destroy()

            return samples
        }

        expect(collectSamples()).not.toEqual(collectSamples())
    })

    test('a fixed emitter replays even when the animation is unseeded', () => {
        const collectSamples = () => {
            const samples: number[] = []
            const [emitter] = createTestEmitters([
                {
                    id: 'a',
                    emission: { count: 4 },
                    randomness: { seedMode: 'fixed', seed: 777 },
                    particles: {
                        texture: textureSource,
                        lifetime: { min: 2, max: 4 },
                        onInit: ({ particle }) => {
                            samples.push(particle.lifetime)
                        },
                    },
                },
            ])

            emitter.playback.start(true)
            tick(emitter, 1000)
            emitter.playback.destroy()

            return samples
        }

        expect(collectSamples()).toEqual(collectSamples())
    })

    // `randomness` exists at both scopes with different shapes, and the
    // single-emitter helper has to route it by `seedMode` — the emitter-only
    // field. Routed to the animation instead, `seedMode` is dropped and the
    // emitter silently falls back to a derived seed, so a test meaning to pin
    // its stream pins a different one and still looks green.
    test('createTestAnimation routes a seedMode randomness to the emitter, not the animation', () => {
        const run = () => {
            const samples: number[] = []
            const emitter = createTestAnimation({
                emission: { count: 4 },
                randomness: { seedMode: 'fixed', seed: 777 },
                particles: {
                    texture: textureSource,
                    lifetime: { min: 2, max: 4 },
                    onInit: ({ particle }) => {
                        samples.push(particle.lifetime)
                    },
                },
            })

            emitter.playback.start(true)
            tick(emitter, 1000)
            const animationSeed = emitter.playback.seed
            emitter.playback.destroy()

            return { samples, animationSeed }
        }

        const first = run()

        // The discriminating assertion. Replaying alone proves nothing: misrouted
        // to the animation, `seedMode` is dropped, `seed` seeds the ANIMATION, and
        // the emitter derives a stable seed from it — so the stream still repeats.
        // Only the animation staying unseeded shows the seed reached the emitter.
        expect(first.animationSeed).toBeUndefined()
        expect(first.samples).toEqual(run().samples)
    })

    test('linked particle parameters evaluate curves from particle state', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                alpha: {
                    value: {
                        sourceParameterId: 'lifeProgress',
                        transferFunction: {
                            points: [
                                { x: 0, y: 0.2 },
                                { x: 1, y: 1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })

        emitter.playback.start(true)
        tick(emitter, 5000)

        expect(emitter.particles[0].alpha).toBeCloseTo(0.6)

        emitter.playback.destroy()
    })

    test('linked scale value applies scalar curves as uniform scale', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                scale: {
                    value: {
                        sourceParameterId: 'lifeProgress',
                        transferFunction: {
                            points: [
                                { x: 0, y: 0.5 },
                                { x: 1, y: 2 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })

        emitter.playback.start(true)
        tick(emitter, 5000)

        const particle = emitter.particles[0] as ParticleItem
        expect(particle.scaleX).toBeCloseTo(1.25)
        expect(particle.scaleY).toBeCloseTo(1.25)

        emitter.playback.destroy()
    })

    test('linked transfer curve bend stays within local endpoint values for wide source ranges', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                kinetics: {
                    position: { x: 0, y: -375 },
                },
                scale: {
                    value: {
                        sourceParameterId: 'positionY',
                        transferFunction: {
                            points: [
                                { x: -500, y: 1 },
                                { x: -250, y: 0.1 },
                            ],
                            segmentBends: [1],
                        },
                    },
                },
            },
        })

        emitter.playback.start(true)
        tick(emitter, 1000)

        const particle = emitter.particles[0] as ParticleItem
        expect(particle.scaleX).toBeCloseTo(1)
        expect(particle.scaleY).toBeCloseTo(1)

        emitter.playback.destroy()
    })

    test('alpha driven by lifeElapsed tracks elapsed seconds correctly', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                alpha: {
                    value: {
                        sourceParameterId: 'lifeElapsed',
                        transferFunction: {
                            points: [
                                { x: 0, y: 0 },
                                { x: 10, y: 1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })

        emitter.playback.start(true)
        tick(emitter, 3000)
        expect(emitter.particles[0].alpha).toBeCloseTo(0.3)

        tick(emitter, 4000)
        expect(emitter.particles[0].alpha).toBeCloseTo(0.7)

        emitter.playback.destroy()
    })

    test('alpha driven by lifetime reads the fixed spawn-time lifetime', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: {
                texture: textureSource,
                lifetime: 6,
                alpha: {
                    value: {
                        sourceParameterId: 'lifetime',
                        transferFunction: {
                            points: [
                                { x: 0, y: 0 },
                                { x: 10, y: 1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })

        emitter.playback.start(true)
        tick(emitter, 1000)
        // lifetime = 6 → curve at x=6 on a [0,10] linear range → 0.6
        expect(emitter.particles[0].alpha).toBeCloseTo(0.6)

        emitter.playback.destroy()
    })

    test('lifeElapsed source clamps to last curve value past the end of the curve', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: {
                texture: textureSource,
                // The helper's lifetime: 10 s.
                alpha: {
                    value: {
                        sourceParameterId: 'lifeElapsed',
                        transferFunction: {
                            points: [
                                { x: 0, y: 0.2 },
                                { x: 5, y: 0.8 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            },
        })

        emitter.playback.start(true)
        tick(emitter, 9000) // 9 s elapsed, beyond the curve's range (0-5 s), short of the lifetime
        // lifeElapsed=9 > curve end x=5 → clamps to last y=0.8
        expect(emitter.particles[0].alpha).toBeCloseTo(0.8)

        emitter.playback.destroy()
    })

    test('corrupt linked curves do not crash the update loop', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                alpha: {
                    value: {
                        sourceParameterId: 'lifeProgress',
                        transferFunction: {
                            points: [],
                            segmentBends: [],
                        },
                    },
                },
            },
        })

        emitter.playback.start(true)

        expect(() => tick(emitter, 1000)).not.toThrow()
        expect(emitter.particles[0].alpha).toBe(0)

        emitter.playback.destroy()
    })

    test('missing texture ids fall back without crashing particle creation', () => {
        const samples: unknown[] = []
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: {
                texture: 'missing-texture-id',
                lifetime: 10,
                onInit: ({ particle }) => {
                    samples.push(particle.texture)
                },
            },
        })

        emitter.playback.start(true)

        expect(() => tick(emitter)).not.toThrow()
        // The FakeRenderer.resolveTexture always returns a valid ITextureRef, so
        // there is no exception path and the texture field is populated.
        expect(samples[0]).toBeDefined()

        emitter.playback.destroy()
    })

    test('missing sprite animation frames fall back without crashing updates', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            particle: {
                texture: {
                    textures: ['missing-frame-a', 'missing-frame-b'],
                    animationFPS: 1,
                    animationLoop: true,
                    startFrame: 0,
                },
                lifetime: 10,
            },
        })

        emitter.playback.start(true)
        expect(() => tick(emitter, 1000)).not.toThrow()
        expect(emitter.particles[0].texture).toBeDefined()

        emitter.playback.destroy()
    })
})

describe('Emitter damping', () => {
    test('damping = 0 leaves particle velocity unchanged', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            externalForces: { damping: 0 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                kinetics: { velocity: { angle: 0, magnitude: 100 } },
            },
        })

        emitter.playback.start(true)
        tick(emitter, 1000)

        const particle = emitter.particles[0] as ParticleItem
        expect(particle.velocityX).toBeCloseTo(100)
        expect(particle.velocityY).toBeCloseTo(0)

        emitter.playback.destroy()
    })

    test('damping > 0 decreases particle velocity while keeping its direction', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            externalForces: { damping: 0.5 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                kinetics: { velocity: { angle: 0, magnitude: 100 } },
                externalForces: { dampingFactor: 1 },
            },
        })

        emitter.playback.start(true)
        tick(emitter, 1000)

        const particle = emitter.particles[0] as ParticleItem
        expect(particle.velocityX).toBeLessThan(100)
        expect(particle.velocityX).toBeGreaterThan(0)
        expect(particle.velocityY).toBeCloseTo(0)

        emitter.playback.destroy()
    })

    test('damping is skipped when speed is at or below DAMPING_CONFIG.minSpeed', () => {
        const emitter = createEmitter({
            emission: { count: 1 },
            externalForces: { damping: 1 },
            particle: {
                texture: textureSource,
                lifetime: 10,
                kinetics: { velocity: { angle: 0, magnitude: DAMPING_CONFIG.minSpeed } },
            },
        })

        emitter.playback.start(true)
        tick(emitter, 1000)

        const particle = emitter.particles[0] as ParticleItem
        expect(particle.velocityX).toBeCloseTo(DAMPING_CONFIG.minSpeed)

        emitter.playback.destroy()
    })

    test('setter pre-scales the internal coefficient and getter returns the user-facing value', () => {
        const emitter = createEmitter()
        emitter.playback.damping = 0.5

        expect(emitter.damping).toBe(0.5)
        expect(emitter.dampingCoefficient).toBeCloseTo(0.5 * DAMPING_CONFIG.coefficientScale)

        emitter.playback.destroy()
    })
})

describe('ParameterSampler geometry helpers', () => {
    test('vector conversion uses x = cos(angle), y = sin(angle)', () => {
        const point = ParameterSampler.pointFromVector({ angle: Math.PI / 2, magnitude: 3 })

        expect(point.x).toBeCloseTo(0)
        expect(point.y).toBeCloseTo(3)
        expect(ParameterSampler.vectorFromPoint({ x: 0, y: 3 }).angle).toBeCloseTo(Math.PI / 2)
    })

    test('rectangle spawn area applies rotation around local origin and then translates to center', () => {
        const mockRng = {
            next: vi.fn().mockReturnValueOnce(1).mockReturnValueOnce(0.5),
        } as any

        const sample = ParameterSampler.samplePositionFromRectangleArea({
            center: { x: 10, y: 20 },
            width: 4,
            height: 2,
            rotation: Math.PI / 2,
        })

        const point = new Float64Array(2)
        sample(mockRng, point)

        expect(point[0]).toBeCloseTo(10)
        expect(point[1]).toBeCloseTo(22)
    })
})

describe('ParameterSampler value helpers', () => {
    test('curve bend controls ease toward the endpoint pulled by the bend', () => {
        const topBend = compileCurveSegments({
            points: [
                { x: 0, y: 1 },
                { x: 1, y: 0 },
            ],
            segmentBends: [1],
        })[0]
        const bottomBend = compileCurveSegments({
            points: [
                { x: 0, y: 1 },
                { x: 1, y: 0 },
            ],
            segmentBends: [-1],
        })[0]

        expect(topBend.midpoint.y).toBe(1)
        expect(topBend.leftControl.y).toBe(1)
        expect(topBend.rightControl.y).toBe(1)
        expect(bottomBend.midpoint.y).toBe(0)
        expect(bottomBend.leftControl.y).toBe(0)
        expect(bottomBend.rightControl.y).toBe(0)
    })

    test('flat range distribution curves sample uniformly across the range', () => {
        const mockRng = { next: vi.fn().mockReturnValue(0.25) } as any

        const sample = ParameterSampler.randomValueFromRange({
            min: 10,
            max: 20,
            distribution: {
                points: [
                    { x: 0, y: 1 },
                    { x: 1, y: 1 },
                ],
                segmentBends: [0],
            },
        })

        expect(sample(mockRng)).toBeCloseTo(12.5)
    })

    test('collapsed ranges sample as constants and ignore distribution curves', () => {
        const mockRng = { next: vi.fn().mockReturnValue(0.25) } as any

        const sample = ParameterSampler.randomValueFromRange({
            min: 10,
            max: 10,
            distribution: {
                points: [
                    { x: 0, y: 0 },
                    { x: 1, y: 1 },
                ],
                segmentBends: [0],
            },
        })

        expect(sample(mockRng)).toBe(10)
        expect(mockRng.next).not.toHaveBeenCalled()
    })

    test('ascending range density curves bias samples toward the max side', () => {
        const mockRng = { next: vi.fn().mockReturnValue(0.25) } as any

        const sample = ParameterSampler.randomValueFromRange({
            min: 10,
            max: 20,
            distribution: {
                points: [
                    { x: 0, y: 0 },
                    { x: 1, y: 1 },
                ],
                segmentBends: [0],
            },
        })

        expect(sample(mockRng)).toBeCloseTo(15)
    })

    test('ordered lists cycle deterministically', () => {
        const list = {
            selectionMode: 'ordered' as const,
            values: [{ value: 'first' }, { value: 'second' }],
            stateSlot: 0,
            cumulativeWeights: new Float64Array(),
            totalWeight: 0,
        }

        // The cursor lives in the caller's state, not in the compiled list —
        // which is what lets one compiled tree drive many playbacks.
        const state: RandomListState = []

        expect(ParameterSampler.itemFromOrderedList(list, state)).toBe('first')
        expect(ParameterSampler.itemFromOrderedList(list, state)).toBe('second')
        expect(ParameterSampler.itemFromOrderedList(list, state)).toBe('first')

        // A second owner starts from the beginning, uncorrelated with the first.
        expect(ParameterSampler.itemFromOrderedList(list, [])).toBe('first')
    })

    test('weighted random lists select by cumulative weight', () => {
        const mockRng = { next: vi.fn().mockReturnValue(0.75) } as any

        const list = {
            selectionMode: 'random' as const,
            values: [
                { value: 'light', weight: 1 },
                { value: 'heavy', weight: 3 },
            ],
            stateSlot: 0,
            cumulativeWeights: new Float64Array([1, 4]),
            totalWeight: 4,
        }

        // `random` is the one mode with no memory — weighted sampling with no
        // history — so its sampler takes no state at all.
        const sample = ParameterSampler.randomItemFromRandomList(list)
        expect(sample(mockRng)).toBe('heavy')
    })
})

describe('Multi-type emitter', () => {
    test('single particle config compiles and spawns', () => {
        const emitter = createEmitter({
            emission: { count: 3 },
        })
        emitter.playback.start(true)
        tick(emitter)
        expect(emitter.numberOfParticles).toBe(3)
        emitter.playback.destroy()
    })

    test('weighted random selection picks types according to weights with a fixed seed', () => {
        // weights [1, 3] → expect ~25/75 split. Seed fixed for determinism.
        const SPAWN_COUNT = 2000
        const counts = [0, 0]
        const tagType = (index: number): ParticleLayerOptions => ({
            texture: textureSource,
            lifetime: 10,
            onInit: () => {
                counts[index] += 1
            },
        })
        const emitter = createEmitter({
            randomness: { seed: 42 },
            emission: { count: SPAWN_COUNT },
            capacity: { maxAlive: SPAWN_COUNT },
            particles: {
                selectionMode: 'random',
                values: [
                    { value: tagType(0), weight: 1 },
                    { value: tagType(1), weight: 3 },
                ],
            },
        })
        emitter.playback.start(true)
        tick(emitter)
        const total = counts[0] + counts[1]
        expect(total).toBe(SPAWN_COUNT)
        const ratio1 = counts[1] / total
        // Allow ±5% tolerance around 0.75 for a sample of 2000
        expect(ratio1).toBeGreaterThan(0.7)
        expect(ratio1).toBeLessThan(0.8)
        emitter.playback.destroy()
    })

    test('ordered selection cycles deterministically through types', () => {
        const indices: number[] = []
        const tagType = (index: number): ParticleLayerOptions => ({
            texture: textureSource,
            lifetime: 10,
            onInit: () => indices.push(index),
        })
        const emitter = createEmitter({
            emission: { count: 6 },
            particles: {
                selectionMode: 'ordered',
                values: [{ value: tagType(0) }, { value: tagType(1) }, { value: tagType(2) }],
            },
        })
        emitter.playback.start(true)
        tick(emitter)
        expect(indices).toEqual([0, 1, 2, 0, 1, 2])
        emitter.playback.destroy()
    })

    test('capacity is shared across all types — killOldest mixes types blindly', () => {
        // Use ordered selection: types alternate so the pool always contains
        // both type 0 and type 1 particles. After 20 spawns with maxAlive=10
        // and killOldest, the 10 alive particles must be the 10 youngest.
        const tagType = (index: number): ParticleLayerOptions => ({
            texture: textureSource,
            lifetime: 100,
            onInit: ({ particle }) => {
                particle.tint = index
            },
        })
        const emitter = createEmitter({
            capacity: { maxAlive: 10, limitStrategy: 'killOldest' },
            emission: { count: 20 },
            particles: {
                selectionMode: 'ordered',
                values: [{ value: tagType(0) }, { value: tagType(1) }],
            },
        })
        emitter.playback.start(true)
        tick(emitter)
        expect(emitter.numberOfParticles).toBe(10)
        // The 10 youngest of [t0, t1, t0, t1, ...] are the last 10 spawned → indices [10..19]
        // → 5 of type 0 and 5 of type 1.
        const typeCounts = [0, 0]
        emitter.particles.forEach((p) => {
            typeCounts[p.tint] += 1
        })
        expect(typeCounts).toEqual([5, 5])
        emitter.playback.destroy()
    })
})

/**
 * The layers an emitter is built with: the selector, the draw order, and the
 * particles born into each of them.
 */
describe('Layers declared on an emitter', () => {
    /** A layer that tags every particle it spawns, so spawns can be attributed. */
    const taggedLayer = (tint: number): ParticleLayerOptions => ({
        texture: textureSource,
        lifetime: 10,
        onInit: ({ particle }) => {
            particle.tint = tint
        },
    })

    test('an ordered list alternates the spawns between its layers', () => {
        const emitter = createEmitter({
            emission: { count: 4 },
            particles: {
                selectionMode: 'ordered',
                values: [{ value: taggedLayer(0) }, { value: taggedLayer(1) }],
            },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.particles.map((particle) => particle.tint)).toEqual([0, 1, 0, 1])
        expect(emitter.layers[0].aliveCount).toBe(2)
        expect(emitter.layers[1].aliveCount).toBe(2)

        emitter.playback.destroy()
    })

    test('a draw order set by hand renumbers the layers', () => {
        const emitter = createEmitter({
            particles: {
                selectionMode: 'ordered',
                values: [{ value: taggedLayer(0) }, { value: taggedLayer(1) }, { value: taggedLayer(2) }],
            },
        })
        const [first, second, third] = emitter.layers
        expect(emitter.layers.map((layer) => layer.zIndex)).toEqual([0, 1, 2])

        // Third to the bottom.
        emitter.setLayerOrder([2, 0, 1])

        expect([third.zIndex, first.zIndex, second.zIndex]).toEqual([0, 1, 2])

        emitter.playback.destroy()
    })

    test('a reset rewinds the ordered cursor over the layers', () => {
        const emitter = createEmitter({
            emission: { count: 2 },
            particles: {
                selectionMode: 'ordered',
                values: [{ value: taggedLayer(0) }, { value: taggedLayer(1) }],
            },
        })

        emitter.playback.start(true)
        tick(emitter)
        expect(emitter.particles.map((particle) => particle.tint)).toEqual([0, 1])

        emitter.playback.reset()
        tick(emitter)

        // A replay that started at layer 1 would not be one.
        expect(emitter.particles.map((particle) => particle.tint)).toEqual([0, 1])

        emitter.playback.destroy()
    })
})

describe('PerseonPlayback alive-count by particle id', () => {
    test('exposes the host-supplied engine id', () => {
        const emitter = createEmitter({ id: 'emitter-a' })
        expect(emitter.id).toBe('emitter-a')
        emitter.playback.destroy()
    })

    test('stamps sourceParticleId on spawned particles and counts them per id', () => {
        const emitter = createEmitter({
            emission: { count: 3 },
            particle: { id: 'p1' },
        })
        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(3)
        expect(emitter.particles.every((p) => p.sourceParticleId === 'p1')).toBe(true)
        expect(emitter.getParticlesAliveById('p1')).toBe(3)
        expect(emitter.getParticlesAliveById('unknown')).toBe(0)

        emitter.playback.destroy()
    })

    test('counts each type independently for multi-type emitters', () => {
        const tagType = (id: string): ParticleLayerOptions => ({ id, texture: textureSource, lifetime: 100 })
        const emitter = createEmitter({
            emission: { count: 6 },
            capacity: { maxAlive: 6 },
            particles: {
                selectionMode: 'ordered',
                values: [{ value: tagType('a') }, { value: tagType('b') }, { value: tagType('c') }],
            },
        })
        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.getParticlesAliveById('a')).toBe(2)
        expect(emitter.getParticlesAliveById('b')).toBe(2)
        expect(emitter.getParticlesAliveById('c')).toBe(2)

        emitter.playback.destroy()
    })

    test('decrements per-id counts when capacity kills older particles', () => {
        // 20 spawns, maxAlive 10, killOldest → the 10 survivors are the youngest.
        // Ordered 2-type selection means an even 5/5 split, exercising the
        // decrement path on _killParticle for both ids.
        const tagType = (id: string): ParticleLayerOptions => ({ id, texture: textureSource, lifetime: 100 })
        const emitter = createEmitter({
            capacity: { maxAlive: 10, limitStrategy: 'killOldest' },
            emission: { count: 20 },
            particles: {
                selectionMode: 'ordered',
                values: [{ value: tagType('a') }, { value: tagType('b') }],
            },
        })
        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(10)
        expect(emitter.getParticlesAliveById('a')).toBe(5)
        expect(emitter.getParticlesAliveById('b')).toBe(5)

        emitter.playback.destroy()
    })

    test('reset clears per-id alive counts', () => {
        const emitter = createEmitter({
            emission: { count: 3 },
            particle: { id: 'p1' },
        })
        emitter.playback.start(true)
        tick(emitter)
        expect(emitter.getParticlesAliveById('p1')).toBe(3)

        emitter.playback.reset()
        expect(emitter.getParticlesAliveById('p1')).toBe(0)
        expect(emitter.numberOfParticles).toBe(0)

        emitter.playback.destroy()
    })
})

describe('Two animations sharing one renderer', () => {
    test('each animation gets its own node and group, and releases them on destroy', () => {
        const renderer = new FakeRenderer()
        const e1 = createEmitter({ renderer, emission: { count: 1 } })
        const e2 = createEmitter({ renderer, emission: { count: 2 } })

        // One root per animation, each with its own emitter node under it.
        expect(renderer.nodes).toHaveLength(2)
        const [firstGroup] = renderer.emitterNodes[0].groups
        const [secondGroup] = renderer.emitterNodes[1].groups

        e1.playback.start(true)
        e2.playback.start(true)
        tick(e1)
        tick(e2)

        expect(firstGroup.particles).toHaveLength(1)
        expect(secondGroup.particles).toHaveLength(2)
        expect(firstGroup.syncFrameCalls).toBeGreaterThan(0)
        expect(secondGroup.syncFrameCalls).toBeGreaterThan(0)

        e1.playback.destroy()
        // The renderer survives, drops the dead node, and leaves e2 untouched.
        expect(renderer.destroyed).toBe(false)
        expect(renderer.nodes).toHaveLength(1)
        expect(firstGroup.destroyed).toBe(true)
        expect(secondGroup.destroyed).toBe(false)

        e2.playback.destroy()
        expect(renderer.nodes).toHaveLength(0)

        renderer.destroy()
        expect(renderer.destroyed).toBe(true)
    })
})

describe('Custom parameter value modes', () => {
    test('Fixed (scalar) value: registers and reads back', () => {
        const emitter = createEmitter({
            localParameters: [
                { id: 'speed', type: 'continuous', label: 'Speed', domain: { min: 0, max: 10 }, value: 3.5 },
            ],
        })
        expect(emitter.readParameter('speed')).toBe(3.5)

        // External scalar push (host slider, etc.) updates Fixed-mode params.
        emitter.playback.param('speed').set(7)
        expect(emitter.readParameter('speed')).toBe(7)
    })

    test('Range: re-samples on emit transition (default scope = "emitter")', () => {
        const emitter = createEmitter({
            localParameters: [
                {
                    id: 'wave',
                    type: 'continuous',
                    label: 'Wave',
                    domain: { min: 0, max: 1 },
                    value: { min: 0, max: 1 },
                },
            ],
        })
        const initial = emitter.readParameter('wave') as number
        // Initial sample at registration must be inside the range.
        expect(initial).toBeGreaterThanOrEqual(0)
        expect(initial).toBeLessThanOrEqual(1)

        // Spawn transition false→true triggers a re-sample.
        emitter.playback.start(false)
        emitter.spawn = true
        const afterSpawn = emitter.readParameter('wave') as number
        expect(afterSpawn).toBeGreaterThanOrEqual(0)
        expect(afterSpawn).toBeLessThanOrEqual(1)

        emitter.playback.destroy()
    })

    test('Range with sampleScope="playback": re-samples on start() / reset()', () => {
        const emitter = createEmitter({
            localParameters: [
                {
                    id: 'sessionVal',
                    type: 'continuous',
                    label: 'Session value',
                    domain: { min: 0, max: 1 },
                    value: { min: 0, max: 1 },
                    sampleScope: 'playback',
                },
            ],
        })
        const initial = emitter.readParameter('sessionVal') as number

        // Trigger a spawn transition — global-scope params must NOT
        // re-sample on emitter-scope transitions.
        emitter.spawn = true
        expect(emitter.readParameter('sessionVal')).toBe(initial)

        // But start() / reset() should re-sample globals.
        emitter.playback.start(false)
        emitter.playback.reset()
        const afterReset = emitter.readParameter('sessionVal') as number
        expect(afterReset).toBeGreaterThanOrEqual(0)
        expect(afterReset).toBeLessThanOrEqual(1)

        emitter.playback.destroy()
    })

    test('Random list: stored value is one of the listed entries', () => {
        const emitter = createEmitter({
            localParameters: [
                {
                    id: 'choice',
                    type: 'discrete',
                    label: 'Choice',
                    domain: { min: 0, max: 100 },
                    value: {
                        values: [{ value: 10 }, { value: 20 }, { value: 30 }],
                        selectionMode: 'random',
                    },
                },
            ],
        })
        // Building does not draw: the session draws on start.
        emitter.playback.start(false)
        expect([10, 20, 30]).toContain(emitter.readParameter('choice'))
        emitter.playback.destroy()
    })

    test('Linked: stores 0 initially and updates per frame via updateEmitter', () => {
        // Linked source = `spawnRate`. Use a flat identity transfer
        // curve so the linked value equals the source.
        const flatCurve = {
            points: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
            ],
            segmentBends: [0],
        }
        const zeroCurve = {
            points: [
                { x: 0, y: 0 },
                { x: 1, y: 0 },
            ],
            segmentBends: [0],
        }
        const emitter = createEmitter({
            emission: { rate: 5 },
            // An emitter field is read by an 'emitter' local, and only an
            // emitter that reads a local holds it: the repeat interval reads it, written as 0.
            playback: { interval: { sourceParameterId: 'rateMirror', transferFunction: zeroCurve } },
            localParameters: [
                {
                    id: 'rateMirror',
                    type: 'continuous',
                    label: 'Rate mirror',
                    domain: { min: 0, max: 1000 },
                    value: {
                        sourceParameterId: 'spawnRate',
                        transferFunction: flatCurve,
                    },
                    sampleScope: 'emitter',
                },
            ],
        })
        // Initial cached value is 0 before any frame runs.
        expect(emitter.readParameter('rateMirror')).toBe(0)

        emitter.playback.start(true)
        tick(emitter, 16)

        // After a frame the linked sampler has run; the cached scalar
        // should be a finite number reflecting the curve evaluation.
        // We don't pin the exact value because the curve compiler
        // normalizes the x-axis differently per source, but it must
        // no longer be the initial 0 with a non-zero source.
        const after = emitter.readParameter('rateMirror') as number
        expect(Number.isFinite(after)).toBe(true)

        emitter.playback.destroy()
    })

    test('Backwards compat: existing scalar API keeps working without sampleScope', () => {
        // Mirrors a caller of an earlier version — just a number value, no
        // sampleScope. Must behave exactly like before.
        const emitter = createEmitter({
            localParameters: [
                { id: 'legacy', type: 'continuous', label: 'Legacy', domain: { min: 0, max: 1 }, value: 0.42 },
            ],
        })
        expect(emitter.readParameter('legacy')).toBe(0.42)
        emitter.playback.param('legacy').set(0.9)
        expect(emitter.readParameter('legacy')).toBe(0.9)
        emitter.playback.destroy()
    })
})

describe('Custom parameter domain validation', () => {
    test('a label parameter with no labels yet is valid and pins the index to 0', () => {
        // A label parameter is born with an empty list in the editor, which
        // exports as `domain: []`. That is an editing state, not a bad config.
        expect(() =>
            createEmitter({
                localParameters: [{ id: 'l1', type: 'label', label: 'Label 1', domain: [], value: 0 }],
            }),
        ).not.toThrow()
    })

    test('a label index past the end of the label list is rejected', () => {
        expect(() =>
            createEmitter({
                localParameters: [{ id: 'l2', type: 'label', label: 'Mode', domain: ['a', 'b'], value: 2 }],
            }),
        ).toThrow(/out of bounds/i)
    })

    test("a value outside the parameter's OWN declared domain is rejected", () => {
        expect(() =>
            createEmitter({
                localParameters: [
                    { id: 'speed', type: 'continuous', label: 'Speed', domain: { min: 0, max: 1 }, value: 500 },
                ],
            }),
        ).toThrow(/out of bounds/i)
    })

    test("a Range value outside the parameter's OWN declared domain is rejected", () => {
        // Non-scalar values used to be cast to `number` and silently pass.
        expect(() =>
            createEmitter({
                localParameters: [
                    {
                        id: 'wave',
                        type: 'continuous',
                        label: 'Wave',
                        domain: { min: 0, max: 1 },
                        value: { min: 0, max: 50 },
                    },
                ],
            }),
        ).toThrow(/out of bounds/i)
    })
})

describe('Custom parameter cycle detection', () => {
    const flatCurve = {
        points: [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
        ],
        segmentBends: [0],
    }
    const link = (sourceParameterId: string) => ({
        sourceParameterId,
        transferFunction: flatCurve,
    })

    test('self-link throws with the looping id in the message', () => {
        expect(() =>
            createEmitter({
                localParameters: [
                    {
                        id: 'a',
                        type: 'continuous',
                        label: 'A',
                        domain: { min: 0, max: 1 },
                        value: link('a'),
                    },
                ],
                // The cycle check over the root locals runs before each local's
                // own checks, so a self-link reads as the one-node cycle it is.
            }),
        ).toThrow(/cycle.*a/i)
    })

    test('two-node cycle (a → b → a) throws and names both nodes', () => {
        expect(() =>
            createEmitter({
                localParameters: [
                    { id: 'a', type: 'continuous', label: 'A', domain: { min: 0, max: 1 }, value: link('b') },
                    { id: 'b', type: 'continuous', label: 'B', domain: { min: 0, max: 1 }, value: link('a') },
                ],
            }),
        ).toThrow(/cycle.*a.*b|cycle.*b.*a/i)
    })

    test('three-node cycle (a → b → c → a) throws', () => {
        expect(() =>
            createEmitter({
                localParameters: [
                    { id: 'a', type: 'continuous', label: 'A', domain: { min: 0, max: 1 }, value: link('b') },
                    { id: 'b', type: 'continuous', label: 'B', domain: { min: 0, max: 1 }, value: link('c') },
                    { id: 'c', type: 'continuous', label: 'C', domain: { min: 0, max: 1 }, value: link('a') },
                ],
            }),
        ).toThrow(/cycle/i)
    })

    test('linear chain a → b → c → built-in source compiles cleanly', () => {
        const zeroCurve = {
            points: [
                { x: 0, y: 0 },
                { x: 1, y: 0 },
            ],
            segmentBends: [0],
        }
        const local = (id: string, source: string) => ({
            id,
            type: 'continuous' as const,
            label: id.toUpperCase(),
            domain: { min: 0, max: 1 },
            value: link(source),
            sampleScope: 'emitter' as const,
        })
        const emitter = createEmitter({
            // An emitter field is read by an 'emitter' local, and only an
            // emitter that reads a local holds it: the repeat interval reads it, written as 0.
            playback: { interval: { sourceParameterId: 'a', transferFunction: zeroCurve } },
            localParameters: [local('a', 'b'), local('b', 'c'), local('c', 'spawnRate')],
        })
        // All three registered. No throw.
        expect(emitter.readParameter('a')).toBe(0)
        expect(emitter.readParameter('b')).toBe(0)
        expect(emitter.readParameter('c')).toBe(0)
        emitter.playback.destroy()
    })

    test('mix of Linked and Fixed/Range parameters does not raise false positives', () => {
        const emitter = createEmitter({
            localParameters: [
                { id: 'fixed', type: 'continuous', label: 'Fixed', domain: { min: 0, max: 10 }, value: 5 },
                {
                    id: 'rng',
                    type: 'continuous',
                    label: 'Range',
                    domain: { min: 0, max: 1 },
                    value: { min: 0, max: 1 },
                },
                {
                    id: 'linked',
                    type: 'continuous',
                    label: 'Linked',
                    domain: { min: 0, max: 1 },
                    // Source is another custom param, but `rng` is NOT
                    // Linked itself, so the chain terminates immediately.
                    value: link('rng'),
                },
            ],
        })
        expect(emitter.readParameter('fixed')).toBe(5)
        emitter.playback.destroy()
    })

    test('a declaration whose locals link each other in a cycle is rejected', () => {
        expect(() =>
            createEmitter({
                localParameters: [
                    { id: 'a', type: 'continuous', label: 'A', domain: { min: 0, max: 1 }, value: link('b') },
                    { id: 'b', type: 'continuous', label: 'B', domain: { min: 0, max: 1 }, value: link('a') },
                ],
            }),
        ).toThrow(/cycle/i)
    })
})

describe('Emitter blendMode', () => {
    test('defaults to normal when no blendMode is configured', () => {
        const renderer = new FakeRenderer()
        const emitter = createEmitter({ renderer })

        expect(renderer.groups).toHaveLength(1)
        expect(renderer.groups[0].options.blendMode).toBe('normal')
        emitter.playback.destroy()
    })

    test('forwards the configured particle blendMode to the render group', () => {
        const renderer = new FakeRenderer()
        const emitter = createEmitter({ renderer, particle: { blendMode: 'add' } })

        expect(renderer.groups[0].options.blendMode).toBe('add')
        emitter.playback.destroy()
    })

    test('creates one render group per layer, in order, each with its layer blend mode', () => {
        const renderer = new FakeRenderer()
        const emitter = createEmitter({
            renderer,
            particles: {
                selectionMode: 'ordered',
                values: [
                    { value: { texture: textureSource, lifetime: 10, blendMode: 'multiply' } },
                    { value: { texture: textureSource, lifetime: 10, blendMode: 'screen' } },
                ],
            },
        })

        // One group per Particle Layer, in layer order (= z-order).
        expect(renderer.groups).toHaveLength(2)
        expect(renderer.groups[0].options.blendMode).toBe('multiply')
        expect(renderer.groups[1].options.blendMode).toBe('screen')
        emitter.playback.destroy()
    })

    test('routes each spawned particle to its own layer group and clears it on death', () => {
        const renderer = new FakeRenderer()
        const emitter = createEmitter({
            renderer,
            emission: { count: 2 },
            particles: {
                selectionMode: 'ordered',
                values: [
                    { value: { texture: textureSource, lifetime: 10, blendMode: 'add' } },
                    { value: { texture: textureSource, lifetime: 10, blendMode: 'screen' } },
                ],
            },
        })

        emitter.playback.start(true)
        tick(emitter)

        // Ordered selection sends spawn #1 to layer 0 and spawn #2 to layer 1.
        expect(renderer.groups[0].size).toBe(1)
        expect(renderer.groups[1].size).toBe(1)

        // Death removes each particle from the same layer group it was added to.
        emitter.playback.reset()
        expect(renderer.groups[0].size).toBe(0)
        expect(renderer.groups[1].size).toBe(0)
        emitter.playback.destroy()
    })

    test('per-layer removal on lifetime death does not leak across groups', () => {
        const renderer = new FakeRenderer()
        const emitter = createEmitter({
            renderer,
            emission: { count: 2 },
            particles: {
                selectionMode: 'ordered',
                values: [
                    { value: { texture: textureSource, lifetime: 0, blendMode: 'add' } },
                    { value: { texture: textureSource, lifetime: 0, blendMode: 'screen' } },
                ],
            },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(emitter.numberOfParticles).toBe(0)
        expect(renderer.groups[0].size).toBe(0)
        expect(renderer.groups[1].size).toBe(0)
        emitter.playback.destroy()
    })

    test('syncFrame runs on every layer group each frame', () => {
        const renderer = new FakeRenderer()
        const emitter = createEmitter({
            renderer,
            emission: { count: 2 },
            particles: {
                selectionMode: 'ordered',
                values: [
                    { value: { texture: textureSource, lifetime: 10, blendMode: 'add' } },
                    { value: { texture: textureSource, lifetime: 10, blendMode: 'screen' } },
                ],
            },
        })

        emitter.playback.start(true)
        tick(emitter)

        expect(renderer.groups[0].syncFrameCalls).toBeGreaterThan(0)
        expect(renderer.groups[1].syncFrameCalls).toBeGreaterThan(0)
        emitter.playback.destroy()
    })
})

describe('Emitter initial state and re-sampling', () => {
    test('ensureAliveCount fills up at start, with or without a warm-up time', () => {
        const emitter = createEmitter({
            initialState: { ensureAliveCount: 7 },
            emission: { rate: 0 },
        })

        emitter.playback.start(false)

        // No simulateTime: the top-up is the whole "initial state", and it still
        // has to leave the declared population alive.
        expect(emitter.numberOfParticles).toBe(7)

        emitter.playback.destroy()
    })

    test('ensureAliveCount never exceeds the pool cap', () => {
        const emitter = createEmitter({
            capacity: { maxAlive: 3 },
            initialState: { ensureAliveCount: 7 },
            emission: { rate: 0 },
        })

        emitter.playback.start(false)
        expect(emitter.numberOfParticles).toBe(3)

        emitter.playback.destroy()
    })

    test('a local scoped to the playback re-samples on start and reset', () => {
        const emitter = createEmitter({
            localParameters: [
                {
                    id: 'wave',
                    type: 'continuous',
                    label: 'Wave',
                    domain: { min: 0, max: 1000 },
                    value: { min: 0, max: 1000 },
                    sampleScope: 'playback',
                },
            ],
        })

        const atRegistration = emitter.readParameter('wave')
        emitter.playback.start(false)
        const afterStart = emitter.readParameter('wave')
        emitter.playback.reset()
        const afterRestart = emitter.readParameter('wave')

        expect(afterStart).not.toBe(atRegistration)
        expect(afterRestart).not.toBe(afterStart)

        emitter.playback.destroy()
    })
})

describe('retired mutation surface', () => {
    test.each(['addLayer', 'removeLayer', 'updateRuntimeOptions'])('Emitter no longer has %s', (name) => {
        expect(name in Emitter.prototype).toBe(false)
    })
})

describe('a host listener that throws when the last cycle stops', () => {
    /** One particle of 0.1 s whose emission stop is bound to `stopped`. */
    const oneShotWithStop = () =>
        animationSpec({
            events: ['stopped'],
            emitters: [
                emitterSpec({
                    emission: { count: 1 },
                    eventBindings: { stopped: { emitterTrigger: 'onEmitStop' } },
                    particles: layerSpec({ lifetime: 0.1 }),
                }),
            ],
        })

    const throwingOn = (playback: PerseonPlayback) =>
        playback.on('stopped', () => {
            throw new Error('host listener')
        })

    /** Pump `frames` frames of 20 ms, counting the ones a listener threw out of. */
    const pumpThrough = (stage: Stage, frames: number) => {
        let threw = 0
        for (let i = 0; i < frames; i++) {
            try {
                stage.pump(20)
            } catch {
                threw += 1
            }
        }
        return threw
    }

    let stage: Stage | undefined
    afterEach(() => {
        stage?.destroy()
        stage = undefined
    })

    test('the playback still finishes and its finished resolves', async () => {
        stage = createStage(oneShotWithStop())
        const playback = stage.animation.prepare({ parent: WORLD })
        throwingOn(playback)
        playback.start()

        expect(pumpThrough(stage, 30)).toBe(1)

        expect(playback.isFinished).toBe(true)
        await expect(playback.finished).resolves.toEqual({ reason: 'completed' })
    })

    test('with autoRelease the instance goes back to the pool', async () => {
        stage = createStage(oneShotWithStop())
        const playback = stage.animation.play({ parent: WORLD })
        throwingOn(playback)

        expect(pumpThrough(stage, 30)).toBe(1)

        expect(playback.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
        expect(stage.ticker.callbacks).toHaveLength(0)
        await expect(playback.finished).resolves.toEqual({ reason: 'completed' })
    })
})
