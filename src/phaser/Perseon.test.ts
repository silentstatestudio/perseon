import type Phaser from 'phaser'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { FakeTicker } from '../core/testing'
import type { ParticleAnimationOptions } from '../core/types'
import type { PlaybackFinishedResult } from '../core/simulation/PlaybackInstance'
import { Perseon } from './Perseon'
import { PhaserRenderer } from './PhaserRenderer'
import { addGameTexture } from './phaserTestSupport'
import { bootWorld, type World } from './phaserWorld'

/**
 * The Phaser integration end to end, against a real Phaser scene (see `vitest.workspace.ts`: the `phaser` project
 * runs Phaser 4 and `phaser-v3` runs Phaser 3, with this same file). Everything above the renderer is shared with the
 * PixiJS adapters and asserted there; what this file is for is that the shared engine reaches the Phaser draw path:
 * one subscription to the scene clock, particles that appear as images, a pool that takes the playback back when
 * they die, and an integration that lives as long as its scene does.
 *
 * A one-shot effect of two particles that live 0.2 s, played in 100 ms frames, which is what the PixiJS
 * integration tests use.
 */
const oneShot = (): ParticleAnimationOptions => ({
    formatVersion: 3,
    emitters: [{ id: 'a', emission: { count: 2 }, particles: { texture: 'spark', lifetime: 0.2 } }],
})

const endless = (): ParticleAnimationOptions => ({
    formatVersion: 3,
    emitters: [{ id: 'a', emission: { rate: 10 }, particles: { texture: 'spark', lifetime: 100 } }],
})

/** The images one playback has on the scene: root, one container per emitter, one per layer, the images. */
const imagesUnder = (root: Phaser.GameObjects.Container): Phaser.GameObjects.Image[] =>
    root.list
        .flatMap((emitterNode) => (emitterNode as Phaser.GameObjects.Container).list)
        .flatMap((group) => (group as Phaser.GameObjects.Container).list) as Phaser.GameObjects.Image[]

const shown = (root: Phaser.GameObjects.Container): number => imagesUnder(root).filter((image) => image.visible).length

const lastOf = (container: Phaser.GameObjects.Container): Phaser.GameObjects.Container =>
    container.list[container.list.length - 1] as Phaser.GameObjects.Container

/** A world that has a texture for the effects to use, and a Perseon over its scene. */
async function setup(): Promise<World & { perseon: Perseon }> {
    const world = await bootWorld()
    addGameTexture(world.scene, 'spark', 16, 16)
    return Object.assign(world, { perseon: new Perseon({ scene: world.scene }) })
}

