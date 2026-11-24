import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Stage, type TracedParticle } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { Emitter } from './Emitter'
import type { ParticleLayer } from './ParticleLayer'
import type { PerseonPlayback } from './PerseonPlayback'
import type { ParticleAnimationOptions, PointForceConfig } from '../types'

/**
 * A point force affects no layer without a factor toward
 * it, and after `addPointForce` the game puts the factor on the layers it wants
 * (`layer.option('externalForces.pointForceFactors.<id>').set(n)`). The layers
 * index the forces the instance added too, by the index `PointForceRegistry`
 * gives them, when they are rebuilt; such a factor used to be refused.
 *
 * Three emitters `near`, `far` and `none`, one still layer each. The data
 * declares `pull`, toward -x, which no layer has a factor for: it takes index
 * 0, so an added force indexed as if it were the data's first would pull the
 * particles the wrong way. The control declares `magnet` in the data with the
 * same factors: what the two calls of the game give must be what it gives.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

const PULL: PointForceConfig = {
    id: 'pull',
    name: 'Pull',
    position: { x: -300, y: 0 },
    mode: 'attract',
    strength: 500,
    radius: 1000,
    falloff: 'none',
    enabled: true,
}

const MAGNET: PointForceConfig = { ...PULL, id: 'magnet', name: 'Magnet', position: { x: 300, y: 0 } }

const NEAR = 1
const FAR = 0.5

const EMITTERS = ['near', 'far', 'none'] as const

/** Still particles, one per frame, at the origin: only a point force moves them. */
const still = (factor?: number) =>
    layer({
        id: 'main',
        lifetime: 100,
        kinetics: { position: { x: 0, y: 0 }, velocity: { angle: 0, magnitude: 0 } },
        ...(factor !== undefined && { externalForces: { pointForceFactors: { magnet: factor } } }),
    } as never)

const config = (factors: Partial<Record<(typeof EMITTERS)[number], number>> = {}, pointForces = [PULL]) =>
    animation({
        externalForces: { gravity: 0 },
        pointForces,
        emitters: EMITTERS.map((id) =>
            emitter({ id, emission: { rate: 50 }, capacity: { maxAlive: 1000 }, particles: still(factors[id]) }),
        ),
    }) as ParticleAnimationOptions

/** What the game writes: the force added to the instance and its factor on two layers. */
const control = () => config({ near: NEAR, far: FAR }, [PULL, MAGNET])

let stages: Stage[] = []
const stageOf = (options: ParticleAnimationOptions): Stage => {
    const stage = createStage(options)
    stages.push(stage)
    return stage
}

const emitterOf = (playback: PerseonPlayback, id: string) => playback.instance.getEmitter(id) as Emitter
const layerOf = (playback: PerseonPlayback, id: string) => emitterOf(playback, id).layers[0] as ParticleLayer
const factorOf = (playback: PerseonPlayback, id: string) =>
    layerOf(playback, id).option('externalForces.pointForceFactors.magnet')

/** The particles of one emitter on a frame, by its index in `EMITTERS`. */
const of = (particles: TracedParticle[], id: (typeof EMITTERS)[number]) =>
    particles.filter((particle) => particle.emitter === EMITTERS.indexOf(id))

const addIman = (playback: PerseonPlayback) => {
    playback.addPointForce(MAGNET)
    factorOf(playback, 'near').set(NEAR)
    factorOf(playback, 'far').set(FAR)
}

const lastIdOf = (stage: Stage) => Math.max(-1, ...stage.snapshot().particles.map((particle) => particle.id))

const slotOf = (playback: PerseonPlayback, id: string) =>
    layerOf(playback, id).compiledParameters.layout.slotOf(
        'externalForces.pointForceFactors.magnet',
        'pointForceFactor',
    )

beforeEach(() => {
    expect.hasAssertions()
})
afterEach(() => {
    stages.forEach((stage) => stage.destroy())
    stages = []
})

// ── The two calls ───────────────────────────────────────────────────────────

