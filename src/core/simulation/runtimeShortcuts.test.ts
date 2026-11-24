import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, type Stage, type TraceFrame } from '../../characterization/harness'
import { animation, emitter, layer, singleLayer, type ParameterSpec } from '../../characterization/fixtures'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { Emitter } from './Emitter'
import type { PerseonPlayback } from './PerseonPlayback'
import type { ParticleAnimationOptions, PointForceConfig } from '../types'

/**
 * The shortcuts go through `set`. What these tests SUPPOSE:
 *
 *  - `gravity`, `damping`, `wind`, `windVector`, the emitter's setters, `addPointForce`,
 *    `updatePointForce` (a delta merged with the force's config), `removePointForce` and
 *    `addRegion` do what `option(path).set(value)` does: they validate as `set` (a
 *    `PerseonConfigError`, a clip with a warning once per node) and the change lives in the
 *    instance's overlay, so `playback.overlay = null` and `option(path).reset()` put the
 *    data's back.
 *  - A node is customized on a playback made with `emit: false`, which is reset and started
 *    afterwards (the recipe of `ParameterHandle.test.ts`); a setter must survive that reset.
 *  - The `rain` global of the acceptance scenario: the host moves it with `perseon.setGlobalParameter`, and a
 *    Linked rate reads it on the next tick.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

const PULL: PointForceConfig = {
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

const IDENTITY_OVER_HUNDRED = {
    points: [
        { x: 0, y: 0 },
        { x: 100, y: 100 },
    ],
    segmentBends: [0],
}
const linkTo = (sourceParameterId: string) => ({ sourceParameterId, transferFunction: IDENTITY_OVER_HUNDRED })
const source = (id: string, value: number): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 100 },
    value,
    sampleScope: 'playback',
})

/** One emitter `a` with a rate cycle (no duration), a point force, a region and forces the data declares. */
const forcesAnimation = (): ParticleAnimationOptions =>
    animation({
        externalForces: { gravity: 100, damping: 0.25, wind: { angle: 0, magnitude: 7 } },
        pointForces: [PULL],
        regions: [ZONE],
        emitters: [
            emitter({
                id: 'a',
                emission: { rate: 50, count: 3, duration: 2 },
                playback: { startDelay: 0.5, interval: 0.4, repeat: 2 },
                initialState: { simulateTime: 0.2, ensureAliveCount: 1 },
                particles: layer({ id: 'main', lifetime: 5 }),
            }),
        ],
    })

/** The playback with its emission closed, so a node can be set before anything lives. */
const open = (config: ParticleAnimationOptions = forcesAnimation()): { stage: Stage; playback: PerseonPlayback } => {
    const stage = createStage(config)
    return { stage, playback: stage.play({ emit: false }) }
}

/** Stop the session and start it with the emission open. */
const begin = (playback: PerseonPlayback): PerseonPlayback => {
    // Before, `reset()` went here and left it stopped; now it would begin the session again with `emit: false`.
    playback.stop()
    playback.start(true)
    return playback
}

const emitterA = (playback: PerseonPlayback): Emitter => playback.instance.getEmitter('a') as Emitter

const catchError = (run: () => void): unknown => {
    try {
        run()
    } catch (error) {
        return error
    }
    return undefined
}

/** Ids of the particles ever shown, in birth order: how many were born is the largest plus one. */
const birthsIn = (frames: TraceFrame[]): number =>
    frames.reduce((total, frame) => Math.max(total, ...frame.particles.map((particle) => particle.id + 1)), 0)

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

const clips = () => warn.mock.calls.filter((call) => /clipped/.test(String(call[0]))).length

// ── Validation as set ───────────────────────────────────────────────────────

