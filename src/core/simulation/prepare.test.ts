import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, WORLD, type Stage, type TraceFrame } from '../../characterization/harness'
import { animation, emitter, layer, type ParameterSpec } from '../../characterization/fixtures'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { SeededRNG } from '../utils/SeededRNG'
import type { ParticleAnimationOptions } from '../types'

/**
 * `prepare(options)` and `play` in two steps. These tests SUPPOSE the following declaration:
 *
 *  - `animation.prepare(options)` takes an instance from the pool or builds one, mounts it under
 *    `parent`, places it at `x`/`y`, gives it `seed`, writes `params` (one `param(id).set` per local)
 *    and copies the template's defaults, WITHOUT drawing anything: the RNG is not consumed and no
 *    particle is born. It does not start the session.
 *  - `start(emit)` on what it returns runs `beginSession` (the draws of the session nodes and the
 *    warm-up), so what was customized in between is already there. `play(options)` is
 *    `prepare(options).start(options.emit ?? true)`.
 *  - `params` weigh more than the template's defaults (`set` on top of the copy).
 *  - `play({ seed })` replaces, for that play, the animation's seed.
 *
 * Left out: `timeScale` (covered in `timeScale.test.ts` and `poolReturn.test.ts`). The acceptance scenario with coins uses `transform` in the
 * options (the origin of the emission is the pickup, the node stays at 0, 0) and `on`:
 * the coins report their arrival at the region that kills them.
 *
 * The tests of the two steps pass `start(true)`; a bare `start()` emits too, as `play()` does,
 * and the last block checks it with what else is settled.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

const identity = (sourceParameterId: string, max = 6) => ({
    sourceParameterId,
    transferFunction: {
        points: [
            { x: 0, y: 0 },
            { x: max, y: max },
        ],
        segmentBends: [0],
    },
})

const SCOPES = ['playback', 'emitter', 'particle'] as const
type Scope = (typeof SCOPES)[number]

const local = (id: string, scope: Scope, value: ParameterSpec['value'], max = 6): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max },
    value,
    sampleScope: scope,
})

const RANGE_1_5 = { min: 1, max: 5 }

/** One emitter `a`, one particle per frame, whose rotation is the local `k` declared in `scope`. */
const readerOf = (scope: Scope, value: ParameterSpec['value']): ParticleAnimationOptions => {
    const reads = { rotation: { value: identity('k') } }
    const declared = local('k', scope, value)
    const rate = { emission: { rate: 50 }, randomness: { seedMode: 'fixed' as const, seed: 7 } }
    switch (scope) {
        case 'playback':
            return animation({
                globalParameters: [declared],
                emitters: [emitter({ id: 'a', ...rate, particles: layer(reads) })],
            })
        case 'emitter':
            return animation({
                emitters: [{ ...emitter({ id: 'a', ...rate, particles: layer(reads) }), localParameters: [declared] }],
            })
        case 'particle':
            return animation({
                emitters: [emitter({ id: 'a', ...rate, particles: layer({ ...reads, localParameters: [declared] }) })],
            })
    }
}

/** A Range local of every scope, so a session that draws shows it in the RNG; only `k` is read. */
const drawsEverywhere = (): ParticleAnimationOptions =>
    animation({
        globalParameters: [local('k', 'playback', RANGE_1_5)],
        emitters: [
            {
                ...emitter({
                    id: 'a',
                    emission: { rate: 50 },
                    particles: layer({
                        rotation: { value: identity('k') },
                        localParameters: [local('p', 'particle', RANGE_1_5)],
                    }),
                }),
                localParameters: [local('e', 'emitter', RANGE_1_5)],
            },
        ],
    })

/** The rotation of every particle born in `frames` frames, in order, by the playback (root) that shows it. */
const bornByRoot = (stage: Stage, frames: number): Record<number, number[]> => {
    const seen = new Set(stage.snapshot().particles.map((particle) => particle.id))
    const rotations: Record<number, number[]> = {}
    const take = (frame: TraceFrame) => {
        for (const particle of frame.particles) {
            if (seen.has(particle.id)) continue
            seen.add(particle.id)
            ;(rotations[particle.root] ??= []).push(particle.rotation)
        }
    }
    take(stage.snapshot())
    for (let frame = 0; frame < frames; frame++) take(stage.pump(20, 1))
    return rotations
}

