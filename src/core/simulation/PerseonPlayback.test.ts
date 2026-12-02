import { afterEach, describe, expect, test, vi } from 'vitest'
import { PerseonPlayback } from './PerseonPlayback'
import { FakeRenderer, createTestEmitters } from '../testing'
import { SeededRNG } from '../utils/SeededRNG'
import type { CustomParameterOption, PointForceConfig } from '../types'

const textureSource = '__test_texture__'

const burstEmitter = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    emission: { count: 1 },
    particles: { texture: textureSource, lifetime: 100 },
    ...overrides,
})

const pointForce = (overrides: Partial<PointForceConfig> = {}): PointForceConfig => ({
    id: 'force',
    name: 'Force',
    position: { x: 100, y: 0 },
    mode: 'attract',
    strength: 200,
    radius: 200,
    falloff: 'none',
    enabled: true,
    ...overrides,
})

describe('PerseonPlayback as an animation of emitters', () => {
    test('creates one emitter per declared entry, addressable by id', () => {
        const [first] = createTestEmitters([burstEmitter('a'), burstEmitter('b')])
        const engine = first.playback

        expect(engine.emitters).toHaveLength(2)
        expect(engine.getEmitter('a')).toBe(engine.emitters[0])
        expect(engine.getEmitter('b')).toBe(engine.emitters[1])
        expect(engine.getEmitter('missing')).toBeUndefined()

        engine.destroy()
    })

    test('each emitter gets its own render node, so visibility is per emitter', () => {
        const renderer = new FakeRenderer()
        const [a, b] = createTestEmitters([burstEmitter('a'), burstEmitter('b')], { renderer })

        // One root for the playback, one child under it per emitter.
        expect(renderer.nodes).toHaveLength(1)
        expect(renderer.emitterNodes).toHaveLength(2)
        expect(renderer.emitterNodes[0].visible).toBe(true)

        a.visible = false
        expect(renderer.emitterNodes[0].visible).toBe(false)
        expect(renderer.emitterNodes[1].visible).toBe(true)

        b.playback.destroy()
    })

    test('one start / update drives every emitter, and counters aggregate', () => {
        const [a] = createTestEmitters([
            burstEmitter('a', { emission: { count: 2 } }),
            burstEmitter('b', { emission: { count: 3 } }),
        ])
        const engine = a.playback

        engine.start(true)
        engine.update(1000)

        expect(engine.emitters[0].numberOfParticles).toBe(2)
        expect(engine.emitters[1].numberOfParticles).toBe(3)
        expect(engine.numberOfParticles).toBe(5)

        engine.destroy()
    })

    test('alive counts by particle id sum across emitters', () => {
        const [a] = createTestEmitters([
            burstEmitter('a', {
                emission: { count: 2 },
                particles: { id: 'spark', texture: textureSource, lifetime: 100 },
            }),
            burstEmitter('b', {
                emission: { count: 1 },
                particles: { id: 'spark', texture: textureSource, lifetime: 100 },
            }),
        ])
        const engine = a.playback

        engine.start(true)
        engine.update(1000)

        expect(engine.getParticlesAliveById('spark')).toBe(3)
        expect(engine.getParticlesAliveById('smoke')).toBe(0)

        engine.destroy()
    })

    test('regions, forces and global parameters are declared once and shared', () => {
        const [a] = createTestEmitters(
            [
                burstEmitter('a', {
                    particles: {
                        texture: textureSource,
                        lifetime: 100,
                        externalForces: { pointForceFactors: { force: 1 } },
                        kill: { regionId: 'r1', behavior: 'outside' },
                    },
                }),
                burstEmitter('b', {
                    particles: {
                        texture: textureSource,
                        lifetime: 100,
                        externalForces: { pointForceFactors: { force: 1 } },
                        kill: { regionId: 'r1', behavior: 'outside' },
                    },
                }),
            ],
            {
                regions: [{ id: 'r1', area: { center: { x: 0, y: 0 }, width: 1000, height: 1000 } }],
                pointForces: [pointForce()],
                externalForces: { gravity: 10 },
                globalParameters: [
                    { id: 'speed', type: 'continuous', label: 'Speed', domain: { min: 0, max: 10 }, value: 3.5 },
                ],
            },
        )
        const engine = a.playback
        const [first, second] = engine.emitters

        engine.start(true)
        engine.update(1000)

        // The single point force reaches particles of both emitters…
        expect(first.particles[0].velocityX).toBeCloseTo(200)
        expect(second.particles[0].velocityX).toBeCloseTo(200)
        // …as does the single gravity value…
        expect(first.gravity).toBe(10)
        expect(second.gravity).toBe(10)
        // …and both resolve the same global parameter.
        expect(first.readParameter('speed')).toBe(3.5)
        expect(second.readParameter('speed')).toBe(3.5)
        // Removing the force clears it from every emitter's live particles.
        engine.removePointForce('force')
        expect(first.particles[0].pointForceFactors.size).toBe(0)
        expect(second.particles[0].pointForceFactors.size).toBe(0)

        engine.destroy()
    })

    // Format 2: globals and locals share one set of names, so a local
    // can no longer shadow a global; the same name in both is a load error.
    test('a local and a global with the same id are rejected', () => {
        expect(() =>
            createTestEmitters([burstEmitter('a'), burstEmitter('b')], {
                globalParameters: [
                    { id: 'speed', type: 'continuous', label: 'Speed', domain: { min: 0, max: 10 }, value: 9 },
                ],
                localParameters: [
                    { id: 'speed', type: 'continuous', label: 'Speed', domain: { min: 0, max: 10 }, value: 1 },
                ],
            }),
        ).toThrow(/speed/)
    })

    test('every emitter of the animation shares one clock', () => {
        const [a] = createTestEmitters([burstEmitter('a'), burstEmitter('b')])
        const engine = a.playback

        engine.start(true)
        engine.update(1000)

        expect(engine.elapsedTotal).toBeCloseTo(1)
        expect(engine.emitters[0].elapsedTotal).toBe(engine.elapsedTotal)
        expect(engine.emitters[1].elapsedTotal).toBe(engine.elapsedTotal)

        engine.destroy()
    })

    test('playback is animation-wide: pause detaches one ticker subscription', () => {
        const renderer = new FakeRenderer()
        const [a] = createTestEmitters([burstEmitter('a'), burstEmitter('b')], { renderer })
        const engine = a.playback

        engine.start(true)
        expect(renderer.ticker.callbacks).toHaveLength(1)

        engine.pause()
        expect(engine.isPaused).toBe(true)
        expect(renderer.ticker.callbacks).toHaveLength(0)

        engine.start(true)
        expect(renderer.ticker.callbacks).toHaveLength(1)

        engine.stop()
        expect(engine.isRunning).toBe(false)
        expect(engine.numberOfParticles).toBe(0)

        engine.destroy()
    })
})

