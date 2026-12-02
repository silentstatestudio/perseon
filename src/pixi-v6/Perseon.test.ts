import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { Container, Sprite, Texture, Ticker } from 'pixi.js'
import { Perseon } from './Perseon'
import { PixiV6Renderer } from './PixiV6Renderer'
import { PixiV7RenderNode } from '../pixi-v7/PixiV7RenderNode'
import { anImage, textureCache, v6 } from './pixi6TestSupport'
import { FakeTicker } from '../core/testing'
import type { ParticleAnimationOptions } from '../core/types'
import type { PlaybackFinishedResult } from '../core/simulation/PlaybackInstance'

/**
 * The v6 backend end to end, against a real PixiJS 6 — the `pixi-v6` vitest
 * project remaps `pixi.js` for this folder, so everything below is the v6
 * `Ticker`, `Container`, `ParticleContainer` and `Sprite`, not the v8 copy the
 * rest of the workspace runs on. See `vitest.workspace.ts`.
 *
 * Everything above the renderer is shared with v8 and asserted there; what this
 * file is for is that the shared engine actually reaches the v6 draw path — one
 * host subscription, particles that appear as sprites, and a pool that takes the
 * playback back when they die.
 */
const oneShot = (): ParticleAnimationOptions => ({
    formatVersion: 3,
    emitters: [{ id: 'a', emission: { count: 2 }, particles: { texture: '__test__', lifetime: 0.2 } }],
})

/** Step the host ticker by hand, in frames it would plausibly deliver. */
const pump = (ticker: Ticker, frames: number, frameMS: number = 100) => {
    for (let frame = 0; frame < frames; frame++) {
        ticker.update(ticker.lastTime + frameMS)
    }
}

/**
 * The sprites one playback has on screen: root node → one child node per
 * emitter → one `ParticleContainer` per layer → the `Sprite`s themselves.
 */
const spritesUnder = (root: Container): unknown[] =>
    root.children
        .flatMap((emitterNode) => (emitterNode as Container).children)
        .flatMap((group) => (group as Container).children)

describe('Perseon for PixiJS 6', () => {
    test('builds its own renderer over the ticker it was given', () => {
        const ticker = new Ticker()
        const perseon = new Perseon({ ticker })

        expect(perseon.renderer).toBeInstanceOf(PixiV6Renderer)

        // One callback on the host's ticker, whoever subscribes to the shared
        // one — the property every integration is expected to have.
        let calls = 0
        perseon.ticker.add(() => {
            calls += 1
        })
        expect(ticker.count).toBe(1)

        ticker.update(ticker.lastTime + 100)
        expect(calls).toBe(1)

        perseon.destroy()
        expect(ticker.count).toBe(0)
    })

    test('compiles animations and lets go of the ones the host destroys', () => {
        const perseon = new Perseon({ ticker: new Ticker() })

        const explosion = perseon.createAnimation(oneShot())
        const sparks = perseon.createAnimation(oneShot())
        expect(perseon.animations).toHaveLength(2)

        explosion.destroy()
        expect(perseon.animations).toEqual([sparks])

        perseon.destroy()
        expect(perseon.animations).toHaveLength(0)
        expect(() => perseon.createAnimation(oneShot())).toThrow(/destroyed instance/)
    })

    test('a playback puts real v6 sprites under the container it was given', () => {
        const ticker = new Ticker()
        const perseon = new Perseon({ ticker })
        const world = new Container()
        const explosion = perseon.createAnimation(oneShot())

        const playback = explosion.play({ parent: world, x: 30, y: -10 })
        pump(ticker, 1)

        const [root] = world.children as Container[]
        expect([root.x, root.y]).toEqual([30, -10])
        expect(playback.numberOfParticles).toBe(2)
        expect(spritesUnder(root)).toHaveLength(2)

        perseon.destroy()
    })

    test('the sprites go when the particles do, and the pool takes the playback back', () => {
        const ticker = new Ticker()
        const perseon = new Perseon({ ticker })
        const world = new Container()
        const explosion = perseon.createAnimation(oneShot())

        const playback = explosion.play({ parent: world })
        const [root] = world.children as Container[]
        pump(ticker, 1)
        expect(spritesUnder(root)).toHaveLength(2)

        // Run it out: 0.2s of lifetime against 100ms frames.
        pump(ticker, 5)

        expect(playback.numberOfParticles).toBe(0)
        expect(spritesUnder(root)).toHaveLength(0)
        expect(explosion.idleCount).toBe(1)
        // Nothing playing, nothing to step.
        expect(ticker.count).toBe(0)

        perseon.destroy()
    })

    test('destroy takes every node out of the host graph', () => {
        const ticker = new Ticker()
        const perseon = new Perseon({ ticker })
        const world = new Container()
        const explosion = perseon.createAnimation(oneShot())
        explosion.play({ parent: world })
        explosion.play({ parent: world })

        expect(world.children).toHaveLength(2)

        perseon.destroy()

        expect(world.children).toHaveLength(0)
        expect(ticker.count).toBe(0)
        expect(perseon.isDestroyed).toBe(true)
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
            particles: { texture: '__test__', lifetime: 1 },
        },
    ],
})

