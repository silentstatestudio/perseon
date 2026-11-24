import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, WORLD, type Stage, type TraceFrame } from '../../characterization/harness'
import { animation, emitter, layer, type ParameterSpec } from '../../characterization/fixtures'
import type { ParticleAnimationOptions } from '../types'
import { EmitterView } from './EmitterView'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * The emission transform in three levels (`bornX`/`bornY`, D27). What these tests SUPPOSE is the following
 * declaration:
 *
 *  - The playback, each emitter view and each layer view have a `transform` `{ x, y }`, `{0, 0}` by
 *    default, that the host writes field by field (`pb.transform.x = 10`). `prepare({ transform })`
 *    and `play({ transform })` take the playback's.
 *  - The birth position is the position of the layer's config (a point, an area or a list) plus
 *    `layer.transform + emitter.transform + playback.transform`. The sum is read when the particle
 *    is born and kept in `bornX`/`bornY`: a change affects only what is born after it.
 *  - With a Linked position, the particle is at `born + stack(base + accumulator)`: moving the
 *    transform later does not send a live particle back to the origin.
 *  - The transform moves no node (`emitter.x/y` is retired) and goes back to the factory with the
 *    pool (the row of poolReturn.test.ts); `reset()` and `stop()` keep it.
 *  - A dead handle's `transform` facade, and those of its views, is a no-op with the diagnostics.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

const knob = (value: number): ParameterSpec => ({
    id: 'knob',
    type: 'continuous',
    label: 'knob',
    domain: { min: 0, max: 500 },
    value,
    sampleScope: 'playback',
})

const knobLink = {
    sourceParameterId: 'knob',
    transferFunction: {
        points: [
            { x: 0, y: 0 },
            { x: 500, y: 500 },
        ],
        segmentBends: [0],
    },
}

/** One still particle at the layer's position, born in the first tick. */
const oneAt = (position?: { x: number; y: number }, lifetime = 100): ParticleAnimationOptions =>
    animation({
        emitters: [
            emitter({
                id: 'a',
                emission: { count: 1 },
                particles: layer({ id: 'main', lifetime, ...(position ? { kinetics: { position } } : {}) }),
            }),
        ],
    })

/** One still particle per frame (50 per second, frames of 20 ms) that never dies. */
const stream = (): ParticleAnimationOptions =>
    animation({ emitters: [emitter({ id: 'a', emission: { rate: 50 }, particles: layer({ id: 'main' }) })] })

let stages: Stage[] = []
const stageOf = (config: ParticleAnimationOptions): Stage => {
    const stage = createStage(config)
    stages.push(stage)
    return stage
}

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    warn.mockRestore()
    stages.forEach((stage) => stage.destroy())
    stages = []
})

const at = (frame: TraceFrame) => frame.particles.map((particle) => [particle.x, particle.y])
const layerOf = (pb: PerseonPlayback) => pb.getEmitter('a')!.getLayer('main')!

// ── The three levels and their sum ──────────────────────────────────────────

