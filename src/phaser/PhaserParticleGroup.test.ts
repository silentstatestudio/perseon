import type Phaser from 'phaser'
import { describe, expect, test } from 'vitest'
import { BLEND_MODE_CATALOG } from '../core/rendering'
import type { IParticleVisualState, ITextureRef } from '../core/rendering'
import { PHASER_BLEND_MODES } from './blendModes'
import { PhaserParticleAtlas } from './PhaserParticleAtlas'
import type { PhaserTextureRef } from './PhaserTextureRef'
import { addGameTexture, atlasJson, loadedImage, particleOf } from './phaserTestSupport'
import { ALL_DYNAMIC, NONE_DYNAMIC, aGroup, bootWorld, type World } from './phaserWorld'

/**
 * The draw path against real Phaser `Image`s in a real `Container`, which is all that is in the group: one
 * container per layer, one image per particle. Reached the way the engine reaches it, through a node of the
 * renderer, and read the way the game would see it: the images in `container.list`, in draw order.
 *
 * Two facts of Phaser shape every test here. `Container.remove` puts the child it removes back on the scene's
 * display list and keeps a `destroy` listener on it (see `phaserContainerRemove.test.ts`), so a particle's image
 * is added to the container once and **never leaves it**: after a `syncFrame` the live ones are the first `size`
 * entries of the list, in draw order, and the ones held in reserve come after them, hidden. Between two syncs a
 * removed particle's image is only hidden, where it was (removals are compacted once per frame), so what is drawn,
 * the visible images in list order, is in order at every moment. And `setFrame` replaces the origin of an image
 * whose frame has a pivot of its own, so the anchor is written again after a frame change.
 *
 * Phaser objects are compared through booleans, counts and fields: a failed matcher on one prints the whole game.
 */
type Image = Phaser.GameObjects.Image

const sparkTexture = (world: World, key = 'spark', size = 16): ITextureRef => {
    addGameTexture(world.scene, key, size, size)
    return world.renderer.resolveTexture(key)
}

const xs = (images: Image[], count: number): number[] => images.slice(0, count).map((image) => image.x)
/** What is drawn: the x of each visible image, in list order. */
const drawn = (images: Image[]): number[] => images.filter((image) => image.visible).map((image) => image.x)
const onSceneList = (world: World, image: Image): boolean => world.scene.sys.displayList.list.includes(image)

describe('a particle becomes an image of the container of its group', () => {
    test('the image is a Phaser Image inside the group container, not on the display list of the scene', async () => {
        const world = await bootWorld()
        const { group, images } = aGroup(world)

        group.addParticle(particleOf(sparkTexture(world)), 0)

        expect(group.size).toBe(1)
        expect(images().length).toBe(1)
        expect(images()[0].type).toBe('Image')
        expect(onSceneList(world, images()[0])).toBe(false)
    })

    test('an image goes in at the index it was given: front, back and in between', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const { group, images } = aGroup(world)

        group.addParticle(particleOf(texture, { x: 1 }), 0)
        group.addParticle(particleOf(texture, { x: 3 }), 1)
        group.addParticle(particleOf(texture, { x: 2 }), 1)
        group.addParticle(particleOf(texture, { x: 0 }), 0)
        group.addParticle(particleOf(texture, { x: 4 }), 4)

        expect(group.size).toBe(5)
        expect(xs(images(), 5)).toEqual([0, 1, 2, 3, 4])
    })

    test('a group is created visible and shows or hides all its images through its container', async () => {
        const world = await bootWorld()
        const { group, container } = aGroup(world)
        group.addParticle(particleOf(sparkTexture(world)), 0)

        expect(group.visible).toBe(true)
        expect(container.visible).toBe(true)

        group.visible = false
        expect(container.visible).toBe(false)
        expect(group.visible).toBe(false)
        expect(group.size).toBe(1)

        group.visible = true
        expect(container.visible).toBe(true)
    })

    test('a hidden group still takes particles and syncs them', async () => {
        const world = await bootWorld()
        const { group, images } = aGroup(world)
        const particle = particleOf(sparkTexture(world), { x: 1 })
        group.addParticle(particle, 0)
        group.visible = false

        particle.x = 9
        group.syncFrame()

        expect(images()[0].x).toBe(9)
    })

    // The backend slot holds the particle's image, so a removal finds it without a search.
    test('the particle holds its image in its backend slot while it is drawn, and not after it is removed', async () => {
        const world = await bootWorld()
        const { group, images } = aGroup(world)
        const particle = particleOf(sparkTexture(world))

        group.addParticle(particle, 0)
        expect(particle.renderHandle === images()[0]).toBe(true)

        group.removeParticle(particle)
        expect(particle.renderHandle === undefined).toBe(true)
    })

    test('a particle whose slot holds an image of another group is ignored by this one', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const first = aGroup(world)
        const second = aGroup(world)
        const particle = particleOf(texture)
        first.group.addParticle(particle, 0)

        second.group.removeParticle(particle)

        expect(first.group.size).toBe(1)
        expect(first.images()[0].visible).toBe(true)
    })
})

