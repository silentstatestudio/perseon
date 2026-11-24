import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, WORLD, type Stage } from '../../characterization/harness'
import { animation, emitter, layer, type ParameterSpec } from '../../characterization/fixtures'
import type { ParticleAnimationOptions, PointForceConfig } from '../types'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * `release()` and the return to the pool. What these tests SUPPOSE is the following declaration (D26):
 *
 *  - `release()` hands the instance back to the pool in the act: the handle dies (`alive` false),
 *    the instance's generation goes up, its particles are gone and its root node is unmounted.
 *    The next `play()` recycles the very same instance under a new handle.
 *  - The return to the pool, by natural end or by `release()`, takes away everything the host did
 *    to that generation: the overlay (`overlay = null`: the playback's nodes and the emitter's
 *    fields), the pinned locals (`param().set` and `params`), the listeners of the playback,
 *    `x`/`y`/`visible`, the mount and `spawn` per emitter. The template's defaults are NOT part
 *    of that: `prepare()` copies them again on each play.
 *  - `reset()` / `stop()` take away none of it, and `stop()` does not give the instance back.
 *
 * The same goes for what the instance writes outside the overlay: the placement and draw order
 * of each emitter and the event names a host added or removed (the factory state).
 *
 * The listeners are those of `pb.on`. The transforms (playback, emitter and layer) are
 * part of the factory-state tests below, and so is `timeScale`.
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

const local = (id: string, value: ParameterSpec['value']): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 6 },
    value,
    sampleScope: 'playback',
})

const RANGE_1_3 = { min: 1, max: 3 }

const POINT_FORCE: PointForceConfig = {
    id: 'pull',
    name: 'Pull',
    position: { x: 0, y: 100 },
    mode: 'attract',
    strength: 100,
    radius: 500,
    falloff: 'none',
    enabled: true,
}

/**
 * One particle that lives 0.1 s (the session ends by itself after ~6 frames of 20 ms). `k` is a
 * Range local the layer reads, `d` a Fixed one; `gone` fires when the particle dies.
 */
const oneShot = (): ParticleAnimationOptions =>
    animation({
        externalForces: { gravity: 0 },
        events: ['gone'],
        globalParameters: [local('k', RANGE_1_3), local('d', 1)],
        emitters: [
            emitter({
                id: 'a',
                emission: { count: 1 },
                particles: layer({
                    id: 'main',
                    lifetime: 0.1,
                    rotation: { value: identity('k') },
                    events: { gone: { particleTrigger: 'onDeath' } },
                }),
            }),
        ],
    })

/** The same session, but it does not end by itself. */
const longLived = (): ParticleAnimationOptions =>
    animation({
        externalForces: { gravity: 0 },
        globalParameters: [local('k', RANGE_1_3)],
        emitters: [
            emitter({
                id: 'a',
                emission: { rate: 50 },
                particles: layer({ id: 'main', lifetime: 100, rotation: { value: identity('k') } }),
            }),
        ],
    })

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

type Way = 'natural end' | 'release()'
const WAYS: Way[] = ['natural end', 'release()']

/** Give `playback` back to the pool the way `way` says, and check that it is back. */
const giveBack = (stage: Stage, playback: PerseonPlayback, way: Way) => {
    if (way === 'release()') playback.release()
    else stage.pump(20, 30)
    expect(playback.alive).toBe(false)
}

// ── release() ───────────────────────────────────────────────────────────────

