import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Stage, type TracedParticle } from '../../characterization/harness'
import { animation, emitter, layer, type ParameterSpec } from '../../characterization/fixtures'
import type { PerseonPlayback } from './PerseonPlayback'
import type { ParticleAnimationOptions } from '../types'

/**
 * The instance's overlay and its copy-on-write units. These tests go through
 * an internal test API, which they SUPPOSE:
 *
 *  - `PerseonPlayback#overlay`: `InstanceOverlay | null`, `null` by default and
 *    after a return to the pool. Assigning it is the only way in: it keeps
 *    `holders`, one per substituted node (the node's own holder in its
 *    overlay), and rebuilds the units that contain them. Assigning `null`
 *    makes every unit read the data's program again.
 *  - A holder `{ emitter?, layer?, path?, local?, config }` names its node by
 *    the scope that owns it: `path` is relative to
 *    the scope (`'kinetics.velocity'` in a layer, `'emission.count'` in an
 *    emitter); `config` is the node's new configuration, which the instance
 *    compiles. `local` is the id of a root local whose strategy the instance
 *    substitutes (`pb.param(id).set(cfg)`): it is the
 *    instance's, whatever its scope, so it takes no `emitter` nor `layer`, and
 *    every emitter and layer of the instance that reads it runs the new one.
 *  - Units (the smallest unit is the composite or record that contains the
 *    node; `unitProgram.ts`): in a layer, each block the compiler builds as
 *    one, named by the first key of the path, except `'motion'`, the motion
 *    block, which holds `kinetics` and the `externalForces` factors that
 *    integrate into it; `'scale'`, `'alpha'`… hold the composites. In an
 *    emitter, `'parameters'` is the program of its parameters (`emission`,
 *    `playback`, `initialState`). `'localParameters'` is the store of the
 *    playback's `'playback'` locals, of an emitter's `'emitter'` ones, or the
 *    `'particle'` ones a layer reads.
 *  - `PerseonPlayback#programOf(unit)` and `AnimationData#programOf(unit)`: the
 *    program in force for a unit, `{ emitter?, layer?, unit }`. For an instance
 *    it is its own when it has one, and the data's otherwise, the very same
 *    object (that identity is what "no program of its own" means).
 *
 * A unit runs its new program from the moment the overlay is assigned; a drawn
 * local takes its new strategy at its scope's next draw (session, cycle or
 * birth). The tests set the overlay, reset
 * and start, and then pump, so every scope draws after it.
 */

interface UnitRef {
    emitter?: number
    layer?: number
    unit: string
}

interface Holder {
    emitter?: number
    layer?: number
    path?: string
    local?: string
    config: unknown
}

interface InstanceOverlay {
    holders: readonly Holder[]
}

interface WithOverlay {
    overlay: InstanceOverlay | null
    programOf(unit: UnitRef): object
}

interface WithPrograms {
    programOf(unit: UnitRef): object
}

const internals = (playback: PerseonPlayback) => playback as unknown as WithOverlay
const dataOf = (playback: PerseonPlayback) => playback.data as unknown as WithPrograms & PerseonPlayback['data']

// ── The animation with units ────────────────────────────────────────────────

const motion = { kinetics: { velocity: { angle: 0, magnitude: 100 } } }

const unitsAnimation = (): ParticleAnimationOptions =>
    animation({
        emitters: [
            emitter({
                id: 'a',
                emission: { count: 1 },
                particles: layer({ ...motion, scale: { value: { x: 1, y: 1 } }, alpha: { value: 1 } }),
            }),
            emitter({
                id: 'b',
                emission: { count: 1 },
                particles: layer({ ...motion, scale: { value: { x: 1, y: 1 } } }),
            }),
        ],
    })

const ALL_UNITS: UnitRef[] = [
    { unit: 'localParameters' },
    { emitter: 0, layer: 0, unit: 'motion' },
    { emitter: 0, layer: 0, unit: 'scale' },
    { emitter: 0, layer: 0, unit: 'alpha' },
    { emitter: 0, layer: 0, unit: 'localParameters' },
    { emitter: 0, unit: 'parameters' },
    { emitter: 0, unit: 'localParameters' },
    { emitter: 1, layer: 0, unit: 'motion' },
    { emitter: 1, layer: 0, unit: 'scale' },
    { emitter: 1, layer: 0, unit: 'localParameters' },
    { emitter: 1, unit: 'parameters' },
    { emitter: 1, unit: 'localParameters' },
]