describe('PerseonPlayback layers', () => {
    test('one render group per layer, in declaration order, with its own blend mode', () => {
        const renderer = new FakeRenderer()
        const [emitter] = createTestEmitters(
            [
                {
                    id: 'a',
                    emission: { count: 2 },
                    particles: {
                        selectionMode: 'ordered',
                        values: [
                            { value: { id: 'back', texture: textureSource, lifetime: 100, blendMode: 'normal' } },
                            { value: { id: 'front', texture: textureSource, lifetime: 100, blendMode: 'add' } },
                        ],
                    },
                },
            ],
            { renderer },
        )

        const node = renderer.emitterNodes[0]
        expect(node.groups).toHaveLength(2)
        expect(node.groups[0].options.blendMode).toBe('normal')
        expect(node.groups[1].options.blendMode).toBe('add')

        expect(emitter.layers.map((layer) => layer.id)).toEqual(['back', 'front'])
        expect(emitter.layers.map((layer) => layer.zIndex)).toEqual([0, 1])

        emitter.playback.start(true)
        emitter.playback.update(1000)

        // `ordered` selection spawns one particle into each layer.
        expect(emitter.layers[0].aliveCount).toBe(1)
        expect(emitter.layers[1].aliveCount).toBe(1)
        expect(emitter.getParticlesAliveById('back')).toBe(1)

        emitter.playback.destroy()
    })

    test('layers can be re-sequenced in place, without touching their particles', () => {
        const renderer = new FakeRenderer()
        const [emitter] = createTestEmitters(
            [
                {
                    id: 'a',
                    emission: { count: 2 },
                    particles: {
                        selectionMode: 'ordered',
                        values: [
                            { value: { id: 'back', texture: textureSource, lifetime: 100 } },
                            { value: { id: 'front', texture: textureSource, lifetime: 100 } },
                        ],
                    },
                },
            ],
            { renderer },
        )

        emitter.playback.start(true)
        emitter.playback.update(1000)

        const node = renderer.emitterNodes[0]
        const backGroup = node.groups[0]

        emitter.setLayerOrder([1, 0])

        expect(emitter.layers[0].zIndex).toBe(1)
        expect(emitter.layers[1].zIndex).toBe(0)
        expect(node.groups[1]).toBe(backGroup)
        // Reordering is a draw-order change only: nothing is respawned.
        expect(emitter.numberOfParticles).toBe(2)
        expect(emitter.layers[0].aliveCount).toBe(1)

        emitter.playback.destroy()
    })
})