const allEqual = (values: number[], expected: number) => values.every((value) => Math.abs(value - expected) < 1e-6)

let stages: Stage[] = []
const stageOf = (config: ParticleAnimationOptions): Stage => {
    const stage = createStage(config)
    stages.push(stage)
    return stage
}

let nextSpy: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    nextSpy = vi.spyOn(SeededRNG.prototype, 'next')
})
afterEach(() => {
    nextSpy.mockRestore()
    stages.forEach((stage) => stage.destroy())
    stages = []
})

// ── prepare ─────────────────────────────────────────────────────────────────

describe('prepare(options): the first step puts the instance in place and starts nothing', () => {
    test('it mounts the instance under the parent at x and y and no particle is born, even pumping', () => {
        const stage = stageOf(readerOf('playback', 3))

        stage.animation.prepare({ parent: WORLD, x: 12, y: 34 })
        const root = stage.renderer.nodes[stage.renderer.nodes.length - 1]
        const afterPrepare = stage.snapshot().particles.length
        const afterPumping = stage.pump(20, 5).particles.length

        expect(root.parent).toBe(WORLD)
        expect([root.x, root.y]).toEqual([12, 34])
        expect(root.visible).toBe(true)
        expect(afterPrepare).toBe(0)
        expect(afterPumping).toBe(0)
    })

    test('it builds an instance when the pool is empty and takes the idle one when there is one', () => {
        const stage = stageOf(
            animation({
                emitters: [emitter({ id: 'a', emission: { count: 1 }, particles: layer({ lifetime: 0.1 }) })],
            }),
        )

        // prepare() keeps it at its end unless autoRelease says otherwise.
        stage.animation.prepare({ parent: WORLD, autoRelease: true }).start(true)
        const built = stage.animation.playbacks.length
        stage.pump(20, 10) // the one-shot ends on its own and goes back to the pool
        const idle = stage.animation.idleCount
        stage.animation.prepare({ parent: WORLD })

        expect(built).toBe(1)
        expect(idle).toBe(1)
        expect(stage.animation.idleCount).toBe(0)
        expect(stage.animation.playbacks.length).toBe(1)
    })

    test('it does not consume the RNG, with seed, params, x, y and the template defaults', () => {
        const stage = stageOf(drawsEverywhere())
        stage.animation.param('k').set(4)
        nextSpy.mockClear()

        stage.animation.prepare({ parent: WORLD, x: 5, y: 6, seed: 99, params: { e: 2, p: 3 } })

        expect(nextSpy).not.toHaveBeenCalled()
    })

    test('the template defaults are copied and the params go on top of them', () => {
        const stage = stageOf(readerOf('playback', RANGE_1_5))
        stage.animation.param('k').set(4)

        const fromDefault = stage.animation.prepare({ parent: WORLD })
        const fromParams = stage.animation.prepare({ parent: WORLD, params: { k: 2 } })
        fromDefault.start(true)
        fromParams.start(true)
        const rotations = Object.values(bornByRoot(stage, 4))

        expect(rotations).toHaveLength(2)
        expect(rotations.every((values) => values.length > 0 && allEqual(values, values[0]))).toBe(true)
        expect(rotations.map((values) => values[0]).sort()).toEqual([2, 4])
    })
})

// ── start ───────────────────────────────────────────────────────────────────

describe('start(emit): the second step runs the session', () => {
    test('the session nodes are drawn on start and not before', () => {
        const stage = stageOf(drawsEverywhere())
        const playback = stage.animation.prepare({ parent: WORLD, seed: 5 })
        stage.pump(20, 3)
        const beforeStart = nextSpy.mock.calls.length

        playback.start(true)

        expect(beforeStart).toBe(0)
        expect(nextSpy.mock.calls.length).toBeGreaterThan(0)
        expect(bornByRoot(stage, 3)[0].length).toBeGreaterThan(0)
    })

    test('start(false) keeps the emission closed and start(true) opens it', () => {
        const stage = stageOf(readerOf('playback', 3))
        const closed = stage.animation.prepare({ parent: WORLD })
        closed.start(false)
        const bornClosed = Object.values(bornByRoot(stage, 5)).flat().length

        stage.animation.prepare({ parent: WORLD }).start(true)
        const bornOpen = Object.values(bornByRoot(stage, 5)).flat().length

        expect(bornClosed).toBe(0)
        expect(bornOpen).toBeGreaterThan(0)
    })
})