describe('Perseon for Phaser', () => {
    test('builds its own renderer over the scene it was given', async () => {
        const { perseon } = await setup()

        expect(perseon.renderer).toBeInstanceOf(PhaserRenderer)
        expect(perseon.isDestroyed).toBe(false)
    })

    test('the ticker is one subscription to the scene clock, whoever subscribes to the shared one', async () => {
        const { perseon, scene, step } = await setup()
        const before = scene.sys.events.listenerCount('postupdate')
        const deltas: number[] = []

        perseon.ticker.add((deltaMS) => deltas.push(deltaMS))
        perseon.ticker.add(() => undefined)

        expect(scene.sys.events.listenerCount('postupdate')).toBe(before + 1)
        step(1, 40)
        expect(deltas).toEqual([40])

        perseon.destroy()
        expect(scene.sys.events.listenerCount('postupdate')).toBe(before)
    })

    test('compiles animations and lets go of the ones the host destroys', async () => {
        const { perseon } = await setup()

        const explosion = perseon.createAnimation(oneShot())
        const sparks = perseon.createAnimation(oneShot())
        expect(perseon.animations).toHaveLength(2)

        explosion.destroy()
        expect(perseon.animations).toEqual([sparks])

        perseon.destroy()
        expect(perseon.animations).toHaveLength(0)
        expect(() => perseon.createAnimation(oneShot())).toThrow(/destroyed instance/)
    })

    test('a playback puts real Phaser images under the container it was given, and moves them with the scene clock', async () => {
        const { perseon, host, step } = await setup()
        const explosion = perseon.createAnimation(oneShot())

        const playback = explosion.play({ parent: host, x: 30, y: -10 })
        step(1, 100)

        const root = lastOf(host)
        expect([root.x, root.y]).toEqual([30, -10])
        expect(playback.numberOfParticles).toBe(2)
        expect(shown(root)).toBe(2)
        for (const image of imagesUnder(root)) expect(image.type).toBe('Image')
    })

    test('a playback can be played on the scene itself', async () => {
        const { perseon, scene, step } = await setup()
        const before = scene.sys.displayList.length

        perseon.createAnimation(oneShot()).play({ parent: scene })
        step(1, 100)

        expect(scene.sys.displayList.length).toBe(before + 1)
    })

    test('the images go when the particles do, and the pool takes the playback back', async () => {
        const { perseon, host, step } = await setup()
        const explosion = perseon.createAnimation(oneShot())
        const playback = explosion.play({ parent: host })
        const root = lastOf(host)
        step(1, 100)
        expect(shown(root)).toBe(2)

        // Run it out: 0.2 s of lifetime against 100 ms frames.
        step(5, 100)

        expect(playback.numberOfParticles).toBe(0)
        expect(shown(root)).toBe(0)
        expect(explosion.idleCount).toBe(1)
        // The pool keeps its images for the next play, which finds the host as it was left.
        expect(host.list.length).toBe(0)
    })

    test('playing again after the pool took it back puts the images back, from the same ones', async () => {
        const { perseon, host, step } = await setup()
        const explosion = perseon.createAnimation(oneShot())
        explosion.play({ parent: host })
        step(8, 100)
        expect(explosion.idleCount).toBe(1)

        const again = explosion.play({ parent: host })
        step(1, 100)

        expect(again.numberOfParticles).toBe(2)
        expect(shown(lastOf(host))).toBe(2)
        expect(host.list.length).toBe(1)
    })

    test('destroy takes every root out of the host graph and off the scene clock', async () => {
        const { perseon, host, scene } = await setup()
        const before = scene.sys.events.listenerCount('postupdate')
        const explosion = perseon.createAnimation(oneShot())
        explosion.play({ parent: host })
        explosion.play({ parent: host })
        expect(host.list.length).toBe(2)

        perseon.destroy()

        expect(host.list.length).toBe(0)
        expect(scene.sys.events.listenerCount('postupdate')).toBe(before)
        expect(perseon.isDestroyed).toBe(true)
    })

    test('destroy is idempotent', async () => {
        const { perseon } = await setup()

        perseon.destroy()

        expect(() => perseon.destroy()).not.toThrow()
    })
})

describe('Perseon with a clock of the host', () => {
    test('uses the ticker it is given instead of the scene clock', async () => {
        const world = await bootWorld()
        addGameTexture(world.scene, 'spark', 16, 16)
        const before = world.scene.sys.events.listenerCount('postupdate')
        const ticker = new FakeTicker()
        const perseon = new Perseon({ scene: world.scene, ticker })
        const playback = perseon.createAnimation(oneShot()).play({ parent: world.host })

        ticker.pump(100)
        world.step(3, 100)

        expect(playback.numberOfParticles).toBe(2)
        expect(shown(lastOf(world.host))).toBe(2)
        expect(world.scene.sys.events.listenerCount('postupdate')).toBe(before)

        ticker.pump(100)
        ticker.pump(100)
        ticker.pump(100)
        expect(playback.numberOfParticles).toBe(0)
        perseon.destroy()
    })
})

describe('PerseonOptions.diagnostics (Phaser)', () => {
    afterEach(() => vi.restoreAllMocks())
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
                particles: { texture: 'spark', lifetime: 1 },
            },
        ],
    })
    const build = async (diagnostics?: 'warn' | 'throw' | 'silent'): Promise<Perseon> => {
        const { scene } = await bootWorld()
        return new Perseon({ scene, ...(diagnostics && { diagnostics }) })
    }

    test("is 'warn' by default: one warning with the Perseon - prefix, and the animation is created", async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const perseon = await build()

        expect(() => perseon.createAnimation(unresolved())).not.toThrow()
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - .*does-not-exist/)
    })

    test("'silent' creates the animation and says nothing", async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const perseon = await build('silent')

        expect(() => perseon.createAnimation(unresolved())).not.toThrow()
        expect(warn).not.toHaveBeenCalled()
    })

    test("'throw' turns the misuse into an error and prints nothing", async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const perseon = await build('throw')

        expect(() => perseon.createAnimation(unresolved())).toThrow(/^Perseon - .*does-not-exist/)
        expect(warn).not.toHaveBeenCalled()
    })
})