/** A playback of `stage`, with `overlay` in place before its session begins. */
const playWith = (stage: Stage, overlay: InstanceOverlay | null = null): PerseonPlayback => {
    const playback = stage.play({ emit: false })
    internals(playback).overlay = overlay
    // Before, `reset()` went here and left it stopped; now it would begin the session again with `emit: false`.
    playback.stop()
    playback.start(true)
    return playback
}

/** Pump two frames and return what the `index`-th playback of the stage shows in `emitterIndex`. */
const particlesOf = (stage: Stage, index: number, emitterIndex = 0): TracedParticle[] =>
    stage.pump(20, 2).particles.filter((particle) => particle.root === index && particle.emitter === emitterIndex)

const isSameProgram = (playback: PerseonPlayback, unit: UnitRef) =>
    internals(playback).programOf(unit) === dataOf(playback).programOf(unit)

const isSameUnit = (a: UnitRef, b: UnitRef) => a.emitter === b.emitter && a.layer === b.layer && a.unit === b.unit

// ── The three kinds of unit ─────────────────────────────────────────────────

interface UnitCase {
    name: string
    holder: Holder
    unit: UnitRef
    /** What the instance shows for the unit. */
    measure: (particles: TracedParticle[]) => number
    original: number
    substituted: number
}

const unitCases: UnitCase[] = [
    {
        name: 'motion block (kinetics.velocity)',
        holder: { emitter: 0, layer: 0, path: 'kinetics.velocity', config: { angle: 0, magnitude: 300 } },
        unit: { emitter: 0, layer: 0, unit: 'motion' },
        measure: (particles) => particles[0].vx,
        original: 100,
        substituted: 300,
    },
    {
        name: 'composite (scale.value)',
        holder: { emitter: 0, layer: 0, path: 'scale.value', config: { x: 3, y: 3 } },
        unit: { emitter: 0, layer: 0, unit: 'scale' },
        measure: (particles) => particles[0].scaleX,
        original: 1,
        substituted: 3,
    },
    {
        name: 'emission parameters (emission.count)',
        holder: { emitter: 0, path: 'emission.count', config: 4 },
        unit: { emitter: 0, unit: 'parameters' },
        measure: (particles) => particles.length,
        original: 1,
        substituted: 4,
    },
]

describe('an instance without overlay', () => {
    beforeEach(() => expect.hasAssertions())

    test('the overlay is null by default and every unit uses the program of the data, by reference', () => {
        const stage = createStage(unitsAnimation())
        const playback = playWith(stage)

        expect(internals(playback).overlay).toBeNull()
        for (const unit of ALL_UNITS) expect(isSameProgram(playback, unit)).toBe(true)
    })

    test('assigning null to a null overlay changes no program and no behavior', () => {
        const stage = createStage(unitsAnimation())
        const playback = playWith(stage, null)

        expect(internals(playback).overlay).toBeNull()
        for (const unit of ALL_UNITS) expect(isSameProgram(playback, unit)).toBe(true)
        const [particle] = particlesOf(stage, 0)
        expect(particle.vx).toBeCloseTo(100, 6)
        expect(particle.scaleX).toBeCloseTo(1, 6)
    })

    test('a playback made after another one carried an overlay starts with the data programs', () => {
        const stage = createStage(unitsAnimation())
        playWith(stage, { holders: [unitCases[0].holder] })
        const second = playWith(stage)

        for (const unit of ALL_UNITS) expect(isSameProgram(second, unit)).toBe(true)
    })
})

