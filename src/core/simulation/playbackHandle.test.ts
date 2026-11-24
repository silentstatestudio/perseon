import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { WORLD } from '../../characterization/harness'
import { animation, emitter, layer, type ParameterSpec } from '../../characterization/fixtures'
import { FakeRenderer, FakeTicker } from '../testing'
import type { DiagnosticsPolicy } from '../utils/diagnostics'
import type { ParticleAnimationOptions, PerseonEvent, PointForceConfig } from '../types'
import { PerseonIntegration } from './PerseonIntegration'
import { PerseonPlayback } from './PerseonPlayback'

/**
 * The handle with a generation. What these tests SUPPOSE is the following declaration:
 *
 *  - Every `play()` returns a NEW `PerseonPlayback` object, `{ instance, generation }`. When the
 *    instance goes back to the pool (here, a natural end) the generation goes
 *    up and the old handle has `alive === false`.
 *  - Whatever is asked of a dead handle is a no-op with a diagnostic: a `console.warn` under
 *    `'warn'`, an `Error` under `'throw'`, nothing under `'silent'` (`PerseonOptions.diagnostics`).
 *  - What the handle hands out (`param`, `option`, the `Emitter` / `ParticleLayer` views, the
 *    `Unsubscribe` of `onFinished`) is born with the generation of the handle and behaves as the
 *    dead handle once it is over, even if the instance has a new owner by then.
 *  - `finished` of a generation stays resolved. `animation.playbacks` lists the current handles only.
 *  - `new PerseonPlayback(options, renderer, ticker?, host?)` is an instance with no pool: a fixed
 *    generation, `alive` until `destroy()`; the natural end, `reset()` and `stop()` do not retire it
 *    and its `option().set` survive them.
 *
 * Not covered here, because they have their own tests: `release()` on a handle and on an instance
 * with no pool, the `transform` facades and the `host` argument
 * `{ globals }`. The `Unsubscribe` is the one of `onFinished`.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

const K: ParameterSpec = {
    id: 'k',
    type: 'continuous',
    label: 'k',
    domain: { min: 0, max: 500 },
    value: 3,
    sampleScope: 'playback',
}

/** One particle that lives 0.1 s: it ends by itself after ~6 frames of 20 ms. */
const oneShot = (): ParticleAnimationOptions =>
    animation({
        externalForces: { gravity: 0 },
        globalParameters: [K],
        emitters: [emitter({ id: 'a', emission: { count: 1 }, particles: layer({ id: 'main', lifetime: 0.1 }) })],
    })

interface Rig {
    readonly ticker: FakeTicker
    readonly animation: ReturnType<PerseonIntegration['createAnimation']>
    play(): PerseonPlayback
    /** Pump enough frames for a one-shot to end by itself. */
    finish(): void
    pump(times: number): void
}

const rigOf = (policy: DiagnosticsPolicy): Rig => {
    const ticker = new FakeTicker()
    const perseon = new PerseonIntegration(new FakeRenderer(), ticker, policy)
    const created = perseon.createAnimation(oneShot())
    const pump = (times: number) => {
        for (let i = 0; i < times; i++) ticker.pump(20)
    }
    return {
        ticker,
        animation: created,
        play: () => created.play({ parent: WORLD }),
        finish: () => pump(20),
        pump,
    }
}

const catchError = (run: () => void): unknown => {
    try {
        run()
    } catch (error) {
        return error
    }
    return undefined
}

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

// ── DX1: a handle per play() ────────────────────────────────────────────────

describe('each play() returns a new handle and the old one is dead', () => {
    test('play() after a natural end returns another object', () => {
        const rig = rigOf('silent')
        const first = rig.play()
        rig.finish()

        const second = rig.play()

        expect(second).not.toBe(first)
        expect(second.isRunning).toBe(true)
    })

    test('the handle is dead from the natural end, before anybody plays again', () => {
        const rig = rigOf('silent')
        const first = rig.play()
        expect(first.alive).toBe(true)

        rig.finish()

        expect(first.isRunning).toBe(false)
        expect(first.alive).toBe(false)
    })

    test('a recycled instance gives a live handle and keeps the old one dead', () => {
        const rig = rigOf('silent')
        const first = rig.play()
        rig.finish()

        const second = rig.play()

        expect(second.alive).toBe(true)
        expect(first.alive).toBe(false)
    })
})

