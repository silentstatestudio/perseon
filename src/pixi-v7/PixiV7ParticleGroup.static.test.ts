import { describe, expect, test } from 'vitest'
import * as pixi from 'pixi.js'
import { Texture } from 'pixi.js'
import { PixiV7ParticleGroup } from './PixiV7ParticleGroup'
import type { IParticleGroupOptions, IParticleVisualState, ITextureRef } from '../core/rendering'

/**
 * Layers where some properties are static (`dynamicProperties` false). Pixi 7 re-uploads a
 * static property only when the container's children change; a dynamic one on every frame.
 * A sprite taken from the spare list is added back through `addChildAt`, which is the change
 * that triggers that upload.
 *
 * What is checked here is what Node can see: the state the adapter writes on the `Sprite`,
 * the flags the container is created with, the bookkeeping Pixi bumps when a child is added,
 * and what Pixi's own upload functions (the ones its WebGL renderer calls) would copy out of
 * those sprites. Whether the renderer decides to call them, and what the GPU then draws,
 * needs a WebGL context.
 */

const ALL_STATIC: IParticleGroupOptions['dynamicProperties'] = {
    vertex: false,
    rotation: false,
    color: false,
    uvs: false,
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

/** v7-only names, reached through casts: `tsc` resolves `pixi.js` to the installed v8. */
const v7 = pixi as unknown as {
    Texture: {
        new (base: unknown, frame: unknown): ITextureRef
        fromBuffer(buffer: Uint8Array, width: number, height: number): ITextureRef & { baseTexture: unknown }
    }
    Rectangle: new (x: number, y: number, w: number, h: number) => unknown
    ParticleRenderer: {
        prototype: Record<
            'uploadVertices' | 'uploadUvs' | 'uploadTint' | 'uploadPosition' | 'uploadRotation',
            (...args: unknown[]) => void
        >
    }
}

/** An 8x8 image and two 2x2 frames of it, with different uvs and sizes from each other. */
const sheet = v7.Texture.fromBuffer(new Uint8Array(8 * 8 * 4), 8, 8)
const frameAt = (x: number, y: number, size: number): ITextureRef =>
    new v7.Texture(sheet.baseTexture, new v7.Rectangle(x, y, size, size))

interface DrawnSprite {
    x: number
    y: number
    rotation: number
    alpha: number
    tint: number
    visible: boolean
    scale: { x: number; y: number }
    anchor: { x: number; y: number }
    texture: unknown
}

interface ContainerInternals {
    children: DrawnSprite[]
    _properties: boolean[]
    _updateID: number
    _bufferUpdateIDs: number[]
}

const internals = (group: PixiV7ParticleGroup) => group.container as unknown as ContainerInternals
const drawn = (group: PixiV7ParticleGroup): DrawnSprite[] => internals(group).children

const staticGroup = () => new PixiV7ParticleGroup({ dynamicProperties: ALL_STATIC })

/**
 * What Pixi's particle renderer would copy out of the children for each property:
 * its own upload functions, run over the real sprites. They only read the sprites.
 */
const uploaded = (group: PixiV7ParticleGroup) => {
    const children = drawn(group)
    const n = children.length
    const proto = v7.ParticleRenderer.prototype
    const vertices = new Float32Array(n * 8)
    const uvs = new Float32Array(n * 8)
    const tint = new Uint32Array(n * 4)
    proto.uploadVertices.call(null, children, 0, n, vertices, 2, 0)
    proto.uploadUvs.call(null, children, 0, n, uvs, 2, 0)
    proto.uploadTint.call(null, children, 0, n, tint, 1, 0)
    return { vertices: [...vertices], uvs: [...uvs], tint: [...tint] }
}

describe('PixiV7ParticleGroup creates the container with the static flags it was asked for', () => {
    // [vertices, position, rotation, uvs, tint], in the order Pixi 7 keeps them.
    test.each([
        ['everything static', ALL_STATIC, [false, true, false, false, false]],
        [
            'everything dynamic',
            { vertex: true, rotation: true, color: true, uvs: true },
            [true, true, true, true, true],
        ],
        ['only rotation dynamic', { ...ALL_STATIC, rotation: true }, [false, true, true, false, false]],
        ['only color dynamic', { ...ALL_STATIC, color: true }, [false, true, false, false, true]],
        ['only vertex and uvs dynamic', { ...ALL_STATIC, vertex: true, uvs: true }, [true, true, false, true, false]],
    ] as const)('%s', (_name, dynamicProperties, flags) => {
        const group = new PixiV7ParticleGroup({ dynamicProperties })
        expect(internals(group)._properties).toEqual(flags)
        group.destroy()
    })
})

describe('PixiV7ParticleGroup reuses sprites on a layer with static properties', () => {
    test('the adapter writes every field to a reused sprite whatever is static', () => {
        const group = staticGroup()
        const old = particle({
            x: 9,
            scaleX: 4,
            rotation: 2,
            alpha: 0.1,
            tint: 0x123456,
            anchorX: 0,
            texture: frameAt(0, 0, 2),
        })
        group.addParticle(old, 0)
        const sprite = drawn(group)[0]
        group.removeParticle(old)

        const next = frameAt(4, 4, 4)
        group.addParticle(
            particle({
                x: 3,
                y: -2,
                scaleX: 2,
                scaleY: 3,
                rotation: 0.5,
                alpha: 0.75,
                tint: 0x00ff88,
                anchorX: 1,
                anchorY: 0,
                texture: next,
            }),
            0,
        )

        expect(drawn(group)[0]).toBe(sprite)
        expect(sprite.x).toBe(3)
        expect(sprite.y).toBe(-2)
        expect([sprite.scale.x, sprite.scale.y]).toEqual([2, 3])
        expect(sprite.rotation).toBe(0.5)
        expect(sprite.alpha).toBe(0.75)
        expect(sprite.tint).toBe(0x00ff88)
        expect([sprite.anchor.x, sprite.anchor.y]).toEqual([1, 0])
        expect(sprite.texture).toBe(next)

        group.destroy()
    })

    test('adding a reused sprite flags its buffer so Pixi uploads the static properties again', () => {
        const group = staticGroup()
        const old = particle({ texture: frameAt(0, 0, 2) })
        group.addParticle(old, 0)
        group.removeParticle(old)
        const before = internals(group)._updateID

        group.addParticle(particle({ texture: frameAt(4, 4, 4) }), 0)

        const container = internals(group)
        expect(container._updateID).toBeGreaterThan(before)
        expect(container._bufferUpdateIDs[0]).toBe(container._updateID)

        group.destroy()
    })

    test('the static data Pixi would upload for a reused sprite equals the data for a new one', () => {
        const spec = {
            x: 5,
            y: 6,
            scaleX: 2,
            scaleY: 0.5,
            rotation: 1,
            alpha: 0.6,
            tint: 0x40c080,
            anchorX: 0.25,
            anchorY: 0.75,
            texture: frameAt(4, 4, 4),
        }
        const reused = staticGroup()
        const old = particle({
            scaleX: 9,
            scaleY: 9,
            anchorX: 0,
            anchorY: 0,
            tint: 0x010203,
            alpha: 0.2,
            texture: frameAt(0, 0, 2),
        })
        reused.addParticle(old, 0)
        reused.removeParticle(old)
        reused.addParticle(particle(spec), 0)

        const fresh = staticGroup()
        fresh.addParticle(particle(spec), 0)

        expect(uploaded(reused)).toEqual(uploaded(fresh))
        // And it is the data of the new particle, not of the previous one: uvs of the 4x4 frame at (4, 4).
        expect(uploaded(reused).uvs.slice(0, 2)).toEqual([0.5, 0.5])

        reused.destroy()
        fresh.destroy()
    })

    test('a static property that changes on a live particle reaches the sprite but does not flag the buffer', () => {
        const group = staticGroup()
        const p = particle({ scaleX: 1, scaleY: 1, texture: frameAt(0, 0, 2) })
        group.addParticle(p, 0)
        const before = internals(group)._updateID

        p.scaleX = 3
        p.rotation = 1
        p.tint = 0x0000ff
        group.syncFrame()

        const sprite = drawn(group)[0]
        // The adapter writes the sprite whatever the flags say...
        expect(sprite.scale.x).toBe(3)
        expect(sprite.rotation).toBe(1)
        expect(sprite.tint).toBe(0x0000ff)
        // ...but nothing makes Pixi upload the static ones: that is the contract of marking them static.
        expect(internals(group)._updateID).toBe(before)

        group.destroy()
    })

    test('a sprite reused for another texture of the same sheet follows that texture in its uvs and size', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: { ...ALL_STATIC, color: true } })
        const small = frameAt(0, 0, 2)
        const large = frameAt(4, 0, 4)
        const a = particle({ texture: small })
        group.addParticle(a, 0)
        const first = uploaded(group)
        group.removeParticle(a)

        group.addParticle(particle({ texture: large }), 0)
        const second = uploaded(group)

        expect(second.uvs).not.toEqual(first.uvs)
        expect(second.uvs.slice(0, 2)).toEqual([0.5, 0])
        // Corner to corner, a 4x4 frame is twice as wide as a 2x2 one.
        const width = (v: number[]) => v[2] - v[0]
        expect(width(second.vertices)).toBe(2 * width(first.vertices))

        group.destroy()
    })
})
