import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { Container, Ticker } from 'pixi.js'
import { Perseon } from './Perseon'
import { FakeTicker } from '../core/testing'
import { PixiV8RenderNode } from './PixiV8RenderNode'
import type { ParticleAnimationOptions } from '../core/types'
import type { PlaybackFinishedResult } from '../core/simulation/PlaybackInstance'

/**
 * Real Pixi objects, no WebGL: a `Container` graph and a `Ticker` that is only
 * ever stepped by hand — `new Ticker()` does not auto-start, so nothing here
 * touches `requestAnimationFrame`.
 */
const oneShot = (): ParticleAnimationOptions => ({
    formatVersion: 3,
    emitters: [{ id: 'a', emission: { count: 2 }, particles: { texture: '__test_texture__', lifetime: 0.2 } }],
})

const endless = (): ParticleAnimationOptions => ({
    formatVersion: 3,
    emitters: [{ id: 'a', emission: { rate: 10 }, particles: { texture: '__test_texture__', lifetime: 100 } }],
})

/** Step the host ticker by hand, in frames it would plausibly deliver. */
const pump = (ticker: Ticker, frames: number, frameMS: number = 100) => {
    for (let frame = 0; frame < frames; frame++) {
        ticker.update(ticker.lastTime + frameMS)
    }
}

const setup = () => {
    const ticker = new Ticker()
    const perseon = new Perseon({ ticker })
    const world = new Container()
    return { ticker, perseon, world }
}

describe('Perseon is the integration: one renderer, one frame callback', () => {
    // The reason the shared updater exists: two hundred effects must not be two
    // hundred registrations on the host's ticker.
    test('every playback of every animation shares one host callback', () => {
        const { ticker, perseon, world } = setup()

        expect(ticker.count).toBe(0)

        const explosion = perseon.createAnimation(oneShot())
        const thruster = perseon.createAnimation(endless())

        expect(ticker.count).toBe(0)

        const playbacks = [
            explosion.play({ parent: world }),
            explosion.play({ parent: world }),
            thruster.play({ parent: world }),
        ]

        expect(new Set(playbacks).size).toBe(3)
        expect(ticker.count).toBe(1)

        playbacks.forEach((playback) => playback.stop())

        // Nothing playing, nothing to step: the host pays for an idle Perseon
        // exactly nothing.
        expect(ticker.count).toBe(0)

        perseon.destroy()
    })

    test('frames reach the playbacks through that one callback', () => {
        const { ticker, perseon, world } = setup()
        const explosion = perseon.createAnimation(oneShot())

        const playback = explosion.play({ parent: world })
        pump(ticker, 1)

        expect(playback.numberOfParticles).toBe(2)

        // Run it out: the particles die, the animation finishes and the pool
        // takes the playback back — the whole chain, driven by the host ticker.
        pump(ticker, 5)

        expect(playback.numberOfParticles).toBe(0)
        expect(explosion.idleCount).toBe(1)
        expect(ticker.count).toBe(0)

        perseon.destroy()
    })

    // Chaining effects is ordinary game code, and it lands in the worst spot for
    // the shared updater: the pool reclaims the playback mid-frame, which takes
    // the last subscriber away and unsubscribes from the host ticker, and the
    // host's listener then puts one straight back — a remove and an add while
    // Pixi is emitting.
    test('a playback started from a finished listener runs on the next frame', () => {
        const { ticker, perseon, world } = setup()
        const explosion = perseon.createAnimation(oneShot())

        let chained = 0
        const first = explosion.play({ parent: world })
        first.onFinished((result) => {
            if (result.reason !== 'completed' || chained > 0) return
            chained += 1
            explosion.play({ parent: world })
        })

        // Two frames of 100 ms: the burst is born in the first, with the frame as its age, and its 0.2 s run out
        // in the second, where the end fires.
        pump(ticker, 2)

        // The pool had it back and handed it straight out again.
        expect(chained).toBe(1)
        expect(explosion.playbacks).toHaveLength(1)
        expect(explosion.idleCount).toBe(0)
        expect(ticker.count).toBe(1)

        pump(ticker, 1)
        expect(explosion.playbacks[0].numberOfParticles).toBe(2)

        perseon.destroy()
    })

    test('a playback appears under the container it was given, and can move', () => {
        const { perseon, world } = setup()
        const ship = new Container()
        const thruster = perseon.createAnimation(endless())

        const playback = thruster.play({ parent: world, x: -12, y: 8 })

        expect(world.children).toHaveLength(1)
        expect(playback.x).toBe(-12)
        expect(playback.y).toBe(8)

        playback.mount(ship)

        expect(world.children).toHaveLength(0)
        expect(ship.children).toHaveLength(1)

        perseon.destroy()
    })
})