describe('release() gives the instance back to the pool in the act', () => {
    test('the handle dies, the generation goes up and the particles and the mount are gone at once', () => {
        const stage = stageOf(longLived())
        const first = stage.play()
        stage.pump(20, 3)
        expect(stage.snapshot().particles.length).toBeGreaterThan(0)
        const generation = first.instance.generation

        first.release()

        expect(first.alive).toBe(false)
        expect(first.instance.generation).toBe(generation + 1)
        expect(stage.snapshot().particles).toHaveLength(0)
        expect(stage.renderer.nodes[0].parent).toBeUndefined()
        expect(stage.animation.playbacks).toHaveLength(0)
    })

    test('the next play() recycles that instance under a new handle with the new generation', () => {
        const stage = stageOf(longLived())
        const first = stage.play()
        const instance = first.instance
        first.release()

        const second = stage.play()

        expect(second).not.toBe(first)
        expect(second.instance).toBe(instance)
        expect(second.generation).toBe(first.generation + 1)
        expect(second.alive).toBe(true)
        expect(stage.renderer.nodes).toHaveLength(1)
    })

    test('a released instance no longer simulates: the ticker does not give it particles', () => {
        const stage = stageOf(longLived())
        const first = stage.play()
        stage.pump(20, 2)
        first.release()

        stage.pump(20, 10)

        expect(stage.snapshot().particles).toHaveLength(0)
        expect(first.isRunning).toBe(false)
    })

    test('release() from a listener of its own tick waits for the end of the tick and gives the instance back then', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        const errors: unknown[] = []
        const insideAlive: boolean[] = []
        first.on('gone', () => {
            try {
                first.release()
                insideAlive.push(first.alive)
            } catch (error) {
                errors.push(error)
            }
        })

        stage.pump(20, 30)

        expect(errors).toEqual([])
        expect(insideAlive).toEqual([true])
        expect(first.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
        const second = stage.play()
        expect(second.instance).toBe(first.instance)
        stage.pump(20, 30)
        expect(stage.animation.idleCount).toBe(1)
    })

    test('a second release() on the dead handle is a no-op with a warning and spares the next owner', () => {
        const stage = stageOf(longLived())
        const stale = stage.play()
        stale.release()
        const owner = stage.play()
        stage.pump(20, 2)
        warn.mockClear()

        stale.release()

        expect(warn).toHaveBeenCalledTimes(1)
        expect(owner.alive).toBe(true)
        expect(owner.isRunning).toBe(true)
        expect(stage.snapshot().particles.length).toBeGreaterThan(0)
    })

    test('release() with a pause in force still gives it back, and the next owner is not paused', () => {
        const stage = stageOf(longLived())
        const first = stage.play()
        first.pause()
        first.release()

        const second = stage.play()

        expect(second.isPaused).toBe(false)
        expect(second.isRunning).toBe(true)
    })
})

// ── What the return discards ─────────────────