describe('what a dead handle is asked: a no-op with the diagnostics policy', () => {
    test("under 'warn', a late stop() warns once and leaves the new owner running", () => {
        const rig = rigOf('warn')
        const stale = rig.play()
        rig.finish()
        const owner = rig.play()
        rig.pump(2)
        expect(owner.isRunning).toBe(true)

        stale.stop()

        expect(owner.isRunning).toBe(true)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - /)
    })

    test("under 'throw', a late stop() throws and leaves the new owner running", () => {
        const rig = rigOf('throw')
        const stale = rig.play()
        rig.finish()
        const owner = rig.play()
        rig.pump(2)

        const error = catchError(() => stale.stop())

        expect(error).toBeInstanceOf(Error)
        expect(String((error as Error).message)).toMatch(/^Perseon - /)
        expect(owner.isRunning).toBe(true)
    })

    test("under 'silent', a late stop() does nothing and says nothing", () => {
        const rig = rigOf('silent')
        const stale = rig.play()
        rig.finish()
        const owner = rig.play()
        rig.pump(2)

        stale.stop()

        expect(owner.isRunning).toBe(true)
        expect(warn).not.toHaveBeenCalled()
    })

    test('pause, reset, start and destroy on a dead handle do not touch the owner', () => {
        const rig = rigOf('silent')
        const stale = rig.play()
        rig.finish()
        const owner = rig.play()
        rig.pump(1)

        stale.pause()
        expect(owner.isPaused).toBe(false)
        stale.reset()
        expect(owner.isRunning).toBe(true)
        stale.start(false)
        stale.destroy()

        expect(owner.isDestroyed).toBe(false)
        expect(owner.isRunning).toBe(true)
        expect(rig.animation.playbacks).toEqual([owner])
    })

    test('assigning x, y or visible on a dead handle does not move the owner', () => {
        const rig = rigOf('silent')
        const stale = rig.play()
        rig.finish()
        const owner = rig.play()
        owner.x = 10
        owner.y = 20

        stale.x = 999
        stale.y = 999
        stale.visible = false

        expect(owner.x).toBe(10)
        expect(owner.y).toBe(20)
        expect(owner.visible).toBe(true)
    })
})

// ── What the handle hands out carries the generation ────────────────────────

describe('what the handle hands out dies with it', () => {
    test('a local handle kept from a dead generation does not pin the owner', () => {
        const rig = rigOf('silent')
        const first = rig.play()
        const kept = first.param('k')
        rig.finish()
        const owner = rig.play()

        kept.set(9)

        expect(owner.param('k').pinned).toBe(false)
        expect(owner.param('k').current).toBe(3)
    })

    test("under 'throw', a local handle kept from a dead generation throws on set", () => {
        const rig = rigOf('throw')
        const first = rig.play()
        const kept = first.param('k')
        rig.finish()
        const owner = rig.play()

        expect(catchError(() => kept.set(9))).toBeInstanceOf(Error)
        expect(owner.param('k').pinned).toBe(false)
    })

    test("under 'warn', a local handle kept from a dead generation warns on set", () => {
        const rig = rigOf('warn')
        const first = rig.play()
        const kept = first.param('k')
        rig.finish()
        rig.play()

        kept.set(9)

        expect(warn).toHaveBeenCalledTimes(1)
    })

    test('a node handle (option) kept from a dead generation does not change the owner', () => {
        const rig = rigOf('silent')
        const first = rig.play()
        const kept = first.option('externalForces.gravity')
        rig.finish()
        const owner = rig.play()

        kept.set(500)

        expect(owner.gravity).toBe(0)
        expect(owner.option('externalForces.gravity').overridden).toBe(false)
    })

    test('the same handle hands out the same view of an emitter, and a new handle another one', () => {
        const rig = rigOf('silent')
        const first = rig.play()
        const view = first.getEmitter('a')
        rig.finish()
        const second = rig.play()

        expect(first.getEmitter('a')).toBe(view)
        expect(first.emitters[0]).toBe(view)
        expect(second.getEmitter('a')).not.toBe(view)
    })

    test('an emitter view kept from a dead generation does not touch the owner', () => {
        const rig = rigOf('silent')
        const first = rig.play()
        const view = first.getEmitter('a')
        if (!view) throw new Error('no emitter a')
        rig.finish()
        const owner = rig.play()

        view.spawn = false
        view.spawnRate = 77
        view.visible = false

        const current = owner.getEmitter('a')
        expect(current?.spawn).toBe(true)
        expect(current?.spawnRate).not.toBe(77)
        expect(current?.visible).toBe(true)
    })

    test("under 'throw', an emitter view kept from a dead generation throws on assignment", () => {
        const rig = rigOf('throw')
        const first = rig.play()
        const view = first.getEmitter('a')
        if (!view) throw new Error('no emitter a')
        rig.finish()
        rig.play()

        expect(catchError(() => (view.spawn = false))).toBeInstanceOf(Error)
    })

    test('an emitter option handle kept from a dead generation does not change the owner', () => {
        const rig = rigOf('silent')
        const first = rig.play()
        const kept = first.getEmitter('a')?.option('emission.rate')
        if (!kept) throw new Error('no emitter a')
        rig.finish()
        const owner = rig.play()

        kept.set(123)

        expect(owner.getEmitter('a')?.option('emission.rate').overridden).toBe(false)
    })

    test('a layer view kept from a dead generation does not touch the owner', () => {
        const rig = rigOf('silent')
        const first = rig.play()
        const view = first.getEmitter('a')?.getLayer('main')
        if (!view) throw new Error('no layer main')
        rig.finish()
        const owner = rig.play()
        const ownerLayer = owner.getEmitter('a')?.getLayer('main')
        const before = ownerLayer?.zIndex

        view.zIndex = 42

        expect(ownerLayer?.zIndex).toBe(before)
        expect(ownerLayer).not.toBe(view)
    })

    test('a layer option handle kept from a dead generation does not change the owner', () => {
        const rig = rigOf('silent')
        const first = rig.play()
        const kept = first.getEmitter('a')?.getLayer('main')?.option('alpha.value')
        if (!kept) throw new Error('no layer main')
        rig.finish()
        const owner = rig.play()

        kept.set(0.5)

        expect(owner.getEmitter('a')?.getLayer('main')?.option('alpha.value').overridden).toBe(false)
    })
})