describe('the transform of the playback, the emitter and the layer', () => {
    test('all three are {0, 0} by default', () => {
        const pb = stageOf(oneAt()).animation.prepare({ parent: WORLD })

        expect(pb.transform).toMatchObject({ x: 0, y: 0 })
        expect(pb.getEmitter('a')!.transform).toMatchObject({ x: 0, y: 0 })
        expect(layerOf(pb).transform).toMatchObject({ x: 0, y: 0 })
    })

    test('prepare({ transform }) is what the playback reads, and it does not place its node', () => {
        const pb = stageOf(oneAt()).animation.prepare({ parent: WORLD, transform: { x: 7, y: 9 } })

        expect(pb.transform).toMatchObject({ x: 7, y: 9 })
        expect(pb.x).toBe(0)
        expect(pb.y).toBe(0)
    })

    test('play({ transform }) places the first particle there, as prepare({ transform }).start() does', () => {
        const stage = stageOf(oneAt())

        const pb = stage.animation.play({ parent: WORLD, transform: { x: 30, y: -40 } })

        expect(pb.transform).toMatchObject({ x: 30, y: -40 })
        expect(at(stage.pump(20, 1))).toEqual([[30, -40]])
    })

    test('a particle is born at the layer point plus the layer, emitter and playback transforms', () => {
        const stage = stageOf(oneAt({ x: 5, y: 7 }))

        const pb = stage.animation.prepare({ parent: WORLD, transform: { x: 100, y: 200 } })
        pb.getEmitter('a')!.transform.x = 10
        pb.getEmitter('a')!.transform.y = 20
        layerOf(pb).transform.x = 1
        layerOf(pb).transform.y = 2
        pb.start(true)

        expect(at(stage.pump(20, 1))).toEqual([[116, 229]])
    })

    test('the same sum holds when the layer position is an area (here, one with no extent)', () => {
        const stage = stageOf(
            animation({
                emitters: [
                    emitter({
                        id: 'a',
                        particles: layer({
                            id: 'main',
                            kinetics: { position: { center: { x: 5, y: 7 }, width: 0, height: 0 } },
                        }),
                    }),
                ],
            }),
        )

        const pb = stage.animation.prepare({ parent: WORLD, transform: { x: 100, y: 200 } })
        pb.getEmitter('a')!.transform.x = 10
        layerOf(pb).transform.y = 2
        pb.start(true)

        expect(at(stage.pump(20, 1))).toEqual([[115, 209]])
    })

    test('the transform adds to the placement of the playback node without moving it', () => {
        const stage = stageOf(oneAt())

        const pb = stage.animation.prepare({ parent: WORLD, x: 500, y: 600, transform: { x: 3, y: 4 } })
        pb.start(true)

        // Positions are in the playback's space (the harness does not add the root node's).
        expect(at(stage.pump(20, 1))).toEqual([[3, 4]])
        expect(stage.renderer.nodes[0].x).toBe(500)
        expect(stage.renderer.nodes[0].y).toBe(600)
    })

    test('the emitter transform moves no node: the emitter node stays at 0, 0', () => {
        const stage = stageOf(oneAt())
        const pb = stage.animation.prepare({ parent: WORLD })

        pb.getEmitter('a')!.transform.x = 25
        pb.getEmitter('a')!.transform.y = 35
        pb.start(true)
        stage.pump(20, 2)

        const node = stage.renderer.nodes[0].children[0]
        expect(node.x).toBe(0)
        expect(node.y).toBe(0)
        expect(at(stage.snapshot())).toEqual([[25, 35]])
    })

    test('emitter.x and emitter.y are retired: the view has no such properties (D27)', () => {
        expect(Object.getOwnPropertyDescriptor(EmitterView.prototype, 'x')).toBeUndefined()
        expect(Object.getOwnPropertyDescriptor(EmitterView.prototype, 'y')).toBeUndefined()
    })
})

// ── Only what is born after ─────────────────────────────────────────────────

type Level = 'playback' | 'emitter' | 'layer'
const transformOf = (pb: PerseonPlayback, level: Level) =>
    level === 'playback' ? pb.transform : level === 'emitter' ? pb.getEmitter('a')!.transform : layerOf(pb).transform

describe('the transform is read at birth: it only affects what is born after the change', () => {
    test.each<Level>(['playback', 'emitter', 'layer'])(
        'a change of the %s transform leaves the live particles where they are and moves the next ones',
        (level) => {
            const stage = stageOf(stream())
            const pb = stage.animation.prepare({ parent: WORLD })
            pb.start(true)
            const before = stage.pump(20, 4).particles
            expect(before.length).toBeGreaterThan(2)

            transformOf(pb, level).x = -30
            transformOf(pb, level).y = 20
            const after = stage.pump(20, 4).particles

            const old = new Map(before.map((particle) => [particle.id, particle]))
            const survivors = after.filter((particle) => old.has(particle.id))
            const fresh = after.filter((particle) => !old.has(particle.id))
            expect(survivors).toHaveLength(before.length)
            expect(survivors.every((particle) => particle.x === 0 && particle.y === 0)).toBe(true)
            expect(fresh.length).toBeGreaterThan(2)
            expect(fresh.every((particle) => particle.x === -30 && particle.y === 20)).toBe(true)
        },
    )

    test('writing one axis only changes that axis', () => {
        const stage = stageOf(stream())
        const pb = stage.animation.prepare({ parent: WORLD, transform: { x: 8, y: 9 } })
        pb.start(true)
        stage.pump(20, 2)

        pb.transform.x = 50
        const fresh = stage.pump(20, 3).particles.filter((particle) => particle.x === 50)

        expect(fresh.length).toBeGreaterThan(0)
        expect(fresh.every((particle) => particle.y === 9)).toBe(true)
    })
})

