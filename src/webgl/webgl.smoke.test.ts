import { afterEach, describe, expect, test, vi } from 'vitest'
import type { IParticleVisualState } from '../core/rendering'
import type { ParticleAnimationOptions } from '../core/types'
import { Perseon, WebGLParticleGroup } from './index'
import type { WebGLTextureRef } from './index'
import { cornersOf, closeTo, expectedCorners, loadAtlas, packColor, useWebGL } from './webglFixtures'

/**
 * A whole effect, from the public API to the context: an animation of the engine loaded with `createAnimation`,
 * played on a canvas, stepped on the clock of animation frames, with every quad that reached the GPU checked
 * against the engine particle it stands for, frame by frame.
 *
 * The engine's particles are not reachable from outside a playback, so they are collected where the engine hands
 * them over: the calls it makes to the group. That also gives the draw order the engine asked for, which is the
 * order of the quads.
 */
const env = useWebGL()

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

/** A stream: particles born all the time, each living a third of a second, with a sprite sheet of three frames of different sizes. */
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

/** What the engine has handed the group: its live particles in draw order, kept up to date from the group's own calls. */
function followTheEngine(): { live: IParticleVisualState[] } {
    const live: IParticleVisualState[] = []
    const add = WebGLParticleGroup.prototype.addParticle
    const remove = WebGLParticleGroup.prototype.removeParticle
    const removeAll = WebGLParticleGroup.prototype.removeAll
    vi.spyOn(WebGLParticleGroup.prototype, 'addParticle').mockImplementation(function (
        this: WebGLParticleGroup,
        particle: IParticleVisualState,
        index: number,
    ) {
        live.splice(index, 0, particle)
        add.call(this, particle, index)
    })
    vi.spyOn(WebGLParticleGroup.prototype, 'removeParticle').mockImplementation(function (
        this: WebGLParticleGroup,
        particle: IParticleVisualState,
    ) {
        const at = live.indexOf(particle)
        if (at >= 0) live.splice(at, 1)
        remove.call(this, particle)
    })
    vi.spyOn(WebGLParticleGroup.prototype, 'removeAll').mockImplementation(function (this: WebGLParticleGroup) {
        live.length = 0
        removeAll.call(this)
    })
    return { live }
}

/** Each byte of two packed colors within one, since the alpha may be rounded before or after it multiplies the color. */
const colorsAgree = (actual: number, expected: number): boolean =>
    [0, 8, 16, 24].every((shift) => Math.abs(((actual >>> shift) & 255) - ((expected >>> shift) & 255)) <= 1)

async function setup() {
    await loadAtlas(
        { spark: [0, 0, 16, 16], ember: [16, 0, 8, 8], f0: [0, 16, 16, 16], f1: [16, 16, 8, 16], f2: [24, 16, 8, 8] },
        [64, 64],
    )
    const perseon = new Perseon()
    const canvas = env.createCanvas({ cssWidth: 400, cssHeight: 300 })
    const stage = perseon.createStage(canvas.asElement())
    return { perseon, canvas, stage, gl: canvas.gl! }
}