describe('the Unsubscribe closes over its own registration', () => {
    test('a late off() does not remove the listener the next owner registered', () => {
        const rig = rigOf('silent')
        const first = rig.play()
        const listener = vi.fn()
        const off = first.onFinished(listener)
        rig.finish()
        const owner = rig.play()
        owner.onFinished(listener)
        listener.mockClear()

        // Twice: the second call must not find the owner's registration of the same function.
        off()
        off()
        owner.stop()

        expect(listener).toHaveBeenCalledTimes(1)
        expect(listener).toHaveBeenCalledWith({ reason: 'stopped' })
    })
})

describe('an onFinished listener answers for its own generation', () => {
    test("a listener of a dead handle is not told the next owner's end; the owner's is", () => {
        const rig = rigOf('silent')
        const first = rig.play()
        const stale = vi.fn()
        first.onFinished(stale)
        rig.finish()
        expect(stale).toHaveBeenCalledTimes(1)
        const owner = rig.play()
        expect(owner.instance).toBe(first.instance)
        const current = vi.fn()
        owner.onFinished(current)

        owner.stop()

        expect(stale).toHaveBeenCalledTimes(1)
        expect(current).toHaveBeenCalledTimes(1)
        expect(current).toHaveBeenCalledWith({ reason: 'stopped' })
    })
})

describe('finished and playbacks across generations', () => {
    test('finished of a dead generation stays resolved with its result', async () => {
        const rig = rigOf('silent')
        const first = rig.play()
        rig.finish()
        rig.play()

        await expect(first.finished).resolves.toEqual(expect.objectContaining({ reason: 'completed' }))
    })

    test('animation.playbacks lists only the current handles', () => {
        const rig = rigOf('silent')
        const first = rig.play()
        const other = rig.play()
        expect(rig.animation.playbacks).toEqual([first, other])

        rig.finish()
        expect(rig.animation.playbacks).toEqual([])

        const third = rig.play()
        expect(rig.animation.playbacks).toEqual([third])
        expect(rig.animation.playbacks).not.toContain(first)
        expect(rig.animation.playbacks).not.toContain(other)
    })

    test('a stopped playback stays listed: stop() leaves it with the host', () => {
        const rig = rigOf('silent')
        const first = rig.play()

        first.stop()

        expect(first.alive).toBe(true)
        expect(rig.animation.playbacks).toEqual([first])
    })
})