// ── Linked position ─────────────────────────────────────────────────────────

describe('with a Linked position the particle is at born + stack(base + accumulator)', () => {
    const linked = (velocity?: { angle: number; magnitude: number }): ParticleAnimationOptions =>
        animation({
            globalParameters: [knob(100)],
            emitters: [
                emitter({
                    id: 'a',
                    emission: { count: 1 },
                    particles: layer({
                        id: 'main',
                        kinetics: { position: { x: knobLink, y: 0 }, ...(velocity ? { velocity } : {}) },
                    }),
                }),
            ],
        })

    test('the base still follows its local on a live particle, as before: x = born + knob', () => {
        const stage = stageOf(linked())
        const pb = stage.animation.prepare({ parent: WORLD, transform: { x: 50, y: 0 } })
        pb.start(true)

        const first = stage.pump(20, 2).particles[0].x
        pb.param('knob').set(300)
        const second = stage.pump(20, 2).particles[0].x

        expect(first).toBe(150)
        expect(second).toBe(350)
    })

    test('a live particle does not go back to the origin when the transform returns to 0', () => {
        const stage = stageOf(linked())
        const pb = stage.animation.prepare({ parent: WORLD, transform: { x: 50, y: 0 } })
        pb.start(true)
        stage.pump(20, 2)

        pb.transform.x = 0
        pb.param('knob').set(200)
        const particle = stage.pump(20, 2).particles[0]

        // Born with 50: it keeps it. Without bornX it would be at 200.
        expect(particle.x).toBe(250)
    })

    test('a particle born after the change has the new offset and the same base', () => {
        const withLink = stageOf(
            animation({
                globalParameters: [knob(100)],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        particles: layer({ id: 'main', kinetics: { position: { x: knobLink, y: 0 } } }),
                    }),
                ],
            }),
        )
        const pb = withLink.animation.prepare({ parent: WORLD, transform: { x: 50, y: 0 } })
        pb.start(true)
        const old = new Set(withLink.pump(20, 3).particles.map((particle) => particle.id))

        pb.transform.x = -10
        const after = withLink.pump(20, 3).particles

        expect(old.size).toBeGreaterThan(1)
        expect(after.filter((particle) => old.has(particle.id)).every((particle) => particle.x === 150)).toBe(true)
        expect(after.filter((particle) => !old.has(particle.id)).every((particle) => particle.x === 90)).toBe(true)
    })

    /** `x` after each of 10 frames of 20 ms, with the knob set to 400 before the 6th. */
    const trajectory = (config: ParticleAnimationOptions, transform: { x: number; y: number }) => {
        const stage = stageOf(config)
        const pb = stage.animation.prepare({ parent: WORLD, transform })
        pb.start(true)
        const xs: number[] = []
        for (let frame = 1; frame <= 10; frame++) {
            if (frame === 6) pb.param('knob').set(400)
            xs.push(stage.pump(20, 1).particles[0].x)
        }
        return xs
    }

    test('with a velocity, x advances v·dt every tick over born + knob, and a change of the knob adds on top', () => {
        const plain = trajectory(linked({ angle: 0, magnitude: 100 }), { x: 0, y: 0 })
        const shifted = trajectory(linked({ angle: 0, magnitude: 100 }), { x: 50, y: 0 })

        // 100 px/s for 20 ms: 2 px per tick, which the base no longer overwrites.
        plain.slice(1).forEach((x, i) => expect(x - plain[i]).toBeCloseTo(i + 1 === 5 ? 300 + 2 : 2, 6))
        shifted.forEach((x, i) => expect(x).toBeCloseTo(plain[i] + 50, 6))
    })

    test('the gravity going from 0 to not 0 makes a Linked position without velocity compose over it', () => {
        const stage = stageOf(
            animation({
                globalParameters: [knob(100)],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { count: 1 },
                        particles: layer({
                            id: 'main',
                            kinetics: { position: { x: 0, y: knobLink } },
                            externalForces: { gravityFactor: 1 },
                        }),
                    }),
                ],
            }),
        )
        const pb = stage.animation.prepare({ parent: WORLD, transform: { x: 0, y: 50 } })
        pb.start(true)
        expect(stage.pump(20, 2).particles[0].y).toBe(150)

        pb.gravity = 500
        const ys = [1, 2, 3, 4].map(() => stage.pump(20, 1).particles[0].y)

        // Falling from born + knob: each step longer than the one before by g·dt² = 0.2.
        const steps = ys.map((y, i) => y - (i === 0 ? 150 : ys[i - 1]))
        steps.slice(1).forEach((step, i) => expect(step - steps[i]).toBeCloseTo(0.2, 6))
    })

    test('a modulated position composes the same way: born + stack(base + accumulator)', () => {
        const NEUTRAL = {
            source: {
                type: 'modulator',
                modulator: { shape: 'sine', frequency: 0, amplitude: 1, offset: 0, phase: 0.25 },
            },
            blend: 'add',
            strength: 0,
        }
        const modulated = (): ParticleAnimationOptions =>
            animation({
                globalParameters: [knob(100)],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { count: 1 },
                        particles: layer({
                            id: 'main',
                            kinetics: {
                                position: { x: { base: 10, modifiers: [NEUTRAL] } as never, y: 0 },
                                velocity: { angle: 0, magnitude: 100 },
                            },
                        }),
                    }),
                ],
            })

        const plain = trajectory(modulated(), { x: 0, y: 0 })
        const shifted = trajectory(modulated(), { x: 50, y: 0 })

        plain.slice(1).forEach((x, i) => expect(x - plain[i]).toBeCloseTo(2, 6))
        expect(plain[0]).toBeGreaterThanOrEqual(10)
        shifted.forEach((x, i) => expect(x).toBeCloseTo(plain[i] + 50, 6))
    })
})