describe('PerseonPlayback animation-scope randomness and validation', () => {
    test('a seeded animation replays its playback locals, an unseeded one does not', () => {
        const rangeParameter: CustomParameterOption = {
            id: 'wave',
            type: 'continuous',
            label: 'Wave',
            domain: { min: 0, max: 1000 },
            value: { min: 0, max: 1000 },
        }

        const [seeded] = createTestEmitters([burstEmitter('a')], {
            randomness: { seed: 4242 },
            localParameters: [rangeParameter],
        })
        const seededEngine = seeded.playback
        seededEngine.start(false)
        const firstRun = seededEngine.param('wave').current
        seededEngine.reset()

        expect(seededEngine.param('wave').current).toBe(firstRun)
        seededEngine.destroy()

        const [unseeded] = createTestEmitters([burstEmitter('a')], {
            localParameters: [rangeParameter],
        })
        const unseededEngine = unseeded.playback
        unseededEngine.start(false)
        const beforeReset = unseededEngine.param('wave').current
        unseededEngine.reset()

        expect(unseededEngine.param('wave').current).not.toBe(beforeReset)
        unseededEngine.destroy()
    })

    /** One animation, one sample list per emitter, all emitters configured alike. */
    const animationOf = (ids: string[], seed?: number) => {
        const samples: Record<string, number[]> = {}
        ids.forEach((id) => {
            samples[id] = []
        })
        const emitters = createTestEmitters(
            ids.map((id) => ({
                id,
                emission: { count: 3 },
                particles: {
                    texture: textureSource,
                    lifetime: { min: 2, max: 4 },
                    onInit: ({ particle }) => {
                        samples[id].push(particle.lifetime)
                    },
                },
            })),
            seed === undefined ? {} : { randomness: { seed } },
        )
        return { engine: emitters[0].playback, samples }
    }

    const runAnimation = (ids: string[], seed?: number) => {
        const { engine, samples } = animationOf(ids, seed)
        engine.start(true)
        engine.update(1000)
        const collected = Object.fromEntries(ids.map((id) => [id, [...samples[id]]]))
        engine.destroy()
        return collected
    }

    test('siblings of a seeded animation run their own stream, and each one replays', () => {
        const { engine, samples } = animationOf(['a', 'b'], 4242)

        engine.start(true)
        engine.update(1000)
        const firstA = [...samples.a]
        const firstB = [...samples.b]

        // Sharing the animation seed verbatim would make these identical, which
        // reads as an obvious visual correlation between two emitters.
        expect(firstA).not.toEqual(firstB)

        samples.a.length = 0
        samples.b.length = 0
        engine.reset()
        engine.update(1000)

        expect(samples.a).toEqual(firstA)
        expect(samples.b).toEqual(firstB)

        engine.destroy()
    })

    test('changing the animation seed changes every emitter that inherits', () => {
        const first = runAnimation(['a', 'b'], 4242)
        const second = runAnimation(['a', 'b'], 9999)

        expect(second.a).not.toEqual(first.a)
        expect(second.b).not.toEqual(first.b)
    })

    test('a derived seed follows the emitter id, not its position', () => {
        const straight = runAnimation(['a', 'b'], 4242)
        const reversed = runAnimation(['b', 'a'], 4242)

        expect(reversed.a).toEqual(straight.a)
        expect(reversed.b).toEqual(straight.b)
    })

    test('an unseeded animation does not replay', () => {
        const { engine, samples } = animationOf(['a'])

        engine.start(true)
        engine.update(1000)
        const firstRun = [...samples.a]

        samples.a.length = 0
        engine.reset()
        engine.update(1000)

        expect(samples.a).not.toEqual(firstRun)
        // Each session runs on a variation seed of its own, which `seed` does not show.
        expect(engine.seed).toBeUndefined()

        engine.destroy()
    })

    // Each emitter derives its own seed from its id when its session begins; the
    // test checks it through what is born.
    test('a derived seed is stable per id and does not depend on the siblings', () => {
        const [only] = createTestEmitters([burstEmitter('a')], { randomness: { seed: 4242 } })
        expect(only.playback.seed).toBe(4242)
        only.playback.destroy()

        const alone = runAnimation(['a'], 4242)
        const withSibling = runAnimation(['a', 'b'], 4242)

        expect(withSibling.a).toEqual(alone.a)
        expect(withSibling.b).not.toEqual(alone.a)
    })
})

