import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Stage, type TracedParticle } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import type { Emitter } from './Emitter'
import type { ParameterHandle } from './ParameterHandle'
import type { ParticleLayer } from './ParticleLayer'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * Force factors of the project gravity: a factor added or taken away while the effect plays.
 *
 *  - Added Fixed: the particles alive stay at 0 until they are born again; the newborn feel it.
 *  - Added Linked or modulated: the rule of any Linked parameter added in the act, they reach the live ones.
 *  - Taken away: the particle born with it stops accelerating on the next tick and keeps
 *    the velocity it had. The tests measure the increment of `vy`, not its value alone.
 *  - A recycled particle is born with the factor of the program in force, not with the one it died with.
 *
 * "Taken away" is `option('externalForces.gravityFactor').reset()` on a factor the instance put in.
 */

const GRAVITY = 500

/** One particle per frame at 20 ms, no kinetics: only the project gravity can move it, and only if the layer declares its factor. */
const stream = (layerOptions: Parameters<typeof layer>[0] = {}) =>
    animation({
        externalForces: { gravity: GRAVITY },
        emitters: [
            emitter({
                id: 'a',
                emission: { rate: 50 },
                capacity: { maxAlive: 1000 },
                particles: layer({ id: 'main', lifetime: 100, ...layerOptions }),
            }),
        ],
    })

const layerOf = (playback: PerseonPlayback) => (playback.instance.getEmitter('a') as Emitter).layers[0] as ParticleLayer
const gravityFactor = (playback: PerseonPlayback) =>
    layerOf(playback).option('externalForces.gravityFactor') as ParameterHandle<unknown>

/** A modulated factor whose base is 0 and which adds 1: its value is 1 as soon as it exists. */
const MODULATED_ONE = {
    base: 0,
    modifiers: [
        {
            source: {
                type: 'modulator',
                modulator: { shape: 'sine', frequency: 0, amplitude: 1, offset: 0, phase: 0.25 },
            },
            blend: 'add',
            strength: 1,
        },
    ],
}

const lastIdOf = (stage: Stage) => Math.max(-1, ...stage.snapshot().particles.map((particle) => particle.id))
const upTo = (particles: TracedParticle[], id: number) => particles.filter((particle) => particle.id <= id)
const after = (particles: TracedParticle[], id: number) => particles.filter((particle) => particle.id > id)
const vyOf = (particles: TracedParticle[]) => particles.map((particle) => particle.vy)

beforeEach(() => {
    expect.hasAssertions()
})

describe('a factor added with the effect running', () => {
    test('Fixed 1 added: the live particles keep vy = 0, the newborn fall', () => {
        const stage = createStage(stream())
        const playback = stage.play()
        stage.pump(20, 5)
        const lastId = lastIdOf(stage)
        const live = upTo(stage.snapshot().particles, lastId)
        expect(live.length).toBeGreaterThan(2)
        // Before the factor exists nothing falls: the layer declares none.
        expect(vyOf(live).every((vy) => vy === 0)).toBe(true)

        gravityFactor(playback).set(1)
        const particles = stage.pump(20, 5).particles

        expect(vyOf(upTo(particles, lastId)).every((vy) => vy === 0)).toBe(true)
        const born = after(particles, lastId)
        expect(born.length).toBeGreaterThan(2)
        expect(born.some((particle) => particle.vy > 1)).toBe(true)
    })

    test('a modulated factor added (base 0, add 1) reaches the live particles: the rule of any Linked parameter', () => {
        const stage = createStage(stream())
        const playback = stage.play()
        stage.pump(20, 5)
        const lastId = lastIdOf(stage)
        const live = upTo(stage.snapshot().particles, lastId)
        expect(vyOf(live).every((vy) => vy === 0)).toBe(true)

        gravityFactor(playback).set(MODULATED_ONE)
        const particles = stage.pump(20, 5).particles

        expect(upTo(particles, lastId).some((particle) => particle.vy > 1)).toBe(true)
    })
})