describe('every property of the particle reaches its image', () => {
    test('on add, all of them are written, whatever the layer declared dynamic', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world, 'spark', 16)
        const { group, images } = aGroup(world, { dynamicProperties: NONE_DYNAMIC })

        group.addParticle(
            particleOf(texture, {
                x: 10,
                y: -20,
                scaleX: 2,
                scaleY: 3,
                rotation: 1.5,
                alpha: 0.25,
                tint: 0xff8040,
                anchorX: 0.2,
                anchorY: 0.7,
            }),
            0,
        )

        const image = images()[0]
        expect([image.x, image.y]).toEqual([10, -20])
        expect([image.scaleX, image.scaleY]).toEqual([2, 3])
        expect(image.rotation).toBe(1.5)
        expect(image.alpha).toBeCloseTo(0.25, 5)
        expect(image.tintTopLeft).toBe(0xff8040)
        expect([image.originX, image.originY]).toEqual([0.2, 0.7])
        expect(image.visible).toBe(true)
        expect(image.frame === (texture as PhaserTextureRef).frame).toBe(true)
    })

    test('when everything is dynamic, a later sync copies every change', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const { group, images } = aGroup(world, { dynamicProperties: ALL_DYNAMIC })
        const particle = particleOf(texture)
        group.addParticle(particle, 0)

        Object.assign(particle, {
            x: 5,
            y: 6,
            scaleX: 0.5,
            scaleY: 1.5,
            rotation: -1,
            alpha: 0.5,
            tint: 0x112233,
            anchorX: 0,
            anchorY: 1,
        })
        group.syncFrame()

        const image = images()[0]
        expect([image.x, image.y, image.scaleX, image.scaleY, image.rotation]).toEqual([5, 6, 0.5, 1.5, -1])
        expect(image.alpha).toBeCloseTo(0.5, 5)
        expect(image.tintTopLeft).toBe(0x112233)
        expect([image.originX, image.originY]).toEqual([0, 1])
    })

    test('position is synced on every step, even when nothing else is dynamic', async () => {
        const world = await bootWorld()
        const { group, images } = aGroup(world, { dynamicProperties: NONE_DYNAMIC })
        const particle = particleOf(sparkTexture(world))
        group.addParticle(particle, 0)

        Object.assign(particle, { x: 7, y: 8 })
        group.syncFrame()

        expect([images()[0].x, images()[0].y]).toEqual([7, 8])
    })

    // The layer said it would not change them, so the group does not look: what was written on add is what stays.
    test('what the layer declared static is not rewritten by a sync', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const other = sparkTexture(world, 'other', 8)
        const { group, images } = aGroup(world, { dynamicProperties: NONE_DYNAMIC })
        const particle = particleOf(texture, { scaleX: 2, rotation: 1, alpha: 0.5, tint: 0x123456 })
        group.addParticle(particle, 0)

        Object.assign(particle, {
            scaleX: 4,
            scaleY: 4,
            rotation: 2,
            alpha: 1,
            tint: 0xffffff,
            anchorX: 0,
            texture: other,
        })
        group.syncFrame()

        const image = images()[0]
        expect([image.scaleX, image.scaleY, image.rotation]).toEqual([2, 1, 1])
        expect(image.alpha).toBeCloseTo(0.5, 5)
        expect(image.tintTopLeft).toBe(0x123456)
        expect(image.originX).toBe(0.5)
        expect(image.frame.texture.key).toBe('spark')
    })

    test.each([
        ['vertex', { vertex: true }],
        ['rotation', { rotation: true }],
        ['color', { color: true }],
        ['uvs', { uvs: true }],
    ] as const)(
        'declaring only %s dynamic makes that group of properties change, and no other',
        async (_name, flag) => {
            const world = await bootWorld()
            const texture = sparkTexture(world)
            const other = sparkTexture(world, 'other', 8)
            const { group, images } = aGroup(world, { dynamicProperties: { ...NONE_DYNAMIC, ...flag } })
            const particle = particleOf(texture)
            group.addParticle(particle, 0)

            Object.assign(particle, {
                scaleX: 3,
                scaleY: 3,
                anchorX: 0.1,
                anchorY: 0.1,
                rotation: 2,
                alpha: 0.5,
                tint: 0x00ff00,
                texture: other,
            })
            group.syncFrame()

            const image = images()[0]
            const changed = {
                vertex: image.scaleX === 3 && image.originX === 0.1,
                rotation: image.rotation === 2,
                color: image.tintTopLeft === 0x00ff00 && Math.abs(image.alpha - 0.5) < 1e-5,
                uvs: image.frame.texture.key === 'other',
            }
            expect(changed).toEqual({
                vertex: 'vertex' in flag,
                rotation: 'rotation' in flag,
                color: 'color' in flag,
                uvs: 'uvs' in flag,
            })
        },
    )

    test('a sync that changes nothing leaves the image as it is', async () => {
        const world = await bootWorld()
        const { group, images } = aGroup(world)
        group.addParticle(particleOf(sparkTexture(world), { x: 3, alpha: 0.5, tint: 0x336699 }), 0)
        const read = (image: Image): number[] => [
            image.x,
            image.y,
            image.scaleX,
            image.scaleY,
            image.rotation,
            image.originX,
            image.originY,
        ]
        const before = read(images()[0])

        group.syncFrame()
        group.syncFrame()

        expect(read(images()[0])).toEqual(before)
        expect(images()[0].tintTopLeft).toBe(0x336699)
    })
})

