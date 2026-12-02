import { describe, expect, test } from 'vitest'
import { Texture } from 'pixi.js'
import { PARTICLES_PER_BUFFER, PixiV7ParticleGroup } from './PixiV7ParticleGroup'
import type { IParticleGroupOptions, IParticleVisualState } from '../core/rendering'

/**
 * A layer with more particles than the 15 000 the container is created with, and
 * past the 16 383 a single Pixi buffer holds (`PARTICLES_PER_BUFFER`). Pixi 7 only draws past `maxSize`
 * with `autoResize`; what this file can see is the container's state in Node.
 * Whether those sprites are drawn needs a WebGL renderer.
 */

const ALL_DYNAMIC: IParticleGroupOptions['dynamicProperties'] = {
    vertex: true,
    rotation: true,
    color: true,
    uvs: true,
}

/** One more than the container's initial capacity. */
const JUST_OVER_CAPACITY = 15_001
/** Past the size of Pixi's first buffer (16 383), so the container needs a second one. */
const TWO_BUFFERS = 16_500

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

interface DrawnSprite {
    x: number
    y: number
    rotation: number
    alpha: number
    tint: number
    parent: unknown
    _texture: unknown
}

interface ContainerInternals {
    children: DrawnSprite[]
    autoResize: boolean
    _maxSize: number
    _batchSize: number
    _updateID: number
    _bufferUpdateIDs: number[]
}

const internals = (group: PixiV7ParticleGroup) => group.container as unknown as ContainerInternals
const drawn = (group: PixiV7ParticleGroup): DrawnSprite[] => internals(group).children
const spare = (group: PixiV7ParticleGroup): DrawnSprite[] => (group as unknown as { _spare: DrawnSprite[] })._spare

const newGroup = () => new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })

/** `count` particles whose `x` is their position in the list, added in order. */
const fill = (group: PixiV7ParticleGroup, count: number): IParticleVisualState[] => {
    const live: IParticleVisualState[] = []
    for (let i = 0; i < count; i++) {
        const p = particle({ x: i, y: i * 2, rotation: i / 1000, alpha: 0.5 })
        live.push(p)
        group.addParticle(p, i)
    }
    return live
}