describe('the shortcuts validate as set: a PerseonConfigError and nothing changes', () => {
    test('gravity = NaN throws and keeps the data', () => {
        const { playback } = open()

        expect(catchError(() => (playback.gravity = NaN))).toBeInstanceOf(PerseonConfigError)
        expect(playback.gravity).toBe(100)
        expect(playback.option('externalForces.gravity').overridden).toBe(false)
    })

    test('damping = NaN throws and keeps the data', () => {
        const { playback } = open()

        expect(catchError(() => (playback.damping = NaN))).toBeInstanceOf(PerseonConfigError)
        expect(playback.damping).toBe(0.25)
    })

    test('windVector with a NaN magnitude throws and keeps the data', () => {
        const { playback } = open()

        const error = catchError(() => (playback.windVector = { angle: 1, magnitude: NaN }))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect(playback.windVector).toEqual({ angle: 0, magnitude: 7 })
    })

    test('wind with a NaN component throws and keeps the data', () => {
        const { playback } = open()
        const before = playback.wind

        expect(catchError(() => (playback.wind = { x: NaN, y: 0 }))).toBeInstanceOf(PerseonConfigError)
        expect(playback.wind).toEqual(before)
    })

    test('an emitter setter with a NaN throws and keeps the data', () => {
        const { playback } = open()

        expect(catchError(() => (emitterA(playback).spawnRate = NaN))).toBeInstanceOf(PerseonConfigError)
        expect(emitterA(playback).spawnRate).toBe(50)
    })

    test('addPointForce with a NaN strength throws and registers nothing', () => {
        const { playback } = open()

        const error = catchError(() => playback.addPointForce({ ...PULL, id: 'bad', strength: NaN }))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect(playback.getPointForce('bad')).toBeUndefined()
    })

    test('updatePointForce with a NaN in the delta throws and leaves the force as it was', () => {
        const { playback } = open()
        const before = playback.getPointForce('pull')

        const error = catchError(() => playback.updatePointForce('pull', { strength: NaN }))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect(playback.getPointForce('pull')).toEqual(before)
    })

    test('addRegion with a NaN size throws and registers nothing', () => {
        const { playback } = open()

        const error = catchError(() =>
            playback.addRegion({ id: 'bad', area: { center: { x: 0, y: 0 }, width: NaN, height: 10 } }),
        )

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect(playback.regionIds.has('bad')).toBe(false)
    })
})

describe('the shortcuts clip as set: the value goes into the domain and the host is warned once', () => {
    test('gravity out of its domain is clipped to the maximum, with a warning', () => {
        const { playback } = open()

        playback.gravity = 1e12
        playback.gravity = 1e12

        expect(playback.gravity).toBeLessThan(1e12)
        expect(playback.gravity).toBeGreaterThan(100)
        expect(clips()).toBe(1)
    })

    test('damping above 1 is clipped to 1, with a warning', () => {
        const { playback } = open()

        playback.damping = 5

        expect(playback.damping).toBe(1)
        expect(clips()).toBe(1)
    })

    test('a negative wind magnitude is clipped to 0, with a warning', () => {
        const { playback } = open()

        playback.windVector = { angle: 0, magnitude: -5 }

        expect(playback.windVector.magnitude).toBe(0)
        expect(clips()).toBe(1)
    })

    test('an emitter rate out of its domain is clipped, with a warning', () => {
        const { playback } = open()

        emitterA(playback).spawnRate = 1e12

        expect(emitterA(playback).spawnRate).toBeLessThan(1e12)
        expect(emitterA(playback).spawnRate).toBeGreaterThan(50)
        expect(clips()).toBe(1)
    })
})

// ── They stay in the overlay ────────────────────────────────────────────────