describe.each(WAYS)('the return to the pool by %s discards what the host did', (way) => {
    test('gravity 500 fixed through the option does not reach the instance that recycles it', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        first.option('externalForces.gravity').set(500)
        expect(first.gravity).toBe(500)
        giveBack(stage, first, way)

        const second = stage.play()

        expect(second.instance).toBe(first.instance)
        expect(second.gravity).toBe(0)
        expect(second.option('externalForces.gravity').overridden).toBe(false)
    })

    test('a point force added to the playback does not reach the next one', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        first.addPointForce(POINT_FORCE)
        expect(first.getPointForces()).toHaveLength(1)
        giveBack(stage, first, way)

        const second = stage.play()

        expect(second.getPointForces()).toHaveLength(0)
    })

    test('a field of an emitter set at runtime goes back to the data', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        const before = first.emitters[0].spawnCount
        first.emitters[0].spawnCount = before + 4
        expect(first.emitters[0].spawnCount).toBe(before + 4)
        giveBack(stage, first, way)

        const second = stage.play()

        expect(second.emitters[0].spawnCount).toBe(before)
    })

    test("param('k').set(5) on a local Range: the recycler draws k again and it is not pinned", () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        first.param('k').set(5)
        expect(first.param('k').pinned).toBe(true)
        giveBack(stage, first, way)

        const second = stage.animation.prepare({ parent: WORLD })
        expect(second.param('k').pinned).toBe(false)
        second.start(true)

        expect(second.param('k').pinned).toBe(false)
        const drawn = second.param('k').current as number
        expect(drawn).toBeGreaterThanOrEqual(1)
        expect(drawn).toBeLessThanOrEqual(3)
    })

    test('play({ params: { k: 5 } }) on a Range local without a default: the next play() without params draws again', () => {
        const stage = stageOf(oneShot())
        const first = stage.animation.play({ parent: WORLD, params: { k: 5 } })
        expect(first.param('k').pinned).toBe(true)
        giveBack(stage, first, way)

        const second = stage.play()

        expect(second.param('k').pinned).toBe(false)
        const drawn = second.param('k').current as number
        expect(drawn).toBeGreaterThanOrEqual(1)
        expect(drawn).toBeLessThanOrEqual(3)
    })

    test('prepare({ params }) leaks no more than play({ params }) does', () => {
        const stage = stageOf(oneShot())
        // prepare() keeps it at its end unless autoRelease says otherwise.
        const first = stage.animation.prepare({ parent: WORLD, params: { k: 5 }, autoRelease: true })
        first.start(true)
        giveBack(stage, first, way)

        const second = stage.animation.prepare({ parent: WORLD })

        expect(second.param('k').pinned).toBe(false)
    })

    test("a template default is copied again by the next play: it is not the host's to lose", () => {
        const stage = stageOf(oneShot())
        stage.animation.param('d').set(4)
        const first = stage.play()
        first.param('d').set(2)
        giveBack(stage, first, way)

        const second = stage.play()

        expect(second.param('d').pinned).toBe(true)
        expect(second.param('d').current).toBe(4)
    })

    test('a listener of the playback does not fire in the next session; the next owner own listener does', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        const inherited: number[] = []
        first.on('gone', () => inherited.push(1))
        giveBack(stage, first, way)
        const seen = inherited.length

        const second = stage.play()
        const own: number[] = []
        second.on('gone', () => own.push(1))
        stage.pump(20, 30)

        expect(inherited).toHaveLength(seen)
        expect(own).toHaveLength(1)
        // The names the data declares are not listeners: they stay.
        expect(second.hasEvent('gone')).toBe(true)
    })

    test('an onFinished listener of the old generation does not hear the end of the next one', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        const heard: string[] = []
        first.onFinished((result) => heard.push(result.reason))
        giveBack(stage, first, way)
        const seen = heard.length

        stage.play()
        stage.pump(20, 30)

        expect(heard).toHaveLength(seen)
    })

    test('the root node goes back to the factory: unmounted, at 0,0 and visible', () => {
        const stage = stageOf(oneShot())
        const first = stage.play({ x: 30, y: 40 })
        first.visible = false
        expect(stage.renderer.nodes[0].parent).toBe(WORLD)
        giveBack(stage, first, way)

        const node = stage.renderer.nodes[0]

        expect(node.parent).toBeUndefined()
        expect(node.x).toBe(0)
        expect(node.y).toBe(0)
        expect(node.visible).toBe(true)
    })
})

/** `oneShot`, with two layers in its emitter: the draw order has something to move. */
const twoLayers = (): ParticleAnimationOptions =>
    animation({
        events: ['gone'],
        emitters: [
            emitter({
                id: 'a',
                emission: { count: 1 },
                particles: {
                    selectionMode: 'ordered',
                    values: [
                        { value: layer({ id: 'back', lifetime: 0.1 }) },
                        { value: layer({ id: 'front', lifetime: 0.1 }) },
                    ],
                },
            }),
        ],
    })

