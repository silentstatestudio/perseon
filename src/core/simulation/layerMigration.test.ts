import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, WORLD, type Stage, type TracedParticle } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { SeededRNG } from '../utils/SeededRNG'
import type { FakeRenderer } from '../testing'
import type { Emitter } from './Emitter'
import type { ParameterHandle } from './ParameterHandle'
import type { ParticleItem } from './ParticleItem'
import type { ParticleLayer } from './ParticleLayer'
import type { PerseonPlayback } from './PerseonPlayback'
import type { CustomParameterOption, ParticleAnimationOptions, PointForceConfig } from '../types'

/**
 * When a `set` changes the shape of a layer that has live particles, the
 * layer changes program and every live particle is migrated by key `(node, role)`.
 * What these tests SUPPOSE:
 *
 *  - The layout of the program a layer runs is `layer.compiledParameters.layout`
 *    (`ProgramLayout`: `entries`, `slotOf(node, role)`) and a particle keeps its
 *    state in `particle.mem`. A key is `role:node` (`'base:rotation.value'`,
 *    `'local:localParameters.k'`): the same pair the layout hands indices to.
 *    The tests read `mem` by key, never by a fixed index.
 *  - A migration is invisible from the API: `option(path).set(config)` on a layer
 *    with live particles goes through.
 *  - Seeding of a new `'particle'` local draws one sample per live particle, in
 *    the order of `emitter.particles`, from the generator the particles draw from: the
 *    playback's generator of the births (`instance.birthRng`), not the emitter's own.
 *
 * A "neutral" stack is a modifier of strength 0: it changes the shape of a node
 * (a stack, hence a base slot) without changing its value, so a run with the
 * `set` and a control run without it must show the same particles.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

const NEUTRAL_MODIFIER = {
    source: {
        type: 'modulator',
        modulator: { shape: 'sine', frequency: 0, amplitude: 1, offset: 0, phase: 0.25 },
    },
    blend: 'add',
    strength: 0,
}
/** A base under a stack that does not change it. */
const stack = (base: unknown) => ({ base, modifiers: [NEUTRAL_MODIFIER] }) as never

const HUNDREDTHS_TO_RADIANS = {
    points: [
        { x: 0, y: 0 },
        { x: 500, y: 5 },
    ],
    segmentBends: [0],
}
/** 100 on the 0-500 domain of a local is 1 radian. */
const radiansFrom = (id: string) => ({ sourceParameterId: id, transferFunction: HUNDREDTHS_TO_RADIANS })
const scaleFrom = (id: string) => ({
    sourceParameterId: id,
    transferFunction: {
        points: [
            { x: 0, y: 0.5 },
            { x: 500, y: 1.5 },
        ],
        segmentBends: [0],
    },
})

const particleLocal = (id: string, value: CustomParameterOption['value']): CustomParameterOption => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 500 },
    value,
    sampleScope: 'particle',
})

const PULL: PointForceConfig = {
    id: 'pull',
    name: 'Pull',
    position: { x: 300, y: 0 },
    mode: 'attract',
    strength: 500,
    radius: 1000,
    falloff: 'none',
    enabled: true,
}

const CAPACITY = { maxAlive: 1000, initialPoolSize: 4 }

/** One emitter `a`, one layer `main`, `count` particles on the first frame. */
const burst = (layerOptions: Parameters<typeof layer>[0], count = 6, extra: Partial<ParticleAnimationOptions> = {}) =>
    animation({
        ...extra,
        emitters: [emitter({ id: 'a', emission: { count }, capacity: CAPACITY, particles: layer(layerOptions) })],
    })

/** The same, with one particle per frame at 20 ms steps. */
const stream = (layerOptions: Parameters<typeof layer>[0], emitterOverrides = {}) =>
    animation({
        emitters: [
            emitter({
                id: 'a',
                emission: { rate: 50 },
                capacity: CAPACITY,
                randomness: { seedMode: 'fixed', seed: 7 },
                ...emitterOverrides,
                particles: layer({ id: 'main', ...layerOptions }),
            }),
        ],
    })

const emitterOf = (playback: PerseonPlayback): Emitter => playback.instance.getEmitter('a') as Emitter
const layerOf = (playback: PerseonPlayback): ParticleLayer => emitterOf(playback).layers[0] as ParticleLayer
const liveOf = (playback: PerseonPlayback): ParticleItem[] => [...emitterOf(playback).particles]

/** The state of a particle by key, read through the layout of the program its layer runs now. */
const memByKey = (playback: PerseonPlayback, particle: ParticleItem): Record<string, number> =>
    Object.fromEntries(
        layerOf(playback).compiledParameters.layout.entries.map((entry) => [
            `${entry.role}:${entry.node}`,
            particle['mem'][entry.index],
        ]),
    )