describe('the shortcuts land in the overlay of the instance', () => {
    test('gravity is the same node as option("externalForces.gravity"): overridden, and reset goes back to the data', () => {
        const { playback } = open()
        const gravity = playback.option('externalForces.gravity')

        playback.gravity = 500

        expect(gravity.get()).toBe(500)
        expect(gravity.overridden).toBe(true)
        expect(playback.overlay).not.toBeNull()
        gravity.reset()
        expect(playback.gravity).toBe(100)
        expect(gravity.overridden).toBe(false)
    })

    test('overlay = null puts gravity, damping and wind back to the data', () => {
        const { playback } = open()
        playback.gravity = 500
        playback.damping = 0.9
        playback.windVector = { angle: 1, magnitude: 40 }
        const wind = playback.option('externalForces.wind')
        expect(wind.overridden).toBe(true)

        playback.overlay = null

        expect(playback.gravity).toBe(100)
        expect(playback.damping).toBe(0.25)
        expect(playback.windVector).toEqual({ angle: 0, magnitude: 7 })
        expect(wind.overridden).toBe(false)
    })

    test('wind = {x, y} is overridden and option reset puts the data back', () => {
        const { playback } = open()
        const before = playback.wind

        playback.wind = { x: 3, y: 4 }

        expect(playback.wind).toEqual({ x: 3, y: 4 })
        expect(playback.option('externalForces.wind').overridden).toBe(true)
        playback.option('externalForces.wind').reset()
        expect(playback.wind).toEqual(before)
    })

    test('the emitter setters are overridden paths, and overlay = null puts the data back', () => {
        const { playback } = open()
        const a = emitterA(playback)
        a.spawnRate = 10
        a.spawnCount = 9
        a.spawnDuration = 8
        a.startDelay = 1
        a.repeatInterval = 3
        a.repeat = 5
        a.simulateTime = 0.7
        a.ensureAliveCount = 4

        const paths = [
            'emission.rate',
            'emission.count',
            'emission.duration',
            'playback.startDelay',
            'playback.interval',
            'playback.repeat',
            'initialState.simulateTime',
            'initialState.ensureAliveCount',
        ] as const
        expect(paths.map((path) => a.option(path).overridden)).toEqual(paths.map(() => true))
        expect(paths.map((path) => a.option(path).get())).toEqual([10, 9, 8, 1, 3, 5, 0.7, 4])

        playback.overlay = null

        expect(paths.map((path) => a.option(path).get())).toEqual([50, 3, 2, 0.5, 0.4, 2, 0.2, 1])
        expect(paths.map((path) => a.option(path).overridden)).toEqual(paths.map(() => false))
    })

    test('option("emission.rate").reset() undoes the setter of the rate', () => {
        const { playback } = open()
        emitterA(playback).spawnRate = 10

        emitterA(playback).option('emission.rate').reset()

        expect(emitterA(playback).spawnRate).toBe(50)
    })

    test('updatePointForce merges the delta with the force and option reset puts the data back', () => {
        const { playback } = open()
        const before = playback.getPointForce('pull') as PointForceConfig

        playback.updatePointForce('pull', { strength: 7 })

        expect(playback.getPointForce('pull')).toEqual({ ...before, strength: 7 })
        expect(playback.option('pointForces.pull.position').get()).toEqual(before.position)
        expect(playback.option('pointForces.pull.strength').overridden).toBe(true)
        playback.option('pointForces.pull').reset()
        expect(playback.getPointForce('pull')).toEqual(before)
    })

    test('two updatePointForce deltas in a row keep both', () => {
        const { playback } = open()

        playback.updatePointForce('pull', { strength: 7 })
        playback.updatePointForce('pull', { radius: 33 })

        expect(playback.getPointForce('pull')).toMatchObject({ strength: 7, radius: 33, mode: 'attract' })
    })

    test('addPointForce registers a force that overlay = null takes away again', () => {
        const { playback } = open()

        playback.addPointForce({ ...PULL, id: 'extra', strength: 55 })

        expect(playback.getPointForce('extra')?.strength).toBe(55)
        expect(playback.getPointForces().map((force) => force.id)).toEqual(['pull', 'extra'])
        playback.overlay = null
        expect(playback.getPointForce('extra')).toBeUndefined()
        expect(playback.getPointForces().map((force) => force.id)).toEqual(['pull'])
    })

    test('addPointForce over a declared id replaces it until the data is put back', () => {
        const { playback } = open()
        const before = playback.getPointForce('pull')

        playback.addPointForce({ ...PULL, strength: 1 })

        expect(playback.getPointForce('pull')?.strength).toBe(1)
        playback.overlay = null
        expect(playback.getPointForce('pull')).toEqual(before)
    })

    test('removePointForce removes the force until overlay = null brings the data back', () => {
        const { playback } = open()
        const before = playback.getPointForce('pull')

        playback.removePointForce('pull')

        expect(playback.getPointForce('pull')).toBeUndefined()
        expect(playback.getPointForces()).toEqual([])
        playback.overlay = null
        expect(playback.getPointForce('pull')).toEqual(before)
    })

    test('addRegion registers a region that overlay = null takes away again', () => {
        const { playback } = open()

        playback.addRegion({ id: 'extra', area: { center: { x: 0, y: 0 }, width: 10, height: 10 } })

        expect(playback.regionIds.has('extra')).toBe(true)
        expect(playback.option('regions.extra.area').get()).toEqual({ center: { x: 0, y: 0 }, width: 10, height: 10 })
        playback.overlay = null
        expect(playback.regionIds.has('extra')).toBe(false)
        expect(playback.regionIds.has('zone')).toBe(true)
    })
})

describe('the wind getter hands out a copy (DX3)', () => {
    test('two reads are two objects, equal while nothing is set', () => {
        const { playback } = open()

        expect(playback.wind).not.toBe(playback.wind)
        expect(playback.wind).toEqual(playback.wind)
    })

    test('writing to what a read returned does not touch the wind of the playback', () => {
        const { playback } = open()
        const before = { ...playback.wind }

        const copy = playback.wind
        copy.x = 99
        copy.y = -99

        expect(playback.wind).toEqual(before)
    })
})

// ── Persistence across a reset and a re-arming ──────────────────────────────