describe('PixiV7ParticleGroup with more particles than the container was created for', () => {
    test('the container takes more than 15 000 children and keeps each one in the order it was given', () => {
        const group = newGroup()
        const live = fill(group, JUST_OVER_CAPACITY)
        const children = drawn(group)

        expect(group.size).toBe(JUST_OVER_CAPACITY)
        expect(children).toHaveLength(JUST_OVER_CAPACITY)
        for (let i = 0; i < children.length; i++) {
            if (children[i].x !== live[i].x || children[i].y !== live[i].y) {
                throw new Error(`child ${i} does not mirror particle ${i}`)
            }
        }
        expect(children[JUST_OVER_CAPACITY - 1].parent).toBe(group.container)

        // What lets Pixi draw past `maxSize`: without `autoResize` its renderer clamps the count.
        const container = internals(group)
        expect(container.autoResize).toBe(true)
        expect(container._maxSize).toBe(15000)

        group.destroy()
    })

    test('past one Pixi buffer, a second buffer is flagged when a particle is added there', () => {
        const group = newGroup()
        fill(group, TWO_BUFFERS)
        const container = internals(group)

        expect(container._batchSize).toBe(PARTICLES_PER_BUFFER)
        // Index 16 383 and up belong to the second buffer, whose update id is the last write.
        expect(container._bufferUpdateIDs).toHaveLength(2)
        expect(container._bufferUpdateIDs[1]).toBe(container._updateID)

        group.destroy()
    })

    test('inserting in the middle past 15 000 keeps the order on both sides of the insertion', () => {
        const group = newGroup()
        fill(group, TWO_BUFFERS)

        group.addParticle(particle({ x: -1 }), 10)
        group.addParticle(particle({ x: -2 }), TWO_BUFFERS - 5)

        const xs = drawn(group).map((sprite) => sprite.x)
        expect(xs).toHaveLength(TWO_BUFFERS + 2)
        expect(xs[9]).toBe(9)
        expect(xs[10]).toBe(-1)
        expect(xs[11]).toBe(10)
        expect(xs[TWO_BUFFERS - 5]).toBe(-2)
        expect(xs[TWO_BUFFERS - 4]).toBe(TWO_BUFFERS - 6)
        expect(xs[xs.length - 1]).toBe(TWO_BUFFERS - 1)

        group.destroy()
    })

    test('syncFrame writes every particle of a layer past 15 000', () => {
        const group = newGroup()
        const live = fill(group, TWO_BUFFERS)
        live.forEach((p, i) => {
            p.x = i + 0.5
            p.rotation = 3
            p.alpha = 0.25
            p.tint = 0x336699
        })

        group.syncFrame()

        const children = drawn(group)
        for (let i = 0; i < children.length; i++) {
            const sprite = children[i]
            if (sprite.x !== i + 0.5 || sprite.rotation !== 3 || sprite.alpha !== 0.25 || sprite.tint !== 0x336699) {
                throw new Error(`child ${i} was not written by syncFrame`)
            }
        }

        group.destroy()
    })

    test('coming back down and up again reuses the sprites and writes the new state on each', () => {
        const group = newGroup()
        const first = fill(group, TWO_BUFFERS)
        const everSeen = new Set(drawn(group))

        // Down to a few particles, from the end.
        for (let i = first.length - 1; i >= 100; i--) group.removeParticle(first[i])
        // Removals are deferred: the sprites leave the container on the next frame's sync.
        group.syncFrame()
        expect(group.size).toBe(100)
        expect(drawn(group)).toHaveLength(100)
        expect(spare(group)).toHaveLength(TWO_BUFFERS - 100)

        // Back up past 15 000 with different values.
        for (let i = 100; i < TWO_BUFFERS; i++) {
            group.addParticle(particle({ x: 1_000_000 + i, rotation: 1, alpha: 0.9, tint: 0x112233 }), i)
        }

        const children = drawn(group)
        expect(children).toHaveLength(TWO_BUFFERS)
        expect(spare(group)).toHaveLength(0)
        children.forEach((sprite) => everSeen.add(sprite))
        expect(everSeen.size).toBe(TWO_BUFFERS)
        for (let i = 100; i < children.length; i++) {
            const sprite = children[i]
            if (
                sprite.x !== 1_000_000 + i ||
                sprite.rotation !== 1 ||
                sprite.alpha !== 0.9 ||
                sprite.tint !== 0x112233
            ) {
                throw new Error(`reused child ${i} holds the state of its previous particle`)
            }
        }
        // The 100 that never left are untouched.
        expect(children[99].x).toBe(99)

        group.destroy()
    })

    test('removeAll on a layer past 15 000 keeps every sprite for the next burst, and destroy lets them all go', () => {
        const group = newGroup()
        fill(group, TWO_BUFFERS)
        const sprites = [...drawn(group)]

        group.removeAll()
        expect(group.size).toBe(0)
        expect(drawn(group)).toHaveLength(0)
        expect(spare(group)).toHaveLength(TWO_BUFFERS)

        for (let i = 0; i < TWO_BUFFERS; i++) group.addParticle(particle({ x: -i }), i)
        const again = drawn(group)
        expect(again).toHaveLength(TWO_BUFFERS)
        const original = new Set(sprites)
        expect(again.every((sprite) => original.has(sprite))).toBe(true)
        expect(again[TWO_BUFFERS - 1].x).toBe(-(TWO_BUFFERS - 1))

        // Destroying the group destroys the sprites it keeps for reuse.
        group.removeAll()
        expect(spare(group)).toHaveLength(TWO_BUFFERS)
        group.destroy()
        expect(spare(group)).toHaveLength(0)
        expect(sprites.every((sprite) => sprite._texture === null)).toBe(true)
    })
})