const slotOf = (playback: PerseonPlayback, node: string, role: string): number | undefined =>
    (
        layerOf(playback).compiledParameters.layout as {
            slotOf(node: string, role: string): number | undefined
        }
    ).slotOf(node, role)

const lastIdOf = (stage: Stage) => Math.max(-1, ...stage.snapshot().particles.map((particle) => particle.id))
const bornAfter = (particles: TracedParticle[], id: number) => particles.filter((particle) => particle.id > id)
const catchError = (run: () => void): unknown => {
    try {
        run()
    } catch (error) {
        return error
    }
    return undefined
}

beforeEach(() => {
    expect.hasAssertions()
})

// ── 1. Migration by key ─────────────────────────────────────────────────────

/**
 * A layer with a state of every role: a velocity with a dynamic angle (its
 * base), a static magnitude (polar), gravity (accumulators), a rotation over a
 * velocity (base and accumulator), an alpha stack (base), a point force factor
 * and a `'particle'` local read by the scale.
 */
const everyRole = () =>
    animation({
        externalForces: { gravity: 100 },
        pointForces: [PULL],
        emitters: [
            {
                ...emitter({
                    id: 'a',
                    emission: { count: 6 },
                    capacity: CAPACITY,
                    particles: layer({
                        id: 'main',
                        kinetics: {
                            velocity: { angle: stack({ min: 0, max: 6 }), magnitude: { min: 50, max: 150 } },
                        },
                        scale: { value: scaleFrom('k') },
                        rotation: { value: stack({ min: 0, max: 6 }), velocity: { min: -1, max: 1 } },
                        alpha: { value: stack({ min: 0.2, max: 0.9 }) },
                        externalForces: { pointForceFactors: { pull: { min: 0.5, max: 1 } } },
                    }),
                }),
                localParameters: [particleLocal('k', { min: 0, max: 500 })],
            },
        ],
    })

const ROLES = [
    'local:localParameters.k',
    'base:kinetics.velocity.angle',
    'polar:kinetics.velocity.magnitude',
    'accumulator:kinetics.velocity',
    'accumulator:kinetics.velocity.y',
    'base:rotation.value',
    'accumulator:rotation.value',
    'base:alpha.value',
    'pointForceFactor:externalForces.pointForceFactors.pull',
]

/** Lifetime as a stack takes a base slot before every other one: it moves them all. */
const LIFETIME_STACK = stack(100)

describe('migration by key (node, role)', () => {
    test('a live particle keeps the value of each key that goes on existing: base, polar, accumulator, factor and local', () => {
        const stage = createStage(everyRole())
        const playback = stage.play()
        stage.pump(20, 5)
        const live = liveOf(playback)
        expect(live).toHaveLength(6)
        const before = live.map((particle) => memByKey(playback, particle))
        const slotsBefore = ROLES.map((key) => {
            const [role, node] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]
            return slotOf(playback, node, role)
        })
        for (const key of ROLES) {
            expect(Object.keys(before[0])).toContain(key)
            // Every role holds something worth losing in every particle.
            before.forEach((state) => expect(state[key]).not.toBe(0))
        }

        layerOf(playback).option('lifetime').set(LIFETIME_STACK)

        expect(layerOf(playback).aliveCount).toBe(6)
        const after = live.map((particle) => memByKey(playback, particle))
        expect(Object.keys(after[0])).toContain('base:lifetime')
        ROLES.forEach((key) => after.forEach((state, index) => expect(state[key]).toBe(before[index][key])))
        // The test moved the slots, so it is not comparing a layout with itself.
        const slotsAfter = ROLES.map((key) => {
            const [role, node] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)]
            return slotOf(playback, node, role)
        })
        expect(slotsAfter.filter((slot, index) => slot !== slotsBefore[index]).length).toBeGreaterThanOrEqual(5)
    })

    test('a key that disappears is forgotten: a node that stops holding a base leaves no key behind', () => {
        const stage = createStage(everyRole())
        const playback = stage.play()
        stage.pump(20, 3)
        expect(slotOf(playback, 'alpha.value', 'base')).toBeDefined()

        layerOf(playback).option('alpha.value').set(0.5)

        expect(slotOf(playback, 'alpha.value', 'base')).toBeUndefined()
        const keys = Object.keys(memByKey(playback, liveOf(playback)[0]))
        expect(keys).not.toContain('base:alpha.value')
        expect(keys).toContain('base:rotation.value')
        expect(layerOf(playback).aliveCount).toBe(6)
    })

    test('the particles go on as if nothing had happened: the next ticks equal those of a run without the set', () => {
        const run = (withSet: boolean) => {
            const stage = createStage(everyRole())
            const playback = stage.play()
            stage.pump(20, 5)
            if (withSet) layerOf(playback).option('lifetime').set(LIFETIME_STACK)
            return stage.pump(20, 5).particles
        }

        const control = run(false)
        const migrated = run(true)

        expect(migrated).toHaveLength(control.length)
        migrated.forEach((particle, index) => {
            for (const field of ['x', 'y', 'vx', 'vy', 'rotation', 'scaleX', 'alpha'] as const) {
                expect(particle[field]).toBeCloseTo(control[index][field], 9)
            }
        })
    })
})