// ── Instance with no pool ───────────────────────────────────────────────────

describe('new PerseonPlayback(options, renderer, ticker): an instance with no pool', () => {
    const build = () => {
        const ticker = new FakeTicker()
        const playback = new PerseonPlayback(oneShot(), new FakeRenderer(), ticker)
        return { ticker, playback }
    }

    test('is alive from the constructor', () => {
        const { playback } = build()

        expect(playback.alive).toBe(true)
    })

    test('its events carry no animation: it belongs to none', () => {
        const ticker = new FakeTicker()
        const playback = new PerseonPlayback(
            animation({
                events: ['born'],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { count: 1 },
                        particles: layer({
                            id: 'main',
                            lifetime: 0.1,
                            events: { born: { particleTrigger: 'onSpawn' } },
                        }),
                    } as never),
                ],
            }),
            new FakeRenderer(),
            ticker,
        )
        const heard: PerseonEvent[] = []
        playback.on('born', (event) => heard.push(event))

        playback.start(true)
        ticker.pump(20)

        expect(heard).toHaveLength(1)
        expect(heard[0].target).toBe(playback)
        expect(heard[0].animation).toBeUndefined()
    })

    test('stays alive after the natural end and can begin again', () => {
        const { ticker, playback } = build()
        playback.start(true)
        for (let i = 0; i < 20; i++) ticker.pump(20)
        expect(playback.isFinished).toBe(true)

        expect(playback.alive).toBe(true)
        // With no pool the natural end leaves it stopped, and start() begins it again.
        expect(playback.isRunning).toBe(false)
        playback.start(true)
        expect(playback.isRunning).toBe(true)
        expect(playback.isFinished).toBe(false)
    })

    test('stays alive after reset() and after stop()', () => {
        const { playback } = build()
        playback.start(true)

        playback.reset()
        expect(playback.alive).toBe(true)

        playback.stop()
        expect(playback.alive).toBe(true)
    })

    test('keeps its option().set after the natural end and a reset()', () => {
        const { ticker, playback } = build()
        playback.option('externalForces.gravity').set(500)
        playback.start(true)
        for (let i = 0; i < 20; i++) ticker.pump(20)
        expect(playback.isFinished).toBe(true)

        playback.reset()

        expect(playback.gravity).toBe(500)
        expect(playback.option('externalForces.gravity').overridden).toBe(true)
    })

    test('keeps a param().set after the natural end and a stop()', () => {
        const { ticker, playback } = build()
        playback.param('k').set(7)
        playback.start(true)
        for (let i = 0; i < 20; i++) ticker.pump(20)

        playback.stop()

        expect(playback.param('k').pinned).toBe(true)
        expect(playback.param('k').current).toBe(7)
    })

    test('destroy() retires it', () => {
        const { playback } = build()

        playback.destroy()

        expect(playback.isDestroyed).toBe(true)
        expect(playback.alive).toBe(false)
    })

    test('the views of an instance with no pool stay valid after the natural end', () => {
        const { ticker, playback } = build()
        const view = playback.getEmitter('a')
        if (!view) throw new Error('no emitter a')
        playback.start(true)
        for (let i = 0; i < 20; i++) ticker.pump(20)

        view.visible = false

        expect(playback.getEmitter('a')?.visible).toBe(false)
    })
})

// ── The editor's surface ────────────────────────────────────────────────────

describe('the constructor keeps the surface the editor uses (PerseonHandler)', () => {
    test('mount, x, y, getEmitter, emitters, start(predicate), pause, reset, counters and destroy', () => {
        const ticker = new FakeTicker()
        const playback = new PerseonPlayback(oneShot(), new FakeRenderer(), ticker)

        playback.mount(WORLD)
        playback.x = 100
        playback.y = 50
        expect([playback.x, playback.y]).toEqual([100, 50])

        const view = playback.getEmitter('a')
        expect(view?.id).toBe('a')
        expect(playback.emitters).toHaveLength(1)
        expect(playback.emitters[0]).toBe(view)
        view!.visible = false
        expect(view!.visible).toBe(false)
        expect(typeof view!.maxPoolSize).toBe('number')

        playback.start((candidate) => candidate.id === 'a')
        expect(playback.isRunning).toBe(true)
        expect(view!.spawn).toBe(true)
        playback.pause()
        expect(playback.isPaused).toBe(true)
        // Before, `resume()`: it is gone, and start() on a paused playback goes on where it was.
        playback.start()
        expect(playback.isPaused).toBe(false)
        ticker.pump(20)
        expect(playback.numberOfParticles).toBe(1)
        expect(view!.numberOfParticles).toBe(1)
        expect(playback.getParticlesAliveById('main')).toBeGreaterThanOrEqual(0)
        view!.spawn = false

        // Before, the reset left it stopped; now it begins the session again and runs, with the emitter
        // closed as the host left it.
        playback.reset()
        expect(playback.isRunning).toBe(true)
        expect(view!.spawn).toBe(false)
        expect(playback.numberOfParticles).toBe(0)

        playback.destroy()
        expect(playback.isDestroyed).toBe(true)
    })
})