// ── play = prepare + start ──────────────────────────────────────────────────

describe('play(options) is prepare(options).start(emit ?? true)', () => {
    const options = { parent: WORLD, x: 7, y: 9, seed: 21, params: { k: 3 } }
    const config = (): ParticleAnimationOptions =>
        animation({
            globalParameters: [local('k', 'playback', RANGE_1_5)],
            emitters: [
                emitter({
                    id: 'a',
                    emission: { rate: 50 },
                    particles: layer({
                        rotation: { value: RANGE_1_5 },
                        kinetics: { velocity: { angle: { min: 0, max: 6 }, magnitude: { min: 10, max: 50 } } },
                        scale: { value: { x: identity('k', 6), y: 1 } },
                    }),
                }),
            ],
        })

    test('the two give the same frames, the same rotation and the same positions', () => {
        const viaPlay = stageOf(config())
        const viaSteps = stageOf(config())

        viaPlay.animation.play(options)
        viaSteps.animation.prepare(options).start(true)
        const frames = (stage: Stage) => Array.from({ length: 8 }, () => stage.pump(20, 1))
        const played = frames(viaPlay)

        expect(played.some((frame) => frame.particles.length > 0)).toBe(true)
        expect(frames(viaSteps)).toEqual(played)
    })

    test('play with emit: false leaves the emission closed, as start(false) does', () => {
        const viaPlay = stageOf(readerOf('playback', 3))
        const viaSteps = stageOf(readerOf('playback', 3))

        viaPlay.animation.play({ parent: WORLD, emit: false })
        viaSteps.animation.prepare({ parent: WORLD }).start(false)

        expect(viaPlay.pump(20, 5).particles).toHaveLength(0)
        expect(viaSteps.pump(20, 5).particles).toHaveLength(0)
    })
})

// ── What is customized between prepare and start ────────────────────────────

describe('what is customized between prepare and start is there when the session draws', () => {
    test.each(SCOPES.map((scope) => [scope] as const))(
        'param(id).set on a Range local of scope %s: no particle ever shows a drawn value',
        (scope) => {
            const stage = stageOf(readerOf(scope, RANGE_1_5))
            const playback = stage.animation.prepare({ parent: WORLD, seed: 3 })

            playback.param('k').set(3)
            playback.start(true)
            const rotations = bornByRoot(stage, 6)[0]

            expect(rotations.length).toBeGreaterThan(0)
            expect(allEqual(rotations, 3)).toBe(true)
        },
    )

    const rain = (): ParticleAnimationOptions =>
        animation({
            globalParameters: [local('rain', 'playback', 20, 100)],
            emitters: [
                emitter({
                    id: 'drops',
                    emission: { rate: identity('rain', 100) },
                    initialState: { simulateTime: 0.5 },
                    particles: layer({ lifetime: 100, externalForces: { gravityFactor: 1 } }),
                }),
            ],
        })

    /** How many particles live right after `start`, i.e. after the warm-up and before any frame. */
    const afterWarmUp = (customize: (playback: ReturnType<Stage['animation']['prepare']>) => void): number => {
        const stage = stageOf(rain())
        const playback = stage.animation.prepare({ parent: WORLD })
        customize(playback)
        playback.start(true)
        return stage.snapshot().particles.length
    }

    test('a param set before start rules the warm-up', () => {
        const baseline = afterWarmUp(() => undefined)
        const raised = afterWarmUp((playback) => playback.param('rain').set(100))

        expect(baseline).toBeGreaterThan(0)
        expect(raised).toBeGreaterThan(baseline * 3)
    })

    test('an option().set on the emitter before start rules the warm-up', () => {
        const baseline = afterWarmUp(() => undefined)
        const raised = afterWarmUp((playback) => playback.getEmitter('drops')!.option('emission.rate').set(100))

        expect(raised).toBeGreaterThan(baseline * 3)
    })

    test('the gravity shortcut before start acts on the particles the warm-up simulates', () => {
        const fall = (customize: (playback: ReturnType<Stage['animation']['prepare']>) => void): number => {
            const stage = stageOf(rain())
            const playback = stage.animation.prepare({ parent: WORLD })
            customize(playback)
            playback.start(true)
            return Math.max(...stage.snapshot().particles.map((particle) => Math.abs(particle.y)))
        }

        const still = fall(() => undefined)
        const falling = fall((playback) => {
            playback.gravity = 400
        })

        expect(still).toBe(0)
        expect(falling).toBeGreaterThan(1)
    })

    test('a param set before start is not drawn over by the session', () => {
        const stage = stageOf(drawsEverywhere())
        const playback = stage.animation.prepare({ parent: WORLD, seed: 11 })
        playback.param('k').set(2)

        playback.start(true)

        // Only what is read is drawn: here that is `k`, and it is fixed.
        expect(nextSpy).not.toHaveBeenCalled()
        expect(allEqual(bornByRoot(stage, 5)[0], 2)).toBe(true)
    })
})