describe('PerseonPlayback performance is inherited, and capped by the animation', () => {
    test('an emitter with no override runs at the animation rate', () => {
        const [a] = createTestEmitters([burstEmitter('a')], { performance: { maxUpdateRate: 30 } })

        // Before: the emitter's getter returned the effective one.
        expect(a.effectiveMaxUpdateRate).toBe(30)

        // Lowering the animation rate follows through to the emitter…
        a.playback.maxUpdateRate = 10
        expect(a.effectiveMaxUpdateRate).toBe(10)

        a.playback.destroy()
    })

    test('an emitter may run slower than the animation, never faster', () => {
        const [slower, faster] = createTestEmitters(
            [
                burstEmitter('slower', { performance: { maxUpdateRate: 20 } }),
                burstEmitter('faster', { performance: { maxUpdateRate: 240 } }),
            ],
            { performance: { maxUpdateRate: 60 } },
        )

        // Before: the emitter's getter returned the effective one.
        expect(slower.effectiveMaxUpdateRate).toBe(20)
        // The animation gates before the emitter does, so a higher rate is fiction.
        expect(faster.effectiveMaxUpdateRate).toBe(60)

        // Dropping the animation rate below an override clamps that emitter too.
        slower.playback.maxUpdateRate = 12
        expect(slower.effectiveMaxUpdateRate).toBe(12)
        expect(faster.effectiveMaxUpdateRate).toBe(12)

        slower.playback.destroy()
    })

    test('the animation rate actually drives the simulation step', () => {
        const [a] = createTestEmitters([burstEmitter('a', { emission: { rate: 1000 } })], {
            performance: { maxUpdateRate: 240 },
        })
        const engine = a.playback

        engine.start(true)
        // Four host frames at 1/240 s each: at 240 Hz every one of them is a step.
        for (let frame = 0; frame < 4; frame++) engine.update(1000 / 240)

        expect(a.numberOfParticles).toBeGreaterThanOrEqual(4)

        engine.destroy()
    })

    test('an emitter spends its own warm-up ticks, not its siblings', () => {
        const [capped, uncapped] = createTestEmitters([
            burstEmitter('capped', {
                emission: { rate: 100 },
                initialState: { simulateTime: 5 },
                performance: { warmUpMaxTicks: 3 },
            }),
            burstEmitter('uncapped', {
                emission: { rate: 100 },
                initialState: { simulateTime: 5 },
                performance: { warmUpMaxTicks: 1000 },
            }),
        ])

        capped.playback.start(true)

        // 3 ticks of 1/60 s at 100/s ≈ 5 particles, not the ~500 of a full 5 s.
        expect(capped.numberOfParticles).toBeLessThan(20)
        expect(uncapped.numberOfParticles).toBeGreaterThan(400)

        capped.playback.destroy()
    })
})