// `PerseonOptions.diagnostics` on the v6 backend, same contract as v8.
describe('PerseonOptions.diagnostics (v6)', () => {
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
})

// DX2: the host destroys the container a playback is mounted under; a real `Container`, destroyed.
describe('a container the host destroyed (v6)', () => {
    const endlessLong = (): ParticleAnimationOptions => ({
        formatVersion: 3,
        emitters: [{ id: 'a', emission: { rate: 10 }, particles: { texture: '__test__', lifetime: 100 } }],
    })
    let warn: MockInstance
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    })
    afterEach(() => warn.mockRestore())

    test('the render node reports hostDestroyed once its Container is destroyed', () => {
        const node = new PixiV7RenderNode(() => undefined)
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
// has to be wrapped: handed over raw, the callback would receive the delta in
// frames instead of milliseconds.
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
        const callbacks: Array<(frames: number) => void> = []
        const foreign = {
            ...pixiTickerShape,
            add: (fn: (frames: number) => void) => callbacks.push(fn),
            remove: () => {},
        }
        expect(foreign).not.toBeInstanceOf(Ticker)

        const perseon = new Perseon({ ticker: foreign as never })
        const received: number[] = []
        perseon.ticker.add((deltaMS) => received.push(deltaMS))
        callbacks.forEach((fn) => fn(0.96))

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
        const received: number[] = []

        perseon.ticker.add((deltaMS) => received.push(deltaMS))
        fake.pump(33)

        expect(received).toEqual([33])
        perseon.destroy()
    })
})

// What the other backends cannot say: on PixiJS 6 the ids a scene names live in `utils.TextureCache`.
describe('the textures a playback draws with (v6)', () => {
    const PUBLISHED_ID = '__v6_perseon_published_frame__'
    const oneParticleOf = (texture: string): ParticleAnimationOptions => ({
        formatVersion: 3,
        emitters: [{ id: 'a', emission: { count: 1 }, particles: { texture, lifetime: 5 } }],
    })

    afterEach(() => {
        delete textureCache()[PUBLISHED_ID]
        vi.restoreAllMocks()
    })

    test('a particle draws with the texture published under its id', () => {
        const published = anImage()
        v6.Texture.addToCache(published, PUBLISHED_ID)
        const ticker = new Ticker()
        const perseon = new Perseon({ ticker })
        const world = new Container()

        perseon.createAnimation(oneParticleOf(PUBLISHED_ID)).play({ parent: world })
        pump(ticker, 1)

        const [root] = world.children as Container[]
        const [sprite] = spritesUnder(root) as Sprite[]
        expect(sprite.texture).toBe(published)

        perseon.destroy()
    })

    test('an id nothing published draws an empty texture, and no request starts', () => {
        const fromURL = vi.spyOn(v6.Texture, 'fromURL')
        const ticker = new Ticker()
        const perseon = new Perseon({ ticker })
        const world = new Container()

        perseon.createAnimation(oneParticleOf('https://example.test/never-loaded.png')).play({ parent: world })
        pump(ticker, 1)

        const [root] = world.children as Container[]
        const [sprite] = spritesUnder(root) as Sprite[]
        expect(sprite.texture).toBe(Texture.EMPTY)
        expect(fromURL).not.toHaveBeenCalled()

        perseon.destroy()
    })
})