describe('Perseon tears down what it built', () => {
    test('destroy takes every animation, playback and node with it', () => {
        const { ticker, perseon, world } = setup()
        const explosion = perseon.createAnimation(oneShot())
        explosion.play({ parent: world })
        explosion.play({ parent: world })

        expect(world.children).toHaveLength(2)

        perseon.destroy()

        expect(world.children).toHaveLength(0)
        expect(explosion.playbacks).toHaveLength(0)
        expect(perseon.animations).toHaveLength(0)
        expect(ticker.count).toBe(0)
        expect(perseon.isDestroyed).toBe(true)
    })

    // A compiled animation holds the whole option tree; an integration that kept
    // handing out `animations` entries the host had destroyed would keep those
    // alive for the life of the app.
    test('an animation the host destroys is forgotten', () => {
        const { perseon } = setup()
        const explosion = perseon.createAnimation(oneShot())
        const thruster = perseon.createAnimation(endless())

        expect(perseon.animations).toHaveLength(2)

        explosion.destroy()

        expect(perseon.animations).toEqual([thruster])

        perseon.destroy()
    })

    // `ticker` is public, so a host may subscribe to it too. Destroy has to let
    // go of those as well, or a torn-down Perseon keeps stepping host code.
    test('destroy releases a subscriber the host added itself', () => {
        const { ticker, perseon } = setup()

        let calls = 0
        perseon.ticker.add(() => {
            calls += 1
        })
        expect(ticker.count).toBe(1)

        perseon.destroy()
        pump(ticker, 2)

        expect(calls).toBe(0)
        expect(ticker.count).toBe(0)
    })

    test('creating an animation on a destroyed instance is refused', () => {
        const { perseon } = setup()
        perseon.destroy()

        expect(() => perseon.createAnimation(oneShot())).toThrow(/destroyed instance/)
    })
})

const unresolved = (): ParticleAnimationOptions => ({
    formatVersion: 3,
    emitters: [
        {
            id: 'a',
            emission: {
                rate: {
                    sourceParameterId: 'does-not-exist',
                    transferFunction: {
                        points: [
                            { x: 0, y: 0 },
                            { x: 1, y: 1 },
                        ],
                        segmentBends: [0],
                    },
                },
            },
            particles: { texture: '__test_texture__', lifetime: 1 },
        },
    ],
})

// `PerseonOptions.diagnostics` decides what a recoverable misuse does; here, a Linked source that resolves to nothing.
describe('PerseonOptions.diagnostics', () => {
    afterEach(() => vi.restoreAllMocks())
    const build = (diagnostics?: 'warn' | 'throw' | 'silent') =>
        new Perseon({ ticker: new Ticker(), ...(diagnostics && { diagnostics }) })

    test("is 'warn' by default: one warning with the Perseon - prefix, and the animation is created", () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        expect(() => build().createAnimation(unresolved())).not.toThrow()
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - .*does-not-exist/)
    })

    test("'silent' creates the animation and says nothing", () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        expect(() => build('silent').createAnimation(unresolved())).not.toThrow()
        expect(warn).not.toHaveBeenCalled()
    })

    test("'throw' turns the misuse into an error and prints nothing", () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        expect(() => build('throw').createAnimation(unresolved())).toThrow(/^Perseon - .*does-not-exist/)
        expect(warn).not.toHaveBeenCalled()
    })

    test('a policy belongs to its Perseon: another one keeps its own', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const quiet = build('silent')
        const loud = build('warn')
        quiet.createAnimation(unresolved())
        expect(warn).not.toHaveBeenCalled()
        loud.createAnimation(unresolved())
        expect(warn).toHaveBeenCalledTimes(1)
    })
})