describe('a setter survives a reset and a new session', () => {
    test('gravity set before reset() still pulls after start()', () => {
        const { playback } = open(singleLayer({ lifetime: 100 }))

        playback.gravity = 500
        begin(playback)

        expect(playback.gravity).toBe(500)
    })

    test('a spawnRate set before reset() is the rate of the new session', () => {
        const { playback } = open(singleLayer({ lifetime: 100 }, { emission: { rate: 50 } }))

        playback.emitters[0].spawnRate = 10
        begin(playback)

        expect(playback.emitters[0].spawnRate).toBe(10)
    })
})

// ── Gravity, damping and wind on layers that did not know them ──────────────

/** The positions of the first particle born, frame by frame, after `frames` pumps of 20 ms. */
const pumpTrace = (stage: Stage, frames: number): TraceFrame[] => {
    const trace: TraceFrame[] = [stage.snapshot()]
    for (let i = 0; i < frames; i++) trace.push(stage.pump(20))
    return trace
}

describe('a static layer falls after pb.gravity = 500', () => {
    // The one characterization that is inverted: a layer without factors is no longer moved by
    // the project gravity.
    test('a layer with no kinetics and no factors stays where it is: the project gravity does not reach it', () => {
        const stage = createStage(singleLayer({ lifetime: 100 }))
        const playback = stage.play()
        pumpTrace(stage, 3)
        const before = stage.snapshot().particles[0]
        expect(before.y).toBe(0)

        playback.gravity = 500
        const trace = pumpTrace(stage, 25)

        expect(trace.map((frame) => frame.particles[0].y).every((y) => y === 0)).toBe(true)
        expect(trace[trace.length - 1].particles[0].vy).toBe(0)
    })

    // Conserves the old behaviour, now with the factor declared.
    test('a layer with no kinetics and gravityFactor 1 moves down, its y growing frame after frame', () => {
        const stage = createStage(singleLayer({ lifetime: 100, externalForces: { gravityFactor: 1 } }))
        const playback = stage.play()
        pumpTrace(stage, 3)
        const before = stage.snapshot().particles[0]
        expect(before.y).toBe(0)

        playback.gravity = 500
        const trace = pumpTrace(stage, 25)

        const ys = trace.map((frame) => frame.particles[0].y)
        expect(ys[ys.length - 1]).toBeGreaterThan(1)
        expect(ys.every((y, index) => index === 0 || y > ys[index - 1])).toBe(true)
    })
})

/** A layer whose velocity is Linked to a local; the animation declares `externalForces` as given. */
const linkedVelocity = (speed: number, forces: ParticleAnimationOptions['externalForces']) =>
    singleLayer(
        {
            lifetime: 100,
            kinetics: { velocity: { angle: 0, magnitude: linkTo('speed') } },
            // The layer declares the three factors; without them the uniform forces do not reach it.
            externalForces: { gravityFactor: 1, dampingFactor: 1, windFactor: 1 },
        },
        { emission: { count: 1 } },
        { globalParameters: [source('speed', speed)], ...(forces ? { externalForces: forces } : {}) },
    )

/** A session that begins with `apply` already done on the playback. */
const begun = (config: ParticleAnimationOptions, apply: (playback: PerseonPlayback) => void, frames: number) => {
    const { stage, playback } = open(config)
    apply(playback)
    begin(playback)
    // Frame 0 is right after start(): the first particle is born on the first pump.
    return pumpTrace(stage, frames).slice(1)
}

