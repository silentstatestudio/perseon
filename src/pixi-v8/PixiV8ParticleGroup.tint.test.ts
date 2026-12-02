import { describe, expect, test } from 'vitest'
import { Particle, Texture, TextureSource } from 'pixi.js'
import type { IParticleGroupOptions, IParticleVisualState } from '../core/rendering'
import { PixiV8ParticleGroup } from './PixiV8ParticleGroup'

const texture = new Texture({ source: new TextureSource({ width: 8, height: 8 }) })

const options: IParticleGroupOptions = {
    blendMode: 'normal',
    dynamicProperties: { vertex: true, rotation: true, color: true, uvs: false },
}

const visual = (tint: number, alpha = 1): IParticleVisualState =>
    ({ x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, alpha, tint, anchorX: 0.5, anchorY: 0.5, texture }) as never

/** The packed colour Pixi uploads for a particle: alpha in the top byte, then blue, green, red. */
const packed = (p: IParticleVisualState) => (p.renderHandle as Particle).color

describe('PixiV8ParticleGroup tint', () => {
    // The GPU reads the colour as BGR, so the red channel of a 0xRRGGBB tint is
    // the lowest byte of what Pixi uploads. Some Pixi 8 versions swap that for
    // the caller and some store the number as given.
    const cases: [string, number, number][] = [
        ['red', 0xff0000, 0x0000ff],
        ['green', 0x00ff00, 0x00ff00],
        ['blue', 0x0000ff, 0xff0000],
        ['an asymmetric colour', 0x123456, 0x563412],
    ]

    test.each(cases)('%s reaches the buffer as BGR when added', (_name, tint, bgr) => {
        const group = new PixiV8ParticleGroup(options)
        const p = visual(tint)
        group.addParticle(p, 0)
        expect(packed(p) & 0xffffff).toBe(bgr)
        group.destroy()
    })

    test.each(cases)('%s reaches the buffer as BGR after a sync', (_name, tint, bgr) => {
        const group = new PixiV8ParticleGroup(options)
        const p = visual(0xffffff)
        group.addParticle(p, 0)
        p.tint = tint
        group.syncFrame()
        expect(packed(p) & 0xffffff).toBe(bgr)
        group.destroy()
    })

    test('a reused Pixi particle takes the new colour', () => {
        const group = new PixiV8ParticleGroup(options)
        const first = visual(0x123456)
        group.addParticle(first, 0)
        group.removeParticle(first)
        const second = visual(0xff0000)
        group.addParticle(second, 0)
        expect(packed(second) & 0xffffff).toBe(0x0000ff)
        group.destroy()
    })

    test('alpha stays in the top byte', () => {
        const group = new PixiV8ParticleGroup(options)
        const p = visual(0x123456, 0.5)
        group.addParticle(p, 0)
        expect(packed(p) >>> 24).toBe(127)
        expect(packed(p) & 0xffffff).toBe(0x563412)
        group.destroy()
    })
})