describe('changing the frame of a particle', () => {
    const atlasWorld = async (): Promise<{
        world: World
        wide: ITextureRef
        narrow: ITextureRef
        pivoted: ITextureRef
    }> => {
        const world = await bootWorld()
        new PhaserParticleAtlas(world.scene).load(
            loadedImage(64, 16),
            atlasJson(
                { wide: [32, 16], narrow: [8, 16] },
                {
                    frames: {
                        wide: { frame: { x: 0, y: 0, w: 32, h: 16 } },
                        narrow: { frame: { x: 32, y: 0, w: 8, h: 16 } },
                        // A frame with a pivot of its own, which Phaser would make the origin of the image.
                        pivoted: { frame: { x: 40, y: 0, w: 16, h: 16 }, pivot: { x: 0.9, y: 0.9 } },
                    },
                },
            ),
        )
        const resolve = (id: string): ITextureRef => world.renderer.resolveTexture(id)
        return { world, wide: resolve('wide'), narrow: resolve('narrow'), pivoted: resolve('pivoted') }
    }

    test('draws the new frame, at its size, with the anchor the particle has', async () => {
        const { world, wide, narrow } = await atlasWorld()
        const { group, images } = aGroup(world)
        const particle = particleOf(wide, { anchorX: 0.2, anchorY: 0.7 })
        group.addParticle(particle, 0)

        particle.texture = narrow
        group.syncFrame()

        const image = images()[0]
        expect(image.frame.name).toBe('narrow')
        expect([image.width, image.height]).toEqual([8, 16])
        expect([image.originX, image.originY]).toEqual([0.2, 0.7])
        expect(image.displayOriginX).toBeCloseTo(0.2 * 8, 5)
        expect(image.displayOriginY).toBeCloseTo(0.7 * 16, 5)
    })

    test('a frame with a pivot of its own does not replace the anchor of the particle', async () => {
        const { world, wide, pivoted } = await atlasWorld()
        const { group, images } = aGroup(world)
        const particle = particleOf(wide, { anchorX: 0.2, anchorY: 0.7 })
        group.addParticle(particle, 0)
        // The precondition of the test: Phaser does have a pivot to impose on the image.
        expect((pivoted as PhaserTextureRef).frame.customPivot).toBe(true)

        particle.texture = pivoted
        group.syncFrame()

        const image = images()[0]
        expect(image.frame.name).toBe('pivoted')
        expect([image.originX, image.originY]).toEqual([0.2, 0.7])
        expect(image.displayOriginX).toBeCloseTo(0.2 * 16, 5)
    })

    test('a particle added with a frame that has a pivot of its own is anchored where the particle says', async () => {
        const { world, pivoted } = await atlasWorld()
        const { group, images } = aGroup(world)

        group.addParticle(particleOf(pivoted, { anchorX: 0.1, anchorY: 0.3 }), 0)

        expect([images()[0].originX, images()[0].originY]).toEqual([0.1, 0.3])
    })

    test('the frame is not set again while it has not changed', async () => {
        const { world, wide } = await atlasWorld()
        const { group, images } = aGroup(world)
        group.addParticle(particleOf(wide), 0)
        const image = images()[0]
        const frame = image.frame
        let sets = 0
        const setFrame = image.setFrame.bind(image)
        image.setFrame = ((...args: Parameters<Image['setFrame']>) => {
            sets += 1
            return setFrame(...args)
        }) as Image['setFrame']

        group.syncFrame()
        group.syncFrame()

        expect(sets).toBe(0)
        expect(image.frame === frame).toBe(true)
    })
})