describe('a whole effect on a canvas', () => {
    afterEach(() => vi.restoreAllMocks())

    test('every quad mirrors the engine particle it stands for, in the order the engine drew them, every frame', async () => {
        const { perseon, stage, gl } = await setup()
        const { live } = followTheEngine()
        const playback = perseon.createAnimation(SPARKS).play({ parent: stage, x: 100, y: 50 })
        let seen = 0
        let time = 1000

        for (let frame = 0; frame < 30; frame += 1) {
            const clears = gl.clears
            const running = env.pendingFrames > 0
            time += 50
            env.frame(time)
            await env.settle()

            // One frame of the clock is one flush: one clear, one draw of the one group. Once the effect is over nothing asks for frames.
            if (running) expect(gl.clears, `flushes in frame ${frame}`).toBe(clears + 1)
            expect(live.length).toBe(playback.numberOfParticles)
            const quads = gl.lastFlushQuads()
            expect(quads).toHaveLength(live.length)
            seen = Math.max(seen, live.length)
            live.forEach((particle, index) => {
                const texture = particle.texture as WebGLTextureRef
                const expected = expectedCorners(particle, [texture.u0, texture.v0, texture.u1, texture.v1]).flat()
                expect(closeTo(cornersOf(quads[index]).flat(), expected, 3), `frame ${frame} quad ${index}`).toBeNull()
                const packed = packColor(particle.tint, particle.alpha)
                expect(colorsAgree(quads[index].color, packed), `color, frame ${frame} quad ${index}`).toBe(true)
            })
            if (live.length > 0) expect(gl.lastFlushDraws().map((draw) => draw.offsetUniform)).toEqual([[100, 50]])
            expect(gl.problems).toEqual([])
        }

        expect(seen).toBe(6)
        // The effect ran out: 1.2 s of life against 1.5 s of frames, and the playback went back to the pool.
        expect(playback.numberOfParticles).toBe(0)
        expect(gl.lastFlushQuads()).toEqual([])
        perseon.destroy()
    })

    test('the particles really change: position, rotation, alpha and color are not the ones they were born with', async () => {
        const { perseon, stage, gl } = await setup()
        perseon.createAnimation(SPARKS).play({ parent: stage, x: 100, y: 50 })
        env.frame(1000)
        env.frame(1050)
        await env.settle()
        const first = gl.lastFlushQuads().map((quad) => [...cornersOf(quad)[0], quad.color])

        for (let frame = 0; frame < 10; frame += 1) env.frame(1100 + frame * 50)
        await env.settle()

        const later = gl.lastFlushQuads().map((quad) => [...cornersOf(quad)[0], quad.color])
        expect(later).toHaveLength(6)
        for (let index = 0; index < 6; index += 1) {
            expect(later[index][0], `x of ${index}`).not.toBe(first[index][0])
            expect(later[index][4], `color of ${index}`).not.toBe(first[index][4])
        }
        perseon.destroy()
    })

    test('replays from the pool on the same canvas and draws the same again', async () => {
        const { perseon, stage, gl } = await setup()
        const animation = perseon.createAnimation(SPARKS)
        animation.play({ parent: stage })
        for (let frame = 0; frame < 40; frame += 1) env.frame(1000 + frame * 50)
        await env.settle()
        expect(animation.idleCount).toBe(1)
        expect(gl.lastFlushQuads()).toEqual([])

        animation.play({ parent: stage })
        env.frame(4000)
        env.frame(4050)
        await env.settle()

        expect(gl.lastFlushQuads()).toHaveLength(6)
        perseon.destroy()
    })

    test('two effects on one canvas are drawn in the order they were played, the later on top', async () => {
        const { perseon, stage, gl } = await setup()
        const animation = perseon.createAnimation(SPARKS)
        animation.play({ parent: stage, x: 10, y: 10 })
        animation.play({ parent: stage, x: 200, y: 100 })

        env.frame(1000)
        env.frame(1050)
        await env.settle()

        expect(gl.lastFlushDraws().map((draw) => draw.offsetUniform)).toEqual([
            [10, 10],
            [200, 100],
        ])
        expect(gl.lastFlushQuads()).toHaveLength(12)
        perseon.destroy()
    })
})

describe('a stream with a sprite sheet on a canvas', () => {
    afterEach(() => vi.restoreAllMocks())

    test('every quad mirrors its particle, frame of the sheet included, while particles are born and die each step', async () => {
        const { perseon, stage, gl } = await setup()
        const { live } = followTheEngine()
        const playback = perseon.createAnimation(STREAM).play({ parent: stage, x: 200, y: 150 })
        const sizesSeen = new Set<string>()
        let most = 0
        let diedWhileBorn = false
        let previous = 0

        for (let frame = 0; frame < 40; frame += 1) {
            env.frame(1000 + frame * 50)
            await env.settle()

            expect(live.length).toBe(playback.numberOfParticles)
            const quads = gl.lastFlushQuads()
            expect(quads).toHaveLength(live.length)
            most = Math.max(most, live.length)
            if (live.length <= previous && previous > 0) diedWhileBorn = true
            previous = live.length
            live.forEach((particle, index) => {
                const texture = particle.texture as WebGLTextureRef
                const expected = expectedCorners(particle, [texture.u0, texture.v0, texture.u1, texture.v1]).flat()
                expect(closeTo(cornersOf(quads[index]).flat(), expected, 3), `frame ${frame} quad ${index}`).toBeNull()
                sizesSeen.add(`${texture.width}x${texture.height}`)
            })
            // One page, one group, fewer particles than a batch: one draw at most.
            expect(gl.lastFlushDraws().length).toBeLessThanOrEqual(1)
            expect(gl.problems).toEqual([])
        }

        expect(most).toBeGreaterThan(5)
        expect(diedWhileBorn).toBe(true)
        expect([...sizesSeen].sort()).toEqual(['16x16', '8x16', '8x8'])
        perseon.destroy()
    })

    test('with the effect moved while it plays, the quads stay where the engine put them', async () => {
        const { perseon, stage, gl } = await setup()
        const { live } = followTheEngine()
        const playback = perseon.createAnimation(STREAM).play({ parent: stage, x: 0, y: 0 })

        for (let frame = 0; frame < 20; frame += 1) {
            env.frame(1000 + frame * 50)
            playback.x = frame * 3
            playback.y = 150 - frame
            await env.settle()

            const quads = gl.lastFlushQuads()
            expect(quads).toHaveLength(live.length)
            if (live.length > 0) {
                expect(gl.lastFlushDraws().map((draw) => draw.offsetUniform)).toEqual([[frame * 3, 150 - frame]])
            }
            live.forEach((particle, index) => {
                const texture = particle.texture as WebGLTextureRef
                const expected = expectedCorners(particle, [texture.u0, texture.v0, texture.u1, texture.v1]).flat()
                expect(closeTo(cornersOf(quads[index]).flat(), expected, 3)).toBeNull()
            })
        }
        perseon.destroy()
    })
})
