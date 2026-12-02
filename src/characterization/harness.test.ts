import { describe, expect, test } from 'vitest'
import { createStage, lifeOf, runTrace } from './harness'
import { animation, emitter, layer, singleLayer } from './fixtures'
import { moveEmitter, subscribe } from './surface'

/**
 * The harness's own tests: what every characterization relies on. They are not
 * characterizations (no `[Dnn]`, no `status`): if one of these changes, the
 * harness broke, not the engine's behavior.
 */

describe('runTrace', () => {
    test('a Fixed particle with a velocity follows the exact trajectory', () => {
        // 100 px/s along +x, no forces, 20 ms frames.
        const trace = runTrace(singleLayer({ kinetics: { velocity: { angle: 0, magnitude: 100 } } }), { frames: 5 })

        // Frame 0 is right after `play()`: nothing has been emitted yet.
        expect(trace.frames[0].particles).toEqual([])
        expect(trace.frames).toHaveLength(6)

        const life = lifeOf(trace, 0)
        expect(life.map((particle) => particle.x)).toEqual([2, 4, 6, 8, 10].map((x) => expect.closeTo(x, 10)))
        expect(life.every((particle) => particle.y === 0)).toBe(true)

        // The engine's own velocity, from the birth frame on.
        life.forEach((particle) => {
            expect(particle.vx).toBeCloseTo(100, 10)
            expect(particle.vy).toBeCloseTo(0, 10)
        })
        expect(trace.last.timeMS).toBe(100)
    })

    test('the velocity is what the engine holds, not the mean over the step', () => {
        // The reference setup: 1000/60 ms × 30 frames = 0.5 s under gravity
        // 500. A finite difference would report the step mean (245.83), not 250.
        const trace = runTrace(
            singleLayer(
                { kinetics: { velocity: { angle: 0, magnitude: 100 } }, externalForces: { gravityFactor: 1 } },
                {},
                { externalForces: { gravity: 500 } },
            ),
            {
                deltaMS: 1000 / 60,
                frames: 30,
            },
        )

        expect(trace.last.particles[0].vx).toBeCloseTo(100, 6)
        expect(trace.last.particles[0].vy).toBeCloseTo(250, 6)
    })

    test('two traces with the same seed are the same trace', () => {
        // Random strategies on purpose: the seed is what must make them equal.
        const config = () =>
            singleLayer(
                {
                    kinetics: { velocity: { angle: { min: -3, max: 3 }, magnitude: { min: 10, max: 200 } } },
                    rotation: { value: { min: 0, max: 6 } },
                },
                { emission: { rate: 50 } },
            )

        const first = runTrace(config(), { seed: 7, frames: 20 })
        const second = runTrace(config(), { seed: 7, frames: 20 })
        const other = runTrace(config(), { seed: 8, frames: 20 })

        expect(first.last.particles.length).toBeGreaterThan(1)
        expect(second.frames).toEqual(first.frames)
        expect(other.frames).not.toEqual(first.frames)
    })

    test('positions are in the playback space: placement does not move them, an emitter node does', () => {
        const config = animation({
            emitters: [emitter({ id: 'a' }), emitter({ id: 'b', particles: layer({ texture: 'second' }) })],
        })

        const trace = runTrace(config, {
            frames: 2,
            play: { x: 500, y: 500 },
            beforeFrame: (frame, playback) => {
                // Before anything is born, so it reads the same whether moving an
                // emitter moves the living (formerly) or only what is born after (today, D27).
                if (frame === 1) moveEmitter(playback, 'b', 30, -10)
            },
        })

        const [a, b] = trace.last.particles
        expect(a).toMatchObject({ emitter: 0, group: 0, x: 0, y: 0, texture: '__characterization__' })
        expect(b).toMatchObject({ emitter: 1, group: 0, x: 30, y: -10, texture: 'second' })
    })

    test('a particle reborn from the pool is a new id', () => {
        // Lives 50 ms, one at a time: each death frees the pooled particle the
        // next birth reuses.
        const trace = runTrace(singleLayer({ lifetime: 0.05 }, { emission: { rate: 25 }, capacity: { maxAlive: 1 } }), {
            frames: 12,
        })

        const ids = new Set(trace.frames.flatMap((frame) => frame.particles.map((particle) => particle.id)))
        expect(ids.size).toBeGreaterThan(1)
        // Never two at once, so every id seen is one life of the same pooled object.
        trace.frames.forEach((frame) => expect(frame.particles.length).toBeLessThanOrEqual(1))
        expect(trace.stage.renderer.groups[0].addCalls).toBe(ids.size)
    })
})

describe('createStage', () => {
    test('several plays of one animation share the stage and are told apart by root', () => {
        const stage = createStage(singleLayer())
        stage.play({ x: 10 })
        stage.play({ x: 20 })

        const frame = stage.pump()
        expect(frame.particles.map((particle) => particle.root)).toEqual([0, 1])
        expect(stage.snapshot()).toEqual(frame)
        expect(stage.frameIndex).toBe(1)

        stage.destroy()
        expect(stage.renderer.nodes).toHaveLength(0)
    })

    test('a play seed fixes that playback, new or recycled, and leaves later plays alone', () => {
        const config = singleLayer({ rotation: { value: { min: 0, max: 6 } } })
        const rotations = (seeds: Array<number | undefined>) => {
            const stage = createStage(config)
            seeds.forEach((seed) => stage.play({ seed }))
            return stage.pump().particles.map((particle) => particle.rotation)
        }

        const [seeded, after] = rotations([5, undefined])
        const [unseeded, second] = rotations([undefined, undefined])
        expect(rotations([5])[0]).toBe(seeded)
        expect(seeded).not.toBe(unseeded)
        // A seeded play does not shift the plays after it: they keep the animation's seed.
        expect(after).toBe(second)
    })

    test('the seed is written into the config handed to createAnimation', () => {
        expect(createStage(singleLayer()).config.randomness?.seed).toBe(1)
        expect(createStage(singleLayer(), { seed: 42 }).config.randomness?.seed).toBe(42)
        expect(createStage(singleLayer(), { seed: undefined }).config.randomness).toBeUndefined()
    })
})

describe('surface', () => {
    test('subscribe hears an event and unsubscribes', () => {
        const stage = createStage(
            animation({
                events: ['born'],
                // One birth per 20 ms frame.
                emitters: [
                    emitter({
                        emission: { rate: 50 },
                        particles: layer({ events: { born: { particleTrigger: 'onSpawn' } } }),
                    }),
                ],
            }),
        )
        const playback = stage.play()
        const heard: string[] = []
        const unsubscribe = subscribe(playback, 'born', (event) => heard.push(event.name))

        const born = stage.pump().particles.length
        expect(born).toBeGreaterThan(0)
        expect(heard).toEqual(Array(born).fill('born'))

        unsubscribe()
        expect(stage.pump(undefined, 3).particles.length).toBeGreaterThan(born)
        expect(heard).toHaveLength(born)
    })
})