// ── 2. Seeding ──────────────────────────────────────────────────────────────

describe('seeding of the keys a migration adds', () => {
    // The emitter's generator (`emitter.getRng()`) keeps only the emitter's own draws; a
    // particle draws from the playback's generator of the births, and so does its migration.
    test("a new 'particle' local: one sample per live particle, drawn from the particles' generator, in the order of the particles", () => {
        const stage = createStage({
            ...burst({ rotation: { value: 0 } }),
            localParameters: [particleLocal('k', { min: 0, max: 500 })],
        })
        const playback = stage.play()
        stage.pump(20, 3)
        const live = liveOf(playback)
        expect(slotOf(playback, 'localParameters.k', 'local')).toBeUndefined()
        const births = playback.instance.birthRng
        const emitterState = Array.from(emitterOf(playback).getRng().getState())
        const replica = new SeededRNG()
        replica.setState(births.getState())
        const expected = live.map(() => replica.nextRange(0, 500))

        layerOf(playback).option('rotation.value').set(radiansFrom('k'))

        const slot = slotOf(playback, 'localParameters.k', 'local') as number
        expect(slot).toBeDefined()
        live.forEach((particle, index) => expect(particle['mem'][slot]).toBeCloseTo(expected[index], 6))
        expect(new Set(live.map((particle) => particle['mem'][slot])).size).toBe(live.length)
        // Exactly one draw per particle, and the emitter's own generator not touched.
        expect(Array.from(births.getState())).toEqual(Array.from(replica.getState()))
        expect(Array.from(emitterOf(playback).getRng().getState())).toEqual(emitterState)
        // The node reads it from now on.
        stage.pump(20, 1)
        live.forEach((particle) => expect(particle.rotation).toBeCloseTo(particle['mem'][slot] / 100, 6))
    })

    test("a new 'particle' local is reproducible: the same seed and the same set at the same tick give the same samples", () => {
        const samples = () => {
            const stage = createStage({
                ...burst({ rotation: { value: 0 } }),
                localParameters: [particleLocal('k', { min: 0, max: 500 })],
            })
            const playback = stage.play()
            stage.pump(20, 3)
            layerOf(playback).option('rotation.value').set(radiansFrom('k'))
            const slot = slotOf(playback, 'localParameters.k', 'local') as number
            return liveOf(playback).map((particle) => particle['mem'][slot])
        }

        expect(samples()).toEqual(samples())
    })

    test('a new base is the current value of the field, not the one it was born with', () => {
        const stage = createStage(burst({ rotation: { value: { min: 0, max: 6 }, velocity: { min: -1, max: 1 } } }))
        const playback = stage.play()
        stage.pump(20, 4)
        const live = liveOf(playback)
        const current = live.map((particle) => particle.rotation)
        expect(slotOf(playback, 'rotation.value', 'base')).toBeUndefined()
        expect(new Set(current).size).toBe(live.length)

        layerOf(playback)
            .option('rotation.value')
            .set(stack({ min: 0, max: 6 }))

        const slot = slotOf(playback, 'rotation.value', 'base') as number
        expect(slot).toBeDefined()
        live.forEach((particle, index) => expect(particle['mem'][slot]).toBeCloseTo(current[index], 12))
    })

    test('a new base starts the field where it was: the rotation goes on as in a run that never set it', () => {
        const run = (withSet: boolean) => {
            const stage = createStage(burst({ rotation: { value: { min: 0, max: 6 }, velocity: { min: -1, max: 1 } } }))
            const playback = stage.play()
            stage.pump(20, 4)
            if (withSet)
                layerOf(playback)
                    .option('rotation.value')
                    .set(stack({ min: 0, max: 6 }))
            return stage.pump(20, 3).particles.map((particle) => particle.rotation)
        }

        const control = run(false)
        const migrated = run(true)

        migrated.forEach((rotation, index) => expect(rotation).toBeCloseTo(control[index], 9))
    })

    const staticVelocity = () =>
        burst({ kinetics: { velocity: { angle: { min: 0, max: 6 }, magnitude: { min: 50, max: 150 } } } })

    test('a polar component, with the angle turned dynamic: the magnitude is derived from the cartesian velocity', () => {
        const stage = createStage(staticVelocity())
        const playback = stage.play()
        stage.pump(20, 3)
        const live = liveOf(playback)
        const magnitudes = live.map((particle) => particle.velocityMagnitude)
        expect(slotOf(playback, 'kinetics.velocity.magnitude', 'polar')).toBeUndefined()
        expect(new Set(magnitudes).size).toBe(live.length)

        layerOf(playback)
            .option('kinetics.velocity')
            .set({ angle: stack({ min: 0, max: 6 }), magnitude: { min: 50, max: 150 } } as never)

        const slot = slotOf(playback, 'kinetics.velocity.magnitude', 'polar') as number
        expect(slot).toBeDefined()
        live.forEach((particle, index) => expect(particle['mem'][slot]).toBeCloseTo(magnitudes[index], 9))
    })

    test('a polar component, with the magnitude turned dynamic: the angle is derived from the cartesian velocity', () => {
        const stage = createStage(staticVelocity())
        const playback = stage.play()
        stage.pump(20, 3)
        const live = liveOf(playback)
        const angles = live.map((particle) => particle.velocityAngle)
        expect(slotOf(playback, 'kinetics.velocity.angle', 'polar')).toBeUndefined()
        expect(new Set(angles).size).toBe(live.length)

        layerOf(playback)
            .option('kinetics.velocity')
            .set({ angle: { min: 0, max: 6 }, magnitude: stack({ min: 50, max: 150 }) } as never)

        const slot = slotOf(playback, 'kinetics.velocity.angle', 'polar') as number
        expect(slot).toBeDefined()
        live.forEach((particle, index) => expect(particle['mem'][slot]).toBeCloseTo(angles[index], 9))
    })

    test('a new accumulator starts at 0, even over the index where a key that went away left a value', () => {
        const stage = createStage(
            burst({ rotation: { value: stack({ min: 0, max: 6 }) }, alpha: { value: stack({ min: 0.2, max: 0.9 }) } }),
        )
        const playback = stage.play()
        stage.pump(20, 3)
        const live = liveOf(playback)
        const alphaSlot = slotOf(playback, 'alpha.value', 'base') as number
        // Before: [rotation base, alpha base]. After, the accumulator of the rotation takes the index of the alpha's base.
        live.forEach((particle) => expect(particle['mem'][alphaSlot]).not.toBe(0))
        const alphaBases = live.map((particle) => memByKey(playback, particle)['base:alpha.value'])

        layerOf(playback)
            .option('rotation')
            .set({ value: stack({ min: 0, max: 6 }), velocity: { min: -1, max: 1 } } as never)

        const slot = slotOf(playback, 'rotation.value', 'accumulator') as number
        expect(slot).toBe(alphaSlot)
        live.forEach((particle) => expect(particle['mem'][slot]).toBe(0))
        live.forEach((particle, index) =>
            expect(particle['mem'][slotOf(playback, 'alpha.value', 'base') as number]).toBe(alphaBases[index]),
        )
    })

    test('the factor of a point force the layer did not declare is neutral: the live particles are not pulled, the newborn are', () => {
        // The animation declares the force; the layer has no factor for it.
        const forced = createStage({
            ...stream({ kinetics: { position: { x: 0, y: 0 }, velocity: { angle: 0, magnitude: 0 } } }),
            pointForces: [PULL],
        })
        const playback = forced.play()
        forced.pump(20, 4)
        const lastId = lastIdOf(forced)
        const live = liveOf(playback)
        expect(live.length).toBeGreaterThan(2)
        expect(slotOf(playback, 'externalForces.pointForceFactors.pull', 'pointForceFactor')).toBeUndefined()

        layerOf(playback)
            .option('externalForces.pointForceFactors')
            .set({ pull: 1 } as never)

        const slot = slotOf(playback, 'externalForces.pointForceFactors.pull', 'pointForceFactor') as number
        expect(slot).toBeDefined()
        live.forEach((particle) => expect(particle['mem'][slot]).toBe(0))
        live.forEach((particle) => expect(particle.pointForceFactors.has('pull')).toBe(false))
        const particles = forced.pump(20, 5).particles
        const old = particles.filter((particle) => particle.id <= lastId)
        const born = bornAfter(particles, lastId)
        expect(born.length).toBeGreaterThan(2)
        old.forEach((particle) => expect(Math.abs(particle.x) + Math.abs(particle.y)).toBeLessThan(1e-9))
        born.forEach((particle) => expect(particle.x).toBeGreaterThan(1e-6))
    })
})

