import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, type Stage, type TracedParticle } from '../../characterization/harness'
import { animation, emitter, layer, type ParameterSpec } from '../../characterization/fixtures'
import { prepareSet } from '../parameters/setValidation'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { createDiagnostics } from '../utils/diagnostics'
import type { Emitter } from './Emitter'
import type { ParameterHandle } from './ParameterHandle'
import type { ParticleLayer } from './ParticleLayer'
import type { PerseonPlayback } from './PerseonPlayback'
import type { EmitterOptionType, LayerOptionType, PlaybackOptionType } from '../types/optionPaths'
import type { ParticleAnimationOptions, PointForceConfig } from '../types'

/**
 * `option(path)`, the `ParameterHandle` of a node without shape change. These
 * tests SUPPOSE the following declaration:
 *
 *  - `PerseonPlayback#option(path)`, `Emitter#option(path)`,
 *    `ParticleLayer#option(path)` and `Emitter#getLayer(id)`. The handle is
 *    `ParameterHandle<T>` from `./ParameterHandle` with `path`, `kind`, `active`,
 *    `get()`, `set()`, `reset()`, `current`, `overridden`, `describe()`.
 *  - Paths are relative to the scope, as the parameter catalog spells them.
 *  - `set` goes through `prepareSet` with the instance's view as
 *    context, and builds the instance's overlay: `playback.programOf`
 *    and `data.programOf` (internal, as in `InstanceOverlay.test.ts`) tell which
 *    units run a program of their own.
 *  - Layers and emitters are reached through the playback (`getEmitter(id)`,
 *    `emitters[i]`, `getLayer(id)`), as the usage examples do. A node is
 *    customized on a playback made with
 *    `emit: false`, which is reset and started afterwards (the same recipe as
 *    `InstanceOverlay.test.ts`).
 *
 * Type checks are made by `pnpm typecheck` (vitest does not look at types):
 * `Equal` and `@ts-expect-error`, never `expectTypeOf`.
 */

// ── Type helpers (checked by tsc only) ──────────────────────────────────────

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const expectTrue = <T extends true>() => undefined as unknown as T

// ── Fixtures ────────────────────────────────────────────────────────────────

const IDENTITY = {
    points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
    ],
    segmentBends: [0],
}
const link = (sourceParameterId: string) => ({ sourceParameterId, transferFunction: IDENTITY })

/** Identity over a source declared on [0, 500]. */
const linkToHundreds = (sourceParameterId: string) => ({
    sourceParameterId,
    transferFunction: {
        points: [
            { x: 0, y: 0 },
            { x: 500, y: 500 },
        ],
        segmentBends: [0],
    },
})

const local = (
    id: string,
    scope: 'playback' | 'emitter' | 'particle',
    value: ParameterSpec['value'],
): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 500 },
    value,
    sampleScope: scope,
})

const POINT_FORCE: PointForceConfig = {
    id: 'pull',
    name: 'Pull',
    position: { x: 10, y: 20 },
    mode: 'attract',
    strength: 100,
    radius: 100,
    falloff: 'none',
    enabled: true,
}
const ZONE = { id: 'zone', area: { center: { x: 0, y: 0 }, width: 4000, height: 4000 } }

const mainLayer = (overrides = {}) =>
    layer({
        id: 'main',
        rotation: { value: 1 },
        scale: { value: { x: 1, y: 1 } },
        alpha: { value: 1 },
        kinetics: { position: { x: 0, y: 0 }, velocity: { angle: 0, magnitude: 0 } },
        ...overrides,
    })

/** Two emitters, `a` and `b`, one particle per frame each; one point force and one region declared. */
const baseAnimation = (): ParticleAnimationOptions =>
    animation({
        externalForces: { gravity: 0 },
        pointForces: [POINT_FORCE],
        regions: [ZONE],
        emitters: [
            emitter({
                id: 'a',
                emission: { rate: 50 },
                capacity: { maxAlive: 1000, initialPoolSize: 4 },
                randomness: { seedMode: 'fixed', seed: 7 },
                particles: mainLayer(),
            }),
            emitter({ id: 'b', emission: { rate: 50 }, particles: mainLayer() }),
        ],
    })

/** A playback with its emission closed: nothing lives yet, so a node of any shape can be set. */
const open = (stage: Stage): PerseonPlayback => stage.play({ emit: false })

/** Stop the session and start it with the emission open (the recipe of `InstanceOverlay.test.ts`). */
const begin = (playback: PerseonPlayback): PerseonPlayback => {
    // Before, `reset()` went here and left it stopped; now it would begin the session again with `emit: false`.
    playback.stop()
    playback.start(true)
    return playback
}

const emitterOf = (playback: PerseonPlayback, id = 'a'): Emitter => playback.instance.getEmitter(id) as Emitter
const layerOf = (playback: PerseonPlayback, id = 'a'): ParticleLayer =>
    emitterOf(playback, id).getLayer('main') as ParticleLayer

const lastIdOf = (stage: Stage) => Math.max(-1, ...stage.snapshot().particles.map((particle) => particle.id))
const bornAfter = (particles: TracedParticle[], id: number) => particles.filter((particle) => particle.id > id)
const ofEmitter = (particles: TracedParticle[], index: number) => particles.filter((p) => p.emitter === index)

const rotations = (particles: TracedParticle[]) => particles.map((particle) => particle.rotation)

const catchError = (run: () => void): unknown => {
    try {
        run()
    } catch (error) {
        return error
    }
    return undefined
}

interface WithPrograms {
    programOf(unit: { emitter?: number; layer?: number; unit: string }): object
}
const programsOf = (playback: PerseonPlayback) => playback as unknown as WithPrograms
const dataProgramsOf = (playback: PerseonPlayback) => playback.data as unknown as WithPrograms

const UNITS = [
    { emitter: 0, layer: 0, unit: 'motion' },
    { emitter: 0, layer: 0, unit: 'scale' },
    { emitter: 0, layer: 0, unit: 'rotation' },
    { emitter: 0, layer: 0, unit: 'alpha' },
    { emitter: 0, layer: 0, unit: 'localParameters' },
    { emitter: 0, unit: 'parameters' },
    { emitter: 0, unit: 'localParameters' },
    { emitter: 1, layer: 0, unit: 'motion' },
    { emitter: 1, layer: 0, unit: 'rotation' },
    { emitter: 1, unit: 'parameters' },
    { unit: 'localParameters' },
]
const isDataProgram = (playback: PerseonPlayback, unit: (typeof UNITS)[number]) =>
    programsOf(playback).programOf(unit) === dataProgramsOf(playback).programOf(unit)

beforeEach(() => {
    expect.hasAssertions()
})

// ── Addressing ──────────────────────────────────────────────────────────────