describe('a substitution of one unit in one instance', () => {
    beforeEach(() => expect.hasAssertions())

    for (const unitCase of unitCases) {
        describe(unitCase.name, () => {
            test('arms a program of its own for that unit only; every other unit keeps the data program', () => {
                const stage = createStage(unitsAnimation())
                const playback = playWith(stage, { holders: [unitCase.holder] })

                for (const unit of ALL_UNITS) {
                    expect(isSameProgram(playback, unit), JSON.stringify(unit)).toBe(!isSameUnit(unit, unitCase.unit))
                }
            })

            test('the instance runs the substituted configuration', () => {
                const stage = createStage(unitsAnimation())
                playWith(stage, { holders: [unitCase.holder] })

                expect(unitCase.measure(particlesOf(stage, 0))).toBeCloseTo(unitCase.substituted, 6)
            })

            test('another instance of the animation, made before or after, does not see it', () => {
                const stage = createStage(unitsAnimation())
                const before = playWith(stage)
                const substituted = playWith(stage, { holders: [unitCase.holder] })
                const after = playWith(stage)
                const frame = stage.pump(20, 2)
                const shown = (root: number) => frame.particles.filter((p) => p.root === root && p.emitter === 0)

                expect(unitCase.measure(shown(1))).toBeCloseTo(unitCase.substituted, 6)
                expect(unitCase.measure(shown(0))).toBeCloseTo(unitCase.original, 6)
                expect(unitCase.measure(shown(2))).toBeCloseTo(unitCase.original, 6)
                for (const playback of [before, after]) {
                    for (const unit of ALL_UNITS) expect(isSameProgram(playback, unit)).toBe(true)
                }
                expect(internals(substituted).programOf(unitCase.unit)).not.toBe(
                    internals(before).programOf(unitCase.unit),
                )
            })

            test('the data stays frozen, with the same programs and the same config', () => {
                const stage = createStage(unitsAnimation())
                const data = stage.animation.data as unknown as WithPrograms & typeof stage.animation.data
                const programs = ALL_UNITS.map((unit) => data.programOf(unit))
                const options = JSON.stringify(data.options)

                playWith(stage, { holders: [unitCase.holder] })
                stage.pump(20, 5)

                ALL_UNITS.forEach((unit, index) => {
                    expect(data.programOf(unit)).toBe(programs[index])
                    expect(Object.isFrozen(data.programOf(unit))).toBe(true)
                })
                expect(Object.isFrozen(data)).toBe(true)
                expect(JSON.stringify(data.options)).toBe(options)
            })
        })
    }
})

// ── Strategy substitution in a local ────────────────────────────────────────

/** The strategy the data declares is Fixed 100 (1 rad); the substitution is this Range (2 to 4 rad). */
const RANGE = { min: 200, max: 400 }
const ROTATION = { fixed: 1, min: 2, max: 4 }

const local = (id: string, scope: 'playback' | 'emitter' | 'particle'): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 500 },
    value: 100,
    sampleScope: scope,
})

/** 100 on the 0-500 domain gives 1 radian. */
const hundredthsToRadians = {
    points: [
        { x: 0, y: 0 },
        { x: 500, y: 5 },
    ],
    segmentBends: [0],
}

/** A layer whose particle rotation is the value of local `id`, in radians. */
const rotationFrom = (id: string) =>
    layer({ rotation: { value: { sourceParameterId: id, transferFunction: hundredthsToRadians } } })

const rotations = (particles: TracedParticle[]) => particles.map((particle) => particle.rotation)