// ── The seed of one play ────────────────────────────────────────────────────

// A play without `seed` runs on the animation's seed, and one with `seed`
// changes that play alone.
describe('play({ seed }) changes that play alone', () => {
    const noisy = (): ParticleAnimationOptions =>
        animation({
            emitters: [
                emitter({
                    id: 'a',
                    emission: { rate: 50 },
                    particles: layer({ rotation: { value: { min: 0, max: 6 } } }),
                }),
            ],
        })

    test('the plays without seed run on the animation seed, the one with seed on its own', () => {
        const seeded = (): ParticleAnimationOptions => ({ ...noisy(), randomness: { seed: 3 } })
        const withSeed = stageOf(seeded())
        const other = stageOf(seeded())

        withSeed.animation.play({ parent: WORLD })
        withSeed.animation.play({ parent: WORLD, seed: 99 })
        withSeed.animation.play({ parent: WORLD })
        other.animation.play({ parent: WORLD, seed: 99 })
        const born = bornByRoot(withSeed, 6)
        const elsewhere = bornByRoot(other, 6)

        expect(born[0].length).toBeGreaterThan(3)
        expect(born[2].slice(0, 4)).toEqual(born[0].slice(0, 4))
        expect(born[1].slice(0, 4)).not.toEqual(born[0].slice(0, 4))
        expect(born[1].slice(0, 4)).toEqual(elsewhere[0].slice(0, 4))
    })
})

// ── What is settled beyond the two steps ────────────────────────────────────

describe('what is settled: a bare start() emits and params only takes locals', () => {
    test('start() without an argument opens the emission, as play() does', () => {
        const stage = stageOf(readerOf('playback', 3))

        stage.animation.prepare({ parent: WORLD }).start()

        expect(stage.pump(20, 3).particles.length).toBeGreaterThan(0)
    })

    test.each([
        ['an id the animation does not declare', { kk: 1 }],
        ['a global, which is the game’s', { rain: 0.5 }],
        ['a value that is not a finite number', { k: Number.NaN }],
    ])('params with %s throws a PerseonConfigError before any instance is taken', (_, params) => {
        const stage = stageOf({
            ...readerOf('playback', 3),
            globalParameters: [
                { id: 'rain', type: 'continuous', label: 'rain', domain: { min: 0, max: 1 }, value: 0.25 },
            ],
        })
        stage.animation.play({ parent: WORLD, emit: false }).stop()
        const nodes = stage.renderer.nodes.length

        let error: unknown
        try {
            stage.animation.prepare({ parent: WORLD, params })
        } catch (caught) {
            error = caught
        }

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect(stage.animation.playbacks).toHaveLength(1)
        expect(stage.renderer.nodes).toHaveLength(nodes)
    })
})