// ── 3. Lists ────────────────────────────────────────────────────────────────

/** Eight rotations in order, inside the domain of a rotation. */
const ORDERED = { selectionMode: 'ordered', values: [1, 2, 3, 4, 5, 6, 7, 8].map((step) => ({ value: step / 2 })) }
const SHUFFLE = { selectionMode: 'shuffle', values: [1, 2, 3, 4].map((step) => ({ value: step })) }

/** What each frame's births were born with, over `frames` frames; `act` runs before each one (1-based). */
const bornOverFrames = (
    options: ParticleAnimationOptions,
    frames: number,
    act: (frame: number, playback: PerseonPlayback) => void = () => {},
    pick: (particle: TracedParticle) => number = (particle) => particle.rotation,
) => {
    const stage = createStage(options)
    const playback = stage.play()
    const born: number[] = []
    for (let frame = 1; frame <= frames; frame++) {
        act(frame, playback)
        const lastId = lastIdOf(stage)
        born.push(...bornAfter(stage.pump(20, 1).particles, lastId).map(pick))
    }
    return born
}

describe('lists through a migration', () => {
    test('an ordered list goes on where it was when the shape of another node changes, and when it comes back to the data', () => {
        const options = () => stream({ rotation: { value: ORDERED as never }, alpha: { value: 0.5 } })
        const control = bornOverFrames(options(), 9)

        const migrated = bornOverFrames(options(), 9, (frame, playback) => {
            const alpha = layerOf(playback).option('alpha.value')
            if (frame === 4) alpha.set(stack(0.5))
            // Back to `overlay = null`: the layer's lists that go on are not emptied.
            if (frame === 7) alpha.reset()
        })

        expect(new Set(control).size).toBeGreaterThan(4)
        expect(migrated).toEqual(control)
    })

    test('a shuffle bag goes on where it was, in the middle of the bag', () => {
        const options = () => stream({ rotation: { value: SHUFFLE as never }, alpha: { value: 0.5 } })
        const control = bornOverFrames(options(), 14)

        // One birth a frame, from the first: frame 6 is the sixth birth, in the middle of the second bag of four.
        const migrated = bornOverFrames(options(), 14, (frame, playback) => {
            if (frame === 6) layerOf(playback).option('alpha.value').set(stack(0.5))
        })

        expect(new Set(control).size).toBeGreaterThan(1)
        expect(migrated).toEqual(control)
    })

    test("a list that changes with the shape starts from zero: the node's new Compiled has its own memory", () => {
        const options = () => stream({ rotation: { value: ORDERED as never } })
        const control = bornOverFrames(options(), 10)

        const migrated = bornOverFrames(options(), 10, (frame, playback) => {
            if (frame === 5) layerOf(playback).option('rotation.value').set(stack(ORDERED))
        })

        // One birth a frame, from the first: four births before the set, six after it. The cursor had
        // advanced, so without the restart the fifth birth would not be the first item.
        expect(control[4]).not.toBe(0.5)
        expect(migrated.slice(0, 4)).toEqual(control.slice(0, 4))
        expect(migrated.slice(4)).toEqual([0.5, 1, 1.5, 2, 2.5, 3])
    })

    test("the list of a 'particle' local goes on where it was through a migration of another node", () => {
        const options = () => ({
            ...stream({ rotation: { value: radiansFrom('k') as never }, alpha: { value: 0.5 } }),
            localParameters: [
                particleLocal('k', {
                    selectionMode: 'ordered',
                    values: [0, 100, 200, 300, 400].map((value) => ({ value })),
                } as never),
            ],
        })
        const control = bornOverFrames(options(), 9)

        const migrated = bornOverFrames(options(), 9, (frame, playback) => {
            if (frame === 4) layerOf(playback).option('alpha.value').set(stack(0.5))
        })

        expect(new Set(control).size).toBeGreaterThan(3)
        expect(migrated).toEqual(control)
    })

    describe('the emitter lists, with the program of its parameters rebuilt', () => {
        const COUNTS = { selectionMode: 'ordered', values: [1, 2, 3, 4, 5, 6].map((value) => ({ value })) }
        const cycles = () =>
            animation({
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { count: COUNTS as never },
                        playback: { repeat: 20, interval: 0.1 },
                        capacity: CAPACITY,
                        particles: layer({ id: 'main' }),
                    }),
                ],
            })

        /** Particles born in each frame of 100 ms: one cycle per frame. */
        const birthsPerFrame = (frames: number, act: (frame: number, playback: PerseonPlayback) => void) => {
            const stage = createStage(cycles())
            const playback = stage.play()
            const births: number[] = []
            for (let frame = 1; frame <= frames; frame++) {
                act(frame, playback)
                const lastId = lastIdOf(stage)
                births.push(bornAfter(stage.pump(100, 1).particles, lastId).length)
            }
            return births
        }

        test('a set that rebuilds the unit does not empty the list of the count', () => {
            const control = birthsPerFrame(8, () => {})

            // `startDelay` is read at the session: it rebuilds the unit and changes nothing of this run.
            const set = birthsPerFrame(8, (frame, playback) => {
                if (frame === 4) emitterOf(playback).option('playback.startDelay').set(0.5)
            })

            expect(new Set(control).size).toBeGreaterThan(3)
            expect(set).toEqual(control)
        })

        test('overlay = null does not empty it either: the lists that go on are kept', () => {
            const control = birthsPerFrame(9, () => {})

            const back = birthsPerFrame(9, (frame, playback) => {
                const startDelay = emitterOf(playback).option('playback.startDelay')
                if (frame === 4) startDelay.set(0.5)
                if (frame === 7) startDelay.reset()
            })

            expect(back).toEqual(control)
        })
    })
})