describe('a force set at runtime equals the declared one: a Linked velocity follows it', () => {
    const FRAMES = 25

    test('a Linked velocity at 0 falls under pb.gravity = 500 set from 0, like a config that declares it', () => {
        const control = begun(linkedVelocity(0, { gravity: 500 }), () => undefined, FRAMES)
        const patched = begun(
            linkedVelocity(0, undefined),
            (playback) => {
                playback.gravity = 500
            },
            FRAMES,
        )

        const last = patched[patched.length - 1].particles[0]
        expect(last.y).toBeGreaterThan(1)
        expect(last.vy).toBeGreaterThan(1)
        expect(patched.map((frame) => frame.particles[0].y)).toEqual(control.map((frame) => frame.particles[0].y))
        expect(patched.map((frame) => frame.particles[0].vy)).toEqual(control.map((frame) => frame.particles[0].vy))
    })

    test('a Linked velocity slows under pb.damping = 0.5 set from 0, like a config that declares it', () => {
        const control = begun(linkedVelocity(50, { damping: 0.5 }), () => undefined, FRAMES)
        const free = begun(linkedVelocity(50, undefined), () => undefined, FRAMES)
        const patched = begun(
            linkedVelocity(50, undefined),
            (playback) => {
                playback.damping = 0.5
            },
            FRAMES,
        )

        const lastX = (frames: TraceFrame[]) => frames[frames.length - 1].particles[0].x
        expect(lastX(patched)).toBeLessThan(lastX(free))
        expect(patched.map((frame) => frame.particles[0].x)).toEqual(control.map((frame) => frame.particles[0].x))
    })

    test('a Linked velocity at 0 drifts under pb.windVector set from 0, like a config that declares it', () => {
        const wind = { angle: 0, magnitude: 400 }
        const control = begun(linkedVelocity(0, { wind }), () => undefined, FRAMES)
        const patched = begun(
            linkedVelocity(0, undefined),
            (playback) => {
                playback.windVector = wind
            },
            FRAMES,
        )

        expect(patched[patched.length - 1].particles[0].x).toBeGreaterThan(1)
        expect(patched.map((frame) => frame.particles[0].x)).toEqual(control.map((frame) => frame.particles[0].x))
    })

    test('going back to 0: a Linked velocity declared under gravity 500 stops falling with pb.gravity = 0', () => {
        const control = begun(linkedVelocity(0, undefined), () => undefined, FRAMES)
        const patched = begun(
            linkedVelocity(0, { gravity: 500 }),
            (playback) => {
                playback.gravity = 0
            },
            FRAMES,
        )

        expect(patched[patched.length - 1].particles[0].y).toBe(0)
        expect(patched.map((frame) => frame.particles[0].y)).toEqual(control.map((frame) => frame.particles[0].y))
        expect(patched.map((frame) => frame.particles[0].vy)).toEqual(control.map((frame) => frame.particles[0].vy))
    })

    test('going back to 0 in the middle of a session: the velocity composes no force any more', () => {
        const stage = createStage(linkedVelocity(0, undefined))
        const playback = stage.play()
        playback.gravity = 500
        pumpTrace(stage, 10)
        const falling = stage.snapshot().particles[0]
        expect(falling.vy).toBeGreaterThan(1)

        playback.gravity = 0
        begin(playback)
        const trace = pumpTrace(stage, 10)

        expect(trace[trace.length - 1].particles[0].y).toBe(0)
    })
})

// ── Rate to 0 in the middle of a cycle does not close it ─────────────────────

describe('rate Fixed 50 -> 0 -> 50 in a cycle with no duration', () => {
    const config = () => singleLayer({ lifetime: 0.1 }, { emission: { rate: 50 } })

    /** Pump 25 frames; before frame 6 the rate goes to 0 and before frame 16 it goes back to 50. */
    const run = (setRate: (playback: PerseonPlayback, value: number) => void) => {
        const stage = createStage(config())
        const playback = stage.play()
        let finished = false
        playback.onFinished(() => {
            finished = true
        })
        const frames: TraceFrame[] = [stage.snapshot()]
        for (let frame = 1; frame <= 25; frame++) {
            if (frame === 6) setRate(playback, 0)
            if (frame === 16) setRate(playback, 50)
            frames.push(stage.pump(20))
        }
        return { frames, playback, finished: () => finished }
    }

    const control = (() => {
        const stage = createStage(config())
        stage.play()
        const frames: TraceFrame[] = [stage.snapshot()]
        for (let frame = 1; frame <= 25; frame++) frames.push(stage.pump(20))
        return frames
    })()

    const checks = (result: ReturnType<typeof run>) => {
        const { frames, playback } = result
        // Nothing is born while the rate is 0 (pumps 6 to 15)...
        expect(birthsIn(frames.slice(0, 16))).toBe(birthsIn(frames.slice(0, 6)))
        // ...and the playback neither ends nor stops running.
        expect(playback.isFinished).toBe(false)
        expect(playback.isRunning).toBe(true)
        expect(result.finished()).toBe(false)
        // Raised again, it emits: births resume and the steady state is the control's.
        expect(birthsIn(frames)).toBeGreaterThan(birthsIn(frames.slice(0, 16)))
        expect(frames[25].particles.length).toBe(control[25].particles.length)
        expect(frames[25].particles.length).toBeGreaterThan(0)
    }

    test('through the spawnRate setter: nothing is born during the 0, the playback does not end, and 50 emits like the control', () => {
        checks(
            run((playback, value) => {
                playback.emitters[0].spawnRate = value
            }),
        )
    })

    test('through option("emission.rate").set: the same', () => {
        checks(
            run((playback, value) => {
                playback.emitters[0].option('emission.rate').set(value)
            }),
        )
    })
})