// ── Reads of a dead handle answer for its generation ────────────────────────

describe('what a dead handle reads of the session is its own generation, which ended', () => {
    test('not running, not paused, not emitting, finished and no particles, while the owner runs', () => {
        const rig = rigOf('silent')
        const first = rig.play()
        rig.finish()
        expect(first.isFinished).toBe(true)
        const owner = rig.play()
        rig.pump(1)
        expect(owner.instance).toBe(first.instance)
        expect(owner.isRunning).toBe(true)
        expect(owner.numberOfParticles).toBe(1)

        expect(first.isRunning).toBe(false)
        expect(first.isPaused).toBe(false)
        expect(first.isEmitting).toBe(false)
        expect(first.isFinished).toBe(true)
        expect(first.numberOfParticles).toBe(0)
        expect(first.getParticlesAliveById('main')).toBe(0)
        expect(warn).not.toHaveBeenCalled()
    })

    test('its views read the same of the session, and the shape as it is', () => {
        const rig = rigOf('silent')
        const first = rig.play()
        rig.finish()
        const owner = rig.play()
        rig.pump(1)
        const view = first.getEmitter('a')
        const ownerView = owner.getEmitter('a')

        expect(ownerView?.numberOfParticles).toBe(1)
        expect(view?.isEmitting).toBe(false)
        expect(view?.isExhausted).toBe(true)
        expect(view?.isFinished).toBe(true)
        expect(view?.numberOfParticles).toBe(0)
        expect(view?.getParticlesAliveById('main')).toBe(0)
        expect(view?.getLayer('main')?.aliveCount).toBe(0)
        // The shape is the animation's, whoever plays it.
        expect(first.emitters).toHaveLength(1)
        expect(view?.id).toBe('a')
        expect(view?.maxPoolSize).toBe(ownerView?.maxPoolSize)
    })
})

// ── Every guard: a dead handle and its views never touch the next owner ─────

const AREA = { center: { x: 0, y: 0 }, width: 100, height: 100 }
const FORCE: PointForceConfig = {
    id: 'pf',
    name: 'pf',
    position: { x: 0, y: 0 },
    mode: 'attract',
    strength: 10,
    radius: 50,
    falloff: 'none',
    enabled: true,
}

/** A one-shot with a point force, a region, an event and two layers: something for every guard to change. */
const rich = (): ParticleAnimationOptions =>
    animation({
        externalForces: { gravity: 0 },
        events: ['e1'],
        pointForces: [FORCE],
        regions: [{ id: 'zone', area: AREA }],
        emitters: [
            emitter({
                id: 'a',
                emission: { count: 1 },
                particles: {
                    selectionMode: 'ordered',
                    values: [
                        { value: layer({ id: 'main', lifetime: 0.1 }) },
                        { value: layer({ id: 'other', lifetime: 0.1 }) },
                    ],
                },
            }),
        ],
    })

type OwnerState = 'running' | 'paused' | 'prepared'

interface GuardRig {
    readonly owner: PerseonPlayback
    readonly stale: PerseonPlayback
    readonly staleEmitter: NonNullable<ReturnType<PerseonPlayback['getEmitter']>>
    readonly snapshot: () => string
}