describe('addressing: option(path) in playback, emitter and layer, and getLayer(id)', () => {
    test('getLayer(id) is the very layer layers[i] holds, and undefined for an unknown id', () => {
        const playback = open(createStage(baseAnimation()))
        const emitterA = emitterOf(playback)

        expect(emitterA.getLayer('main')).toBe(emitterA.layers[0])
        expect(emitterA.getLayer('ghost')).toBeUndefined()
    })

    test('each scope hands out a handle that tells its path and the kind of its node', () => {
        const playback = open(createStage(baseAnimation()))

        const gravity = playback.option('externalForces.gravity')
        const rate = emitterOf(playback).option('emission.rate')
        const rotation = layerOf(playback).option('rotation.value')

        expect([gravity.path, gravity.kind]).toEqual(['externalForces.gravity', 'constant'])
        expect([rate.path, rate.kind]).toEqual(['emission.rate', 'value'])
        expect([rotation.path, rotation.kind]).toEqual(['rotation.value', 'value'])
        expect([gravity.active, rate.active, rotation.active]).toEqual([true, true, true])
    })

    test('a path the scope does not have throws a PerseonConfigError that names it', () => {
        const playback = open(createStage(baseAnimation()))
        const bad = 'externalForces.gravty' as never

        const error = catchError(() => playback.option(bad).get())

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as Error).message).toMatch(/gravty/)
    })

    test('an id the animation does not declare throws a PerseonConfigError that names it', () => {
        const playback = open(createStage(baseAnimation()))

        const error = catchError(() => playback.option('pointForces.ghost.strength').set(5))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as Error).message).toMatch(/ghost/)
    })

    test('addPointForce and addRegion with a dotted id throw a PerseonConfigError that says so', () => {
        const playback = open(createStage(baseAnimation()))
        const area = ZONE.area

        const force = catchError(() => playback.addPointForce({ ...POINT_FORCE, id: 'a.b' }))
        const region = catchError(() => playback.addRegion({ id: 'a.b', area }))

        for (const error of [force, region]) {
            expect(error).toBeInstanceOf(PerseonConfigError)
            expect((error as Error).message).toMatch(/a\.b.*no dot/)
        }
    })
})

// ── Typing ──────────────────────────────────────────────────────────────────

describe('typing: the path decides the type of the handle', () => {
    test('a handle gives the type of the format for its path (checked by tsc)', () => {
        const playback = open(createStage(baseAnimation()))
        const emitterA = emitterOf(playback)
        const layerA = layerOf(playback)

        const gravity = playback.option('externalForces.gravity')
        const strength = playback.option('pointForces.pull.strength')
        const area = playback.option('regions.zone.area')
        const rate = emitterA.option('emission.rate')
        const seedMode = emitterA.option('randomness.seedMode')
        const position = layerA.option('kinetics.position')
        const positionX = layerA.option('kinetics.position.x')
        const alpha = layerA.option('alpha')

        expectTrue<Equal<typeof gravity, ParameterHandle<number>>>()
        expectTrue<Equal<typeof strength, ParameterHandle<number>>>()
        expectTrue<Equal<typeof area, ParameterHandle<PlaybackOptionType<'regions.zone.area'>>>>()
        expectTrue<Equal<typeof rate, ParameterHandle<EmitterOptionType<'emission.rate'>>>>()
        expectTrue<Equal<typeof seedMode, ParameterHandle<EmitterOptionType<'randomness.seedMode'>>>>()
        expectTrue<Equal<typeof position, ParameterHandle<LayerOptionType<'kinetics.position'>>>>()
        expectTrue<Equal<typeof positionX, ParameterHandle<LayerOptionType<'kinetics.position.x'>>>>()
        expectTrue<Equal<typeof alpha, ParameterHandle<LayerOptionType<'alpha'>>>>()
        expectTrue<Equal<ReturnType<typeof gravity.get>, number>>()
        expectTrue<Equal<typeof gravity.path, string>>()
        expectTrue<Equal<typeof gravity.kind, 'value' | 'composite' | 'record' | 'constant'>>()
        expectTrue<Equal<typeof gravity.active, boolean>>()
        expectTrue<Equal<typeof gravity.overridden, boolean>>()
        expectTrue<Equal<typeof gravity.current, number | string | undefined>>()
        expect([strength, area, rate, seedMode, position, positionX, alpha].map((handle) => handle.path)).toEqual([
            'pointForces.pull.strength',
            'regions.zone.area',
            'emission.rate',
            'randomness.seedMode',
            'kinetics.position',
            'kinetics.position.x',
            'alpha',
        ])
        expect(gravity.get()).toBe(0)
    })

    test('a misspelled path, or one of another scope, does not compile (checked by tsc)', () => {
        const playback = open(createStage(baseAnimation()))
        const emitterA = emitterOf(playback)
        const layerA = layerOf(playback)

        // @ts-expect-error a typo in a playback path
        expect(() => playback.option('externalForces.gravty').get()).toThrow()
        // @ts-expect-error an emitter path in the playback
        expect(() => playback.option('emission.rate').get()).toThrow()
        // @ts-expect-error a layer path in the emitter
        expect(() => emitterA.option('alpha.value').get()).toThrow()
        // @ts-expect-error a playback path in the layer
        expect(() => layerA.option('externalForces.gravity').get()).toThrow()
        // @ts-expect-error a field the layer does not have
        expect(() => layerA.option('kinetics.position.z').get()).toThrow()
    })
})

// ── The four kinds of node ──────────────────────────────────────────────────

describe('a value node (rotation.value)', () => {
    test('get returns the data, set changes what is born next, reset goes back to the data', () => {
        const stage = createStage(baseAnimation())
        const playback = open(stage)
        const rotation = layerOf(playback).option('rotation.value')

        expect(rotation.get()).toBe(1)
        rotation.set(2)
        expect(rotation.get()).toBe(2)
        begin(playback)
        expect(rotations(ofEmitter(stage.pump(20, 2).particles, 0)).every((value) => value === 2)).toBe(true)

        rotation.reset()
        expect(rotation.get()).toBe(1)
    })

    test('it is a node of the layer, so it has no current value (undefined, a particle node)', () => {
        const playback = open(createStage(baseAnimation()))

        expect(layerOf(playback).option('rotation.value').current).toBeUndefined()
    })
})

describe('a composite node (scale.value, kinetics.position)', () => {
    test('scale.value takes its two axes: what is born next is scaled by them', () => {
        const stage = createStage(baseAnimation())
        const playback = open(stage)
        const scale = layerOf(playback).option('scale.value')

        expect(scale.kind).toBe('composite')
        scale.set({ x: 3, y: 2 })
        begin(playback)
        const [particle] = ofEmitter(stage.pump(20, 2).particles, 0)

        expect(particle.scaleX).toBeCloseTo(3, 6)
        expect(particle.scaleY).toBeCloseTo(2, 6)
        expect(scale.get()).toEqual({ x: 3, y: 2 })
    })

    test('kinetics.position moves from a point to an area, and its children follow the mode', () => {
        const playback = open(createStage(baseAnimation()))
        const position = layerOf(playback).option('kinetics.position')
        const positionX = layerOf(playback).option('kinetics.position.x')
        expect(positionX.active).toBe(true)

        position.set({ center: { x: 0, y: 0 }, width: 10, height: 10 })

        expect(position.get()).toEqual({ center: { x: 0, y: 0 }, width: 10, height: 10 })
        expect(positionX.active).toBe(false)
    })
})

describe('a record node (alpha, pointForces.<id>)', () => {
    test('the alpha block is set whole: what is born next shows its value', () => {
        const stage = createStage(baseAnimation())
        const playback = open(stage)
        const alpha = layerOf(playback).option('alpha')

        expect(alpha.kind).toBe('record')
        alpha.set({ value: 0.5 })
        begin(playback)

        expect(ofEmitter(stage.pump(20, 2).particles, 0)[0].alpha).toBeCloseTo(0.5, 6)
        expect(alpha.get()).toEqual({ value: 0.5 })
    })

    test('a point force is set whole, and its field handle sees the change', () => {
        const playback = open(createStage(baseAnimation()))
        const pull = playback.option('pointForces.pull')
        const strength = playback.option('pointForces.pull.strength')

        expect(pull.kind).toBe('record')
        expect(strength.get()).toBe(100)
        pull.set({ ...POINT_FORCE, strength: 900 })

        expect(strength.get()).toBe(900)
        expect(strength.overridden).toBe(true)
    })
})