describe('the blend mode of a group', () => {
    test('is set on the container, normal when none was asked', async () => {
        const world = await bootWorld()

        expect(aGroup(world).container.blendMode).toBe(PHASER_BLEND_MODES.normal)
    })

    test.each(BLEND_MODE_CATALOG.map((entry) => entry.id))(
        '%s is the blend mode of the container and of each image of the group',
        async (mode) => {
            const world = await bootWorld()
            const texture = sparkTexture(world)
            const { group, container, images } = aGroup(world, { blendMode: mode })
            for (let index = 0; index < 3; index += 1) group.addParticle(particleOf(texture), index)

            // WebGL takes the mode of the container and Canvas the one of each image, so both have it.
            expect(container.blendMode).toBe(PHASER_BLEND_MODES[mode])
            expect(images().map((image) => image.blendMode)).toEqual([
                PHASER_BLEND_MODES[mode],
                PHASER_BLEND_MODES[mode],
                PHASER_BLEND_MODES[mode],
            ])
        },
    )

    test('an image taken from the reserve keeps the mode of its group', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const { group, images } = aGroup(world, { blendMode: 'add' })
        const particle = particleOf(texture)
        group.addParticle(particle, 0)
        group.removeParticle(particle)

        group.addParticle(particle, 0)

        expect(images()[0].blendMode).toBe(PHASER_BLEND_MODES.add)
    })
})