/** A playback that ends by itself, its views kept, and the next owner of its instance in `state`. */
const guardRigOf = (policy: DiagnosticsPolicy, state: OwnerState): GuardRig => {
    const renderer = new FakeRenderer()
    const ticker = new FakeTicker()
    const created = new PerseonIntegration(renderer, ticker, policy).createAnimation(rich())
    const stale = created.play({ parent: WORLD })
    const staleEmitter = stale.getEmitter('a')
    if (!staleEmitter) throw new Error('no emitter a')
    for (let i = 0; i < 20; i++) ticker.pump(20)
    const owner = state === 'prepared' ? created.prepare({ parent: WORLD }) : created.play({ parent: WORLD })
    if (state !== 'prepared') ticker.pump(20)
    if (state === 'paused') owner.pause()
    expect(owner.instance).toBe(stale.instance)

    const snapshot = () => {
        const view = owner.getEmitter('a')
        if (!view) throw new Error('no emitter a')
        return JSON.stringify({
            gravity: owner.gravity,
            damping: owner.damping,
            wind: owner.wind,
            windVector: owner.windVector,
            maxUpdateRate: owner.maxUpdateRate,
            warmUpMaxTicks: owner.warmUpMaxTicks,
            x: owner.x,
            y: owner.y,
            visible: owner.visible,
            seed: owner.seed,
            elapsedTotal: owner.elapsedTotal,
            isRunning: owner.isRunning,
            isPaused: owner.isPaused,
            isDestroyed: owner.isDestroyed,
            numberOfParticles: owner.numberOfParticles,
            overlay: owner.overlay?.holders.length ?? null,
            pointForces: owner.getPointForces(),
            regions: [...owner.regionIds],
            events: owner.getEventNames(),
            parent: renderer.nodes[0].parent ?? null,
            emitter: {
                spawn: view.spawn,
                spawnCount: view.spawnCount,
                spawnRate: view.spawnRate,
                spawnDuration: view.spawnDuration,
                startDelay: view.startDelay,
                repeat: view.repeat,
                repeatInterval: view.repeatInterval,
                simulateTime: view.simulateTime,
                ensureAliveCount: view.ensureAliveCount,
                maxPoolSize: view.maxPoolSize,
                particleLimitStrategy: view.particleLimitStrategy,
                particleSpawnStrategy: view.particleSpawnStrategy,
                warmUpMaxTicks: view.warmUpMaxTicks,
                maxUpdateRate: view.maxUpdateRate,
                visible: view.visible,
                transform: { x: view.transform.x, y: view.transform.y },
                layers: view.layers.map((candidate) => candidate.zIndex),
            },
        })
    }
    return { owner, stale, staleEmitter, snapshot }
}

interface GuardRow {
    readonly name: string
    readonly act: (rig: GuardRig) => void
    /** What the owner is doing, so that the call would change it if it went through. `'running'` by default. */
    readonly state?: OwnerState
}