describe.each(WAYS)('the return to the pool by %s also discards what is written outside the overlay', (way) => {
    test('maxUpdateRate and warmUpMaxTicks of the playback are shortcuts of set, and go back to the data', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        const rate = first.maxUpdateRate
        const ticks = first.warmUpMaxTicks
        first.maxUpdateRate = 30
        first.warmUpMaxTicks = 7
        expect(first.option('performance.maxUpdateRate').overridden).toBe(true)
        expect(first.option('performance.warmUpMaxTicks').overridden).toBe(true)
        first.option('performance.maxUpdateRate').reset()
        expect(first.maxUpdateRate).toBe(rate)
        first.maxUpdateRate = 30
        giveBack(stage, first, way)

        const second = stage.play()

        expect(second.maxUpdateRate).toBe(rate)
        expect(second.warmUpMaxTicks).toBe(ticks)
        expect(second.option('performance.maxUpdateRate').overridden).toBe(false)
        expect(second.option('performance.warmUpMaxTicks').overridden).toBe(false)
    })

    test('maxUpdateRate and warmUpMaxTicks of an emitter go back to inheriting', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        const rate = first.emitters[0].maxUpdateRate
        const ticks = first.emitters[0].warmUpMaxTicks
        first.emitters[0].maxUpdateRate = 20
        first.emitters[0].warmUpMaxTicks = 3
        expect(first.emitters[0].maxUpdateRate).toBe(20)
        giveBack(stage, first, way)

        const second = stage.play()

        expect(second.emitters[0].maxUpdateRate).toBe(rate)
        expect(second.emitters[0].warmUpMaxTicks).toBe(ticks)
    })

    test("an emitter's node goes back to the factory: at 0,0 and visible", () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        first.emitters[0].visible = false
        giveBack(stage, first, way)

        const node = stage.renderer.nodes[0].children[0]

        expect(node.x).toBe(0)
        expect(node.y).toBe(0)
        expect(node.visible).toBe(true)
        expect(stage.play().emitters[0].visible).toBe(true)
    })

    test('the transforms of the playback, the emitter and the layer go back to {0, 0}', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        first.transform.x = 11
        first.transform.y = 12
        first.emitters[0].transform.x = 21
        first.emitters[0].transform.y = 22
        first.emitters[0].layers[0].transform.x = 31
        first.emitters[0].layers[0].transform.y = 32
        giveBack(stage, first, way)

        const second = stage.play()

        expect(second.instance).toBe(first.instance)
        expect(second.transform).toMatchObject({ x: 0, y: 0 })
        expect(second.emitters[0].transform).toMatchObject({ x: 0, y: 0 })
        expect(second.emitters[0].layers[0].transform).toMatchObject({ x: 0, y: 0 })
        const born = stage.pump(20, 1).particles
        expect(born.map((particle) => [particle.x, particle.y])).toEqual([[0, 0]])
    })

    test('the layers are drawn in declaration order again', () => {
        const stage = stageOf(twoLayers())
        const first = stage.play()
        const groups = stage.renderer.nodes[0].children[0].groups
        const factory = groups.slice()
        first.emitters[0].setLayerOrder([1, 0])
        expect(groups).not.toEqual(factory)
        giveBack(stage, first, way)

        const second = stage.play()

        expect(stage.renderer.nodes[0].children[0].groups).toEqual(factory)
        expect(second.emitters[0].layers.map((layer) => layer.zIndex)).toEqual([0, 1])
    })

    test('timeScale goes back to 1', () => {
        const stage = stageOf(oneShot())
        const first = stage.animation.play({ parent: WORLD, timeScale: 0.2 })
        first.timeScale = 0.3
        expect(first.timeScale).toBe(0.3)
        giveBack(stage, first, way)

        const second = stage.play()

        expect(second.instance).toBe(first.instance)
        expect(second.timeScale).toBe(1)
    })

    test('an event name the host only added does not reach the next owner', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        first.addEventName('extra')
        giveBack(stage, first, way)

        const second = stage.play()

        expect(second.hasEvent('extra')).toBe(false)
        expect(second.getEventNames()).toEqual(['gone'])
    })

    test('an event name the data declares and the host only removed is back for the next owner', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        first.removeEventName('gone')
        giveBack(stage, first, way)

        const second = stage.play()

        expect(second.hasEvent('gone')).toBe(true)
        expect(second.getEventNames()).toEqual(['gone'])
    })

    test('the event names go back to the ones the data declares', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        first.removeEventName('gone')
        first.addEventName('extra')
        giveBack(stage, first, way)

        const second = stage.play()
        const own: number[] = []
        second.on('gone', () => own.push(1))
        stage.pump(20, 30)

        expect(second.hasEvent('gone')).toBe(true)
        expect(second.hasEvent('extra')).toBe(false)
        expect(own).toHaveLength(1)
    })
})

// ── maxUpdateRate and warmUpMaxTicks: what they take and what they tell ──────────
// Before: a 0 or a negative did nothing in the playback and was silently inherited in the emitter,
// and the emitter's getter returned the effective value.