describe('addPointForce and then the factor on the layers that want it', () => {
    test('each layer is pulled by its factor, as if the data declared both, and the one without a factor is not', () => {
        const stage = stageOf(config())
        const playback = stage.play()
        addIman(playback)
        const expected = stageOf(control())
        expected.play()

        const particles = stage.pump(20, 10).particles
        const wanted = expected.pump(20, 10).particles

        expect(particles).toHaveLength(wanted.length)
        particles.forEach((particle, index) => {
            expect(particle.x).toBeCloseTo(wanted[index].x, 9)
            expect(particle.vx).toBeCloseTo(wanted[index].vx, 9)
        })
        expect(of(particles, 'near').length).toBeGreaterThan(2)
        of(particles, 'near').forEach((particle) => expect(particle.vx).toBeGreaterThan(0))
        of(particles, 'far').forEach((particle) => expect(particle.vx).toBeGreaterThan(0))
        const nearest = of(particles, 'near')[0]
        const farthest = of(particles, 'far')[0]
        expect(nearest.vx).toBeCloseTo(farthest.vx * (NEAR / FAR), 6)
        of(particles, 'none').forEach((particle) => {
            expect(particle.x).toBe(0)
            expect(particle.vx).toBe(0)
        })
    })

    test('the factor reads back what was set, and is overridden on its layer only', () => {
        const playback = stageOf(config()).play()
        addIman(playback)

        expect(factorOf(playback, 'near').get()).toBe(NEAR)
        expect(factorOf(playback, 'far').get()).toBe(FAR)
        expect(factorOf(playback, 'near').overridden).toBe(true)
        expect(factorOf(playback, 'none').overridden).toBe(false)
    })

    test('a factor set before the force is added is refused, and the force then pulls no layer', () => {
        const stage = stageOf(config())
        const playback = stage.play()

        expect(() => factorOf(playback, 'near').set(NEAR)).toThrow(PerseonConfigError)
        playback.addPointForce(MAGNET)

        stage.pump(20, 10).particles.forEach((particle) => expect(particle.vx).toBe(0))
    })

    test('a factor toward a force another instance added is refused', () => {
        const stage = stageOf(config())
        const own = stage.play()
        const other = stage.play()
        own.addPointForce(MAGNET)

        expect(() => factorOf(other, 'near').set(NEAR)).toThrow(PerseonConfigError)
    })
})

// ── Taking it away ──────────────────────────────────────────────────────────

describe('what takes the added force out of a layer', () => {
    /** The velocities of `id`'s particles born up to now, on the next frame and five frames later. */
    const velocitiesOver = (stage: Stage, id: (typeof EMITTERS)[number]) => {
        const first = of(stage.pump(20).particles, id)
        const later = of(stage.pump(20, 5).particles, id).slice(0, first.length)
        return { first, later }
    }

    test('removePointForce stops it pulling every layer', () => {
        const stage = stageOf(config())
        const playback = stage.play()
        addIman(playback)
        stage.pump(20, 5)

        playback.removePointForce('magnet')

        expect(playback.getPointForce('magnet')).toBeUndefined()
        for (const id of EMITTERS) {
            const { first, later } = velocitiesOver(stage, id)
            expect(first.length).toBeGreaterThan(2)
            later.forEach((particle, index) => expect(particle.vx).toBeCloseTo(first[index].vx, 12))
        }
        stage
            .snapshot()
            .particles.filter((particle) => particle.vx === 0)
            .forEach((particle) => expect(particle.x).toBe(0))
    })

    test('the force removed and added again under the same id pulls the layers by the factors they kept', () => {
        const stage = stageOf(config())
        const playback = stage.play()
        addIman(playback)
        stage.pump(20, 5)
        playback.removePointForce('magnet')
        stage.pump(20, 2)
        const lastId = lastIdOf(stage)

        playback.addPointForce(MAGNET)

        expect(factorOf(playback, 'near').get()).toBe(NEAR)
        const particles = stage.pump(20, 5).particles.filter((particle) => particle.id > lastId)
        expect(of(particles, 'near').length).toBeGreaterThan(2)
        of(particles, 'near').forEach((particle) => expect(particle.vx).toBeGreaterThan(0))
        of(particles, 'far').forEach((particle) => expect(particle.vx).toBeGreaterThan(0))
        of(particles, 'none').forEach((particle) => expect(particle.vx).toBe(0))
        expect(of(particles, 'near')[0].vx).toBeCloseTo(of(particles, 'far')[0].vx * (NEAR / FAR), 6)
    })

    test("reset() of the factor takes that layer out of the force's reach, and the others stay in", () => {
        const stage = stageOf(config())
        const playback = stage.play()
        addIman(playback)
        stage.pump(20, 5)

        factorOf(playback, 'near').reset()

        expect(factorOf(playback, 'near').overridden).toBe(false)
        expect(slotOf(playback, 'near')).toBeUndefined()
        const near = velocitiesOver(stage, 'near')
        near.later.forEach((particle, index) => expect(particle.vx).toBeCloseTo(near.first[index].vx, 12))
        const born = of(stage.pump(20, 5).particles, 'near').filter((particle) => particle.x === 0)
        expect(born.length).toBeGreaterThan(2)
        born.forEach((particle) => expect(particle.vx).toBe(0))
        const far = velocitiesOver(stage, 'far')
        far.later.forEach((particle, index) => expect(particle.vx).toBeGreaterThan(far.first[index].vx))
    })
})