describe('a constant node (externalForces.gravity, kinetics.maxVelocity)', () => {
    const gravityAnimation = () =>
        animation({
            externalForces: { gravity: 100 },
            emitters: [
                emitter({
                    emission: { count: 1 },
                    particles: layer({
                        kinetics: { velocity: { angle: 0, magnitude: 0 } },
                        externalForces: { gravityFactor: 1 },
                    }),
                }),
            ],
        })

    test('gravity: the playback value is current, set is read by the particles already alive, reset goes back', () => {
        const stage = createStage(gravityAnimation())
        const playback = stage.play()
        const gravity = playback.option('externalForces.gravity')
        /** What the only particle gains in vy over the next frame. */
        const gain = () => {
            const before = stage.snapshot().particles[0].vy
            return stage.pump(20, 1).particles[0].vy - before
        }
        stage.pump(20, 1)

        expect(gravity.kind).toBe('constant')
        expect(gravity.current).toBe(100)
        expect(gain()).toBeCloseTo(2, 6)

        gravity.set(400)
        expect(gravity.current).toBe(400)
        expect(gain()).toBeCloseTo(8, 6)

        gravity.reset()
        expect(gravity.current).toBe(100)
        expect(gain()).toBeCloseTo(2, 6)
    })
})

// ── The stage at which each node takes effect ───────────────────────────────

describe('stage: birth - only the particles born after the set are affected', () => {
    test('layer.rotation.value: the ones alive keep what they were born with, the new ones are born with the new', () => {
        const stage = createStage(baseAnimation())
        const playback = stage.play()
        stage.pump(20, 3)
        const lastId = lastIdOf(stage)

        layerOf(playback).option('rotation.value').set(2)
        const frame = ofEmitter(stage.pump(20, 3).particles, 0)

        const old = frame.filter((particle) => particle.id <= lastId)
        const born = bornAfter(frame, lastId)
        expect(old.length).toBeGreaterThan(0)
        expect(born.length).toBeGreaterThan(0)
        expect(rotations(old).every((value) => value === 1)).toBe(true)
        expect(rotations(born).every((value) => value === 2)).toBe(true)
    })
})

describe('stage: tick - the particles alive are affected too', () => {
    test('layer.kinetics.maxVelocity: a cap lower than the speed of the ones alive is applied to them', () => {
        const stage = createStage(
            animation({
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        particles: mainLayer({
                            kinetics: { velocity: { angle: 0, magnitude: 100 }, maxVelocity: 1000 },
                        }),
                    }),
                ],
            }),
        )
        const playback = stage.play()
        stage.pump(20, 3)
        expect(stage.snapshot().particles.every((particle) => particle.vx === 100)).toBe(true)

        layerOf(playback).option('kinetics.maxVelocity').set(40)
        const particles = stage.pump(20, 1).particles

        expect(particles.length).toBeGreaterThan(1)
        particles.forEach((particle) => expect(particle.vx).toBeCloseTo(40, 6))
    })

    test('emitter.emission.rate (Fixed): it is read in the tick, in the middle of the cycle', () => {
        const stage = createStage(baseAnimation())
        const playback = stage.play()
        const birthsPerFrame = (frames: number) =>
            Array.from({ length: frames }, () => {
                const lastId = lastIdOf(stage)
                return bornAfter(ofEmitter(stage.pump(20, 1).particles, 0), lastId).length
            })
        birthsPerFrame(3)

        emitterOf(playback).option('emission.rate').set(150)
        const births = birthsPerFrame(3)

        expect(births.slice(-2)).toEqual([3, 3])
    })
})

describe('stage: session - the next session reads it', () => {
    test('emitter.playback.startDelay: the running session is not delayed, the next one is', () => {
        const stage = createStage(baseAnimation())
        const playback = stage.play()
        stage.pump(20, 3)
        const lastId = lastIdOf(stage)

        emitterOf(playback).option('playback.startDelay').set(0.2)
        expect(bornAfter(ofEmitter(stage.pump(20, 1).particles, 0), lastId)).toHaveLength(1)

        begin(playback)
        expect(ofEmitter(stage.pump(20, 5).particles, 0)).toHaveLength(0)
        expect(ofEmitter(stage.pump(20, 10).particles, 0).length).toBeGreaterThan(0)
    })
})

describe('stage: cycle - the next armed cycle reads it', () => {
    test('emitter.emission.count: the cycle in progress is not changed, the next one emits the new count', () => {
        const stage = createStage(
            animation({
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { count: 1 },
                        playback: { repeat: 5, interval: 1 },
                        particles: mainLayer(),
                    }),
                ],
            }),
        )
        const playback = stage.play()
        const total = () => stage.snapshot().particles.length
        stage.pump(20, 4)
        expect(total()).toBe(1)

        emitterOf(playback).option('emission.count').set(4)
        stage.pump(20, 40)
        expect(total()).toBe(1)
        stage.pump(20, 15)
        expect(total()).toBe(5)
    })
})

// ── set without shape change ────────────────────────────────────────────────

describe('a set without shape change, in one instance', () => {
    test('rebuilds the closures of its own unit only; every other unit keeps the program of the data', () => {
        const playback = open(createStage(baseAnimation()))

        layerOf(playback).option('scale.value').set({ x: 3, y: 3 })

        for (const unit of UNITS) {
            const isScale = unit.emitter === 0 && unit.layer === 0 && unit.unit === 'scale'
            expect(isDataProgram(playback, unit), JSON.stringify(unit)).toBe(!isScale)
        }
    })

    test('an emitter node rebuilds the program of the emitter parameters, and no layer unit', () => {
        const playback = open(createStage(baseAnimation()))

        emitterOf(playback).option('emission.count').set(3)

        for (const unit of UNITS) {
            const isParameters = unit.emitter === 0 && unit.layer === undefined && unit.unit === 'parameters'
            expect(isDataProgram(playback, unit), JSON.stringify(unit)).toBe(!isParameters)
        }
    })

    test('the data stays as it was: same programs, same config, frozen', () => {
        const stage = createStage(baseAnimation())
        const playback = open(stage)
        const data = dataProgramsOf(playback)
        const programs = UNITS.map((unit) => data.programOf(unit))
        const options = JSON.stringify(playback.data.options)

        layerOf(playback).option('scale.value').set({ x: 3, y: 3 })
        emitterOf(playback).option('emission.count').set(3)
        begin(playback)
        stage.pump(20, 5)

        UNITS.forEach((unit, index) => expect(data.programOf(unit)).toBe(programs[index]))
        expect(JSON.stringify(playback.data.options)).toBe(options)
        expect(JSON.stringify(stage.animation.options)).toBe(options)
        expect(Object.isFrozen(playback.data)).toBe(true)
    })

    test('another instance of the animation, made before or after, does not see it', () => {
        const stage = createStage(baseAnimation())
        const before = open(stage)
        const own = open(stage)
        const after = open(stage)
        const handle = layerOf(own).option('scale.value')

        handle.set({ x: 3, y: 3 })
        ;[before, own, after].forEach(begin)
        const particles = stage.pump(20, 2).particles.filter((particle) => particle.emitter === 0)
        const scaleOf = (root: number) => particles.find((particle) => particle.root === root)?.scaleX

        expect(scaleOf(1)).toBeCloseTo(3, 6)
        expect(scaleOf(0)).toBeCloseTo(1, 6)
        expect(scaleOf(2)).toBeCloseTo(1, 6)
        expect(layerOf(before).option('scale.value').get()).toEqual({ x: 1, y: 1 })
        expect(layerOf(before).option('scale.value').overridden).toBe(false)
        expect(layerOf(after).option('scale.value').overridden).toBe(false)
        for (const unit of UNITS) {
            expect(isDataProgram(before, unit)).toBe(true)
            expect(isDataProgram(after, unit)).toBe(true)
        }
    })

    test('a set on a playback node does not rebuild any unit of the layers', () => {
        const playback = open(createStage(baseAnimation()))

        playback.option('externalForces.gravity').set(0)
        playback.option('pointForces.pull.strength').set(300)

        for (const unit of UNITS) expect(isDataProgram(playback, unit), JSON.stringify(unit)).toBe(true)
    })
})