describe('PerseonPlayback finish detection', () => {
    // "Nothing is alive" alone is true in four places that are not the end (the
    // start delay, the gap between repeats, an out-of-phase emitter, and one
    // that never armed a cycle), so each one gets a test.
    test('is not finished before the first spawn', () => {
        const [a] = createTestEmitters([burstEmitter('a', { emission: { count: 2 } })])
        const playback = a.playback

        expect(playback.numberOfParticles).toBe(0)
        expect(playback.isFinished).toBe(false)

        playback.start(true)
        expect(playback.isFinished).toBe(false)

        playback.destroy()
    })

    test('is not finished while a startDelay is still counting down', () => {
        const [a] = createTestEmitters([
            burstEmitter('a', {
                emission: { count: 2 },
                particles: { texture: textureSource, lifetime: 0.1 },
                playback: { startDelay: 5 },
            }),
        ])
        const playback = a.playback

        playback.start(true)
        playback.update(1000)

        expect(playback.numberOfParticles).toBe(0)
        expect(playback.isFinished).toBe(false)

        playback.destroy()
    })

    // The sharpest false positive: with a lifetime shorter than the gap, every
    // particle is dead while two more bursts are still pending.
    test('is not finished in the gap between repeats', () => {
        const [a] = createTestEmitters([
            burstEmitter('a', {
                emission: { count: 4 },
                particles: { texture: textureSource, lifetime: 0.2 },
                playback: { repeat: 2, interval: 2 },
            }),
        ])
        const playback = a.playback

        // A burst is born with the whole step as its age: a step shorter than the lifetime leaves it alive.
        playback.start(true)
        playback.update(100)
        expect(playback.numberOfParticles).toBe(4)

        // Past the particles' lifetime, well inside the gap.
        playback.update(500)
        expect(playback.numberOfParticles).toBe(0)
        expect(playback.isFinished).toBe(false)

        playback.destroy()
    })

    test('is not finished while a sibling emitter has not started yet', () => {
        const [a] = createTestEmitters([
            burstEmitter('a', {
                emission: { count: 2 },
                particles: { texture: textureSource, lifetime: 0.2 },
            }),
            burstEmitter('b', {
                emission: { count: 2 },
                particles: { texture: textureSource, lifetime: 0.2 },
                playback: { startDelay: 5 },
            }),
        ])
        const playback = a.playback

        playback.start(true)
        playback.update(1000)
        playback.update(500)

        // `a` is spent and its particles are gone; `b` has not opened yet.
        expect(playback.emitters[0].isExhausted).toBe(true)
        expect(playback.numberOfParticles).toBe(0)
        expect(playback.isFinished).toBe(false)

        playback.destroy()
    })

    test('finishes once emission is spent and the last particle dies', () => {
        const [a] = createTestEmitters([
            burstEmitter('a', {
                emission: { count: 3 },
                particles: { texture: textureSource, lifetime: 0.2 },
            }),
        ])
        const playback = a.playback

        // Born with the whole step as their age: a step shorter than the lifetime leaves them alive.
        playback.start(true)
        playback.update(100)

        // Emission is over, but the particles are not.
        expect(playback.emitters[0].isExhausted).toBe(true)
        expect(playback.numberOfParticles).toBe(3)
        expect(playback.isFinished).toBe(false)

        playback.update(500)

        expect(playback.numberOfParticles).toBe(0)
        expect(playback.isFinished).toBe(true)

        playback.destroy()
    })

    // The thruster: a rate cycle with no duration never runs out, so a host that
    // awaited this playback would wait forever. That is by design — it ends when
    // the host stops it.
    test('never finishes while an emitter emits endlessly', () => {
        const [a] = createTestEmitters([
            {
                id: 'a',
                emission: { rate: 10 },
                particles: { texture: textureSource, lifetime: 0.05 },
            },
        ])
        const playback = a.playback

        playback.start(true)
        playback.update(1000)
        playback.update(1000)

        expect(playback.emitters[0].isExhausted).toBe(false)
        expect(playback.isFinished).toBe(false)

        playback.destroy()
    })

    test('a host switching emission off is not exhaustion', () => {
        const [a] = createTestEmitters([
            {
                id: 'a',
                emission: { rate: 10 },
                particles: { texture: textureSource, lifetime: 0.05 },
            },
        ])
        const playback = a.playback

        playback.start(true)
        playback.update(1000)
        a.spawn = false
        playback.update(1000)

        // Nothing alive and nothing emitting, but the host can open it again.
        expect(playback.numberOfParticles).toBe(0)
        expect(playback.isFinished).toBe(false)

        playback.destroy()
    })

    // The trap the first implementation fell into: "spawn is off, the cycle is
    // finite, no repeats left" is equally true of a cycle the machine ran out
    // and one a host just closed. Only the machine's own completion is final.
    test('a host closing a FINITE cycle is not exhaustion either', () => {
        const [a] = createTestEmitters([
            {
                id: 'a',
                emission: { rate: 10, duration: 5 },
                particles: { texture: textureSource, lifetime: 0.05 },
            },
        ])
        const playback = a.playback
        const results: string[] = []
        playback.onFinished((result) => results.push(result.reason))

        playback.start(true)
        playback.update(1000)

        // One second into a five second cycle.
        a.spawn = false
        playback.update(1000)

        expect(a.isExhausted).toBe(false)
        expect(playback.numberOfParticles).toBe(0)
        expect(playback.isFinished).toBe(false)
        expect(results).toEqual([])

        // Re-opened, it emits again — which a spent emitter could not do. Its first particle is born at the
        // start of the step, and lives through a step shorter than its lifetime.
        a.spawn = true
        playback.update(30)
        expect(playback.numberOfParticles).toBeGreaterThan(0)

        playback.destroy()
    })

    test('a host closing an emitter inside its startDelay is not exhaustion', () => {
        const [a] = createTestEmitters([
            burstEmitter('a', {
                emission: { count: 2 },
                particles: { texture: textureSource, lifetime: 0.2 },
                playback: { startDelay: 5 },
            }),
        ])
        const playback = a.playback

        playback.start(true)
        playback.update(1000)
        a.spawn = false
        playback.update(1000)

        // Not a single particle has ever spawned.
        expect(a.isExhausted).toBe(false)
        expect(playback.isFinished).toBe(false)

        playback.destroy()
    })

    // An emitter with neither a count nor a rate has no cycle to run out, so
    // "not exhausted" would hold the whole animation open forever.
    test('an emitter that can never emit is exhausted as soon as it is armed', () => {
        const [a, b] = createTestEmitters([
            burstEmitter('a', {
                emission: { count: 2 },
                particles: { texture: textureSource, lifetime: 0.2 },
            }),
            { id: 'b', particles: { texture: textureSource, lifetime: 0.2 } },
        ])
        const playback = a.playback

        // Not before: the emission numbers are `SpawnNumber`s, sampled when the
        // cycle arms, so an unarmed emitter is indistinguishable from this one.
        expect(b.isExhausted).toBe(false)

        playback.start(true)
        expect(b.isExhausted).toBe(true)

        playback.update(1000)
        playback.update(500)

        expect(playback.numberOfParticles).toBe(0)
        expect(playback.isFinished).toBe(true)

        playback.destroy()
    })

    // An endless animation ends only this way, so a listener waiting on the
    // natural end alone would wait forever.
    test("stop() notifies the listeners, with the reason 'stopped'", () => {
        const [a] = createTestEmitters([
            {
                id: 'a',
                emission: { rate: 10 },
                particles: { texture: textureSource, lifetime: 100 },
            },
        ])
        const playback = a.playback
        const results: string[] = []
        playback.onFinished((result) => results.push(result.reason))

        playback.start(true)
        playback.update(1000)
        expect(playback.isFinished).toBe(false)

        playback.stop()
        expect(results).toEqual(['stopped'])

        playback.destroy()
    })

    test('unsubscribing stops a listener from being called', () => {
        const [a] = createTestEmitters([
            burstEmitter('a', {
                emission: { count: 2 },
                particles: { texture: textureSource, lifetime: 0.2 },
            }),
        ])
        const playback = a.playback
        let calls = 0
        const unsubscribe = playback.onFinished(() => {
            calls += 1
        })

        unsubscribe()
        playback.start(true)
        playback.update(1000)
        playback.update(500)

        expect(playback.isFinished).toBe(true)
        expect(calls).toBe(0)

        playback.destroy()
    })

    test('onFinished fires exactly once, and a reset arms a new session', () => {
        const [a] = createTestEmitters([
            burstEmitter('a', {
                emission: { count: 2 },
                particles: { texture: textureSource, lifetime: 0.2 },
            }),
        ])
        const playback = a.playback
        const results: string[] = []
        playback.onFinished((result) => results.push(result.reason))

        // A step shorter than the lifetime: the burst is still alive at its end.
        playback.start(true)
        playback.update(100)
        expect(results).toEqual([])

        playback.update(500)
        expect(results).toEqual(['completed'])

        // Still finished, but the listeners do not repeat every frame.
        playback.update(500)
        expect(results).toEqual(['completed'])
        expect(playback.isFinished).toBe(true)

        // The natural end leaves it stopped, and start() plays it again.
        expect(playback.isRunning).toBe(false)
        playback.start(true)
        expect(playback.isFinished).toBe(false)

        playback.update(1000)
        playback.update(500)
        expect(results).toEqual(['completed', 'completed'])

        playback.destroy()
    })
})