// ── What survives ───────────────────────────────────────────────────────────

describe('reset() and stop() keep the transform', () => {
    test.each(['reset', 'stop'] as const)(
        'after %s() the values are there and the next session is born with them',
        (cut) => {
            const stage = stageOf(oneAt())
            const pb = stage.animation.prepare({ parent: WORLD, transform: { x: 5, y: 6 } })
            pb.getEmitter('a')!.transform.x = 10
            layerOf(pb).transform.y = 20
            pb.start(true)
            stage.pump(20, 2)

            pb[cut]()

            expect(pb.transform).toMatchObject({ x: 5, y: 6 })
            expect(pb.getEmitter('a')!.transform.x).toBe(10)
            expect(layerOf(pb).transform.y).toBe(20)
            // reset() begins the next session itself.
            if (cut === 'stop') pb.start(true)
            expect(at(stage.pump(20, 1))).toEqual([[15, 26]])
        },
    )
})

// ── A dead handle ───────────────────────────────────────────────────────────

describe('a dead handle: its transform facades are a no-op with the diagnostics', () => {
    const dead = () => {
        const stage = stageOf(oneAt(undefined, 0.1))
        const stale = stage.animation.play({ parent: WORLD })
        const staleTransform = stale.transform
        const staleEmitter = stale.getEmitter('a')!.transform
        const staleLayer = layerOf(stale).transform
        stage.pump(20, 30)
        expect(stale.alive).toBe(false)
        const owner = stage.animation.play({ parent: WORLD, transform: { x: 1, y: 2 } })
        owner.getEmitter('a')!.transform.x = 3
        layerOf(owner).transform.y = 4
        return { stage, stale, staleTransform, staleEmitter, staleLayer, owner }
    }

    test('assigning x or y through the facade the dead handle gave does not touch the new owner and warns', () => {
        const { stale, staleTransform, owner } = dead()

        staleTransform.x = 999
        staleTransform.y = 999
        stale.transform.x = 888

        expect(owner.transform).toMatchObject({ x: 1, y: 2 })
        expect(warn).toHaveBeenCalled()
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - /)
    })

    test('the facades of the emitter and the layer of the dead handle do not touch the owner either', () => {
        const { staleEmitter, staleLayer, owner } = dead()

        staleEmitter.x = 999
        staleLayer.y = 999

        expect(owner.getEmitter('a')!.transform.x).toBe(3)
        expect(layerOf(owner).transform.y).toBe(4)
        expect(warn).toHaveBeenCalled()
    })

    test('what the dead handle wrote reaches no particle of the owner', () => {
        const { stage, staleTransform } = dead()

        staleTransform.x = 999
        stage.pump(20, 1)

        expect(at(stage.snapshot()).every(([x]) => x !== 999)).toBe(true)
    })
})