// ── A new reader of a local ─────────────────────────────────────────────────

describe("a set that makes an emitter read a local it did not read (a new reader), 'emitter' scope", () => {
    const readerAnimation = () =>
        animation({
            emitters: [
                {
                    ...emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        particles: mainLayer({ rotation: { value: { min: 0, max: 3 } } }),
                    }),
                    // The fixture hoists it to the root; nobody reads it in the data.
                    localParameters: [local('k', 'emitter', { min: 200, max: 400 })],
                },
                emitter({
                    id: 'b',
                    emission: { rate: 50 },
                    particles: mainLayer({ rotation: { value: { min: 0, max: 3 } } }),
                }),
            ],
        })

    /** The births of `a` per frame after the set, and what `b` was born with, over `frames` frames. */
    const run = (withSet: boolean, frames = 5) => {
        const stage = createStage(readerAnimation())
        const playback = stage.play()
        stage.pump(20, 3)
        if (withSet) emitterOf(playback).option('emission.rate').set(linkToHundreds('k'))
        const births: number[] = []
        const fromB: number[] = []
        for (let i = 0; i < frames; i++) {
            const lastId = lastIdOf(stage)
            const frame = stage.pump(20, 1).particles
            births.push(bornAfter(ofEmitter(frame, 0), lastId).length)
            fromB.push(...rotations(bornAfter(ofEmitter(frame, 1), lastId)))
        }
        return { births, fromB }
    }

    test('the emitter draws the local in the act, so its rate is not a silent 0 (200..400 per second: 4..8 a frame)', () => {
        const { births } = run(true)

        births.forEach((count) => {
            expect(count).toBeGreaterThanOrEqual(3)
            expect(count).toBeLessThanOrEqual(9)
        })
        // One draw: the same rate every frame, up to the rounding of the accumulator.
        expect(Math.max(...births) - Math.min(...births)).toBeLessThanOrEqual(1)
    })

    test('it is the emitter RNG that is consumed: the other emitter, and a second identical run, are not disturbed', () => {
        const first = run(true)
        const second = run(true)
        const control = run(false)

        expect(second).toEqual(first)
        expect(first.fromB).toEqual(control.fromB)
        expect(control.births).toEqual([1, 1, 1, 1, 1])
    })
})

// ── Errors in an instance ───────────────────────────────────────────────────

describe('errors in an instance', () => {
    test('blendMode is built with the layer: a set throws a PerseonConfigError, and nothing changes', () => {
        const playback = open(createStage(baseAnimation()))
        const blendMode = layerOf(playback).option('blendMode')
        const before = blendMode.get()

        const error = catchError(() => blendMode.set('add'))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as PerseonConfigError).message).toMatch(/blendMode/)
        expect(blendMode.get()).toEqual(before)
        expect(blendMode.overridden).toBe(false)
        expect(layerOf(playback).blendMode).toBe('normal')
    })

    test('randomness.seed throws, and the message sends to the seed option of play and to createAnimation', () => {
        const playback = open(createStage(baseAnimation()))
        const seed = emitterOf(playback).option('randomness.seed')

        const error = catchError(() => seed.set(9))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as Error).message).toMatch(/seed/)
        expect((error as Error).message).toMatch(/play/)
        expect((error as Error).message).toMatch(/createAnimation/)
        expect(seed.get()).toBe(7)
        expect(seed.overridden).toBe(false)
    })

    test('randomness.seedMode throws the same way', () => {
        const playback = open(createStage(baseAnimation()))

        const error = catchError(() => emitterOf(playback).option('randomness.seedMode').set('auto'))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as Error).message).toMatch(/play/)
        expect((error as Error).message).toMatch(/createAnimation/)
    })

    test('capacity.initialPoolSize throws, and the message sends to createAnimation', () => {
        const playback = open(createStage(baseAnimation()))
        const poolSize = emitterOf(playback).option('capacity.initialPoolSize')

        const error = catchError(() => poolSize.set(50))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as Error).message).toMatch(/createAnimation/)
        expect(poolSize.get()).toBe(4)
        expect(poolSize.overridden).toBe(false)
    })

    test('a handle whose parent is in another mode is inactive, and using it throws with the mode of the parent', () => {
        const playback = open(createStage(baseAnimation()))
        const position = layerOf(playback).option('kinetics.position')
        const positionX = layerOf(playback).option('kinetics.position.x')

        position.set({ center: { x: 0, y: 0 }, width: 10, height: 10 })

        expect(positionX.active).toBe(false)
        for (const use of [() => positionX.get(), () => positionX.set(5), () => void positionX.current]) {
            const error = catchError(use)
            // The mode in the message is the parent's: here, an area.
            expect(error, String(use)).toBeInstanceOf(Error)
            expect((error as Error).message).toMatch(/kinetics\.position/)
            expect((error as Error).message).toMatch(/area/i)
        }
    })

    test('describe() still answers on an inactive handle, and says it is inactive', () => {
        const playback = open(createStage(baseAnimation()))
        const positionX = layerOf(playback).option('kinetics.position.x')

        layerOf(playback)
            .option('kinetics.position')
            .set({ center: { x: 0, y: 0 }, width: 10, height: 10 })

        expect(positionX.describe()).toMatchObject({ path: 'kinetics.position.x', active: false })
    })

    test('an invalid set is atomic: it throws what prepareSet throws and leaves the node, the units and the births as they were', () => {
        const stage = createStage(baseAnimation())
        const playback = open(stage)
        const rotation = layerOf(playback).option('rotation.value')
        rotation.set(2)
        const programs = UNITS.map((unit) => programsOf(playback).programOf(unit))
        const invalid = { min: 5, max: 1 }

        const expected = catchError(() =>
            prepareSet({ scope: 'layer', path: 'rotation.value' }, invalid, {
                options: stage.animation.options,
                diagnostics: createDiagnostics('warn'),
            }),
        )
        const error = catchError(() => rotation.set(invalid))

        expect(expected).toBeInstanceOf(PerseonConfigError)
        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as PerseonConfigError).path).toBe((expected as PerseonConfigError).path)
        expect(rotation.get()).toBe(2)
        expect(rotation.overridden).toBe(true)
        UNITS.forEach((unit, index) => expect(programsOf(playback).programOf(unit)).toBe(programs[index]))
        begin(playback)
        expect(rotations(ofEmitter(stage.pump(20, 2).particles, 0)).every((value) => value === 2)).toBe(true)
    })

    test('a reference the animation does not declare is rejected whole: the region stays as it was', () => {
        const playback = open(createStage(baseAnimation()))
        const region = layerOf(playback).option('region')

        const error = catchError(() => region.set({ regionId: 'ghost', behavior: 'killOutside' }))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as Error).message).toMatch(/ghost/)
        expect(region.overridden).toBe(false)
    })

    test('a Linked source that resolves to nothing is an error in set (D21)', () => {
        const playback = open(createStage(baseAnimation()))
        const rotation = layerOf(playback).option('rotation.value')

        const error = catchError(() => rotation.set(link('nowhere')))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as Error).message).toMatch(/nowhere/)
        expect(rotation.get()).toBe(1)
    })
})

// ── Shape change with live particles ────────────────────────────────────────

