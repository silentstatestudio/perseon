import { describe, expect, test } from 'vitest'
import * as pixi from 'pixi.js'
import { Texture } from 'pixi.js'
import { BLEND_MODE_CATALOG } from '../core/rendering'
import { PARTICLES_PER_BUFFER, PixiV7ParticleGroup } from './PixiV7ParticleGroup'
import { PixiV7RendererCapabilities } from './PixiV7RendererCapabilities'
import type { IParticleGroupOptions, IParticleVisualState, ITextureRef } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'

/**
 * The v7 draw path against a real v7 `ParticleContainer` — see
 * `vitest.workspace.ts` for how `pixi.js` gets remapped for this folder.
 *
 * Everything asserted here is a call this major wants and v8 does not: `Sprite`
 * children instead of `Particle`s, `Point` objects behind `position` / `scale` /
 * `anchor`, a numeric `blendMode` on the container, and `addChildAt` for
 * z-order. The engine above this class is shared with v8 and tested there.
 */

/** Every property dynamic: what a layer that animates everything asks for. */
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

const groupOf = (blendMode?: ParticleBlendMode) =>
    new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC, blendMode })

/**
 * A real v7 texture to swap to. `Texture.fromBuffer` is v7-only — v8 has no
 * such static — so it is reached through a cast, like everything else here that
 * the v8 typings cannot describe.
 */
const v7Texture = Texture as unknown as {
    fromBuffer(buffer: Uint8Array, width: number, height: number): ITextureRef
}
const textureOfSize = (size: number): ITextureRef => v7Texture.fromBuffer(new Uint8Array(size * size * 4), size, size)

/**
 * What a v7 `Sprite` looks like from here. It cannot be typed as one: `tsc`
 * resolves `pixi.js` to the v8 copy this workspace installs, and only the test
 * runner swaps in v7 — the same reason the adapter itself casts its way to the
 * v7 constructors.
 */
interface DrawnSprite {
    x: number
    y: number
    rotation: number
    alpha: number
    tint: number
    scale: { x: number; y: number }
    anchor: { x: number; y: number }
    texture: unknown
}

const drawn = (group: PixiV7ParticleGroup): DrawnSprite[] =>
    (group.container as unknown as { children: DrawnSprite[] }).children

const blendModeOf = (group: PixiV7ParticleGroup): number =>
    (group.container as unknown as { blendMode: number }).blendMode

describe('PixiV7ParticleGroup draws particles as v7 sprites', () => {
    test('a particle becomes a sprite at the index it was given', () => {
        const group = groupOf()
        const first = particle({ x: 1 })
        const last = particle({ x: 3 })
        const middle = particle({ x: 2 })

        group.addParticle(first, 0)
        group.addParticle(last, 1)
        group.addParticle(middle, 1)

        expect(group.size).toBe(3)
        expect(drawn(group).map((sprite) => sprite.x)).toEqual([1, 2, 3])

        group.destroy()
    })

    // v7 exposes position, scale and anchor as `Point` objects rather than as
    // plain numbers, so the whole spawn state goes through `.set(x, y)`.
    test('spawn state lands on the sprite through v7 point objects', () => {
        const group = groupOf()
        group.addParticle(
            particle({
                x: 7,
                y: -9,
                scaleX: 2,
                scaleY: 3,
                rotation: 1.5,
                alpha: 0.25,
                tint: 0xff8800,
                anchorX: 0,
                anchorY: 1,
            }),
            0,
        )

        const [sprite] = drawn(group)
        expect([sprite.x, sprite.y]).toEqual([7, -9])
        expect([sprite.scale.x, sprite.scale.y]).toEqual([2, 3])
        expect([sprite.anchor.x, sprite.anchor.y]).toEqual([0, 1])
        expect(sprite.rotation).toBe(1.5)
        expect(sprite.alpha).toBe(0.25)
        expect(sprite.tint).toBe(0xff8800)

        group.destroy()
    })

    test('syncFrame carries the frame the engine just simulated onto the sprites', () => {
        const group = groupOf()
        const moving = particle()
        group.addParticle(moving, 0)

        moving.x = 40
        moving.scaleY = 0.5
        moving.alpha = 0.1
        moving.tint = 0x00ff00
        group.syncFrame()

        const [sprite] = drawn(group)
        expect(sprite.x).toBe(40)
        expect(sprite.scale.y).toBe(0.5)
        expect(sprite.alpha).toBe(0.1)
        expect(sprite.tint).toBe(0x00ff00)

        group.destroy()
    })

    // A sprite-sheet particle changes texture mid-flight; the write is guarded
    // because assigning the same texture in v7 still re-uploads the uvs.
    test('a texture swap mid-flight reaches the sprite', () => {
        const group = groupOf()
        const animated = particle()
        group.addParticle(animated, 0)

        const [sprite] = drawn(group)
        expect(sprite.texture).toBe(Texture.EMPTY)

        const nextFrame = textureOfSize(4)
        animated.texture = nextFrame
        group.syncFrame()

        expect(sprite.texture).toBe(nextFrame)

        group.destroy()
    })

    test('removing a particle takes its sprite out, and an unknown one changes nothing', () => {
        const group = groupOf()
        const kept = particle({ x: 1 })
        const removed = particle({ x: 2 })
        group.addParticle(kept, 0)
        group.addParticle(removed, 1)

        group.removeParticle(removed)
        // Removals are deferred: the sprite leaves the container on the next frame's sync.
        group.syncFrame()
        expect(group.size).toBe(1)
        expect(drawn(group).map((sprite) => sprite.x)).toEqual([1])

        group.removeParticle(particle())
        expect(group.size).toBe(1)

        group.destroy()
    })

    test('removeAll empties the container and the mirror together', () => {
        const group = groupOf()
        group.addParticle(particle(), 0)
        group.addParticle(particle(), 1)

        group.removeAll()

        expect(group.size).toBe(0)
        expect(drawn(group)).toHaveLength(0)

        group.destroy()
    })
})