const GUARDS: readonly GuardRow[] = [
    // The playback.
    { name: 'gravity', act: ({ stale }) => (stale.gravity = 500) },
    { name: 'damping', act: ({ stale }) => (stale.damping = 0.5) },
    { name: 'wind', act: ({ stale }) => (stale.wind = { x: 10, y: 0 }) },
    { name: 'windVector', act: ({ stale }) => (stale.windVector = { angle: 1, magnitude: 5 }) },
    { name: 'maxUpdateRate', act: ({ stale }) => (stale.maxUpdateRate = 30) },
    { name: 'warmUpMaxTicks', act: ({ stale }) => (stale.warmUpMaxTicks = 7) },
    { name: 'x', act: ({ stale }) => (stale.x = 999) },
    { name: 'y', act: ({ stale }) => (stale.y = 999) },
    { name: 'visible', act: ({ stale }) => (stale.visible = false) },
    { name: 'overlay', act: ({ stale }) => (stale.overlay = { holders: [] }) },
    { name: 'mount()', act: ({ stale }) => stale.mount({ name: 'elsewhere' }) },
    { name: 'unmount()', act: ({ stale }) => stale.unmount() },
    { name: 'reseed()', act: ({ stale }) => stale.reseed(123) },
    { name: 'addPointForce()', act: ({ stale }) => stale.addPointForce({ ...FORCE, id: 'added' }) },
    { name: 'updatePointForce()', act: ({ stale }) => stale.updatePointForce('pf', { strength: 99 }) },
    { name: 'removePointForce()', act: ({ stale }) => stale.removePointForce('pf') },
    { name: 'addRegion()', act: ({ stale }) => stale.addRegion({ id: 'added', area: AREA }) },
    { name: 'addEventName()', act: ({ stale }) => stale.addEventName('added') },
    { name: 'removeEventName()', act: ({ stale }) => stale.removeEventName('e1') },
    { name: 'update()', act: ({ stale }) => stale.update(20) },
    { name: 'start()', act: ({ stale }) => stale.start(true), state: 'prepared' },
    { name: 'pause()', act: ({ stale }) => stale.pause() },
    // Before, `resume()`: start() is what goes on after a pause.
    { name: 'start() in a pause', act: ({ stale }) => stale.start(true), state: 'paused' },
    { name: 'stop()', act: ({ stale }) => stale.stop() },
    { name: 'reset()', act: ({ stale }) => stale.reset() },
    { name: 'destroy()', act: ({ stale }) => stale.destroy() },
    { name: 'release()', act: ({ stale }) => stale.release() },
    { name: 'onFinished()', act: ({ stale }) => stale.onFinished(() => undefined) },
    { name: 'option().set()', act: ({ stale }) => stale.option('externalForces.gravity').set(500) },
    // The emitter's view.
    { name: 'emitter.spawn', act: ({ staleEmitter }) => (staleEmitter.spawn = false) },
    { name: 'emitter.spawnCount', act: ({ staleEmitter }) => (staleEmitter.spawnCount = 9) },
    { name: 'emitter.spawnRate', act: ({ staleEmitter }) => (staleEmitter.spawnRate = 77) },
    { name: 'emitter.spawnDuration', act: ({ staleEmitter }) => (staleEmitter.spawnDuration = 3) },
    { name: 'emitter.startDelay', act: ({ staleEmitter }) => (staleEmitter.startDelay = 2) },
    { name: 'emitter.repeat', act: ({ staleEmitter }) => (staleEmitter.repeat = 4) },
    { name: 'emitter.repeatInterval', act: ({ staleEmitter }) => (staleEmitter.repeatInterval = 1.5) },
    { name: 'emitter.simulateTime', act: ({ staleEmitter }) => (staleEmitter.simulateTime = 1) },
    { name: 'emitter.ensureAliveCount', act: ({ staleEmitter }) => (staleEmitter.ensureAliveCount = 3) },
    { name: 'emitter.maxPoolSize', act: ({ staleEmitter }) => (staleEmitter.maxPoolSize = 5) },
    {
        name: 'emitter.particleLimitStrategy',
        act: ({ staleEmitter }) => (staleEmitter.particleLimitStrategy = 'killOldest'),
    },
    {
        name: 'emitter.particleSpawnStrategy',
        act: ({ staleEmitter }) => (staleEmitter.particleSpawnStrategy = 'front'),
    },
    { name: 'emitter.warmUpMaxTicks', act: ({ staleEmitter }) => (staleEmitter.warmUpMaxTicks = 3) },
    { name: 'emitter.maxUpdateRate', act: ({ staleEmitter }) => (staleEmitter.maxUpdateRate = 20) },
    { name: 'emitter.visible', act: ({ staleEmitter }) => (staleEmitter.visible = false) },
    // `emitter.x/y` is retired (D27): its place is the emitter's emission transform.
    { name: 'emitter.transform.x', act: ({ staleEmitter }) => (staleEmitter.transform.x = 50) },
    { name: 'emitter.transform.y', act: ({ staleEmitter }) => (staleEmitter.transform.y = 50) },
    { name: 'emitter.setLayerOrder()', act: ({ staleEmitter }) => staleEmitter.setLayerOrder([1, 0]) },
    { name: 'emitter.option().set()', act: ({ staleEmitter }) => staleEmitter.option('emission.rate').set(123) },
    // A layer's view.
    { name: 'layer.zIndex', act: ({ staleEmitter }) => (staleEmitter.layers[0].zIndex = 42) },
    {
        name: 'layer.option().set()',
        act: ({ staleEmitter }) => staleEmitter.layers[0].option('alpha.value').set(0.5),
    },
]

describe('every call on a dead handle or its views leaves the next owner as it was', () => {
    test.each(GUARDS)("under 'warn', $name warns once and changes nothing", ({ act, state = 'running' }) => {
        const rig = guardRigOf('warn', state)
        const before = rig.snapshot()

        act(rig)

        expect(rig.snapshot()).toBe(before)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - .* is over/)
    })

    test.each(GUARDS)("under 'throw', $name throws and changes nothing", ({ act, state = 'running' }) => {
        const rig = guardRigOf('throw', state)
        const before = rig.snapshot()

        const error = catchError(() => act(rig))

        expect(error).toBeInstanceOf(Error)
        expect(String((error as Error).message)).toMatch(/^Perseon - .* is over/)
        expect(rig.snapshot()).toBe(before)
    })
})