// ── 4. Render ──────────────────────────────────────────────────────────────

describe('the render group refreshes what an overlay adds to a layer that did not have it', () => {
    const groupOf = (stage: Stage) => {
        const renderer = stage.renderer as FakeRenderer
        return renderer.nodes[0].children[0].groups[0]
    }
    const flags = (stage: Stage) => {
        const { vertex, rotation, color } = groupOf(stage).options.dynamicProperties
        return { vertex, rotation, color }
    }
    const STATIC = { vertex: false, rotation: false, color: false }

    const setAndRead = (path: string, config: unknown) => {
        const stage = createStage(burst({}, 2))
        const playback = stage.play()
        stage.pump(20, 2)
        expect(flags(stage)).toEqual(STATIC)

        ;(layerOf(playback).option(path as never) as ParameterHandle<unknown>).set(config as never)

        // The particles are still drawn, in the group the renderer now holds.
        expect(groupOf(stage).size).toBe(2)
        stage.pump(20, 1)
        expect(groupOf(stage).size).toBe(2)
        return flags(stage)
    }

    test('rotation: its buffer stops being static', () => {
        expect(setAndRead('rotation.value', 1)).toEqual({ ...STATIC, rotation: true })
    })

    test('scale: the vertex buffer stops being static', () => {
        expect(setAndRead('scale.value', { x: 2, y: 2 })).toEqual({ ...STATIC, vertex: true })
    })

    test('color: the color buffer stops being static', () => {
        expect(setAndRead('color.value', 0xff0000)).toEqual({ ...STATIC, color: true })
    })

    test('alpha: the color buffer stops being static', () => {
        expect(setAndRead('alpha.value', 0.5)).toEqual({ ...STATIC, color: true })
    })
})