describe('a set that changes the shape while particles are alive', () => {
    const particleLocalAnimation = () =>
        animation({
            emitters: [
                emitter({
                    id: 'e',
                    emission: { count: 2 },
                    particles: {
                        ...layer({ id: 'l', rotation: { value: 0 } }),
                        localParameters: [local('k', 'particle', 100)],
                    },
                }),
            ],
        })
    const toRadians = {
        sourceParameterId: 'k',
        transferFunction: {
            points: [
                { x: 0, y: 0 },
                { x: 500, y: 5 },
            ],
            segmentBends: [0],
        },
    }

    test('goes through: the node and the unit change, and the live particles are migrated and read the new local', () => {
        const stage = createStage(particleLocalAnimation())
        const playback = stage.play()
        expect(stage.pump(20, 1).particles).toHaveLength(2)
        const rotation = (emitterOf(playback, 'e').getLayer('l') as ParticleLayer).option('rotation.value')
        const unit = { emitter: 0, layer: 0, unit: 'rotation' }
        const program = programsOf(playback).programOf(unit)

        // The layer reads, from now on, a local it never read: a slot of memory the live particles never had.
        const error = catchError(() => rotation.set(toRadians))

        expect(error).toBeUndefined()
        expect(rotation.overridden).toBe(true)
        expect(programsOf(playback).programOf(unit)).not.toBe(program)
        // 100 on the 0-500 domain is 1 radian: the two that were alive were seeded with a sample of the local.
        const seeded = stage.pump(20, 2).particles
        expect(seeded).toHaveLength(2)
        seeded.forEach((particle) => expect(particle.rotation).toBeCloseTo(1, 6))
    })

    test('without particles alive the same set goes through, and the next session runs it', () => {
        const stage = createStage(particleLocalAnimation())
        const playback = stage.play()
        const rotation = (emitterOf(playback, 'e').getLayer('l') as ParticleLayer).option('rotation.value')

        // A reset() used to go here; it now begins the session again before the set.
        playback.stop()
        rotation.set(toRadians)
        playback.start(true)

        expect(rotation.overridden).toBe(true)
        // 100 on the 0-500 domain is 1 radian.
        stage.pump(20, 2).particles.forEach((particle) => expect(particle.rotation).toBeCloseTo(1, 6))
    })
})

// ── get, reset, overridden, current ─────────────────────────────────────────

describe('get(), reset(), overridden and current', () => {
    test('get() returns a copy: changing it changes neither the node nor the data', () => {
        const stage = createStage(baseAnimation())
        const playback = open(stage)
        const position = layerOf(playback).option('kinetics.position')
        position.set({ center: { x: 1, y: 2 }, width: 10, height: 20 })

        const copy = position.get() as { center: { x: number }; width: number }
        copy.center.x = 99
        copy.width = 99

        expect(position.get()).toEqual({ center: { x: 1, y: 2 }, width: 10, height: 20 })
        expect(position.get()).not.toBe(position.get())
        expect(JSON.stringify(playback.data.options)).not.toMatch(/99/)
    })

    test('get() of a node never set is a copy of the data, not the data itself', () => {
        const stage = createStage(baseAnimation())
        const playback = open(stage)
        const scale = layerOf(playback).option('scale.value')

        const copy = scale.get() as { x: number }
        copy.x = 99

        expect(scale.get()).toEqual({ x: 1, y: 1 })
        expect(stage.animation.options.emitters?.[0].particles).toMatchObject({ scale: { value: { x: 1, y: 1 } } })
    })

    test('set keeps a copy of what it was given: changing that object afterwards changes nothing', () => {
        const playback = open(createStage(baseAnimation()))
        const area = playback.option('regions.zone.area')
        const config = { center: { x: 5, y: 6 }, width: 10, height: 10 }

        area.set(config)
        config.center.x = 99
        config.width = 99

        expect(area.get()).toEqual({ center: { x: 5, y: 6 }, width: 10, height: 10 })
    })

    test('set reads a point by name: an object with accessors (a Pixi point) is {x, y}', () => {
        class Point {
            protected readonly _x: number
            protected readonly _y: number
            constructor(x: number, y: number) {
                this._x = x
                this._y = y
            }
            get x() {
                return this._x
            }
            get y() {
                return this._y
            }
        }
        const playback = open(createStage(baseAnimation()))
        const position = playback.option('pointForces.pull.position')

        position.set(new Point(30, 40))

        expect(position.get()).toEqual({ x: 30, y: 40 })
    })

    test('reset() takes the node back to the data: the value, the flag and the units', () => {
        const stage = createStage(baseAnimation())
        const playback = open(stage)
        const rotation = layerOf(playback).option('rotation.value')
        rotation.set(2)
        expect(rotation.overridden).toBe(true)

        rotation.reset()

        expect(rotation.get()).toBe(1)
        expect(rotation.overridden).toBe(false)
        for (const unit of UNITS) expect(isDataProgram(playback, unit), JSON.stringify(unit)).toBe(true)
        begin(playback)
        expect(rotations(ofEmitter(stage.pump(20, 2).particles, 0)).every((value) => value === 1)).toBe(true)
    })

    test('reset() of a node never set does nothing', () => {
        const playback = open(createStage(baseAnimation()))
        const rotation = layerOf(playback).option('rotation.value')

        rotation.reset()

        expect(rotation.get()).toBe(1)
        expect(rotation.overridden).toBe(false)
    })

    test('reset() of one node leaves the other nodes of the instance set', () => {
        const playback = open(createStage(baseAnimation()))
        const rotation = layerOf(playback).option('rotation.value')
        const scale = layerOf(playback).option('scale.value')
        rotation.set(2)
        scale.set({ x: 3, y: 3 })

        rotation.reset()

        expect(rotation.overridden).toBe(false)
        expect(scale.overridden).toBe(true)
        expect(scale.get()).toEqual({ x: 3, y: 3 })
    })

    test('current and overridden agree with each other and with describe(), through set and reset', () => {
        const playback = open(createStage(baseAnimation()))
        const rate = emitterOf(playback).option('emission.rate')
        const gravity = playback.option('externalForces.gravity')
        const state = (handle: ParameterHandle<unknown>) => [
            handle.current,
            handle.overridden,
            handle.describe().overridden,
        ]

        expect(state(rate)).toEqual([50, false, false])
        expect(state(gravity)).toEqual([0, false, false])

        rate.set(80)
        gravity.set(300)
        expect(state(rate)).toEqual([80, true, true])
        expect(state(gravity)).toEqual([300, true, true])

        rate.reset()
        gravity.reset()
        expect(state(rate)).toEqual([50, false, false])
        expect(state(gravity)).toEqual([0, false, false])
    })

    test('set survives the reset of the session: the instance keeps what it set', () => {
        const stage = createStage(baseAnimation())
        const playback = open(stage)
        const rotation = layerOf(playback).option('rotation.value')
        rotation.set(2)

        begin(playback)
        stage.pump(20, 3)
        playback.reset()

        expect(rotation.overridden).toBe(true)
        expect(rotations(ofEmitter(stage.pump(20, 2).particles, 0)).every((value) => value === 2)).toBe(true)
    })
})

// ── Stable handles ──────────────────────────────────────────────────────────

describe('stable handles', () => {
    test('two option(path) calls on the same path are two views of one node', () => {
        const playback = open(createStage(baseAnimation()))
        const first = layerOf(playback).option('rotation.value')
        const second = layerOf(playback).option('rotation.value')

        first.set(2)

        expect(second.get()).toBe(2)
        expect(second.overridden).toBe(true)
        second.reset()
        expect(first.overridden).toBe(false)
        expect(first.get()).toBe(1)
    })

    test('a handle taken before its node changes strategy or mode still works after', () => {
        const stage = createStage(baseAnimation())
        const playback = open(stage)
        const rotation = layerOf(playback).option('rotation.value')
        const position = layerOf(playback).option('kinetics.position')
        const positionX = layerOf(playback).option('kinetics.position.x')

        rotation.set({ min: 1, max: 2 })
        position.set({ center: { x: 0, y: 0 }, width: 10, height: 10 })
        expect(positionX.active).toBe(false)
        position.set({ x: 3, y: 4 })

        expect(rotation.get()).toEqual({ min: 1, max: 2 })
        expect(rotation.describe().strategy).toBe('range')
        expect(positionX.active).toBe(true)
        expect(positionX.get()).toBe(3)
        expect(position.get()).toEqual({ x: 3, y: 4 })
    })

    test('the emitter and layer views are the same objects every time', () => {
        const playback = open(createStage(baseAnimation()))

        expect(playback.getEmitter('a')).toBe(playback.emitters[0])
        expect(emitterOf(playback).getLayer('main')).toBe(emitterOf(playback).layers[0])
    })
})