// ── One overlay with the force and its factor ───────────────────────────────

describe('an overlay that brings the force and its factor at once', () => {
    test('on a new instance, the factor applies: the layers index the force before it is registered', () => {
        const stage = stageOf(config())
        const playback = stage.play()

        playback.instance.overlay = {
            holders: [
                { path: 'pointForces.magnet', config: MAGNET },
                { emitter: 0, layer: 0, path: 'externalForces.pointForceFactors.magnet', config: NEAR },
                { emitter: 1, layer: 0, path: 'externalForces.pointForceFactors.magnet', config: FAR },
            ],
        }
        const expected = stageOf(control())
        expected.play()

        const particles = stage.pump(20, 10).particles
        const wanted = expected.pump(20, 10).particles
        expect(particles).toHaveLength(wanted.length)
        particles.forEach((particle, index) => expect(particle.vx).toBeCloseTo(wanted[index].vx, 9))
        of(particles, 'near').forEach((particle) => expect(particle.vx).toBeGreaterThan(0))
        of(particles, 'none').forEach((particle) => expect(particle.vx).toBe(0))
    })
})

// ── The return to the pool ──────────────────────────────────────────────────

describe('the return to the pool (overlay = null)', () => {
    test('takes the added force and its factors away: the next owner is pulled by nothing', () => {
        const stage = stageOf(config())
        const first = stage.play()
        addIman(first)
        stage.pump(20, 5)
        first.release()

        const second = stage.play()

        expect(second.instance).toBe(first.instance)
        expect(second.getPointForce('magnet')).toBeUndefined()
        expect(() => factorOf(second, 'near').set(NEAR)).toThrow(PerseonConfigError)
        for (const id of EMITTERS) {
            expect(second.programOf({ emitter: EMITTERS.indexOf(id), layer: 0, unit: 'motion' })).toBe(
                stage.animation.data.programOf({ emitter: EMITTERS.indexOf(id), layer: 0, unit: 'motion' }),
            )
        }
        // The force added again, with no factor of its own, pulls no layer.
        second.addPointForce(MAGNET)
        stage.pump(20, 10).particles.forEach((particle) => expect(particle.vx).toBe(0))
    })
})

// ── Live particles ──────────────────────────────────────────────────────────

describe('a factor that changes the shape of a layer with live particles', () => {
    test('migrates them neutral: the live ones are not pulled, the newborn are', () => {
        const stage = stageOf(config())
        const playback = stage.play()
        stage.pump(20, 4)
        const live = [...emitterOf(playback, 'near').particles]
        expect(live.length).toBeGreaterThan(2)
        const lastId = lastIdOf(stage)
        expect(slotOf(playback, 'near')).toBeUndefined()

        addIman(playback)

        const slot = slotOf(playback, 'near') as number
        expect(slot).toBeDefined()
        live.forEach((particle) => expect(particle['mem'][slot]).toBe(0))
        const particles = of(stage.pump(20, 5).particles, 'near')
        const old = particles.filter((particle) => particle.id <= lastId)
        const born = particles.filter((particle) => particle.id > lastId)
        expect(old.length).toBe(live.length)
        expect(born.length).toBeGreaterThan(2)
        old.forEach((particle) => expect(particle.x).toBe(0))
        born.forEach((particle) => expect(particle.x).toBeGreaterThan(1e-6))
    })
})
