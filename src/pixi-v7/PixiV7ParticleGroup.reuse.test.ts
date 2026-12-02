import { describe, expect, test } from 'vitest'
import { Texture } from 'pixi.js'
import { PixiV7ParticleGroup } from './PixiV7ParticleGroup'
import type { IParticleGroupOptions, IParticleVisualState, ITextureRef } from '../core/rendering'

/**
 * Sprite reuse in the v7 draw path: a sprite that left the container is kept and
 * handed to the next particle, and must be indistinguishable from a new one.
 */

const ALL_DYNAMIC: IParticleGroupOptions['dynamicProperties'] = {
    vertex: true,
    rotation: true,
    color: true,
    uvs: true,
}

const particle = (overrides: Partial<IParticleVisualState> = {}): IParticleVisualState => ({
    x: 0,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    alpha: 1,
    tint: 0xffffff,
    anchorX: 0.5,
    anchorY: 0.5,
    texture: Texture.EMPTY,
    ...overrides,
})

const v7Texture = Texture as unknown as {
    fromBuffer(buffer: Uint8Array, width: number, height: number): ITextureRef
}
const textureOfSize = (size: number): ITextureRef => v7Texture.fromBuffer(new Uint8Array(size * size * 4), size, size)

interface DrawnSprite {
    x: number
    y: number
    rotation: number
    alpha: number
    tint: number
    visible: boolean
    parent: unknown
    scale: { x: number; y: number }
    anchor: { x: number; y: number }
    texture: unknown
    destroyed?: boolean
    _texture: unknown
}

const drawn = (group: PixiV7ParticleGroup): DrawnSprite[] =>
    (group.container as unknown as { children: DrawnSprite[] }).children

const spare = (group: PixiV7ParticleGroup): DrawnSprite[] => (group as unknown as { _spare: DrawnSprite[] })._spare

const snapshot = (sprite: DrawnSprite) => ({
    x: sprite.x,
    y: sprite.y,
    rotation: sprite.rotation,
    alpha: sprite.alpha,
    tint: sprite.tint,
    visible: sprite.visible,
    scale: [sprite.scale.x, sprite.scale.y],
    anchor: [sprite.anchor.x, sprite.anchor.y],
    texture: sprite.texture,
})

const newGroup = () => new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })

describe('PixiV7ParticleGroup reuses the sprites of removed particles', () => {
    test('a reused sprite matches a new one, whatever the previous use left on it', () => {
        const used = textureOfSize(4)
        const next = textureOfSize(8)
        const reused = newGroup()
        const old = particle({
            x: 9,
            y: 9,
            scaleX: 4,
            scaleY: 5,
            rotation: 2,
            alpha: 0.1,
            tint: 0x123456,
            anchorX: 0,
            anchorY: 1,
            texture: used,
        })
        reused.addParticle(old, 0)
        const first = drawn(reused)[0]
        first.visible = false
        reused.removeParticle(old)
        expect(first.parent).toBeNull()

        const spec = { x: 3, y: -2, scaleX: 2, scaleY: 3, rotation: 0.5, alpha: 0.75, tint: 0x00ff88, texture: next }
        reused.addParticle(particle(spec), 0)
        const fresh = newGroup()
        fresh.addParticle(particle(spec), 0)

        expect(drawn(reused)[0]).toBe(first)
        expect(snapshot(drawn(reused)[0])).toEqual(snapshot(drawn(fresh)[0]))
        expect(drawn(reused)[0].parent).toBe(reused.container)

        reused.destroy()
        fresh.destroy()
    })

    test('the order of children holds with additions at any index after reuse', () => {
        const group = newGroup()
        const seeds = [1, 2, 3, 4].map((x) => particle({ x }))
        seeds.forEach((p, i) => group.addParticle(p, i))
        seeds.forEach((p) => group.removeParticle(p))
        expect(spare(group)).toHaveLength(4)

        const a = particle({ x: 10 })
        const b = particle({ x: 20 })
        const c = particle({ x: 30 })
        const d = particle({ x: 40 })
        group.addParticle(a, 0)
        group.addParticle(b, 1)
        group.addParticle(c, 1)
        group.addParticle(d, 0)

        expect(drawn(group).map((sprite) => sprite.x)).toEqual([40, 10, 30, 20])
        expect(spare(group)).toHaveLength(0)

        group.destroy()
    })

    test('removeAll moves the sprites to the spare list and destroy empties it', () => {
        const group = newGroup()
        group.addParticle(particle(), 0)
        group.addParticle(particle(), 1)
        group.addParticle(particle(), 2)
        const sprites = [...drawn(group)]

        group.removeAll()
        expect(group.size).toBe(0)
        expect(drawn(group)).toHaveLength(0)
        expect(spare(group)).toHaveLength(3)
        sprites.forEach((sprite) => expect(sprite.parent).toBeNull())

        group.destroy()
        expect(spare(group)).toHaveLength(0)
        sprites.forEach((sprite) => expect(sprite._texture).toBeNull())
    })

    test('after warming up, a cycle of additions and removals creates no new sprites', () => {
        const group = newGroup()
        const live: IParticleVisualState[] = []
        for (let i = 0; i < 20; i++) {
            const p = particle({ x: i })
            live.push(p)
            group.addParticle(p, live.length - 1)
        }
        const everSeen = new Set(drawn(group))

        for (let cycle = 0; cycle < 50; cycle++) {
            group.removeParticle(live.shift()!)
            const p = particle({ x: 100 + cycle })
            live.push(p)
            group.addParticle(p, live.length - 1)
            drawn(group).forEach((sprite) => everSeen.add(sprite))
            // One cycle per frame: removals are deferred to the frame's sync.
            group.syncFrame()
        }

        expect(everSeen.size).toBe(20)
        expect(group.size).toBe(20)
        expect(spare(group)).toHaveLength(0)

        // The spare list never holds more than the most particles at once.
        live.forEach((p) => group.removeParticle(p))
        expect(spare(group)).toHaveLength(20)

        group.destroy()
    })
})

describe('PixiV7ParticleGroup spares, edge cases', () => {
    test('removing a particle the group does not hold adds nothing to the spares', () => {
        const group = newGroup()
        const held = particle()
        group.addParticle(held, 0)

        group.removeParticle(particle())
        expect(spare(group)).toHaveLength(0)
        expect(group.size).toBe(1)

        group.removeParticle(held)
        group.removeParticle(held)
        expect(spare(group)).toHaveLength(1)
        expect(group.size).toBe(0)

        group.destroy()
    })

    test('adding the same engine particle again after removing it leaves it in the group once', () => {
        const group = newGroup()
        const p = particle({ x: 3 })
        group.addParticle(p, 0)
        const first = drawn(group)[0]

        group.removeParticle(p)
        group.addParticle(p, 0)

        expect(group.size).toBe(1)
        expect(drawn(group)).toHaveLength(1)
        expect(drawn(group)[0]).toBe(first)
        expect(drawn(group)[0].x).toBe(3)
        expect(spare(group)).toHaveLength(0)

        group.destroy()
    })

    test('a reused sprite ends with the texture of its new particle', () => {
        const group = newGroup()
        const before = textureOfSize(4)
        const after = textureOfSize(8)
        const old = particle({ texture: before })
        group.addParticle(old, 0)
        const sprite = drawn(group)[0]
        group.removeParticle(old)

        const next = particle({ texture: after })
        group.addParticle(next, 0)

        expect(drawn(group)[0]).toBe(sprite)
        expect(sprite.texture).toBe(after)
        group.syncFrame()
        expect(sprite.texture).toBe(after)

        group.destroy()
    })
})