// ── Warning once per node ───────────────────────────────────────────────────

describe('a clip is warned once per node, and each owner is its own node', () => {
    let warn: MockInstance
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    })
    afterEach(() => warn.mockRestore())

    const clips = () => warn.mock.calls.filter((call) => /clipped/.test(String(call[0]))).length
    const OUT_OF_DOMAIN = 1e9

    test('the same node set twice out of its domain warns once', () => {
        const playback = open(createStage(baseAnimation()))
        const rate = emitterOf(playback).option('emission.rate')

        rate.set(OUT_OF_DOMAIN)
        rate.set(OUT_OF_DOMAIN)

        expect(clips()).toBe(1)
    })

    test('two emitters with the same path warn each', () => {
        const playback = open(createStage(baseAnimation()))

        emitterOf(playback, 'a').option('emission.rate').set(OUT_OF_DOMAIN)
        emitterOf(playback, 'b').option('emission.rate').set(OUT_OF_DOMAIN)

        expect(clips()).toBe(2)
    })

    test('two layers with the same path warn each', () => {
        const playback = open(createStage(baseAnimation()))

        layerOf(playback, 'a').option('lifetime').set(OUT_OF_DOMAIN)
        layerOf(playback, 'b').option('lifetime').set(OUT_OF_DOMAIN)

        expect(clips()).toBe(2)
    })

    test('two instances with the same emitter path warn each', () => {
        const stage = createStage(baseAnimation())

        emitterOf(open(stage)).option('emission.rate').set(OUT_OF_DOMAIN)
        emitterOf(open(stage)).option('emission.rate').set(OUT_OF_DOMAIN)

        expect(clips()).toBe(2)
    })

    test('two instances with the same playback path warn each', () => {
        const stage = createStage(baseAnimation())

        open(stage).option('externalForces.gravity').set(OUT_OF_DOMAIN)
        open(stage).option('externalForces.gravity').set(OUT_OF_DOMAIN)

        expect(clips()).toBe(2)
    })

    test('a different path of the same owner warns on its own', () => {
        const playback = open(createStage(baseAnimation()))

        emitterOf(playback).option('emission.rate').set(OUT_OF_DOMAIN)
        emitterOf(playback).option('emission.duration').set(OUT_OF_DOMAIN)

        expect(clips()).toBe(2)
    })
})

// ── The view of the instance in the validation ──────────────────────────────

describe('set validates against what the instance runs, not against the data', () => {
    const area = { center: { x: 0, y: 0 }, width: 100, height: 100 }

    test('a region the instance added can be referenced by a layer of that instance only', () => {
        const stage = createStage(baseAnimation())
        const own = open(stage)
        const other = open(stage)
        own.addRegion({ id: 'extra', area })

        layerOf(own).option('region').set({ regionId: 'extra', behavior: 'killOutside' })

        expect(layerOf(own).option('region').get()).toEqual({ regionId: 'extra', behavior: 'killOutside' })
        const error = catchError(() =>
            layerOf(other).option('region').set({ regionId: 'extra', behavior: 'killOutside' }),
        )
        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as Error).message).toMatch(/extra/)
    })

    test('a point force the instance added can be set in that instance only', () => {
        const stage = createStage(baseAnimation())
        const own = open(stage)
        const other = open(stage)
        own.addPointForce({ ...POINT_FORCE, id: 'added' })

        own.option('pointForces.added.strength').set(5)

        expect(own.option('pointForces.added.strength').get()).toBe(5)
        expect(catchError(() => other.option('pointForces.added.strength').set(5))).toBeInstanceOf(PerseonConfigError)
    })

    test("a cycle among a layer's fields is found with the nodes the instance set, in that instance only", () => {
        const stage = createStage(baseAnimation())
        const own = open(stage)
        const other = open(stage)
        // In `own`, the scale reads alpha; alpha reading the scale would close the cycle.
        layerOf(own).option('scale.value').set(link('alpha'))

        const error = catchError(() => layerOf(own).option('alpha.value').set(link('scaleX')))
        layerOf(other).option('alpha.value').set(link('scaleX'))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as Error).message).toMatch(/cycle/i)
        expect(layerOf(own).option('alpha.value').overridden).toBe(false)
        expect(layerOf(other).option('alpha.value').overridden).toBe(true)
    })
})

// ── describe (minimum) ──────────────────────────────────────────────────────

describe('describe(): path, kind, stage, strategy and flags', () => {
    test('says the stage of a Fixed value of a layer and of a Linked one (Linked, in the tick)', () => {
        const playback = open(createStage(baseAnimation()))
        const rotation = layerOf(playback).option('rotation.value')

        expect(rotation.describe()).toMatchObject({
            path: 'rotation.value',
            kind: 'value',
            stage: 'birth',
            strategy: 'fixed',
            overridden: false,
            active: true,
        })

        rotation.set(link('alpha'))

        expect(rotation.describe()).toMatchObject({ stage: 'tick', strategy: 'linked', overridden: true })
    })

    test('says the stage of an emitter value by its strategy: Fixed rate in the tick, Range in the cycle', () => {
        const playback = open(createStage(baseAnimation()))
        const rate = emitterOf(playback).option('emission.rate')

        expect(rate.describe()).toMatchObject({ stage: 'tick', strategy: 'fixed' })

        rate.set({ min: 10, max: 20 })

        expect(rate.describe()).toMatchObject({ stage: 'cycle', strategy: 'range' })
    })

    test('says the stage of the rest of the nodes', () => {
        const playback = open(createStage(baseAnimation()))
        const emitterA = emitterOf(playback)

        expect(emitterA.option('playback.startDelay').describe().stage).toBe('session')
        expect(emitterA.option('emission.count').describe().stage).toBe('cycle')
        expect(emitterA.option('capacity.initialPoolSize').describe().stage).toBe('construction')
        expect(layerOf(playback).option('blendMode').describe().stage).toBe('construction')
        expect(layerOf(playback).option('kinetics.maxVelocity').describe().stage).toBe('tick')
        expect(playback.option('externalForces.gravity').describe().stage).toBe('tick')
        expect(playback.option('performance.maxUpdateRate').describe().stage).toBe('immediate')
    })
})

// ── Sets that keep list memory ───────────────────────────────────────────────────────────────────────────────────────────────────

interface WithOverlay {
    overlay: unknown
}
const overlayOf = (playback: PerseonPlayback) => playback as unknown as WithOverlay

/** Eight rotations in order, all inside the domain of a rotation ([0, 2π]). */
const ORDERED = { selectionMode: 'ordered', values: [1, 2, 3, 4, 5, 6, 7, 8].map((step) => ({ value: step / 2 })) }

/** The first `count` rotations of `ORDERED`. */
const inOrder = (count: number) => Array.from({ length: count }, (_, index) => (index + 1) / 2)

/** The rotation each particle of emitter `a` was born with, frame by frame, over `frames` frames. */
const bornRotations = (stage: Stage, frames: number) =>
    Array.from({ length: frames }, () => {
        const lastId = lastIdOf(stage)
        return rotations(bornAfter(ofEmitter(stage.pump(20, 1).particles, 0), lastId))
    }).flat()