describe('the performance shortcuts tell what they do not take', () => {
    /** The animation at 60 Hz and 100 ticks, its emitter declaring 30 Hz and 5 ticks of its own. */
    const declared = (): ParticleAnimationOptions =>
        animation({
            performance: { maxUpdateRate: 60, warmUpMaxTicks: 100 },
            emitters: [
                emitter({
                    id: 'a',
                    performance: { maxUpdateRate: 30, warmUpMaxTicks: 5 },
                    emission: { count: 1 },
                    particles: layer({ lifetime: 0.1 }),
                }),
            ],
        })

    test.each([0, -5])('on the playback, %s warns and keeps the previous value', (value) => {
        const stage = stageOf(declared())
        const pb = stage.play()

        pb.maxUpdateRate = value
        expect(warn).toHaveBeenCalledTimes(1)
        expect(warn.mock.calls[0][0]).toMatch(/maxUpdateRate/)
        pb.warmUpMaxTicks = value
        expect(warn).toHaveBeenCalledTimes(2)
        expect(warn.mock.calls[1][0]).toMatch(/warmUpMaxTicks/)

        expect(pb.maxUpdateRate).toBe(60)
        expect(pb.warmUpMaxTicks).toBe(100)
        pb.maxUpdateRate = 20
        pb.maxUpdateRate = value
        expect(pb.maxUpdateRate).toBe(20)
    })

    test.each([0, -3])('on an emitter, %s warns, does not inherit and keeps the previous value', (value) => {
        const stage = stageOf(declared())
        const view = stage.play().emitters[0]

        view.maxUpdateRate = value
        view.warmUpMaxTicks = value

        expect(warn).toHaveBeenCalledTimes(2)
        expect(view.maxUpdateRate).toBe(30)
        expect(view.warmUpMaxTicks).toBe(5)
        expect(view.effectiveMaxUpdateRate).toBe(30)
        expect(view.effectiveWarmUpMaxTicks).toBe(5)
        view.maxUpdateRate = 20
        view.maxUpdateRate = value
        expect(view.maxUpdateRate).toBe(20)
    })

    test('on an emitter, only undefined inherits; the getter says what was assigned', () => {
        const stage = stageOf(declared())
        const view = stage.play().emitters[0]

        view.maxUpdateRate = undefined
        view.warmUpMaxTicks = undefined

        expect(warn).not.toHaveBeenCalled()
        expect(view.maxUpdateRate).toBeUndefined()
        expect(view.warmUpMaxTicks).toBeUndefined()
        expect(view.effectiveMaxUpdateRate).toBe(60)
        expect(view.effectiveWarmUpMaxTicks).toBe(100)
        view.maxUpdateRate = 20
        expect(view.maxUpdateRate).toBe(20)
        expect(view.effectiveMaxUpdateRate).toBe(20)
    })

    test("option(...).reset() goes back to the template's value, which inherits when the template declares none", () => {
        const stage = stageOf(declared())
        const view = stage.play().emitters[0]

        view.option('performance.maxUpdateRate').reset()
        expect(view.maxUpdateRate).toBe(30)
        view.maxUpdateRate = 10
        view.option('performance.maxUpdateRate').reset()
        expect(view.maxUpdateRate).toBe(30)

        // A template with no rate of its own: the reset leaves it inheriting the animation's.
        const plain = stageOf(
            animation({
                performance: { maxUpdateRate: 60 },
                emitters: [emitter({ id: 'a', emission: { count: 1 }, particles: layer({ lifetime: 0.1 }) })],
            }),
        )
        const inheriting = plain.play().emitters[0]
        inheriting.maxUpdateRate = 10
        expect(inheriting.effectiveMaxUpdateRate).toBe(10)
        inheriting.option('performance.maxUpdateRate').reset()
        expect(inheriting.maxUpdateRate).toBeUndefined()
        expect(inheriting.effectiveMaxUpdateRate).toBe(60)
    })

    test.each([0, -4])('set(%s) on option(performance.*) warns and is not applied, like the shortcut', (value) => {
        const stage = stageOf(declared())
        const pb = stage.play()
        const view = pb.emitters[0]

        pb.option('performance.maxUpdateRate').set(value)
        view.option('performance.warmUpMaxTicks').set(value)

        expect(warn).toHaveBeenCalledTimes(2)
        expect(pb.maxUpdateRate).toBe(60)
        expect(view.warmUpMaxTicks).toBe(5)
        expect(pb.option('performance.maxUpdateRate').overridden).toBe(false)
    })

    test('option(performance.*).current reads the effective value, not the assigned one', () => {
        const stage = stageOf(declared())
        const view = stage.play().emitters[0]

        view.maxUpdateRate = 240
        view.warmUpMaxTicks = undefined

        expect(view.option('performance.maxUpdateRate').current).toBe(60)
        expect(view.option('performance.warmUpMaxTicks').current).toBe(100)
    })

    test("the effective value is the lower of the emitter's and the animation's", () => {
        const stage = stageOf(declared())
        const pb = stage.play()
        const view = pb.emitters[0]

        view.maxUpdateRate = 240
        view.warmUpMaxTicks = 1000

        expect(view.maxUpdateRate).toBe(240)
        expect(view.effectiveMaxUpdateRate).toBe(60)
        expect(view.effectiveWarmUpMaxTicks).toBe(100)
        pb.maxUpdateRate = 12
        expect(view.maxUpdateRate).toBe(240)
        expect(view.effectiveMaxUpdateRate).toBe(12)
    })

    test('Infinity means no limit, with no warning', () => {
        const stage = stageOf(declared())
        const pb = stage.play()
        const view = pb.emitters[0]

        pb.maxUpdateRate = Infinity
        pb.warmUpMaxTicks = Infinity
        view.maxUpdateRate = Infinity
        view.warmUpMaxTicks = Infinity

        expect(warn).not.toHaveBeenCalled()
        expect(pb.maxUpdateRate).toBeGreaterThan(60)
        expect(pb.warmUpMaxTicks).toBeGreaterThan(100)
        expect(view.effectiveMaxUpdateRate).toBe(pb.maxUpdateRate)
        expect(view.effectiveWarmUpMaxTicks).toBe(pb.warmUpMaxTicks)
    })

    test.each(WAYS)("an emitter that inherits goes back to its data's value by %s", (way) => {
        const stage = stageOf(declared())
        const first = stage.play()
        first.emitters[0].maxUpdateRate = undefined
        first.emitters[0].warmUpMaxTicks = undefined
        giveBack(stage, first, way)

        const second = stage.play()

        expect(second.emitters[0].maxUpdateRate).toBe(30)
        expect(second.emitters[0].warmUpMaxTicks).toBe(5)
        expect(second.emitters[0].effectiveMaxUpdateRate).toBe(30)
    })

    test.each(WAYS)('an assigned emitter value and the playback ones go back to the data by %s', (way) => {
        const stage = stageOf(declared())
        const first = stage.play()
        first.maxUpdateRate = Infinity
        first.emitters[0].maxUpdateRate = 10
        first.emitters[0].warmUpMaxTicks = 2
        giveBack(stage, first, way)

        const second = stage.play()

        expect(second.maxUpdateRate).toBe(60)
        expect(second.emitters[0].maxUpdateRate).toBe(30)
        expect(second.emitters[0].warmUpMaxTicks).toBe(5)
    })
})