// ── 5. A set from onUpdate ──────────────────────────────────────────────────

describe('a set asked from onUpdate, in the middle of the particle loop', () => {
    test('does not migrate in the middle: it waits for the end of the tick and migrates then', () => {
        // The handle exists only once the playback does, and the callback is part of the config.
        const attempt: {
            handle?: ParameterHandle<unknown>
            playback?: PerseonPlayback
            error?: unknown
            asked?: boolean
            during?: boolean
        } = {}
        const stage = createStage(
            stream({
                alpha: { value: 0.5 },
                onUpdate: () => {
                    const { handle, playback } = attempt
                    // Once, on a tick that has particles alive: the ones a migration would have to move.
                    if (handle === undefined || playback === undefined || attempt.asked === true) return
                    if (liveOf(playback).length < 3) return
                    attempt.asked = true
                    attempt.error = catchError(() => handle.set(stack(0.5)))
                    attempt.during = handle.overridden
                },
            }),
        )
        const playback = stage.play()
        const handle = layerOf(playback).option('alpha.value') as ParameterHandle<unknown>
        attempt.handle = handle
        attempt.playback = playback
        const program = layerOf(playback).compiledParameters

        stage.pump(20, 5)

        expect(attempt.asked).toBe(true)
        expect(attempt.error).toBeUndefined()
        // In the middle of the loop nothing had changed yet; after the tick the set is in force.
        expect(attempt.during).toBe(false)
        expect(handle.overridden).toBe(true)
        expect(layerOf(playback).compiledParameters).not.toBe(program)
        const slot = slotOf(playback, 'alpha.value', 'base') as number
        expect(slot).toBeDefined()
        expect(liveOf(playback).length).toBeGreaterThan(2)
        liveOf(playback).forEach((particle) => expect(particle['mem'][slot]).toBeCloseTo(0.5, 12))
    })
})

// ── 6. List memory, accumulators and render group rebuilds ────────────────────────────────────────────────────────────────────

describe('one list config two nodes share', () => {
    const SHARED = { selectionMode: 'ordered', values: [1, 2, 3, 4, 5].map((step) => ({ value: step / 10 })) }

    test('keeps a memory per node: a set of another node does not send the second one back to its first item', () => {
        // The very same object in both nodes: the key of a list memory is its node and its config.
        const options = () => stream({ rotation: { value: SHARED as never }, alpha: { value: SHARED as never } })
        const both = (particle: TracedParticle) => particle.rotation * 10 + particle.alpha
        const control = bornOverFrames(options(), 8, () => {}, both)

        const migrated = bornOverFrames(
            options(),
            8,
            (frame, playback) => {
                if (frame === 4) layerOf(playback).option('scale.value').set(stack(1))
            },
            both,
        )

        expect(new Set(control).size).toBeGreaterThan(3)
        expect(migrated).toEqual(control)
    })
})