describe('removing and recycling particles', () => {
    test('removing one takes it out of the draw order and keeps the rest in it', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const { group, images } = aGroup(world)
        const particles = [1, 2, 3, 4].map((x) => particleOf(texture, { x }))
        particles.forEach((particle, index) => group.addParticle(particle, index))

        group.removeParticle(particles[1])

        expect(group.size).toBe(3)
        expect(drawn(images())).toEqual([1, 3, 4])
        group.syncFrame()
        expect(xs(images(), 3)).toEqual([1, 3, 4])
        expect(images()[3].visible).toBe(false)
    })

    test('the image of a removed particle stays in the container, hidden, after the live ones', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const { group, container, images } = aGroup(world)
        const a = particleOf(texture, { x: 1 })
        const b = particleOf(texture, { x: 2 })
        group.addParticle(a, 0)
        group.addParticle(b, 1)
        const second = images()[1]

        group.removeParticle(b)

        expect(images().length).toBe(2)
        expect(images()[1] === second).toBe(true)
        expect(second.visible).toBe(false)
        expect(second.parentContainer === container).toBe(true)
        expect(images()[0].visible).toBe(true)
    })

    test('an image that was removed is used again before a new one is made', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const { group, images } = aGroup(world)
        const particle = particleOf(texture, { x: 1 })
        group.addParticle(particle, 0)
        const image = images()[0]

        for (let cycle = 0; cycle < 5; cycle += 1) {
            group.removeParticle(particle)
            particle.x = cycle
            group.addParticle(particle, 0)
        }

        expect(images().length).toBe(1)
        expect(images()[0] === image).toBe(true)
        expect(image.visible).toBe(true)
        expect(image.x).toBe(4)
    })

    // A recycled image comes back as new: everything is written again, even what the layer said never changes.
    test('a recycled image has the whole state of its new particle, whatever it was before', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const other = sparkTexture(world, 'other', 8)
        const { group, images } = aGroup(world, { dynamicProperties: NONE_DYNAMIC })
        const first = particleOf(texture, { scaleX: 3, rotation: 2, alpha: 0.1, tint: 0x010203, anchorX: 0 })
        group.addParticle(first, 0)
        group.removeParticle(first)

        group.addParticle(particleOf(other, { scaleX: 0.5, scaleY: 0.5, alpha: 1, anchorX: 0.9, anchorY: 0.4 }), 0)

        const image = images()[0]
        expect([image.scaleX, image.scaleY, image.rotation]).toEqual([0.5, 0.5, 0])
        expect(image.alpha).toBeCloseTo(1, 5)
        expect(image.tintTopLeft).toBe(0xffffff)
        expect([image.originX, image.originY]).toEqual([0.9, 0.4])
        expect(image.frame.texture.key).toBe('other')
    })

    test('removing a particle the group does not hold changes nothing', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const { group, images } = aGroup(world)
        group.addParticle(particleOf(texture, { x: 1 }), 0)

        group.removeParticle(particleOf(texture, { x: 2 }))

        expect(group.size).toBe(1)
        expect(xs(images(), 1)).toEqual([1])
        expect(images()[0].visible).toBe(true)
    })

    test('removing the same particle twice removes it once', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const { group } = aGroup(world)
        const a = particleOf(texture)
        const b = particleOf(texture)
        group.addParticle(a, 0)
        group.addParticle(b, 1)

        group.removeParticle(a)
        group.removeParticle(a)

        expect(group.size).toBe(1)
    })

    test('removeAll hides every image, keeps them for reuse, and leaves the group usable', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const { group, images } = aGroup(world)
        for (let index = 0; index < 4; index += 1) group.addParticle(particleOf(texture, { x: index }), index)
        const kept = [...images()]

        group.removeAll()

        expect(group.size).toBe(0)
        expect(images().length).toBe(4)
        expect(images().every((image) => !image.visible)).toBe(true)

        group.addParticle(particleOf(texture, { x: 9 }), 0)
        expect(group.size).toBe(1)
        expect(images().length).toBe(4)
        expect(kept.includes(images()[0])).toBe(true)
        expect(images()[0].x).toBe(9)
        expect(images()[0].visible).toBe(true)
    })

    test('a particle removed by removeAll is not held any more: removing it afterwards is ignored', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const { group, images } = aGroup(world)
        const particle = particleOf(texture)
        const other = particleOf(texture, { x: 5 })
        group.addParticle(particle, 0)
        group.removeAll()
        group.addParticle(other, 0)

        group.removeParticle(particle)

        expect(group.size).toBe(1)
        expect(images()[0].visible).toBe(true)
    })
})

describe('recycling leaves nothing behind in Phaser', () => {
    test('no image ever leaves the container, goes to the display list of the scene or gains a listener', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const { group, container, images } = aGroup(world)
        const particles = Array.from({ length: 6 }, (_, x) => particleOf(texture, { x }))
        particles.forEach((particle, index) => group.addParticle(particle, index))
        const listeners = images().map((image) => image.listenerCount('destroy'))
        const sceneItems = world.scene.sys.displayList.length

        for (let cycle = 0; cycle < 20; cycle += 1) {
            for (const particle of particles) group.removeParticle(particle)
            particles.forEach((particle, index) => group.addParticle(particle, index))
            group.removeParticle(particles[cycle % 6])
            group.addParticle(particles[cycle % 6], 0)
        }

        // One image per slot the group had between two syncs: the six, and one added before a removal was dropped.
        expect(images().length).toBeLessThanOrEqual(7)
        expect(images().every((image) => image.parentContainer === container)).toBe(true)
        expect(images().some((image) => onSceneList(world, image))).toBe(false)
        expect(images().every((image) => image.listenerCount('destroy') === listeners[0])).toBe(true)
        expect(world.scene.sys.displayList.length).toBe(sceneItems)
    })

    test('stays the same size of list while the number of live particles goes up and down', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const { group, images } = aGroup(world)
        const particles = Array.from({ length: 10 }, (_, x) => particleOf(texture, { x }))
        particles.forEach((particle, index) => group.addParticle(particle, index))

        for (let wave = 0; wave < 10; wave += 1) {
            for (const particle of particles) group.removeParticle(particle)
            particles.forEach((particle, index) => group.addParticle(particle, index))
        }

        expect(images().length).toBe(10)
    })
})