/**
 * `finished` is the awaitable form of the same signal `onFinished` carries. What
 * these pin is that it never leaves a host awaiting an end that has already
 * happened, or one that never will.
 */
describe('the finished promise', () => {
    const shortBurst = () =>
        burstEmitter('a', { emission: { count: 2 }, particles: { texture: textureSource, lifetime: 0.2 } })

    /** Answers `'pending'` rather than hanging when the promise has not settled. */
    const settledOrPending = <T>(promise: Promise<T>) => Promise.race([promise, Promise.resolve('pending' as const)])

    test('resolves when the animation runs out, and reading it twice is one promise', async () => {
        const [a] = createTestEmitters([shortBurst()])
        const playback = a.playback

        playback.start(true)
        const awaited = playback.finished
        expect(playback.finished).toBe(awaited)

        expect(await settledOrPending(awaited)).toBe('pending')

        playback.update(1000)
        playback.update(500)

        expect(await awaited).toEqual({ reason: 'completed' })

        playback.destroy()
    })

    // The endless case: a thruster's only end is its host stopping it, and
    // `finished` resolving (never rejecting) is what keeps a bare `await` from
    // becoming an unhandled rejection.
    test("resolves as 'stopped' when a host stops an endless animation", async () => {
        const [a] = createTestEmitters([
            { id: 'a', emission: { rate: 10 }, particles: { texture: textureSource, lifetime: 100 } },
        ])
        const playback = a.playback

        playback.start(true)
        const awaited = playback.finished
        playback.update(1000)
        expect(await settledOrPending(awaited)).toBe('pending')

        playback.stop()

        expect(await awaited).toEqual({ reason: 'stopped' })

        playback.destroy()
    })

    test('asked for after the session already ended, it answers with that end', async () => {
        const [a] = createTestEmitters([shortBurst()])
        const playback = a.playback

        playback.start(true)
        playback.update(1000)
        playback.update(500)

        // Nobody had asked for it while the session ran: a promise built now has
        // to report the end that has been and gone, not wait for the next one.
        expect(await settledOrPending(playback.finished)).toEqual({ reason: 'completed' })

        playback.destroy()
    })

    test('destroying a playback settles it instead of hanging its host', async () => {
        const [a] = createTestEmitters([
            { id: 'a', emission: { rate: 10 }, particles: { texture: textureSource, lifetime: 100 } },
        ])
        const playback = a.playback

        playback.start(true)
        const awaited = playback.finished
        playback.destroy()

        expect(await awaited).toEqual({ reason: 'destroyed' })
    })

    // Destroying is an end for a session still running, but not a rewrite of one
    // that already had its own: a one-shot that ran out completed, whoever asks
    // and whenever.
    test('destroying a playback that already ran out keeps that end', async () => {
        const [a] = createTestEmitters([shortBurst()])
        const playback = a.playback

        playback.start(true)
        playback.update(1000)
        playback.update(500)
        playback.destroy()

        expect(await playback.finished).toEqual({ reason: 'completed' })
    })

    // Asked for before the first `start()`: the only session it can mean is the
    // one about to run, so it must not be dropped when that session opens.
    test('awaiting a playback that has not started yet waits for its first session', async () => {
        const [a] = createTestEmitters([shortBurst()])
        const playback = a.playback

        const awaited = playback.finished
        expect(await settledOrPending(awaited)).toBe('pending')

        playback.start(true)
        expect(playback.finished).toBe(awaited)

        playback.update(1000)
        playback.update(500)

        expect(await awaited).toEqual({ reason: 'completed' })

        playback.destroy()
    })

    // A reset is not an end: it starts the session over, fires no
    // listeners, and whoever awaits the session keeps waiting for its real end.
    // Before, it wiped the session and answered `{ stopped: true }`.
    test('a reset keeps whoever was awaiting waiting for the real end', async () => {
        const [a] = createTestEmitters([
            { id: 'a', emission: { rate: 10 }, particles: { texture: textureSource, lifetime: 100 } },
        ])
        const playback = a.playback

        playback.start(true)
        const awaited = playback.finished
        playback.update(1000)

        playback.reset()

        expect(await settledOrPending(awaited)).toBe('pending')
        expect(playback.finished).toBe(awaited)

        playback.stop()

        expect(await awaited).toEqual({ reason: 'stopped' })

        playback.destroy()
    })

    test('a second session gets its own promise', async () => {
        const [a] = createTestEmitters([shortBurst()])
        const playback = a.playback

        playback.start(true)
        const first = playback.finished
        playback.update(1000)
        playback.update(500)
        expect(await first).toEqual({ reason: 'completed' })

        // The natural end leaves it stopped, and start() begins the next session.
        playback.start(true)

        // A settled promise cannot report a second end, so the new session must
        // not be handed the old one.
        const second = playback.finished
        expect(second).not.toBe(first)
        expect(await settledOrPending(second)).toBe('pending')

        playback.update(1000)
        playback.update(500)
        expect(await second).toEqual({ reason: 'completed' })

        playback.destroy()
    })
})

