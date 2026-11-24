import { beforeEach, describe, expect, test } from 'vitest'
import { ParticleItem } from './ParticleItem'
import { FakeRenderer } from '../testing'

// D07: updateTexture advances as many frames as the step covers.
// Times are binary-exact (fps 8 → interval 0.125 s) so no float drift hides in the sums.
const sources = ['f0', 'f1', 'f2', 'f3']

const spritedParticle = (animationLoop: boolean) => {
    const renderer = new FakeRenderer()
    const particle = new ParticleItem()
    particle.setSpriteAnimation({ textures: sources, animationFPS: 8, animationLoop }, renderer)
    const tex = (source: string) => renderer.resolveTexture(source)
    return { particle, tex }
}

describe('ParticleItem.updateTexture', () => {
    beforeEach(() => expect.hasAssertions())

    test('a step shorter than the frame interval does not advance the sprite', () => {
        const { particle, tex } = spritedParticle(true)
        particle.updateTexture(0.0625)
        expect(particle.texture).toBe(tex('f0'))
    })

    test('a step of three intervals advances three frames at once', () => {
        const { particle, tex } = spritedParticle(false)
        particle.updateTexture(0.375)
        expect(particle.texture).toBe(tex('f3'))
    })

    test('a looping sprite wraps over several frames in one step (7 intervals over 4 textures → f3)', () => {
        const { particle, tex } = spritedParticle(true)
        particle.updateTexture(0.875)
        expect(particle.texture).toBe(tex('f3'))
    })

    test('a looping sprite keeps looping across steps after a multi-frame step (5 then 2 intervals → f3)', () => {
        const { particle, tex } = spritedParticle(true)
        particle.updateTexture(0.625)
        expect(particle.texture).toBe(tex('f1'))
        particle.updateTexture(0.25)
        expect(particle.texture).toBe(tex('f3'))
    })

    test('the remainder of a step is carried: 2.5 intervals then 0.5 more make 3 frames', () => {
        const { particle, tex } = spritedParticle(true)
        particle.updateTexture(0.3125)
        expect(particle.texture).toBe(tex('f2'))
        particle.updateTexture(0.0625)
        expect(particle.texture).toBe(tex('f3'))
    })

    test('a non-looping sprite whose step overshoots the end stays on its last frame', () => {
        const { particle, tex } = spritedParticle(false)
        particle.updateTexture(10)
        expect(particle.texture).toBe(tex('f3'))
        particle.updateTexture(10)
        expect(particle.texture).toBe(tex('f3'))
    })
})

// A particle that nobody gave a factor to feels none of the project's uniform forces.
describe('ParticleItem force factors', () => {
    beforeEach(() => expect.hasAssertions())

    test('a new particle has the three factors at 0', () => {
        const particle = new ParticleItem()
        expect([particle.gravityFactor, particle.dampingFactor, particle.windFactor]).toEqual([0, 0, 0])
    })

    test('reset() puts the three factors back to 0, so a recycled particle does not inherit them', () => {
        const particle = new ParticleItem()
        particle.gravityFactor = 0.5
        particle.dampingFactor = 0.5
        particle.windFactor = 0.5

        particle.reset()

        expect([particle.gravityFactor, particle.dampingFactor, particle.windFactor]).toEqual([0, 0, 0])
    })
})