describe('the draw order is the order the engine asked for', () => {
    // A seeded generator, so a failure replays: the group is checked against a plain array doing the same.
    const lcg = (seed: number) => () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296

    test('after any mix of additions at any index and removals of any particle', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const { group, images } = aGroup(world)
        const random = lcg(20260611)
        const model: IParticleVisualState[] = []
        let next = 0

        for (let step = 0; step < 600; step += 1) {
            if (model.length === 0 || random() < 0.55) {
                const particle = particleOf(texture, { x: next++ })
                const index = Math.floor(random() * (model.length + 1))
                group.addParticle(particle, index)
                model.splice(index, 0, particle)
            } else {
                const [removed] = model.splice(Math.floor(random() * model.length), 1)
                group.removeParticle(removed)
            }
            if (step % 25 === 0) {
                expect(group.size).toBe(model.length)
                expect(drawn(images())).toEqual(model.map((particle) => particle.x))
            }
            // A frame now and then: the removals are compacted, and the live images come first.
            if (step % 40 === 39) {
                group.syncFrame()
                expect(xs(images(), model.length)).toEqual(model.map((particle) => particle.x))
                expect(
                    images()
                        .slice(model.length)
                        .every((image) => !image.visible),
                ).toBe(true)
            }
        }
        group.syncFrame()
        expect(xs(images(), model.length)).toEqual(model.map((particle) => particle.x))
    })

    // What the engine does each frame: the oldest die, some are born at the end, some anywhere, and a particle
    // born this frame may die in it too. Checked against a plain array at every step and after every frame.
    test('after frames of interleaved births and deaths, the ones just born dying in the same frame included', async () => {
        const world = await bootWorld()
        const texture = sparkTexture(world)
        const { group, images } = aGroup(world)
        const random = lcg(20261130)
        const model: IParticleVisualState[] = []
        let next = 0
        const born = (index: number): void => {
            const particle = particleOf(texture, { x: next++ })
            group.addParticle(particle, index)
            model.splice(index, 0, particle)
        }
        const dies = (at: number): void => {
            const [removed] = model.splice(at, 1)
            group.removeParticle(removed)
        }

        for (let index = 0; index < 40; index += 1) born(index)
        for (let frame = 0; frame < 60; frame += 1) {
            for (let death = Math.floor(random() * 6); death > 0 && model.length > 0; death -= 1) dies(0)
            for (let birth = Math.floor(random() * 6); birth > 0; birth -= 1) born(model.length)
            if (random() < 0.5) born(Math.floor(random() * (model.length + 1)))
            if (random() < 0.3) born(0)
            if (random() < 0.4 && model.length > 0) dies(model.length - 1)
            if (random() < 0.4 && model.length > 0) dies(Math.floor(random() * model.length))
            expect(group.size).toBe(model.length)
            expect(drawn(images())).toEqual(model.map((particle) => particle.x))

            group.syncFrame()

            expect(xs(images(), model.length)).toEqual(model.map((particle) => particle.x))
            expect(images().filter((image) => image.visible).length).toBe(model.length)
        }
    })
})

describe('destroying a group', () => {
    test('destroys its container and what is in it', async () => {
        const world = await bootWorld()
        const { group, container, images } = aGroup(world)
        group.addParticle(particleOf(sparkTexture(world)), 0)
        const image = images()[0]

        group.destroy()

        expect(container.scene === undefined).toBe(true)
        expect(image.scene === undefined).toBe(true)
    })
})