describe('a set keeps the list memory of the units it does not rebuild', () => {
    test('another node of the same layer: an ordered rotation goes on where it was', () => {
        const stage = createStage(baseAnimation())
        const playback = open(stage)
        layerOf(playback)
            .option('rotation.value')
            .set(ORDERED as never)
        begin(playback)
        const before = bornRotations(stage, 3)

        layerOf(playback).option('alpha.value').set(0.5)
        const after = bornRotations(stage, 3)

        expect(after.length).toBeGreaterThan(0)
        expect([...before, ...after]).toEqual(inOrder(before.length + after.length))
    })

    test('a node of another emitter: the layer of `a` keeps its program and its list', () => {
        const stage = createStage(baseAnimation())
        const playback = open(stage)
        layerOf(playback)
            .option('rotation.value')
            .set(ORDERED as never)
        begin(playback)
        const before = bornRotations(stage, 3)
        const program = programsOf(playback).programOf({ emitter: 0, layer: 0, unit: 'rotation' })

        emitterOf(playback, 'b').option('emission.rate').set(60)
        const after = bornRotations(stage, 3)

        expect(programsOf(playback).programOf({ emitter: 0, layer: 0, unit: 'rotation' })).toBe(program)
        expect(after.length).toBeGreaterThan(0)
        expect([...before, ...after]).toEqual(inOrder(before.length + after.length))
    })
})

describe('a unit rebuilt again takes the slots of the one it replaces', () => {
    test('setting a list over and over leaves the list memories of the layer as many as the first time', () => {
        const playback = open(createStage(baseAnimation()))
        const rotation = layerOf(playback).option('rotation.value')
        rotation.set(ORDERED as never)
        const slots = layerOf(playback).listState.length

        for (let i = 0; i < 5; i++)
            rotation.set({ ...ORDERED, selectionMode: i % 2 === 0 ? 'shuffle' : 'ordered' } as never)

        expect(layerOf(playback).listState.length).toBe(slots)
    })
})

describe('the nodes no unit compiles are in the overlay', () => {
    test('overlay = null takes the playback nodes and the emitter fields back to the data', () => {
        const playback = open(createStage(baseAnimation()))
        const gravity = playback.option('externalForces.gravity')
        const maxAlive = emitterOf(playback).option('capacity.maxAlive')
        const strength = playback.option('pointForces.pull.strength')
        const area = playback.option('regions.zone.area')
        gravity.set(500)
        maxAlive.set(2)
        strength.set(900)
        area.set({ center: { x: 1, y: 1 }, width: 2, height: 2 })

        overlayOf(playback).overlay = null

        expect([playback.gravity, emitterOf(playback).maxPoolSize]).toEqual([0, 1000])
        expect(playback.getPointForce('pull')?.strength).toBe(100)
        expect(area.get()).toEqual(ZONE.area)
        expect([gravity, maxAlive, strength, area].map((handle) => handle.overridden)).toEqual([
            false,
            false,
            false,
            false,
        ])
    })

    test('reset() goes back to the data, not to what there was before the set', () => {
        const playback = open(createStage(baseAnimation()))
        const gravity = playback.option('externalForces.gravity')
        gravity.set(300)
        playback.gravity = 50

        gravity.reset()

        expect(playback.gravity).toBe(0)
    })

    test('reset() of a point force the instance added goes back to what it added', () => {
        const playback = open(createStage(baseAnimation()))
        playback.addPointForce({ ...POINT_FORCE, id: 'added' })
        const strength = playback.option('pointForces.added.strength')
        strength.set(5)

        strength.reset()

        expect(strength.get()).toBe(100)
        expect(strength.overridden).toBe(false)
    })

    // Lowering maxAlive live did not limit while there were free particles in the pool.
    test('lowering capacity.maxAlive stops births while that many are alive; those alive end on their own', () => {
        const stage = createStage(
            animation({
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        capacity: { maxAlive: 1000, initialPoolSize: 40 },
                        particles: mainLayer({ lifetime: 100 }),
                    }),
                ],
            }),
        )
        const playback = stage.play()
        stage.pump(20, 10)
        const alive = emitterOf(playback).numberOfParticles
        expect(alive).toBeGreaterThan(5)

        playback.emitters[0].option('capacity.maxAlive').set(5)
        stage.pump(20, 10)

        // Not killed, and no more born: the pool has free items, which the cap now ignores.
        expect(emitterOf(playback).numberOfParticles).toBe(alive)
    })

    test('reset() of capacity.maxAlive writes the data back into the emitter', () => {
        const playback = open(createStage(baseAnimation()))
        const maxAlive = emitterOf(playback).option('capacity.maxAlive')
        maxAlive.set(2)
        expect(emitterOf(playback).maxPoolSize).toBe(2)

        maxAlive.reset()

        expect(emitterOf(playback).maxPoolSize).toBe(1000)
    })

    test('reset() of a field under a block set whole puts the data in the block, which stays set', () => {
        const playback = open(createStage(baseAnimation()))
        const alpha = layerOf(playback).option('alpha')
        const value = layerOf(playback).option('alpha.value')
        alpha.set({ value: 0.5, velocity: 0 })

        value.reset()

        expect(alpha.get()).toEqual({ value: 1, velocity: 0 })
        expect([alpha.overridden, value.overridden]).toEqual([true, true])
    })

    // The field the data lacks used to stay in the block set whole.
    test.each([
        {
            name: 'a field of a block set whole',
            whole: { path: 'rotation', config: { value: 5, velocity: 2 }, without: { value: 5 } },
            child: 'rotation.velocity',
        },
        {
            name: 'a factor of a record set whole',
            whole: {
                path: 'externalForces.pointForceFactors',
                config: { pull: 4 },
                without: {},
            },
            child: 'externalForces.pointForceFactors.pull',
        },
    ])('reset() of $name the data does not have takes it out of the block', ({ whole, child }) => {
        const stage = createStage(baseAnimation())
        const playback = open(stage)
        layerOf(playback)
            .option(whole.path as 'rotation')
            .set(whole.config as never)
        const field = layerOf(playback).option(child as 'rotation.velocity')

        field.reset()

        expect(
            layerOf(playback)
                .option(whole.path as 'rotation')
                .get(),
        ).toStrictEqual(whole.without)
        // The same state as an instance that was never given the field.
        const never = open(createStage(baseAnimation()))
        layerOf(never)
            .option(whole.path as 'rotation')
            .set(whole.without as never)
        expect(
            layerOf(playback).compiledParameters.layout.entries.map((entry) => `${entry.node}:${entry.role}`),
        ).toEqual(layerOf(never).compiledParameters.layout.entries.map((entry) => `${entry.node}:${entry.role}`))
    })
})

describe("a new reader of an 'emitter' local, drawn in the act", () => {
    const twoLocals = () =>
        animation({
            emitters: [
                {
                    ...emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        particles: mainLayer({ rotation: { value: link('k1') } }),
                    }),
                    localParameters: [
                        local('k1', 'emitter', { min: 0, max: 500 }),
                        local('k2', 'emitter', { min: 200, max: 400 }),
                    ],
                },
            ],
        })

    test('only the local it did not read is drawn: the one it read keeps its value', () => {
        const stage = createStage(twoLocals())
        const playback = stage.play()
        stage.pump(20, 2)
        const k1 = emitterOf(playback).readParameter('k1')

        emitterOf(playback).option('emission.rate').set(linkToHundreds('k2'))

        expect(emitterOf(playback).readParameter('k1')).toBe(k1)
        expect(emitterOf(playback).readParameter('k2')).toBeGreaterThanOrEqual(200)
    })

    test('before its cycle is armed nothing is drawn: the cycle draws it with the others', () => {
        const stage = createStage(twoLocals())
        const playback = open(stage)

        emitterOf(playback).option('emission.rate').set(linkToHundreds('k2'))
        expect(emitterOf(playback).readParameter('k2')).toBe(0)

        begin(playback)
        expect(emitterOf(playback).readParameter('k2')).toBeGreaterThanOrEqual(200)
    })

    test('asked from inside the tick, it waits for the end of the tick and draws then', () => {
        const held: { rate?: ParameterHandle<unknown>; playback?: PerseonPlayback } = {}
        let error: unknown
        let asked = false
        let drawnInside: unknown = 'not read'
        const stage = createStage(
            animation({
                emitters: [
                    {
                        ...emitter({
                            id: 'a',
                            emission: { rate: 50 },
                            particles: mainLayer({
                                onUpdate: () => {
                                    const { rate, playback } = held
                                    if (rate === undefined || playback === undefined || asked) return
                                    asked = true
                                    error = catchError(() => rate.set(linkToHundreds('k2')))
                                    drawnInside = emitterOf(playback).readParameter('k2')
                                },
                            }),
                        }),
                        localParameters: [local('k2', 'emitter', { min: 200, max: 400 })],
                    },
                ],
            }),
        )
        const playback = stage.play()
        const rate = emitterOf(playback).option('emission.rate') as ParameterHandle<unknown>
        held.playback = playback
        held.rate = rate
        stage.pump(20, 3)

        expect(error).toBeUndefined()
        expect(drawnInside).toBeUndefined()
        expect(rate.overridden).toBe(true)
        expect(emitterOf(playback).readParameter('k2')).toBeGreaterThanOrEqual(200)
    })
})