describe('a new base under an accumulator that goes on is the field less the accumulator', () => {
    /** What `read` gives of the particles that were alive at the set, over the three frames after it. */
    const afterSet = (
        options: ParticleAnimationOptions,
        set: ((playback: PerseonPlayback) => void) | null,
        read: (particle: TracedParticle) => number[],
    ) => {
        const stage = createStage(options)
        const playback = stage.play()
        stage.pump(20, 5)
        const lastId = lastIdOf(stage)
        set?.(playback)
        const frames: number[][] = []
        for (let frame = 0; frame < 3; frame++) {
            const alive = stage.pump(20, 1).particles.filter((particle) => particle.id <= lastId)
            frames.push(alive.flatMap(read))
        }
        return frames
    }

    test('scalar: a Linked rotation over a velocity, turned into a stack, goes on where it was', () => {
        const options = () => ({
            ...burst({ rotation: { value: radiansFrom('k') as never, velocity: { min: -1, max: 1 } } }),
            localParameters: [particleLocal('k', 100)],
        })
        const rotation = (particle: TracedParticle) => [particle.rotation]
        const control = afterSet(options(), null, rotation)

        const migrated = afterSet(
            options(),
            (playback) => {
                expect(slotOf(playback, 'rotation.value', 'accumulator')).toBeDefined()
                layerOf(playback)
                    .option('rotation.value')
                    .set(stack({ min: 0, max: 6 }))
                expect(slotOf(playback, 'rotation.value', 'base')).toBeDefined()
            },
            rotation,
        )

        expect(control[0].length).toBe(6)
        // The accumulators differ, or the test would not tell the subtraction from its absence.
        expect(new Set(control[0]).size).toBeGreaterThan(1)
        migrated.forEach((frame, index) =>
            frame.forEach((value, particle) => expect(value).toBeCloseTo(control[index][particle], 9)),
        )
    })

    test('polar: a velocity under gravity whose dynamic component changes goes on as without the set', () => {
        const options = () =>
            burst(
                {
                    kinetics: { velocity: { angle: stack({ min: 0, max: 6 }), magnitude: { min: 50, max: 150 } } },
                    externalForces: { gravityFactor: 1 },
                },
                6,
                { externalForces: { gravity: 300 } },
            )
        const velocity = (particle: TracedParticle) => [particle.vx, particle.vy]
        const control = afterSet(options(), null, velocity)

        const migrated = afterSet(
            options(),
            (playback) => {
                expect(slotOf(playback, 'kinetics.velocity', 'accumulator')).toBeDefined()
                layerOf(playback)
                    .option('kinetics.velocity')
                    .set({ angle: { min: 0, max: 6 }, magnitude: stack({ min: 50, max: 150 }) } as never)
                expect(slotOf(playback, 'kinetics.velocity.angle', 'polar')).toBeDefined()
                expect(slotOf(playback, 'kinetics.velocity.magnitude', 'base')).toBeDefined()
            },
            velocity,
        )

        expect(control[0].length).toBe(12)
        migrated.forEach((frame, index) =>
            frame.forEach((value, component) => expect(value).toBeCloseTo(control[index][component], 9)),
        )
    })
})

describe('a layer whose render group is rebuilt', () => {
    /** Three layers, two particles each, none with a rotation: a set of one adds it. */
    const threeLayers = (spawnStrategy: 'back' | 'front' = 'back') =>
        animation({
            emitters: [
                emitter({
                    id: 'a',
                    emission: { count: 6, spawnStrategy },
                    capacity: CAPACITY,
                    particles: {
                        selectionMode: 'ordered',
                        values: ['first', 'middle', 'last'].map((id) => ({ value: layer({ id }) })),
                    } as never,
                }),
            ],
        })
    const nodeOf = (stage: Stage) => (stage.renderer as FakeRenderer).nodes[0].children[0]
    const layerAt = (playback: PerseonPlayback, index: number) => emitterOf(playback).layers[index] as ParticleLayer

    for (const spawnStrategy of ['back', 'front'] as const) {
        test(`takes the place of the old one, which is destroyed, and draws the same particles in the same order (${spawnStrategy})`, () => {
            const stage = createStage(threeLayers(spawnStrategy))
            const playback = stage.play()
            stage.pump(20, 2)
            const node = nodeOf(stage)
            const [first, middle, last] = node.groups
            const drawn = [...middle.particles]
            expect(drawn).toHaveLength(2)
            const total = playback.numberOfParticles

            layerAt(playback, 1).option('rotation.value').set(1)

            expect(node.groups).toHaveLength(3)
            expect(middle.destroyed).toBe(true)
            expect(middle.size).toBe(0)
            expect(node.groups[0]).toBe(first)
            expect(node.groups[2]).toBe(last)
            expect(node.groups[1]).not.toBe(middle)
            expect(node.groups[1].options.dynamicProperties.rotation).toBe(true)
            expect(node.groups[1].particles).toEqual(drawn)
            expect(layerAt(playback, 1).aliveCount).toBe(2)
            expect(playback.numberOfParticles).toBe(total)
            expect(node.groups.reduce((sum, group) => sum + group.size, 0)).toBe(total)
        })
    }

    test('goes back where the old group was, after another layer moved it with zIndex', () => {
        const stage = createStage(threeLayers())
        const playback = stage.play()
        stage.pump(20, 1)
        const node = nodeOf(stage)
        const [first, middle, last] = node.groups
        // [first, middle, last] → [last, first, middle]: the first layer's group is now at 1, its zIndex still 0.
        layerAt(playback, 2).zIndex = 0
        expect(node.groups).toEqual([last, first, middle])

        layerAt(playback, 0).option('rotation.value').set(1)

        expect(first.destroyed).toBe(true)
        expect(node.groups[0]).toBe(last)
        expect(node.groups[2]).toBe(middle)
        expect(node.groups[1].options.dynamicProperties.rotation).toBe(true)
        expect(node.groups[1].size).toBe(2)
    })
})

