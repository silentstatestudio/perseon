import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage } from '../../characterization/harness'
import { describeAllocation, rounds, settledGrowth } from '../../testSupport/allocation'
import { animation, emitter, layer, singleLayer } from '../../characterization/fixtures'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { Emitter } from './Emitter'
import type { PerseonPlayback } from './PerseonPlayback'
import type { ParticleAnimationOptions, PointForceConfig } from '../types'

/**
 * A shortcut with no change of shape rebuilds nothing, its getter reads what is in force in the
 * overlay, and a factor toward a point force the instance added is accepted
 * (`addedPointForceFactors.test.ts`).
 */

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

/** One emitter `a` that declares every value of its shortcuts Fixed, and forces that are not 0. */
const config = (): ParticleAnimationOptions =>
    animation({
        externalForces: { gravity: 100, damping: 0.25, wind: { angle: 0, magnitude: 7 } },
        pointForces: [PULL],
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

const open = (): PerseonPlayback => createStage(config()).play({ emit: false })

/** A burst of `count` (3 in the data) on its first frame, which lives long enough to be counted. */
const burst = () => {
    const stage = createStage(singleLayer({ lifetime: 10 }, { emission: { count: 3 } }))
    const playback = stage.play({ emit: false })
    /** Start a session and count what its first frame lets out. */
    const born = () => {
        // Before, `reset()` went here and left it stopped; now it would begin the session again with `emit: false`.
        playback.stop()
        playback.start(true)
        stage.pump(20)
        return playback.numberOfParticles
    }
    return { playback, emitter: playback.emitters[0], born }
}
const emitterA = (playback: PerseonPlayback) => playback.instance.getEmitter('a') as Emitter
const parametersOf = (playback: PerseonPlayback) => playback.programOf({ emitter: 0, unit: 'parameters' })
const motionOf = (playback: PerseonPlayback) => playback.programOf({ emitter: 0, layer: 0, unit: 'motion' })

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

describe('a getter of a shortcut reads what is in force in the overlay, before its stage reads it', () => {
    const cases = [
        ['spawnRate', 'emission.rate', 10, 50],
        ['spawnCount', 'emission.count', 9, 3],
        ['spawnDuration', 'emission.duration', 8, 2],
        ['startDelay', 'playback.startDelay', 1, 0.5],
        ['repeatInterval', 'playback.interval', 3, 0.4],
        ['repeat', 'playback.repeat', 5, 2],
        ['simulateTime', 'initialState.simulateTime', 0.7, 0.2],
        ['ensureAliveCount', 'initialState.ensureAliveCount', 4, 1],
    ] as const

    test.each(cases)('%s: what was just set, and the data once overlay = null', (field, path, value, data) => {
        const playback = open()
        const a = emitterA(playback)

        a[field] = value

        expect(a[field]).toBe(value)
        expect(a[field]).toBe(a.option(path).get())
        playback.overlay = null
        expect(a[field]).toBe(data)
    })
})

describe('a shortcut with no change of shape rebuilds nothing', () => {
    test('gravity and damping that stay not 0 keep every program', () => {
        const playback = open()
        const motion = motionOf(playback)

        playback.gravity = 300
        playback.damping = 0.5
        playback.windVector = { angle: 1, magnitude: 20 }

        expect(motionOf(playback)).toBe(motion)
        expect([playback.gravity, playback.damping]).toEqual([300, 0.5])
        expect(playback.option('externalForces.gravity').overridden).toBe(true)
    })

    test('a Fixed rate set to another Fixed one keeps the program, and the next cycle armed takes it', () => {
        const playback = open()
        const parameters = parametersOf(playback)

        emitterA(playback).spawnRate = 10
        emitterA(playback).spawnCount = 7

        expect(parametersOf(playback)).toBe(parameters)
        playback.stop()
        playback.start(true)
        expect(emitterA(playback).spawnRate).toBe(10)
        expect(emitterA(playback).spawnCount).toBe(7)
    })

    test('a set that does rebuild compiles what the plain sets put in place, and they go on after it', () => {
        const playback = open()
        const a = emitterA(playback)
        a.spawnCount = 7
        // A Range rebuilds the emitter's parameters with every holder.
        a.option('emission.duration').set({ min: 1, max: 1 })
        expect(parametersOf(playback)).not.toBe(playback.data.emitters[0].parameters)
        a.spawnCount = 6

        playback.stop()
        playback.start(true)

        expect(a.spawnCount).toBe(6)
        expect(a.option('emission.count').get()).toBe(6)
        a.option('emission.count').reset()
        playback.stop()
        playback.start(true)
        expect(a.spawnCount).toBe(3)
    })

    test('a plain set after a rebuild that compiled the holder does not write into it: the next rebuild sees it', () => {
        const { emitter: a, born } = burst()
        a.spawnCount = 7
        a.option('emission.duration').set({ min: 1, max: 1 })
        a.spawnCount = 6
        // Rebuilds a unit of the layer only: the emitter keeps its program if its holders look the same.
        a.layers[0].option('lifetime').set({ min: 10, max: 10 })

        expect(born()).toBe(6)
    })

    test('a value a plain set put in place does not outlive a rebuild that compiles another strategy', () => {
        const { emitter: a, born } = burst()
        a.spawnCount = 7
        expect(born()).toBe(7)
        a.option('emission.count').set({ min: 2, max: 2 })
        a.option('emission.count').set(4)

        expect(born()).toBe(4)
    })

    test('a NaN still throws and leaves the value as it was', () => {
        const playback = open()
        emitterA(playback).spawnRate = 10

        expect(() => (emitterA(playback).spawnRate = NaN)).toThrow(PerseonConfigError)
        expect(() => (playback.gravity = NaN)).toThrow(PerseonConfigError)
        expect(emitterA(playback).spawnRate).toBe(10)
        expect(playback.gravity).toBe(100)
    })
})

describe('a factor toward a point force the instance added', () => {
    // Before: it was rejected with `PerseonConfigError` ("not supported"), because the layers did not index it.
    test('is accepted, as one toward a force of the data', () => {
        const playback = open()
        playback.addPointForce({ ...PULL, id: 'added' })
        const main = emitterA(playback).layers[0]

        expect(main.option('externalForces.pointForceFactors.added').set(1)).toBeUndefined()
        expect(main.option('externalForces.pointForceFactors.added').get()).toBe(1)
        expect(main.option('externalForces.pointForceFactors.pull').set(1)).toBeUndefined()
    })
})

describeAllocation('a plain shortcut allocates nothing', () => {
    const CALLS = 10_000
    /** What a plain shortcut may allocate in a round of `CALLS` writes of whole numbers. */
    const BOUND = 50_000

    const cases: [string, (playback: PerseonPlayback, i: number) => void][] = [
        ['gravity', (playback, i) => (playback.gravity = 100 + (i % 60))],
        ['spawnRate', (playback, i) => (emitterA(playback).spawnRate = 40 + (i % 60))],
        ['spawnCount', (playback, i) => (emitterA(playback).spawnCount = 1 + (i % 6))],
        ['maxPoolSize', (playback, i) => (emitterA(playback).maxPoolSize = 100 + (i % 60))],
    ]

    test.each(cases)(`${CALLS} writes of %s grow the heap by less than a small allocation each`, (_, set) => {
        const playback = open()
        // Small integers, so that the value itself is not boxed.
        const write = () => {
            for (let i = 0; i < CALLS; i++) set(playback, i)
        }
        // The control: the same loop allocating one small object per call. It is what makes the number below mean something.
        const sink: object[] = []
        const allocate = () => {
            sink.length = 0
            for (let i = 0; i < CALLS; i++) sink.push({ a: i, b: i, c: i })
        }

        const growth = settledGrowth(write, BOUND)
        const control = Math.max(...rounds(allocate))

        expect(control).toBeGreaterThan(200_000)
        expect(growth).toBeLessThan(BOUND)
    })

    /**
     * A game writes fractions. A double that crosses a call is boxed (a 16 B
     * number), and the wind turns its two numbers into a point and back, a
     * few boxes more: that is the floor, as it always was. What must not
     * be there is an object per call (a holder, a handle, a view, a string):
     * a holder alone is several times the bound of each case.
     */
    const WIND_VECTORS = Array.from({ length: 60 }, (_, i) => ({ angle: 0.1 + i * 0.05, magnitude: 5.5 + i * 0.37 }))
    const fractions: [string, (playback: PerseonPlayback, i: number) => void, number][] = [
        ['gravity', (playback, i) => (playback.gravity = 100.5 + (i % 60) * 0.37), 32],
        ['spawnRate', (playback, i) => (emitterA(playback).spawnRate = 40.5 + (i % 60) * 0.37), 32],
        ['windVector', (playback, i) => (playback.windVector = WIND_VECTORS[i % WIND_VECTORS.length]), 240],
    ]

    test.each(fractions)(`${CALLS} writes of %s with fractions box their numbers and nothing more`, (_, set, bound) => {
        const playback = open()
        const write = () => {
            for (let i = 0; i < CALLS; i++) set(playback, i)
        }

        expect(settledGrowth(write, bound * CALLS) / CALLS).toBeLessThan(bound)
    })
})