describe('a factor taken away with the effect running', () => {
    /** The factor in from the first frame, so every particle is born with it. */
    const withFactor = (layerOptions: Parameters<typeof layer>[0] = {}) => {
        const stage = createStage(stream(layerOptions))
        const playback = stage.play()
        gravityFactor(playback).set(1)
        return { stage, playback }
    }

    test('the particle born with it stops accelerating on the next tick and keeps its velocity', () => {
        const { stage, playback } = withFactor()
        stage.pump(20, 6)
        const lastId = lastIdOf(stage)
        const before = upTo(stage.snapshot().particles, lastId)
        expect(before.length).toBeGreaterThan(2)
        // The test only means something if they were falling.
        expect(before.some((particle) => particle.vy > 1)).toBe(true)

        gravityFactor(playback).reset()
        const first = upTo(stage.pump(20, 1).particles, lastId)
        const second = upTo(stage.pump(20, 1).particles, lastId)

        before.forEach((particle) => {
            const one = first.find((p) => p.id === particle.id) as TracedParticle
            const two = second.find((p) => p.id === particle.id) as TracedParticle
            expect(one.vy).toBeCloseTo(particle.vy, 9)
            expect(two.vy - one.vy).toBeCloseTo(0, 9)
        })
    })

    // With or without kinetics, the live particle goes on with the velocity it had, and moves with it.
    test.each([
        ['without kinetics', {}],
        ['with a kinetics velocity of 0', { kinetics: { velocity: { angle: 0, magnitude: 0 } } }],
    ])('%s: after the removal vy stays and y advances vy·dt every tick', (_name, layerOptions) => {
        const { stage, playback } = withFactor(layerOptions)
        stage.pump(20, 6)
        const lastId = lastIdOf(stage)
        const before = upTo(stage.snapshot().particles, lastId)
        expect(before.some((particle) => particle.vy > 1)).toBe(true)

        gravityFactor(playback).reset()
        const first = upTo(stage.pump(20, 1).particles, lastId)
        const second = upTo(stage.pump(20, 1).particles, lastId)

        before.forEach((particle) => {
            const one = first.find((p) => p.id === particle.id) as TracedParticle
            const two = second.find((p) => p.id === particle.id) as TracedParticle
            expect(one.vy).toBeCloseTo(particle.vy, 9)
            expect(two.vy).toBeCloseTo(particle.vy, 9)
            expect(one.y - particle.y).toBeCloseTo(particle.vy * 0.02, 9)
            expect(two.y - one.y).toBeCloseTo(particle.vy * 0.02, 9)
        })
    })

    test('the particles born after the removal do not fall', () => {
        const { stage, playback } = withFactor()
        stage.pump(20, 4)
        const lastId = lastIdOf(stage)

        gravityFactor(playback).reset()
        const born = after(stage.pump(20, 5).particles, lastId)

        expect(born.length).toBeGreaterThan(2)
        expect(vyOf(born).every((vy) => vy === 0)).toBe(true)
    })

    test('put back after taking it away: the ones born in between stay at 0, the ones born after fall', () => {
        const { stage, playback } = withFactor()
        stage.pump(20, 3)
        const firstId = lastIdOf(stage)
        gravityFactor(playback).reset()
        stage.pump(20, 3)
        const midId = lastIdOf(stage)

        gravityFactor(playback).set(1)
        const particles = stage.pump(20, 5).particles

        const between = particles.filter((particle) => particle.id > firstId && particle.id <= midId)
        expect(between.length).toBeGreaterThan(1)
        expect(vyOf(between).every((vy) => vy === 0)).toBe(true)
        expect(after(particles, midId).some((particle) => particle.vy > 1)).toBe(true)
    })

    test('a recycled particle is born with the factor of the program in force, not the one it died with', () => {
        const { stage, playback } = withFactor({ lifetime: 0.1 })
        // Lifetime 0.1 s with a particle per frame: the pool recycles many times over 20 frames.
        stage.pump(20, 20)
        const lastId = lastIdOf(stage)
        expect(lastId).toBeGreaterThan(10)

        gravityFactor(playback).reset()
        const particles = stage.pump(20, 20).particles

        const born = after(particles, lastId)
        expect(born.length).toBeGreaterThan(2)
        expect(vyOf(born).every((vy) => vy === 0)).toBe(true)
    })
})

/** A layer option handle, as `gravityFactor` for any path. */
const optionOf = (playback: PerseonPlayback, path: string) =>
    layerOf(playback).option(path as never) as ParameterHandle<unknown>

/** The particle `id` on the next frame. */
const nextOf = (stage: Stage, id: number) =>
    stage.pump(20, 1).particles.find((particle) => particle.id === id) as TracedParticle

