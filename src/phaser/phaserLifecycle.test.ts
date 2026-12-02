import Phaser from 'phaser'
import { describe, expect, test } from 'vitest'
import type { ParticleAnimationOptions, ParticleBlendMode } from '../core/types'
import { PHASER_BLEND_MODES, PHASER_SKIP_BLEND_CHECK } from './blendModes'
import { Perseon } from './Perseon'
import { PARTICLE_ATLAS_TEXTURE_KEY, PhaserParticleAtlas } from './PhaserParticleAtlas'
import { PhaserRenderer } from './PhaserRenderer'
import type { PhaserTextureRef } from './PhaserTextureRef'
import { atlasJson, bootHeadless, loadedImage, particleOf } from './phaserTestSupport'
import { aGroup, bootWorld, childOf, groupOf, mountRoot } from './phaserWorld'

/**
 * What a real game does over time, against real Phaser 3 and 4: scenes that restart and load their atlas again in
 * `create`, two scenes that use the same snippet, a texture that goes away under references the engine still holds,
 * and the blend mode of each container of the chain the adapter makes, which is what WebGL composites with.
 *
 * Phaser objects are compared through booleans, counts and fields: a failed matcher on one prints the whole game.
 */
const SPARKS = atlasJson({ spark: [16, 16], ember: [8, 8] })
const EFFECT: ParticleAnimationOptions = {
    formatVersion: 3,
    emitters: [{ id: 'a', emission: { rate: 20 }, particles: { texture: 'spark', lifetime: 0.5 } }],
}
const textureKeys = (scene: Phaser.Scene): string[] => Object.keys(scene.sys.textures.list).sort()
const counts = (scene: Phaser.Scene): number[] =>
    ['postupdate', 'shutdown', 'destroy'].map((event) => scene.sys.events.listenerCount(event))

describe('a scene that restarts and builds its effects again in create', () => {
    test('loads its atlas under the default key again, its Perseon plays, and nothing piles up', async () => {
        const perseons: Perseon[] = []
        const { scene, step } = await bootHeadless({
            onCreate: (created) => {
                new PhaserParticleAtlas(created).load(loadedImage(32, 16), SPARKS)
                const perseon = new Perseon({ scene: created })
                perseon.createAnimation(EFFECT).play({ parent: created })
                perseons.push(perseon)
            },
        })
        step(3, 50)
        const firstKeys = textureKeys(scene)
        const afterFirst: number[][] = []

        for (let restart = 0; restart < 4; restart += 1) {
            scene.scene.restart()
            step(3, 50)
            afterFirst.push(counts(scene))
        }

        expect(perseons.length).toBe(5)
        expect(perseons.slice(0, 4).every((perseon) => perseon.isDestroyed)).toBe(true)
        expect(perseons[4].isDestroyed).toBe(false)
        expect(perseons[4].animations[0].playbacks[0].numberOfParticles).toBeGreaterThan(0)
        expect(textureKeys(scene)).toEqual(firstKeys)
        // The same listeners after every restart: none is left behind by the integration or its clock.
        expect(afterFirst.every((each) => each.join() === afterFirst[0].join())).toBe(true)
        expect(new PhaserRenderer({ scene }).resolveTexture('spark').width).toBe(16)
    })

    test('two scenes of one game that load the same atlas both resolve its ids, and the first destroy takes nothing from the second', async () => {
        const atlases: PhaserParticleAtlas[] = []
        const load = (created: Phaser.Scene): void => {
            const atlas = new PhaserParticleAtlas(created)
            atlas.load(loadedImage(32, 16), SPARKS)
            atlases.push(atlas)
        }
        const { scene, game, step } = await bootHeadless({ onCreate: load })
        game.scene.add('second', { key: 'second', create: (): void => undefined }, true)
        step(1)
        load(game.scene.getScene('second') as Phaser.Scene)

        expect(atlases.length).toBe(2)
        expect(atlases[0].textureKey).toBeUndefined()
        expect(atlases[1].textureKey).toBe(PARTICLE_ATLAS_TEXTURE_KEY)
        atlases[0].destroy()

        expect(scene.sys.textures.exists(PARTICLE_ATLAS_TEXTURE_KEY)).toBe(true)
        expect(new PhaserRenderer({ scene }).resolveTexture('spark').width).toBe(16)
        expect(
            new PhaserRenderer({ scene: game.scene.getScene('second') as Phaser.Scene }).resolveTexture('ember').width,
        ).toBe(8)
    })
})