describe('a strategy substitution in a local, in one instance', () => {
    beforeEach(() => expect.hasAssertions())

    test("'playback' local, Fixed to Range: only that instance draws; the other keeps the value of the data", () => {
        const stage = createStage(
            animation({
                globalParameters: [local('k', 'playback')],
                emitters: [emitter({ emission: { count: 1 }, particles: rotationFrom('k') })],
            }),
        )
        const own = playWith(stage, { holders: [{ local: 'k', config: RANGE }] })
        const other = playWith(stage)
        const frame = stage.pump(20, 2)
        const ownRotation = rotations(frame.particles.filter((p) => p.root === 0))[0]
        const otherRotation = rotations(frame.particles.filter((p) => p.root === 1))[0]

        expect(ownRotation).toBeGreaterThanOrEqual(ROTATION.min)
        expect(ownRotation).toBeLessThanOrEqual(ROTATION.max)
        expect(otherRotation).toBeCloseTo(ROTATION.fixed, 6)
        expect(own.data).toBe(other.data)
        expect(Object.isFrozen(own.data.locals)).toBe(true)
        // Only the playback's store has a program of its own.
        const store: UnitRef = { unit: 'localParameters' }
        expect(isSameProgram(own, store)).toBe(false)
        expect(isSameProgram(other, store)).toBe(true)
        for (const unit of [
            { emitter: 0, unit: 'parameters' },
            { emitter: 0, unit: 'localParameters' },
            { emitter: 0, layer: 0, unit: 'rotation' },
            { emitter: 0, layer: 0, unit: 'localParameters' },
        ]) {
            expect(isSameProgram(own, unit), JSON.stringify(unit)).toBe(true)
        }
    })

    test("'emitter' local, Fixed to Range: every emitter of that instance that reads it draws, the other instance does not", () => {
        // Locals are declared once, at the root: the fixture hoists this
        // one, and both emitters read it. Its substitution is the instance's.
        const reader = () => emitter({ emission: { count: 1 }, particles: rotationFrom('k') })
        const stage = createStage(
            animation({
                emitters: [{ ...reader(), localParameters: [local('k', 'emitter')] }, reader()],
            }),
        )
        const own = playWith(stage, { holders: [{ local: 'k', config: RANGE }] })
        const other = playWith(stage)
        const frame = stage.pump(20, 2)
        const shown = (root: number, emitterIndex: number) =>
            rotations(frame.particles.filter((p) => p.root === root && p.emitter === emitterIndex))[0]

        for (const emitterIndex of [0, 1]) {
            expect(shown(0, emitterIndex)).toBeGreaterThanOrEqual(ROTATION.min)
            expect(shown(0, emitterIndex)).toBeLessThanOrEqual(ROTATION.max)
            expect(shown(1, emitterIndex)).toBeCloseTo(ROTATION.fixed, 6)
        }
        // Each emitter draws it with its own RNG.
        expect(shown(0, 0)).not.toBe(shown(0, 1))
        // Only the emitters' stores have a program of their own.
        for (const emitterIndex of [0, 1]) {
            const store: UnitRef = { emitter: emitterIndex, unit: 'localParameters' }
            expect(isSameProgram(own, store)).toBe(false)
            expect(isSameProgram(other, store)).toBe(true)
            expect(isSameProgram(own, { emitter: emitterIndex, unit: 'parameters' })).toBe(true)
            expect(isSameProgram(own, { emitter: emitterIndex, layer: 0, unit: 'rotation' })).toBe(true)
        }
        expect(isSameProgram(own, { unit: 'localParameters' })).toBe(true)
    })

    test("'particle' local, Fixed to Range: only that instance draws, one value per particle", () => {
        const stage = createStage(
            animation({
                emitters: [
                    emitter({
                        emission: { count: 3 },
                        particles: { ...rotationFrom('k'), localParameters: [local('k', 'particle')] },
                    }),
                ],
            }),
        )
        const ownPlayback = playWith(stage, { holders: [{ local: 'k', config: RANGE }] })
        const otherPlayback = playWith(stage)
        const frame = stage.pump(20, 2)
        const own = rotations(frame.particles.filter((p) => p.root === 0))
        const other = rotations(frame.particles.filter((p) => p.root === 1))
        // Only the layer's locals have a program of their own.
        const layerLocals: UnitRef = { emitter: 0, layer: 0, unit: 'localParameters' }
        expect(isSameProgram(ownPlayback, layerLocals)).toBe(false)
        expect(isSameProgram(otherPlayback, layerLocals)).toBe(true)
        expect(isSameProgram(ownPlayback, { emitter: 0, layer: 0, unit: 'rotation' })).toBe(true)
        expect(isSameProgram(ownPlayback, { emitter: 0, unit: 'localParameters' })).toBe(true)

        expect(own).toHaveLength(3)
        own.forEach((rotation) => {
            expect(rotation).toBeGreaterThanOrEqual(ROTATION.min)
            expect(rotation).toBeLessThanOrEqual(ROTATION.max)
        })
        expect(new Set(own).size).toBe(3)
        expect(other).toHaveLength(3)
        other.forEach((rotation) => expect(rotation).toBeCloseTo(ROTATION.fixed, 6))
    })
})

// ── Back to overlay = null ──────────────────────────────────────────────────

