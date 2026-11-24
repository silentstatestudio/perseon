import { describe, expect, test } from 'vitest'
import { PerseonIntegration } from './PerseonIntegration'
import { FakeRenderer, FakeTicker } from '../testing'
import type { IRenderer } from '../rendering'
import type { ParticleAnimationOptions } from '../types'

const textureSource = '__test_texture__'
const world = { name: 'world' }

const oneShot = (): ParticleAnimationOptions => ({
    formatVersion: 2,
    emitters: [{ id: 'a', emission: { count: 2 }, particles: { texture: textureSource, lifetime: 0.2 } }],
})

describe('PerseonIntegration is what every backend shares', () => {
    test('every playback of every animation shares one subscription to the host', () => {
        const upstream = new FakeTicker()
        const perseon = new PerseonIntegration(new FakeRenderer(), upstream)

        const explosion = perseon.createAnimation(oneShot())
        const sparks = perseon.createAnimation(oneShot())

        expect(upstream.callbacks).toHaveLength(0)

        explosion.play({ parent: world })
        explosion.play({ parent: world })
        sparks.play({ parent: world })

        expect(upstream.callbacks).toHaveLength(1)

        perseon.destroy()
    })

    test('destroy takes every animation and playback with it', () => {
        const renderer = new FakeRenderer()
        const perseon = new PerseonIntegration(renderer, new FakeTicker())

        perseon.createAnimation(oneShot()).play({ parent: world })
        perseon.createAnimation(oneShot()).play({ parent: world })
        expect(renderer.nodes).toHaveLength(2)

        perseon.destroy()

        expect(renderer.nodes).toHaveLength(0)
        expect(perseon.animations).toHaveLength(0)
        expect(renderer.destroyed).toBe(true)
        expect(() => perseon.createAnimation(oneShot())).toThrow(/destroyed instance/)
    })

    test('an animation the host destroys is forgotten', () => {
        const perseon = new PerseonIntegration(new FakeRenderer(), new FakeTicker())
        const explosion = perseon.createAnimation(oneShot())
        const sparks = perseon.createAnimation(oneShot())

        explosion.destroy()

        expect(perseon.animations).toEqual([sparks])

        perseon.destroy()
    })
})

/**
 * A backend for a host with no frame source of its own — the Three.js shape.
 * `ticker` is optional on `IRenderer` precisely for this, and leaving it unset
 * is what makes the integration manual.
 */
class TickerlessRenderer implements IRenderer {
    public readonly ticker = undefined
    public readonly inner = new FakeRenderer()

    createRootNode() {
        return this.inner.createRootNode()
    }
    resolveTexture(source: unknown) {
        return this.inner.resolveTexture(source)
    }
    clearTextureCache() {
        this.inner.clearTextureCache()
    }
    destroy() {
        this.inner.destroy()
    }
}

/**
 * The case the class-per-integration design was argued from: the dev owns the
 * loop and steps the world themselves. This is the whole of what such a backend
 * has to write.
 */
class ManualPerseon extends PerseonIntegration {
    constructor() {
        super(new TickerlessRenderer())
    }

    /** What the host calls from its own animation loop. */
    public update(deltaMS: number) {
        this._update(deltaMS)
    }
}

describe('a host that has no ticker', () => {
    test('drives its animations from its own loop', () => {
        const perseon = new ManualPerseon()
        const playback = perseon.createAnimation(oneShot()).play({ parent: world })

        // Nothing has been stepped: without a ticker, no frame arrives on its own.
        expect(playback.numberOfParticles).toBe(0)

        perseon.update(100)
        expect(playback.numberOfParticles).toBe(2)

        // And the rest of the model is untouched by where frames come from:
        // the particles age out and the pool takes the playback back.
        perseon.update(1000)
        perseon.update(500)
        expect(playback.numberOfParticles).toBe(0)
        expect(perseon.animations[0].idleCount).toBe(1)

        perseon.destroy()
    })

    // A backend author who forgets to pass a ticker must not silently get one
    // of these: the renderer has a ticker, so the integration uses it.
    test('a renderer that has a ticker is never manual, passed one or not', () => {
        const renderer = new FakeRenderer()
        const perseon = new (class extends PerseonIntegration {
            public update(deltaMS: number) {
                this._update(deltaMS)
            }
        })(renderer)

        const playback = perseon.createAnimation(oneShot()).play({ parent: world })

        perseon.update(100)
        expect(playback.numberOfParticles).toBe(0)

        renderer.ticker.pump(100)
        expect(playback.numberOfParticles).toBe(2)

        perseon.destroy()
    })

    // The mirror image: an integration built over a host ticker must not also be
    // steppable by hand, or the world runs at double speed for that frame.
    test('a ticker-driven integration ignores a manual step', () => {
        const upstream = new FakeTicker()
        const perseon = new (class extends PerseonIntegration {
            public update(deltaMS: number) {
                this._update(deltaMS)
            }
        })(new FakeRenderer(), upstream)

        const playback = perseon.createAnimation(oneShot()).play({ parent: world })

        perseon.update(100)
        expect(playback.numberOfParticles).toBe(0)

        upstream.pump(100)
        expect(playback.numberOfParticles).toBe(2)

        perseon.destroy()
    })
})

/**
 * The other case that breaks a generic host bag: Canvas 2D has no scene graph,
 * so there is no container to mount under. The parent type is the renderer's to
 * declare, so such a backend declares that it has none.
 */
describe('a host that has no scene graph', () => {
    test('mounts an animation with no container', () => {
        // Typed as a renderer whose parent is nothing at all: what a Canvas 2D
        // backend would declare, since it draws into a context rather than
        // attaching to a graph.
        const renderer: IRenderer<undefined> = new FakeRenderer()
        const perseon = new PerseonIntegration<undefined>(renderer, new FakeTicker())

        const playback = perseon.createAnimation(oneShot()).play({ parent: undefined, x: 10, y: 20 })

        expect(playback.x).toBe(10)
        expect(playback.isRunning).toBe(true)

        perseon.destroy()
    })
})