// The list memory moved out of the compiled tree so that two owners of one
// compilation stay uncorrelated. These pin the two things that broke on the way:
// a replay has to rewind it, and a runtime patch must not keep allocating slots.
describe('random list memory across sessions and patches', () => {
    const orderedLayers = (seen: number[]) => ({
        id: 'a',
        emission: { count: 2 },
        randomness: { seedMode: 'fixed' as const, seed: 42 },
        particles: {
            selectionMode: 'ordered' as const,
            values: [0, 1, 2].map((index) => ({
                value: { texture: textureSource, lifetime: 10, onInit: () => seen.push(index) },
            })),
        },
    })

    test('a reset rewinds the ordered cursor, so a fixed seed really replays', () => {
        const seen: number[] = []
        const [emitter] = createTestEmitters([orderedLayers(seen)])
        const playback = emitter.playback

        playback.start(true)
        playback.update(1000)
        const firstSession = [...seen]
        seen.length = 0

        playback.reset()
        playback.update(1000)

        // Without the rewind the cursor carries on where it stopped: [0,1] then
        // [2,0]. A seed that reproduces everything except which item each list
        // hands out is not a seed.
        expect(firstSession).toEqual([0, 1])
        expect(seen).toEqual(firstSession)

        playback.destroy()
    })
})

// What this is for: the renderer is not the scene root, so one
// renderer can drive animations that live under different containers of the
// host's own graph — a thruster under a ship, an explosion under the world.
describe('placement in the host scene graph', () => {
    test('two playbacks on one renderer mount under different parents', () => {
        const renderer = new FakeRenderer()
        const ship = { name: 'ship' }
        const world = { name: 'world' }

        const [thruster] = createTestEmitters([burstEmitter('a')], { renderer })
        const [explosion] = createTestEmitters([burstEmitter('b')], { renderer })

        thruster.playback.mount(ship)
        explosion.playback.mount(world)

        expect(renderer.nodes).toHaveLength(2)
        expect(renderer.nodes[0].parent).toBe(ship)
        expect(renderer.nodes[1].parent).toBe(world)

        thruster.playback.destroy()
        explosion.playback.destroy()
    })

    test('a playback is created detached and can be moved and parked', () => {
        const renderer = new FakeRenderer()
        const world = { name: 'world' }
        const ship = { name: 'ship' }
        const [emitter] = createTestEmitters([burstEmitter('a')], { renderer })
        const playback = emitter.playback

        // Nothing is drawn until a host says where.
        expect(renderer.nodes[0].parent).toBeUndefined()

        playback.mount(world)
        expect(renderer.nodes[0].parent).toBe(world)

        // Re-mounting moves it: the pool replays an animation somewhere else
        // without rebuilding it.
        playback.mount(ship)
        expect(renderer.nodes[0].parent).toBe(ship)

        // Parked between uses, still alive.
        playback.unmount()
        expect(renderer.nodes[0].parent).toBeUndefined()
        expect(renderer.nodes).toHaveLength(1)

        playback.destroy()
    })

    test('the whole animation moves and hides as one block', () => {
        const [emitter] = createTestEmitters([burstEmitter('a'), burstEmitter('b')])
        const playback = emitter.playback

        playback.x = 120
        playback.y = -40
        playback.visible = false

        expect(playback.x).toBe(120)
        expect(playback.y).toBe(-40)
        expect(playback.visible).toBe(false)

        // Per-emitter visibility is untouched by the animation-wide one: they
        // are different nodes, one nested in the other.
        expect(playback.emitters[0].visible).toBe(true)

        playback.destroy()
    })
})