describe('a texture reference the engine still holds after its texture was removed', () => {
    // The host cleared the cache, so the renderer no longer knows the reference, and no live particle has it.
    const deadReference = async (): Promise<{
        world: Awaited<ReturnType<typeof bootWorld>>
        dead: PhaserTextureRef
    }> => {
        const world = await bootWorld()
        const atlas = new PhaserParticleAtlas(world.scene)
        atlas.load(loadedImage(32, 16), SPARKS)
        const dead = world.renderer.resolveTexture('spark') as PhaserTextureRef
        world.renderer.clearTextureCache()
        atlas.destroy()
        expect(dead.frame.texture === null).toBe(true)
        return { world, dead }
    }

    test('a particle born with it draws the empty frame, and the game steps without an error', async () => {
        const { world, dead } = await deadReference()
        const { group, images } = aGroup(world)

        expect(() => group.addParticle(particleOf(dead), 0)).not.toThrow()

        expect(images()[0].frame.texture.key).toBe('__DEFAULT')
        expect(() => world.step(2)).not.toThrow()
    })

    test('a frame of a sprite sheet that changes to it draws the empty frame', async () => {
        const { world, dead } = await deadReference()
        world.scene.sys.textures.addImage('alive', loadedImage(8, 8))
        const { group, images } = aGroup(world)
        const particle = particleOf(world.renderer.resolveTexture('alive'))
        group.addParticle(particle, 0)

        particle.texture = dead
        expect(() => group.syncFrame()).not.toThrow()

        expect(images()[0].frame.texture.key).toBe('__DEFAULT')
        expect(() => world.step(2)).not.toThrow()
    })
})

describe('the blend mode of each container of the chain', () => {
    // Characterization of Phaser: `make.container` gives a container NORMAL, where `new Container` gives SKIP_CHECK.
    test('Phaser makes a container with make.container NORMAL, and with add.container SKIP_CHECK', async () => {
        const { scene } = await bootHeadless()

        expect(scene.make.container({}, false).blendMode).toBe(Phaser.BlendModes.NORMAL)
        expect(scene.add.container(0, 0).blendMode).toBe(Phaser.BlendModes.SKIP_CHECK)
        expect(PHASER_SKIP_BLEND_CHECK).toBe(Phaser.BlendModes.SKIP_CHECK)
    })

    test.each(['normal', 'add', 'multiply', 'screen', 'overlay'] as ParticleBlendMode[])(
        '%s: the root and the emitter node leave the layer its mode, which the group and its images have',
        async (mode) => {
            const world = await bootWorld()
            const mounted = mountRoot(world)
            const child = childOf(mounted)
            const { group, container, images } = groupOf(child, { blendMode: mode })
            addAndKeep(world, group)

            expect(mounted.container.blendMode).toBe(Phaser.BlendModes.SKIP_CHECK)
            expect(child.container.blendMode).toBe(Phaser.BlendModes.SKIP_CHECK)
            expect(container.blendMode).toBe(PHASER_BLEND_MODES[mode])
            expect(images()[0].blendMode).toBe(PHASER_BLEND_MODES[mode])
        },
    )

    // What else `make` sets: the rest of what it gives a container or an image is what `add` gives.
    test('make.container and make.image give what add does in everything else that changes the drawing', async () => {
        const { scene } = await bootHeadless()
        const read = (object: Phaser.GameObjects.Container | Phaser.GameObjects.Image): string =>
            [object.alpha, object.scrollFactorX, object.scrollFactorY, object.depth, object.visible].join()

        expect(read(scene.make.container({}, false))).toBe(read(scene.add.container(0, 0)))
        const made = scene.make.image({}, false)
        const added = scene.add.image(0, 0, '__DEFAULT')
        expect(read(made)).toBe(read(added))
        expect([made.originX, made.originY, made.blendMode]).toEqual([added.originX, added.originY, added.blendMode])
    })
})

/** Puts one particle in `group`, over the empty texture of `world`. */
function addAndKeep(world: Awaited<ReturnType<typeof bootWorld>>, group: ReturnType<typeof aGroup>['group']): void {
    group.addParticle(particleOf(world.renderer.resolveTexture('')), 0)
}
