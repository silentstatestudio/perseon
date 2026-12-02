import type Phaser from 'phaser'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { IParticleVisualState } from '../core/rendering'
import type { ParticleAnimationOptions } from '../core/types'
import { Perseon } from './Perseon'
import { PhaserParticleAtlas } from './PhaserParticleAtlas'
import { PhaserParticleGroup } from './PhaserParticleGroup'
import type { PhaserTextureRef } from './PhaserTextureRef'
import { atlasJson, loadedImage } from './phaserTestSupport'
import { bootWorld } from './phaserWorld'

/**
 * A whole effect, from the public API to Phaser: an animation of the engine loaded with `createAnimation`, played in
 * a scene of real Phaser, stepped for a second and a half, with the state of every image checked against the state
 * of the engine's particle it stands for, frame by frame. Run against Phaser 4 and Phaser 3 by the two projects
 * of `vitest.workspace.ts`.
 *
 * The engine's particles are not reachable from outside a playback, so they are collected where the engine hands
 * them over: the calls it makes to the group. That also gives the draw order the engine asked for, which is what
 * the images in the container have to be in.
 */
const SPARKS: ParticleAnimationOptions = {
    formatVersion: 3,
    emitters: [
        {
            id: 'sparks',
            emission: { count: 6 },
            particles: {
                texture: 'spark',
                lifetime: 1.2,
                kinetics: {
                    position: { center: { x: 0, y: 0 }, radius: 10 },
                    velocity: { angle: { min: 0, max: 6.28 }, magnitude: { min: 40, max: 90 } },
                },
                scale: { value: { x: { min: 0.5, max: 1.5 }, y: { min: 0.5, max: 1.5 } } },
                rotation: { value: { min: 0, max: 3 }, velocity: { min: 1, max: 2 } },
                alpha: {
                    value: {
                        sourceParameterId: 'lifeProgress',
                        transferFunction: {
                            points: [
                                { x: 0, y: 1 },
                                { x: 1, y: 0.2 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
                color: {
                    value: {
                        sourceParameterId: 'lifeProgress',
                        stops: [
                            [0, 0xffcc00],
                            [1, 0xff3300],
                        ],
                    },
                },
            },
        },
    ],
}

/** What the engine has handed the group: its live particles in draw order, kept up to date from the group's own calls. */
function followTheEngine(): { live: IParticleVisualState[] } {
    const live: IParticleVisualState[] = []
    const add = PhaserParticleGroup.prototype.addParticle
    const remove = PhaserParticleGroup.prototype.removeParticle
    const removeAll = PhaserParticleGroup.prototype.removeAll
    vi.spyOn(PhaserParticleGroup.prototype, 'addParticle').mockImplementation(function (
        this: PhaserParticleGroup,
        particle: IParticleVisualState,
        index: number,
    ) {
        live.splice(index, 0, particle)
        add.call(this, particle, index)
    })
    vi.spyOn(PhaserParticleGroup.prototype, 'removeParticle').mockImplementation(function (
        this: PhaserParticleGroup,
        particle: IParticleVisualState,
    ) {
        const at = live.indexOf(particle)
        if (at >= 0) live.splice(at, 1)
        remove.call(this, particle)
    })
    vi.spyOn(PhaserParticleGroup.prototype, 'removeAll').mockImplementation(function (this: PhaserParticleGroup) {
        live.length = 0
        removeAll.call(this)
    })
    return { live }
}

type Image = Phaser.GameObjects.Image

/** The root container of the playback mounted last in `host`. It stays alive when the pool unmounts it, so it can be read after the playback ended. */
const rootIn = (host: Phaser.GameObjects.Container): Phaser.GameObjects.Container =>
    host.list[host.list.length - 1] as Phaser.GameObjects.Container

/** The images of the one group of the one emitter under `root`, in the order of the container. */
const groupImages = (root: Phaser.GameObjects.Container): Image[] => {
    const emitter = root.list[0] as Phaser.GameObjects.Container
    return (emitter.list[0] as Phaser.GameObjects.Container).list as Image[]
}

describe('a whole effect in a Phaser scene', () => {
    afterEach(() => vi.restoreAllMocks())

    test('every image mirrors the engine particle it stands for, in the order the engine drew them, every frame', async () => {
        const world = await bootWorld()
        new PhaserParticleAtlas(world.scene).load(loadedImage(32, 16), atlasJson({ spark: [16, 16], ember: [8, 8] }))
        const spark = world.renderer.resolveTexture('spark') as PhaserTextureRef
        const { live } = followTheEngine()
        const perseon = new Perseon({ scene: world.scene })
        const playback = perseon.createAnimation(SPARKS).play({ parent: world.host, x: 100, y: 50 })
        const root = rootIn(world.host)
        let seen = 0

        for (let frame = 0; frame < 30; frame += 1) {
            world.step(1, 50)

            const images = groupImages(root)
            expect(live.length).toBe(playback.numberOfParticles)
            seen = Math.max(seen, live.length)
            live.forEach((particle, index) => {
                const image = images[index]
                expect(image.visible, `frame ${frame} image ${index}`).toBe(true)
                expect([image.x, image.y], `position, frame ${frame} image ${index}`).toEqual([particle.x, particle.y])
                expect([image.scaleX, image.scaleY]).toEqual([particle.scaleX, particle.scaleY])
                // Phaser stores a rotation wrapped to [-π, π), with the rounding of that wrap: the same angle.
                expect(Math.cos(image.rotation)).toBeCloseTo(Math.cos(particle.rotation), 9)
                expect(Math.sin(image.rotation)).toBeCloseTo(Math.sin(particle.rotation), 9)
                expect(image.alpha).toBeCloseTo(particle.alpha, 5)
                expect(image.tintTopLeft).toBe(particle.tint)
                expect([image.originX, image.originY]).toEqual([particle.anchorX, particle.anchorY])
                expect(image.frame === spark.frame, 'frame').toBe(true)
            })
            // Whatever the engine does not hold is not drawn.
            expect(images.slice(live.length).every((image) => !image.visible)).toBe(true)
        }

        expect(seen).toBe(6)
        // The effect has ended: 1.2 s of life against 1.5 s of steps, and the playback went back to the pool.
        expect(playback.numberOfParticles).toBe(0)
        expect(live.length).toBe(0)
        perseon.destroy()
    })

    test('the particles really change: position, scale, rotation, alpha and tint are not the ones they were born with', async () => {
        const world = await bootWorld()
        new PhaserParticleAtlas(world.scene).load(loadedImage(32, 16), atlasJson({ spark: [16, 16] }))
        const perseon = new Perseon({ scene: world.scene })
        perseon.createAnimation(SPARKS).play({ parent: world.host })
        const root = rootIn(world.host)
        world.step(1, 50)
        const first = groupImages(root)
            .slice(0, 6)
            .map((image) => [image.x, image.y, image.rotation, image.alpha, image.tintTopLeft])

        world.step(10, 50)

        const later = groupImages(root)
            .slice(0, 6)
            .map((image) => [image.x, image.y, image.rotation, image.alpha, image.tintTopLeft])
        for (let index = 0; index < 6; index += 1) {
            expect(later[index][0], `x of ${index}`).not.toBe(first[index][0])
            expect(later[index][2], `rotation of ${index}`).not.toBe(first[index][2])
            expect(later[index][3], `alpha of ${index}`).toBeLessThan(first[index][3])
            expect(later[index][4], `tint of ${index}`).not.toBe(first[index][4])
        }
        perseon.destroy()
    })

    test('replays from the pool, in the same images, and draws the same again', async () => {
        const world = await bootWorld()
        new PhaserParticleAtlas(world.scene).load(loadedImage(32, 16), atlasJson({ spark: [16, 16] }))
        const perseon = new Perseon({ scene: world.scene })
        const animation = perseon.createAnimation(SPARKS)
        animation.play({ parent: world.host })
        world.step(40, 50)
        expect(animation.idleCount).toBe(1)

        animation.play({ parent: world.host })
        world.step(1, 50)

        const images = groupImages(rootIn(world.host))
        expect(images.filter((image) => image.visible).length).toBe(6)
        expect(images.length).toBe(6)
        perseon.destroy()
    })
})

/** A stream: particles born ten times a second, each living 0.35 s, so births and deaths interleave on every step. */
const STREAM: ParticleAnimationOptions = {
    formatVersion: 3,
    emitters: [
        {
            id: 'stream',
            emission: { rate: 40 },
            particles: {
                texture: { textures: ['f0', 'f1', 'f2'], animationFPS: 20 },
                lifetime: { min: 0.2, max: 0.5 },
                kinetics: { velocity: { angle: { min: 0, max: 6.28 }, magnitude: { min: 20, max: 60 } } },
                rotation: { value: { min: 0, max: 3 }, velocity: { min: 1, max: 2 } },
            },
        },
    ],
}

describe('a stream with a sprite sheet in a Phaser scene', () => {
    afterEach(() => vi.restoreAllMocks())

    test('every image mirrors its particle, frame of the sheet included, while particles are born and die each step', async () => {
        const world = await bootWorld()
        // A trimmed frame among them: the image is as large as the untrimmed one.
        new PhaserParticleAtlas(world.scene).load(
            loadedImage(64, 16),
            atlasJson(
                { f0: [16, 16] },
                {
                    frames: {
                        f0: { frame: { x: 0, y: 0, w: 16, h: 16 } },
                        f1: { frame: { x: 16, y: 0, w: 8, h: 16 } },
                        f2: {
                            frame: { x: 24, y: 0, w: 8, h: 8 },
                            trimmed: true,
                            sourceSize: { w: 16, h: 16 },
                            spriteSourceSize: { x: 4, y: 4, w: 8, h: 8 },
                        },
                    },
                },
            ),
        )
        const { live } = followTheEngine()
        const perseon = new Perseon({ scene: world.scene })
        const playback = perseon.createAnimation(STREAM).play({ parent: world.host })
        const root = rootIn(world.host)
        const framesSeen = new Set<string>()
        let most = 0

        for (let frame = 0; frame < 40; frame += 1) {
            world.step(1, 50)

            const images = groupImages(root)
            expect(live.length).toBe(playback.numberOfParticles)
            most = Math.max(most, live.length)
            live.forEach((particle, index) => {
                const image = images[index]
                const texture = particle.texture as PhaserTextureRef
                expect(image.visible, `frame ${frame} image ${index}`).toBe(true)
                expect([image.x, image.y], `position, frame ${frame} image ${index}`).toEqual([particle.x, particle.y])
                expect(Math.cos(image.rotation)).toBeCloseTo(Math.cos(particle.rotation), 9)
                expect(image.frame === texture.frame, `frame of the sheet, frame ${frame} image ${index}`).toBe(true)
                expect([image.width, image.height]).toEqual([texture.width, texture.height])
                expect([image.originX, image.originY]).toEqual([particle.anchorX, particle.anchorY])
                framesSeen.add(image.frame.name)
            })
            expect(images.slice(live.length).every((image) => !image.visible)).toBe(true)
        }

        expect(most).toBeGreaterThan(5)
        expect([...framesSeen].sort()).toEqual(['f0', 'f1', 'f2'])
        perseon.destroy()
    })
})