describe('degenerate and global-scope corners of finish detection', () => {
    // The "can never emit" shortcut has to allow for a pending repeat, but only
    // a finite cycle ever re-arms — gating on the counter alone left a config
    // that can neither emit nor complete a cycle waiting on a counter nothing
    // decrements.
    test('an emitter with repeats but nothing to emit still finishes', () => {
        const [a] = createTestEmitters([
            {
                id: 'a',
                playback: { repeat: 3, interval: 0 },
                particles: { texture: textureSource, lifetime: 1 },
            },
        ])
        const playback = a.playback

        playback.start(true)
        playback.update(16)

        expect(a.isExhausted).toBe(true)
        expect(playback.isFinished).toBe(true)

        playback.destroy()
    })

    // Same "a reset is a replay" rule as the emitter and layer lists, one scope
    // up: an animation parameter keeps its own list memory too.
    test('an animation-scope list parameter rewinds on reset', () => {
        const seen: number[] = []
        const [a] = createTestEmitters(
            [
                {
                    id: 'a',
                    emission: { count: 1 },
                    particles: {
                        texture: textureSource,
                        lifetime: 1,
                        onInit: ({ emitter }) => seen.push(emitter.playback.param('g').current as number),
                    },
                },
            ],
            {
                randomness: { seed: 7 },
                localParameters: [
                    {
                        id: 'g',
                        label: 'g',
                        type: 'continuous',
                        domain: { min: 0, max: 10 },
                        sampleScope: 'playback',
                        value: { selectionMode: 'ordered', values: [{ value: 2 }, { value: 3 }] },
                    },
                ],
            },
        )
        const playback = a.playback

        // Steps shorter than the lifetime: the session is not over when the reset comes.
        playback.start(true)
        playback.update(500)
        const firstSession = [...seen]
        seen.length = 0

        playback.reset()
        playback.update(500)

        expect(seen).toEqual(firstSession)

        playback.destroy()
    })
})

describe('retired mutation surface', () => {
    test.each(['addEmitter', 'removeEmitter', 'updateRuntimeOptions', 'localParameters'])(
        'PerseonPlayback no longer has %s',
        (name) => {
            expect(name in PerseonPlayback.prototype).toBe(false)
        },
    )
})

/** A 'playback'-scope Range that the particle rotation reads, so a session has something to draw. */
const playbackRangeConfig = (overrides: Record<string, unknown> = {}) => ({
    formatVersion: 3 as const,
    localParameters: [
        {
            id: 'p',
            type: 'continuous' as const,
            label: 'p',
            domain: { min: 0, max: 100 },
            value: { min: 0, max: 100 },
            sampleScope: 'playback' as const,
        },
    ],
    ...overrides,
})

const readsP = {
    texture: textureSource,
    lifetime: 0.2,
    rotation: {
        value: {
            sourceParameterId: 'p',
            transferFunction: {
                points: [
                    { x: 0, y: 0 },
                    { x: 100, y: 6 },
                ],
                segmentBends: [0],
            },
        },
    },
}

describe('PerseonPlayback does not draw before its session begins (D15)', () => {
    afterEach(() => vi.restoreAllMocks())

    test('building a playback consumes no RNG, with a playback-scope Range local', () => {
        const next = vi.spyOn(SeededRNG.prototype, 'next')

        const [first] = createTestEmitters(
            [
                {
                    id: 'a',
                    emission: { count: 1 },
                    particles: readsP,
                },
            ],
            playbackRangeConfig({ randomness: { seed: 5 } }),
        )

        expect(next).not.toHaveBeenCalled()
        first.playback.destroy()
    })

    test('the session draws on start, and only then', () => {
        const [first] = createTestEmitters(
            [{ id: 'a', emission: { count: 1 }, particles: readsP }],
            playbackRangeConfig({ randomness: { seed: 5 } }),
        )
        const next = vi.spyOn(SeededRNG.prototype, 'next')

        first.playback.start(true)

        expect(next).toHaveBeenCalled()
        first.playback.destroy()
    })
})