describe("a new 'particle' local drawn from a list", () => {
    test("seeds the live particles from the layer's memory of the list, which the next births go on with", () => {
        const stage = createStage({
            ...stream({ rotation: { value: 0 } }),
            localParameters: [
                particleLocal('k', {
                    selectionMode: 'ordered',
                    values: [100, 200, 300, 400, 500, 0].map((value) => ({ value })),
                } as never),
            ],
        })
        const playback = stage.play()
        // 50 a second in steps of 20 ms: born at 0 and 0.02 s; the one at 0.04 s starts the next step.
        stage.pump(20, 2)
        const live = liveOf(playback)
        expect(live).toHaveLength(2)

        layerOf(playback).option('rotation.value').set(radiansFrom('k'))

        const slot = slotOf(playback, 'localParameters.k', 'local') as number
        expect(live.map((particle) => particle['mem'][slot])).toEqual([100, 200])
        const lastId = lastIdOf(stage)
        const born = bornAfter(stage.pump(20, 2).particles, lastId)
        expect(born.map((particle) => particle.rotation)).toEqual([3, 4])
    })
})

describe('a new base of the position is the field less the emission transform it was born with', () => {
    const IDENTITY_500 = {
        points: [
            { x: 0, y: 0 },
            { x: 500, y: 500 },
        ],
        segmentBends: [0],
    }

    test('a Fixed position turned into a neutral stack stays where it was: the offset is not added twice', () => {
        const stage = createStage(burst({ kinetics: { position: { x: 0, y: 0 } } }, 3))
        const playback = stage.animation.play({ parent: WORLD, transform: { x: 50, y: 20 } })
        stage.pump(20, 2)

        layerOf(playback).option('kinetics.position.x').set(stack(0))
        layerOf(playback).option('kinetics.position.y').set(stack(0))
        const slot = slotOf(playback, 'kinetics.position.x', 'base') as number
        const after = stage.pump(20, 3).particles

        expect(slot).toBeDefined()
        liveOf(playback).forEach((particle) => expect(particle['mem'][slot]).toBe(0))
        expect(after).toHaveLength(3)
        expect(after.every((particle) => particle.x === 50 && particle.y === 20)).toBe(true)
    })

    test('a Linked position over a velocity, turned into a stack, goes on as without the set', () => {
        const options = () => ({
            ...burst({
                kinetics: {
                    position: { x: { sourceParameterId: 'k', transferFunction: IDENTITY_500 } as never, y: 0 },
                    velocity: { angle: 0, magnitude: { min: 50, max: 150 } },
                },
            }),
            localParameters: [particleLocal('k', 100)],
        })
        const run = (withSet: boolean) => {
            const stage = createStage(options())
            const playback = stage.animation.play({ parent: WORLD, transform: { x: 30, y: 0 } })
            stage.pump(20, 4)
            if (withSet) {
                expect(slotOf(playback, 'kinetics.position.x', 'accumulator')).toBeDefined()
                layerOf(playback)
                    .option('kinetics.position.x')
                    .set(stack({ min: 0, max: 6 }))
                expect(slotOf(playback, 'kinetics.position.x', 'base')).toBeDefined()
            }
            return [1, 2, 3].map(() => stage.pump(20, 1).particles.map((particle) => particle.x))
        }

        const control = run(false)
        const migrated = run(true)

        // The accumulators differ, or the test would not tell the subtraction from its absence.
        expect(new Set(control[0]).size).toBeGreaterThan(1)
        migrated.forEach((frame, index) =>
            frame.forEach((x, particle) => expect(x).toBeCloseTo(control[index][particle], 9)),
        )
    })
})