describe('after the last factor is taken away, a maxVelocity of the layer still clips', () => {
    test.each([
        ['without a velocity', { kinetics: { maxVelocity: 100 } }],
        ['with a Velocity Fixed 0 (control)', { kinetics: { velocity: { angle: 0, magnitude: 0 }, maxVelocity: 100 } }],
    ])('%s: the cap set to 20 after the removal gives vy = 20 on the next tick', (_name, layerOptions) => {
        const stage = createStage(stream(layerOptions))
        const playback = stage.play()
        gravityFactor(playback).set(1)
        stage.pump(20, 6)
        const first = stage.snapshot().particles[0]
        expect(first.vy).toBeCloseTo(60, 9)

        gravityFactor(playback).reset()
        optionOf(playback, 'kinetics.maxVelocity').set(20)
        const next = nextOf(stage, first.id)

        expect(next.vy).toBeCloseTo(20, 9)
        expect(next.y - first.y).toBeCloseTo(20 * 0.02, 9)
    })
})

describe('each force taken away on its own, and one of several', () => {
    /** Rightwards at 100 px/s, with the project damping and wind of `forces`. */
    const moving = (factors: Record<string, number>, forces: Record<string, unknown>) => {
        const config = stream({ kinetics: { velocity: { angle: 0, magnitude: 100 } } })
        config.externalForces = { ...config.externalForces, ...forces }
        const stage = createStage(config)
        const playback = stage.play()
        for (const [factor, value] of Object.entries(factors)) optionOf(playback, `externalForces.${factor}`).set(value)
        stage.pump(20, 6)
        return { stage, playback, first: stage.snapshot().particles[0] }
    }

    test('Damping taken away: the particle stops braking and keeps vx', () => {
        const { stage, playback, first } = moving({ dampingFactor: 1 }, { gravity: 0, damping: 1 })
        expect(first.vx).toBeLessThan(99)

        optionOf(playback, 'externalForces.dampingFactor').reset()
        const one = nextOf(stage, first.id)
        const two = nextOf(stage, first.id)

        expect(one.vx).toBeCloseTo(first.vx, 9)
        expect(two.vx).toBeCloseTo(first.vx, 9)
    })

    test('Wind taken away: the particle stops drifting faster and keeps vx', () => {
        const { stage, playback, first } = moving({ windFactor: 1 }, { gravity: 0, wind: { angle: 0, magnitude: 300 } })
        expect(first.vx).toBeGreaterThan(101)

        optionOf(playback, 'externalForces.windFactor').reset()
        const one = nextOf(stage, first.id)
        const two = nextOf(stage, first.id)

        expect(one.vx).toBeCloseTo(first.vx, 9)
        expect(two.vx).toBeCloseTo(first.vx, 9)
    })

    test('gravity taken away out of gravity and wind: vy stays, the wind goes on', () => {
        const { stage, playback, first } = moving(
            { gravityFactor: 1, windFactor: 1 },
            { wind: { angle: 0, magnitude: 300 } },
        )
        expect(first.vy).toBeGreaterThan(1)

        gravityFactor(playback).reset()
        const one = nextOf(stage, first.id)
        const two = nextOf(stage, first.id)

        expect(one.vy).toBeCloseTo(first.vy, 9)
        expect(two.vy).toBeCloseTo(first.vy, 9)
        expect(one.vx - first.vx).toBeCloseTo(300 * 0.02, 6)
        expect(two.vx - one.vx).toBeCloseTo(300 * 0.02, 6)
    })
})

describe('other strategies of a factor added with the effect running', () => {
    test('a Linked factor (constant 1) reaches the live particles', () => {
        const stage = createStage(stream())
        const playback = stage.play()
        stage.pump(20, 5)
        const lastId = lastIdOf(stage)

        gravityFactor(playback).set({
            sourceParameterId: 'lifeProgress',
            transferFunction: {
                points: [
                    { x: 0, y: 1 },
                    { x: 1, y: 1 },
                ],
                segmentBends: [0],
            },
        })
        const particles = stage.pump(20, 5).particles

        expect(upTo(particles, lastId).every((particle) => particle.vy > 1)).toBe(true)
    })

    test.each([
        ['Range [1, 1]', { min: 1, max: 1 }],
        ['List [1]', { values: [{ value: 1 }], selectionMode: 'random' }],
    ])('%s added: the live particles keep vy = 0, the newborn fall', (_name, config) => {
        const stage = createStage(stream())
        const playback = stage.play()
        stage.pump(20, 5)
        const lastId = lastIdOf(stage)

        gravityFactor(playback).set(config)
        const particles = stage.pump(20, 5).particles

        expect(vyOf(upTo(particles, lastId)).every((vy) => vy === 0)).toBe(true)
        const born = after(particles, lastId)
        expect(born.length).toBeGreaterThan(2)
        expect(born.every((particle) => particle.vy > 1)).toBe(true)
    })
})