describe("the layer a set is checked against is the instance's", () => {
    test('a cycle the instance closed is rejected by the set itself, with the path of the node', () => {
        const playback = open(createStage(baseAnimation()))
        layerOf(playback).option('scale.value').set(link('alpha'))
        const programs = UNITS.map((unit) => programsOf(playback).programOf(unit))

        const error = catchError(() => layerOf(playback).option('alpha.value').set(link('scaleX')))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect((error as PerseonConfigError).path).toBe('alpha.value')
        expect((error as Error).message).toMatch(/^alpha\.value: /)
        UNITS.forEach((unit, index) => expect(programsOf(playback).programOf(unit)).toBe(programs[index]))
    })
})

// ── Program growth, accumulators and list memories ───────────────────────────────────────────────────────────────────────

/** An alpha with `count` clock modulators on it. */
const clockStack = (count: number) => ({
    base: 0.5,
    modifiers: Array.from({ length: count }, () => ({
        source: {
            type: 'modulator',
            modulator: { shape: 'sine', frequency: 1, amplitude: 0.1, offset: 0, phase: 0 },
        },
        blend: 'add',
        strength: 1,
    })),
})

/** Identity over [0, 6], inside the domain of a rotation. */
const identityUpTo6 = (sourceParameterId: string) => ({
    sourceParameterId,
    transferFunction: {
        points: [
            { x: 0, y: 0 },
            { x: 6, y: 6 },
        ],
        segmentBends: [0],
    },
})

const orderedOf = (values: unknown[]) => ({ selectionMode: 'ordered', values: values.map((value) => ({ value })) })

describe('a unit set again and again with other shapes does not make the program grow', () => {
    test('clock modulators: 1 and 3 by turns do not pile up, and those of no step are not evaluated', () => {
        const playback = open(createStage(baseAnimation()))
        const alpha = layerOf(playback).option('alpha.value')
        // The alpha first, the rotation after it: the 3 of the alpha do not fit where its 1 was.
        alpha.set(clockStack(1) as never)
        layerOf(playback)
            .option('rotation.value')
            .set(clockStack(1) as never)
        const lengths: number[] = []
        for (let i = 0; i < 7; i++) {
            alpha.set(clockStack(i % 2 === 0 ? 3 : 1) as never)
            lengths.push(layerOf(playback).compiledParameters.clockModulators.length)
        }

        // 1 + 3 in use, and the slot the first alpha left: never more.
        expect(Math.max(...lengths)).toBeLessThanOrEqual(5)
        expect(lengths.slice(2)).toEqual(lengths.slice(0, 5))
        const spies = layerOf(playback).compiledParameters.clockModulators.map((modulator) =>
            vi.spyOn(modulator, 'evaluate'),
        )
        layerOf(playback).sampleClockModulators(1)
        // The last alpha has 3: with the rotation's, 4 evaluated, whatever is left in the slot of no step.
        expect(spies.reduce((calls, spy) => calls + spy.mock.calls.length, 0)).toBe(4)
        expect(layerOf(playback).compiledParameters.clockModulators.length).toBe(5)
        spies.forEach((spy) => spy.mockRestore())
    })

    test('list memories: a position by axes (two lists) and a list of points (one) by turns stay within two', () => {
        const playback = open(createStage(baseAnimation()))
        const position = layerOf(playback).option('kinetics.position')
        const counts: number[] = []
        for (let i = 0; i < 6; i++) {
            position.set(
                (i % 2 === 0 ? { x: orderedOf([1, 2]), y: orderedOf([3, 4]) } : orderedOf([{ x: 1, y: 2 }])) as never,
            )
            counts.push(layerOf(playback).listState.length)
        }

        expect(Math.max(...counts)).toBe(counts[0])
    })
})

describe("a substituted 'emitter' local keeps its list memory through sets that do not touch it", () => {
    const cycles = () =>
        animation({
            emitters: [
                {
                    ...emitter({
                        id: 'a',
                        emission: { count: 1 },
                        playback: { repeat: 20, interval: 0.1 },
                        particles: mainLayer({ rotation: { value: identityUpTo6('k') } }),
                    }),
                    localParameters: [local('k', 'emitter', 1)],
                },
            ],
        })

    /** What `k` was each time a cycle armed, as the rotation its particle was born with. */
    const drawsOverFrames = (stage: Stage, frames: number) => bornRotations(stage, frames)

    for (const [name, set] of [
        ['alpha.value of its layer', (playback: PerseonPlayback) => layerOf(playback).option('alpha.value').set(0.5)],
        ['the gravity', (playback: PerseonPlayback) => playback.option('externalForces.gravity').set(10)],
    ] as const) {
        test(`a set of ${name}`, () => {
            const stage = createStage(cycles())
            const playback = open(stage)
            overlayOf(playback).overlay = { holders: [{ local: 'k', config: ORDERED }] }
            begin(playback)
            const before = drawsOverFrames(stage, 12)

            set(playback)
            const after = drawsOverFrames(stage, 12)

            expect(before.length).toBeGreaterThan(1)
            expect(after.length).toBeGreaterThan(1)
            expect([...before, ...after]).toEqual(inOrder(before.length + after.length))
        })
    }
})

describe('a layer whose holders do not change keeps its whole program', () => {
    test('a set of another emitter leaves the program of the layer of `a` the very same', () => {
        const playback = open(createStage(baseAnimation()))
        layerOf(playback).option('rotation.value').set(2)
        const program = layerOf(playback).compiledParameters

        emitterOf(playback, 'b').option('emission.rate').set(60)

        expect(layerOf(playback).compiledParameters).toBe(program)
    })
})

describe("a substituted 'particle' local keeps its list memory through sets that do not touch it", () => {
    test('a set of alpha.value of the layer that reads it', () => {
        const stage = createStage(
            animation({
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        particles: {
                            ...mainLayer({ rotation: { value: identityUpTo6('kp') } }),
                            localParameters: [local('kp', 'particle', 1)],
                        },
                    }),
                ],
            }),
        )
        const playback = open(stage)
        overlayOf(playback).overlay = { holders: [{ local: 'kp', config: ORDERED }] }
        begin(playback)
        // A Linked rotation reads the particle's own `kp`, drawn at its birth.
        const before = bornRotations(stage, 3)

        layerOf(playback).option('alpha.value').set(0.5)
        const after = bornRotations(stage, 3)

        expect(after.length).toBeGreaterThan(0)
        expect([...before, ...after]).toEqual(inOrder(before.length + after.length))
    })
})