describe('PixiV7ParticleGroup sizes its container for more than the initial capacity', () => {
    // Without `autoResize`, v7's particle renderer clamps the count it draws to
    // `maxSize` and silently drops every sprite past it.
    test('the container grows past its initial capacity instead of dropping sprites', () => {
        const group = groupOf()
        const container = group.container as unknown as { autoResize: boolean; _maxSize: number; _batchSize: number }

        expect(container.autoResize).toBe(true)
        expect(container._maxSize).toBe(15000)
        expect(container._batchSize).toBe(PARTICLES_PER_BUFFER)

        group.destroy()
    })

    // Each buffer is drawn with 16-bit indices, four vertices per sprite, and WebGL 2 reads
    // index 65 535 as a primitive restart: no sprite of a full buffer may reach it.
    test('a full buffer never names vertex 65 535', () => {
        expect(PARTICLES_PER_BUFFER).toBe(16_383)
        expect(PARTICLES_PER_BUFFER * 4 - 1).toBeLessThan(0xffff)
    })
})

describe('PixiV7ParticleGroup maps blend modes onto the v7 numeric enum', () => {
    test.each([
        ['normal', 0],
        ['add', 1],
        ['multiply', 2],
        ['screen', 3],
        ['subtract', 28],
        ['overlay', 4],
        ['exclusion', 12],
    ] as const)('%s becomes %i', (mode, expected) => {
        const group = groupOf(mode)
        expect(blendModeOf(group)).toBe(expected)
        group.destroy()
    })

    test('a layer that declares no mode composites normally', () => {
        const group = groupOf()
        expect(blendModeOf(group)).toBe(0)
        group.destroy()
    })

    // Every mode this adapter reports as fixed-function has to reach the slot v7
    // actually names for it, or the capability is a claim the frame does not
    // keep. Read off the v7 enum rather than trusting the numbers above: a
    // literal that drifted from what this major means would otherwise pass by
    // matching itself.
    test('every mode reported as fixed-function maps to the slot v7 names', () => {
        const v7BlendModes = (pixi as unknown as { BLEND_MODES: Record<string, number> }).BLEND_MODES
        const capabilities = new PixiV7RendererCapabilities()
        const fixedFunction = BLEND_MODE_CATALOG.filter(
            (entry) => capabilities.blendModeSupport(entry.id) === 'fixed-function',
        )

        expect(fixedFunction.length).toBeGreaterThan(0)
        fixedFunction.forEach((entry) => {
            const group = groupOf(entry.id)
            expect(blendModeOf(group)).toBe(v7BlendModes[entry.id.replace('-', '_').toUpperCase()])
            group.destroy()
        })
    })
})