// ── An event payload kept past its generation ─────────────────────────────────────────────────────

describe('an event payload kept from a dead generation reaches nothing of the next owner', () => {
    /** One particle that is born and dies announced, in an animation under the 'throw' policy. */
    const keptPayloads = () => {
        const ticker = new FakeTicker()
        const created = new PerseonIntegration(new FakeRenderer(), ticker, 'throw').createAnimation(
            animation({
                events: ['started', 'born', 'gone'],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { count: 1 },
                        eventBindings: { started: { emitterTrigger: 'onEmitStart' } },
                        particles: layer({
                            id: 'main',
                            lifetime: 0.1,
                            events: { born: { particleTrigger: 'onSpawn' }, gone: { particleTrigger: 'onDeath' } },
                        }),
                    }),
                ],
            }),
        )
        // prepare() keeps it at its end unless autoRelease says otherwise.
        const first = created.prepare({ parent: WORLD, autoRelease: true })
        const kept: Record<string, PerseonEvent> = {}
        ;['started', 'born', 'gone'].forEach((name) => first.on(name, (event) => (kept[name] = event)))
        first.start()
        for (let i = 0; i < 20; i++) ticker.pump(20)
        const owner = created.play({ parent: WORLD })
        expect(owner.instance).toBe(first.instance)
        return { first, kept, owner }
    }

    test("under 'throw', the playback a payload carries is the handle of its generation and cannot touch the next owner", () => {
        const { first, kept, owner } = keptPayloads()
        const rate = owner.getEmitter('a')?.spawnRate
        const gravity = owner.gravity
        expect(kept.started.target).toBe(first)
        expect(kept.gone.target).toBe(first)

        expect(kept.gone.target.alive).toBe(false)
        expect(catchError(() => kept.gone.target.stop())).toBeInstanceOf(Error)
        expect(catchError(() => kept.started.target.option('externalForces.gravity').set(900))).toBeInstanceOf(Error)
        expect(catchError(() => kept.gone.target.on('gone', () => undefined))).toBeInstanceOf(Error)

        expect(owner.getEmitter('a')?.spawnRate).toBe(rate)
        expect(owner.gravity).toBe(gravity)
        expect(owner.isRunning).toBe(true)
    })

    test('the particle, the emitter and the layer of a payload are plain data: no layer, no particle, no handle of the pool', () => {
        const { kept } = keptPayloads()

        for (const name of ['born', 'gone']) {
            const event = kept[name]
            expect(Object.values(event.particle ?? {}).every((value) => typeof value === 'number')).toBe(true)
            expect(event.particle).not.toHaveProperty('layer')
            expect(Object.keys(event.emitter).sort()).toEqual(['id', 'index'])
            expect(Object.keys(event.layer ?? {}).sort()).toEqual(['id', 'index'])
            expect(event.emitter).toEqual({ id: 'a', index: 0 })
            expect(event.layer).toEqual({ id: 'main', index: 0 })
        }
        expect(kept.started.layer).toBeUndefined()
        expect(kept.started.particle).toBeUndefined()
    })
})

// ── start(predicate) and release() on an instance with no pool ──────────────

describe('start(predicate) is given the views of the playback, in declaration order', () => {
    test('with two emitters, each is decided on its own view', () => {
        const playback = new PerseonPlayback(
            animation({ emitters: [emitter({ id: 'a' }), emitter({ id: 'b' })] }),
            new FakeRenderer(),
            new FakeTicker(),
        )
        const seen: unknown[] = []

        playback.start((view) => {
            seen.push(view)
            return view.id === 'b'
        })

        expect(seen).toHaveLength(2)
        expect(seen[0]).toBe(playback.emitters[0])
        expect(seen[1]).toBe(playback.emitters[1])
        expect(playback.getEmitter('a')?.spawn).toBe(false)
        expect(playback.getEmitter('b')?.spawn).toBe(true)
    })
})

describe('release() on an instance with no pool', () => {
    test('has no pool to go back to: it destroys the instance, with a warning', () => {
        const playback = new PerseonPlayback(oneShot(), new FakeRenderer(), new FakeTicker())
        playback.start(true)

        playback.release()

        expect(playback.isDestroyed).toBe(true)
        expect(playback.alive).toBe(false)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - release\(\)/)
    })
})