describe('the return by release() also discards what a natural end could not hold', () => {
    test('spawn = false on an emitter does not reach the next owner', () => {
        const stage = stageOf(longLived())
        const probe = stage.animation.prepare({ parent: WORLD })
        const factory = probe.emitters[0].spawn
        probe.release()
        const first = stage.play()
        first.emitters[0].spawn = false
        first.release()

        const second = stage.animation.prepare({ parent: WORLD })

        expect(second.emitters[0].spawn).toBe(factory)
    })

    test('a playback released before start() leaves nothing drawn and the next one starts clean', () => {
        const stage = stageOf(longLived())
        const prepared = stage.animation.prepare({ parent: WORLD, x: 5, params: { k: 5 } })
        prepared.release()

        const next = stage.play()
        stage.pump(20, 2)

        expect(next.instance).toBe(prepared.instance)
        expect(next.param('k').pinned).toBe(false)
        expect(stage.renderer.nodes[0].x).toBe(0)
    })
})

// ── Table: one test per column ──────────────────────────────────────────────

describe('what survives what', () => {
    test.each(['reset', 'stop'] as const)(
        'column reset() / stop(), with %s(): the session is redone and the fixings, listeners, forces, placement and spawn survive',
        (cut) => {
            const stage = stageOf(oneShot())
            const pb = stage.play({ x: 30, y: 40 })
            pb.gravity = 500
            pb.param('k').set(5)
            pb.visible = false
            pb.emitters[0].spawn = false
            const heard: number[] = []
            pb.on('gone', () => heard.push(1))
            stage.pump(20, 2)

            // reset() begins the session again and keeps running, with each emitter's `spawn` as it was;
            // stop() leaves it stopped.
            pb[cut]()

            // The session is redone: no particles, the clock at zero.
            expect(stage.snapshot().particles).toHaveLength(0)
            expect(pb.elapsedTotal).toBe(0)
            expect(pb.isRunning).toBe(cut === 'reset')
            // What the host set survives.
            expect(pb.alive).toBe(true)
            expect(pb.gravity).toBe(500)
            expect(pb.param('k').pinned).toBe(true)
            expect(pb.param('k').current).toBe(5)
            expect(pb.visible).toBe(false)
            expect(pb.x).toBe(30)
            expect(pb.y).toBe(40)
            expect(pb.emitters[0].spawn).toBe(false)
            expect(stage.renderer.nodes[0].parent).toBe(WORLD)
            // And the listener still hears the next session.
            pb.emitters[0].spawn = true
            if (cut === 'stop') pb.start(true)
            stage.pump(20, 30)
            expect(heard).toHaveLength(1)
        },
    )

    test('column natural end / release(): all of the above is discarded in one go', () => {
        const stage = stageOf(oneShot())
        const first = stage.play({ x: 30, y: 40 })
        first.gravity = 500
        first.param('k').set(5)
        first.visible = false
        const heard: number[] = []
        first.on('gone', () => heard.push(1))
        first.release()

        const second = stage.play()
        stage.pump(20, 30)

        expect(second.instance).toBe(first.instance)
        expect(second.gravity).toBe(0)
        expect(second.param('k').pinned).toBe(false)
        expect(second.visible).toBe(true)
        expect(second.x).toBe(0)
        expect(second.y).toBe(0)
        expect(heard).toHaveLength(0)
    })

    test('column localDefaults: only the instances prepared after the default copy it, whichever way the others end', () => {
        const stage = stageOf(longLived())
        const before = stage.animation.prepare({ parent: WORLD })

        stage.animation.param('k').set(2)
        const after = stage.animation.prepare({ parent: WORLD })

        expect(before.param('k').pinned).toBe(false)
        expect(after.param('k').pinned).toBe(true)
        expect(after.param('k').current).toBe(2)

        // The session is not touched by it, and the default survives the return of the one that copied it.
        after.release()
        const recycled = stage.animation.prepare({ parent: WORLD })
        expect(recycled.instance).toBe(after.instance)
        expect(recycled.param('k').current).toBe(2)
        stage.animation.param('k').reset()
        before.release()
        expect(stage.animation.prepare({ parent: WORLD }).param('k').pinned).toBe(false)
    })
})

// ── stop() leaves the instance in the host's hands ──────────────────────────

describe('stop() does not give the instance back', () => {
    test('after stop() the handle is alive, the animation still lists it and the next play() takes another instance', () => {
        const stage = stageOf(longLived())
        const first = stage.play()
        first.gravity = 500
        first.param('k').set(5)
        stage.pump(20, 2)

        first.stop()
        const second = stage.play()

        expect(first.alive).toBe(true)
        expect(first.isRunning).toBe(false)
        expect(stage.animation.playbacks).toContain(first)
        expect(second.instance).not.toBe(first.instance)
        expect(first.gravity).toBe(500)
        expect(first.param('k').pinned).toBe(true)
        expect(stage.renderer.nodes).toHaveLength(2)
    })

    test('the host can release() a stopped playback and then the pool does recycle it', () => {
        const stage = stageOf(longLived())
        const first = stage.play()
        first.stop()

        first.release()
        const second = stage.play()

        expect(first.alive).toBe(false)
        expect(second.instance).toBe(first.instance)
    })
})