// The host destroys the container a playback is mounted under; a real Container, destroyed.
describe('a container the host destroyed (Phaser)', () => {
    test("the session ends with onFinished({ reason: 'hostDestroyed' }) and the instance is destroyed, not pooled", async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const { perseon, host, step } = await setup()
        const animation = perseon.createAnimation(endless())
        const playback = animation.play({ parent: host })
        const results: PlaybackFinishedResult[] = []
        playback.onFinished((result) => results.push(result))
        step(2, 100)

        host.destroy()
        step(1, 100)

        expect(results).toEqual([{ reason: 'hostDestroyed' }])
        expect(playback.alive).toBe(false)
        expect(animation.idleCount).toBe(0)
        expect(animation.playbacks).toHaveLength(0)
        expect(warn).toHaveBeenCalled()
        warn.mockRestore()
    })

    test('the next play() builds a new instance that draws under a live container', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const { perseon, host, scene, step } = await setup()
        const animation = perseon.createAnimation(endless())
        const first = animation.play({ parent: host })
        step(2, 100)
        host.destroy()
        step(1, 100)

        const fresh = scene.add.container(0, 0)
        const second = animation.play({ parent: fresh })
        step(2, 100)

        expect(second).not.toBe(first)
        expect(second.alive).toBe(true)
        expect(fresh.list.length).toBe(1)
        expect(second.numberOfParticles).toBeGreaterThan(0)
        warn.mockRestore()
    })
})

describe('Perseon lives as long as its scene', () => {
    const watched = (world: World): Record<string, number> => ({
        postupdate: world.scene.sys.events.listenerCount('postupdate'),
        shutdown: world.scene.sys.events.listenerCount('shutdown'),
        destroy: world.scene.sys.events.listenerCount('destroy'),
    })

    // Phaser's own systems listen to `shutdown` once, so the scene has fewer listeners after it: the
    // comparison is with a scene of another game that was stopped the same way, without a Perseon.
    test('is destroyed when the scene shuts down, and leaves no listener on it', async () => {
        const world = await bootWorld()
        const bare = await bootWorld()
        const perseon = new Perseon({ scene: world.scene })
        perseon.createAnimation(oneShot()).play({ parent: world.scene })
        world.step(1, 100)

        for (const stopped of [world, bare]) {
            stopped.scene.scene.stop()
            stopped.step(2)
        }

        expect(perseon.isDestroyed).toBe(true)
        expect(watched(world)).toEqual(watched(bare))
    })

    test('is destroyed when the scene is destroyed, with the game', async () => {
        const world = await bootWorld()
        const perseon = new Perseon({ scene: world.scene })

        world.destroy()

        expect(perseon.isDestroyed).toBe(true)
    })

    test('a destroy of its own stops listening to the life of the scene, and the scene shutting down later does nothing', async () => {
        const world = await bootWorld()
        const before = watched(world)
        const perseon = new Perseon({ scene: world.scene })

        perseon.destroy()

        expect(watched(world)).toEqual(before)
        world.scene.scene.stop()
        expect(() => world.step(2)).not.toThrow()
    })

    test('the playbacks it had are destroyed with it: nothing of them is left on the scene', async () => {
        const world = await bootWorld()
        const perseon = new Perseon({ scene: world.scene })
        const before = world.scene.sys.displayList.length
        perseon.createAnimation(endless()).play({ parent: world.scene })
        world.step(1, 100)
        expect(world.scene.sys.displayList.length).toBe(before + 1)

        perseon.destroy()

        expect(world.scene.sys.displayList.length).toBe(before)
    })
})