// DX2: the host destroys the container a playback is mounted under; a real `Container`, destroyed.
describe('a container the host destroyed (v8)', () => {
    const endlessLong = (): ParticleAnimationOptions => ({
        formatVersion: 3,
        emitters: [{ id: 'a', emission: { rate: 10 }, particles: { texture: '__test_texture__', lifetime: 100 } }],
    })
    let warn: MockInstance
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    })
    afterEach(() => warn.mockRestore())

    test('the render node reports hostDestroyed once its Container is destroyed', () => {
        const node = new PixiV8RenderNode(() => undefined)
        expect(node.hostDestroyed).toBe(false)

        node.container.destroy()

        expect(node.hostDestroyed).toBe(true)
    })

    test("the session ends with onFinished({ reason: 'hostDestroyed' }) and the instance is destroyed, not pooled", () => {
        const ticker = new Ticker()
        const perseon = new Perseon({ ticker })
        const world = new Container()
        const animation = perseon.createAnimation(endlessLong())
        const playback = animation.play({ parent: world })
        const results: PlaybackFinishedResult[] = []
        playback.onFinished((result) => results.push(result))
        pump(ticker, 2)

        world.destroy({ children: true })
        pump(ticker, 1)

        expect(results).toEqual([{ reason: 'hostDestroyed' }])
        expect(playback.alive).toBe(false)
        expect(animation.idleCount).toBe(0)
        expect(animation.playbacks).toHaveLength(0)
        expect(warn).toHaveBeenCalled()

        perseon.destroy()
    })

    test('the next play() builds a new instance that draws under a live container', () => {
        const ticker = new Ticker()
        const perseon = new Perseon({ ticker })
        const world = new Container()
        const animation = perseon.createAnimation(endlessLong())
        const first = animation.play({ parent: world })
        pump(ticker, 2)
        world.destroy({ children: true })
        pump(ticker, 1)

        const fresh = new Container()
        const second = animation.play({ parent: fresh })
        pump(ticker, 2)

        expect(second).not.toBe(first)
        expect(second.alive).toBe(true)
        expect(fresh.children).toHaveLength(1)
        expect(second.numberOfParticles).toBeGreaterThan(0)

        perseon.destroy()
    })
})

// Two copies of pixi.js in one bundle (ESM next to CJS) make `app.ticker` a
// `Ticker` that is not an instance of the one this library imports. It still
// has to be wrapped: handed over raw, the callback would receive the ticker
// itself instead of milliseconds.
describe('Perseon tells a Pixi ticker from an ITicker by its shape', () => {
    const pixiTickerShape = {
        deltaMS: 16,
        deltaTime: 0.96,
        elapsedMS: 16,
        speed: 1,
        addOnce: () => {},
        start: () => {},
        stop: () => {},
    }

    test('a Pixi-shaped ticker from another copy of Pixi is wrapped', () => {
        const callbacks: Array<(ticker: unknown) => void> = []
        const foreign = {
            ...pixiTickerShape,
            add: (fn: (ticker: unknown) => void) => callbacks.push(fn),
            remove: () => {},
        }
        expect(foreign).not.toBeInstanceOf(Ticker)

        const perseon = new Perseon({ ticker: foreign as never })
        const received: unknown[] = []
        perseon.ticker.add((deltaMS) => received.push(deltaMS))
        callbacks.forEach((fn) => fn(foreign))

        expect(received).toEqual([16])
        perseon.destroy()
    })

    // A ticker a game wrote for itself may well keep a `deltaMS` too; it calls
    // its callbacks with the milliseconds, as an `ITicker` does, and must reach
    // the engine untouched.
    test('a game ticker that keeps a deltaMS is not wrapped', () => {
        class GameTicker {
            deltaMS = 0
            callbacks: Array<(deltaMS: number) => void> = []
            add(fn: (deltaMS: number) => void) {
                this.callbacks.push(fn)
            }
            remove(fn: (deltaMS: number) => void) {
                this.callbacks = this.callbacks.filter((callback) => callback !== fn)
            }
        }
        const game = new GameTicker()
        const perseon = new Perseon({ ticker: game })
        const received: number[] = []

        perseon.ticker.add((deltaMS) => received.push(deltaMS))
        game.callbacks.forEach((fn) => fn(25))

        expect(received).toEqual([25])
        perseon.destroy()
    })

    test('an ITicker is not wrapped', () => {
        const fake = new FakeTicker()
        const perseon = new Perseon({ ticker: fake })
        const received: unknown[] = []

        perseon.ticker.add((deltaMS) => received.push(deltaMS))
        fake.pump(33)

        expect(received).toEqual([33])
        perseon.destroy()
    })
})