describe('going back to overlay = null', () => {
    beforeEach(() => expect.hasAssertions())

    test('every unit reads the program of the data again, the very same object', () => {
        const stage = createStage(unitsAnimation())
        const playback = playWith(stage, { holders: unitCases.map((unitCase) => unitCase.holder) })
        expect(isSameProgram(playback, unitCases[0].unit)).toBe(false)

        internals(playback).overlay = null

        expect(internals(playback).overlay).toBeNull()
        for (const unit of ALL_UNITS) expect(isSameProgram(playback, unit)).toBe(true)
    })

    test('the next session runs the original behavior of every unit', () => {
        const stage = createStage(unitsAnimation())
        const playback = playWith(stage, { holders: unitCases.map((unitCase) => unitCase.holder) })
        const substituted = particlesOf(stage, 0)
        expect(substituted[0].vx).toBeCloseTo(300, 6)

        internals(playback).overlay = null
        playback.reset()
        const restored = particlesOf(stage, 0)

        expect(restored).toHaveLength(1)
        expect(restored[0].vx).toBeCloseTo(100, 6)
        expect(restored[0].scaleX).toBeCloseTo(1, 6)
    })

    test("a local's Range goes back to the Fixed value of the data", () => {
        const stage = createStage(
            animation({
                globalParameters: [local('k', 'playback')],
                emitters: [emitter({ emission: { count: 1 }, particles: rotationFrom('k') })],
            }),
        )
        const playback = playWith(stage, { holders: [{ local: 'k', config: RANGE }] })
        expect(rotations(particlesOf(stage, 0))[0]).toBeGreaterThanOrEqual(ROTATION.min)

        internals(playback).overlay = null
        playback.reset()

        expect(rotations(particlesOf(stage, 0))[0]).toBeCloseTo(ROTATION.fixed, 6)
    })
})

// ── A holder no unit holds ──────────────────────────────────────────────────

describe('an overlay with a holder no unit holds', () => {
    beforeEach(() => expect.hasAssertions())

    test('throws, and the instance keeps the overlay and the programs it had', () => {
        const stage = createStage(unitsAnimation())
        const overlay = { holders: [unitCases[0].holder] }
        const playback = playWith(stage, overlay)
        const programs = ALL_UNITS.map((unit) => internals(playback).programOf(unit))

        expect(() => {
            internals(playback).overlay = {
                holders: [unitCases[1].holder, { emitter: 0, layer: 0, path: 'blendMode', config: 'add' }],
            }
        }).toThrow(/blendMode/)
        expect(internals(playback).overlay).toBe(overlay)
        ALL_UNITS.forEach((unit, index) => expect(internals(playback).programOf(unit)).toBe(programs[index]))
    })
})

// ── Overlays in a row, within one session ───────────────────────────────────

describe('a second overlay without a reset', () => {
    beforeEach(() => expect.hasAssertions())

    const shuffle = (values: number[]) => ({ selectionMode: 'shuffle', values: values.map((value) => ({ value })) })
    const rotationList = (values: number[]): Holder => ({
        emitter: 0,
        layer: 0,
        path: 'rotation.value',
        config: shuffle(values),
    })

    test("starts the rebuilt unit's lists empty: the first overlay's bag does not reach the second's list", () => {
        const stage = createStage(
            animation({
                emitters: [emitter({ emission: { rate: 50 }, particles: layer({ rotation: { value: 0 } }) })],
            }),
        )
        const playback = playWith(stage, { holders: [rotationList([1, 2, 3, 4, 5, 6])] })
        const before = stage.pump(20, 3).particles
        const lastId = Math.max(...before.map((particle) => particle.id))

        internals(playback).overlay = { holders: [rotationList([7, 8])] }
        const born = stage.pump(20, 5).particles.filter((particle) => particle.id > lastId)

        expect(born.length).toBeGreaterThan(2)
        born.forEach((particle) => expect([7, 8]).toContain(particle.rotation))
    })

    test('migrates the live particles when it lays out their memory anew, and the new reader draws its local for each', () => {
        const stage = createStage(
            animation({
                emitters: [
                    emitter({
                        emission: { count: 2 },
                        particles: { ...layer(), localParameters: [local('k', 'particle')] },
                    }),
                ],
            }),
        )
        const playback = playWith(stage)
        expect(particlesOf(stage, 0)).toHaveLength(2)
        // The layer reads the local from now on: a slot of `mem` the live particles never had.
        const reading = { emitter: 0, layer: 0, path: 'rotation.value', config: rotationFrom('k').rotation?.value }

        expect(() => {
            internals(playback).overlay = { holders: [reading] }
        }).not.toThrow()

        expect(internals(playback).overlay).not.toBeNull()
        expect(isSameProgram(playback, { emitter: 0, layer: 0, unit: 'rotation' })).toBe(false)
        // The two particles that were alive go on, and read the local (100 = 1 radian) they were seeded with.
        expect(playback.numberOfParticles).toBe(2)
        stage.pump(20, 1).particles.forEach((particle) => expect(particle.rotation).toBeCloseTo(1, 6))
    })
})
