import { afterEach, describe, expect, test, vi } from 'vitest'
import type { IParticleVisualState } from '../core/rendering'
import type { ParticleAnimationOptions } from '../core/types'
import { Perseon, WebGLParticleGroup } from './index'
import type { WebGLTextureRef } from './index'
import { useCanvas2D } from './test2d/fixtures'
import { FakeOffscreenCanvas, parseFillStyle } from './test2d/support'
import type { DrawImageRecord, FakeContext2D } from './test2d/support'
import { closeTo, expectedCorners, loadAtlas } from './webglFixtures'

/**
 * A whole effect on the Canvas 2D fallback, from the public API to the context: an animation of the engine loaded
 * with `createAnimation`, played on a canvas that has no WebGL, stepped on the clock of animation frames, with
 * every `drawImage` that reached the context checked against the engine particle it stands for, frame by frame
 * (`webgl.smoke.test.ts` does the same against the GPU). The two effects are the ones of that file: one that
 * ends, with a tint and an alpha that change with life, and a stream that is born and dies all the time over a
 * sprite sheet of frames of three sizes.
 *
 * The engine's particles are not reachable from outside a playback, so they are collected where the engine hands
 * them over: the calls it makes to the group.
 */
const env = useCanvas2D()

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

/** The level of a color channel in the sheet of tinted copies: the nearest of the 16 levels 0, 17, 34 and on to 255. */
const level = (channel: number): number => Math.round(channel / 17) * 17

/** Where each copy on `sheet` is, and the color its multiply fill gave it: the last fill that covered the place. */
function copiesOf(sheet: FakeOffscreenCanvas): Map<string, [number, number, number]> {
    const copies = new Map<string, [number, number, number]>()
    for (const fill of sheet.ctx!.fills) {
        const color = parseFillStyle(fill.fillStyle)
        if (color) copies.set(`${fill.rect.x},${fill.rect.y},${fill.rect.w},${fill.rect.h}`, color)
    }
    return copies
}

/** The matrix a particle should be drawn with, worked out from its state with the rules of a `Sprite`. */
function expectedMatrix(particle: IParticleVisualState, offset: [number, number]): number[] {
    const texture = particle.texture as WebGLTextureRef
    const [topLeft, topRight, bottomLeft] = expectedCorners(particle, [texture.u0, texture.v0, texture.u1, texture.v1])
    return [
        topRight[0] - topLeft[0],
        topRight[1] - topLeft[1],
        bottomLeft[0] - topLeft[0],
        bottomLeft[1] - topLeft[1],
        topLeft[0] + offset[0],
        topLeft[1] + offset[1],
    ]
}

async function setup() {
    await loadAtlas(
        { spark: [0, 0, 16, 16], ember: [16, 0, 8, 8], f0: [0, 16, 16, 16], f1: [16, 16, 8, 16], f2: [24, 16, 8, 8] },
        [64, 64],
    )
    const perseon = new Perseon()
    const canvas = env.createCanvas({ cssWidth: 400, cssHeight: 300 })
    // A browser without WebGL: the stage takes Canvas 2D, as `{ backend: 'auto' }` does there.
    canvas.webglAvailable = false
    canvas.context2dAvailable = true
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const stage = perseon.createStage(canvas.asElement())
    return { perseon, canvas, stage, warn, ctx: canvas.ctx2d as FakeContext2D }
}

/** Whether a draw was made from the atlas, a draw from a frame of it that is white, or from the sheet, one that is tinted. */
const fromSheet = (draw: DrawImageRecord): boolean => draw.image instanceof FakeOffscreenCanvas

describe('a whole effect on a canvas with no WebGL', () => {
    afterEach(() => vi.restoreAllMocks())

    test('every drawImage mirrors the engine particle it stands for, in the order the engine drew them, every frame', async () => {
        const { perseon, stage, ctx } = await setup()
        const { live } = followTheEngine()
        const playback = perseon.createAnimation(SPARKS).play({ parent: stage, x: 100, y: 50 })
        let seen = 0
        let time = 1000

        for (let frame = 0; frame < 30; frame += 1) {
            const clears = ctx.clears
            const running = env.pendingFrames > 0
            time += 50
            env.frame(time)
            await env.settle()

            // One frame of the clock is one flush: one clear, then one draw per particle.
            if (running) expect(ctx.clears, `flushes in frame ${frame}`).toBe(clears + 1)
            expect(live.length).toBe(playback.numberOfParticles)
            const draws = ctx.lastFlushDraws()
            expect(draws).toHaveLength(live.length)
            seen = Math.max(seen, live.length)
            const copies =
                FakeOffscreenCanvas.instances.length > 0 ? copiesOf(FakeOffscreenCanvas.instances[0]) : new Map()
            live.forEach((particle, index) => {
                const texture = particle.texture as WebGLTextureRef
                const draw = draws[index]
                const expected = expectedMatrix(particle, [100, 50])
                expect(closeTo(draw.transform, expected, 3), `frame ${frame} particle ${index}`).toBeNull()
                const byte = Math.floor(Math.min(Math.max(particle.alpha, 0), 1) * 255)
                expect(draw.globalAlpha, `alpha, frame ${frame} particle ${index}`).toBeCloseTo(byte / 255, 6)
                expect(draw.dest).toEqual({ x: 0, y: 0, w: 1, h: 1 })
                expect([draw.source!.w, draw.source!.h]).toEqual([texture.width, texture.height])
                // The color of the particle is white, or the level of it that the copy it is drawn from was made with.
                if (fromSheet(draw)) {
                    const copy = copies.get(`${draw.source!.x},${draw.source!.y},${draw.source!.w},${draw.source!.h}`)
                    const tint = particle.tint
                    expect(copy, `copy, frame ${frame} particle ${index}`).toEqual([
                        level((tint >> 16) & 255),
                        level((tint >> 8) & 255),
                        level(tint & 255),
                    ])
                } else {
                    expect(draw.source).toEqual({
                        x: texture.u0 * 64,
                        y: texture.v0 * 64,
                        w: texture.width,
                        h: texture.height,
                    })
                }
            })
            expect(ctx.problems).toEqual([])
        }

        expect(seen).toBe(6)
        // The effect ran out: 1.2 s of life against 1.5 s of frames, and the playback went back to the pool.
        expect(playback.numberOfParticles).toBe(0)
        expect(ctx.lastFlushDraws()).toEqual([])
        perseon.destroy()
    })

    test('the tinted particles are drawn tinted from the first frame: the color of the effect is not white', async () => {
        const { perseon, stage, ctx } = await setup()
        perseon.createAnimation(SPARKS).play({ parent: stage, x: 100, y: 50 })

        env.frame(1000)
        env.frame(1050)
        await env.settle()

        expect(ctx.lastFlushDraws()).toHaveLength(6)
        expect(ctx.lastFlushDraws().every(fromSheet)).toBe(true)
        perseon.destroy()
    })

    test('the particles really change: position, rotation and alpha are not the ones they were born with', async () => {
        const { perseon, stage, ctx } = await setup()
        perseon.createAnimation(SPARKS).play({ parent: stage, x: 100, y: 50 })
        env.frame(1000)
        env.frame(1050)
        await env.settle()
        const first = ctx.lastFlushDraws().map((draw) => [...draw.transform, draw.globalAlpha])

        for (let frame = 0; frame < 10; frame += 1) env.frame(1100 + frame * 50)
        await env.settle()

        const later = ctx.lastFlushDraws().map((draw) => [...draw.transform, draw.globalAlpha])
        expect(later).toHaveLength(6)
        for (let index = 0; index < 6; index += 1) {
            expect(later[index][4], `x of ${index}`).not.toBe(first[index][4])
            expect(later[index][6], `alpha of ${index}`).not.toBe(first[index][6])
        }
        perseon.destroy()
    })

    test('replays from the pool on the same canvas and draws the same again', async () => {
        const { perseon, stage, ctx } = await setup()
        const animation = perseon.createAnimation(SPARKS)
        animation.play({ parent: stage })
        for (let frame = 0; frame < 40; frame += 1) env.frame(1000 + frame * 50)
        await env.settle()
        expect(animation.idleCount).toBe(1)
        expect(ctx.lastFlushDraws()).toEqual([])

        animation.play({ parent: stage })
        env.frame(4000)
        env.frame(4050)
        await env.settle()

        expect(ctx.lastFlushDraws()).toHaveLength(6)
        perseon.destroy()
    })

    test('two effects on one canvas are drawn in the order they were played, the later on top', async () => {
        const { perseon, stage, ctx } = await setup()
        const animation = perseon.createAnimation(SPARKS)
        animation.play({ parent: stage, x: 10, y: 10 })
        animation.play({ parent: stage, x: 200, y: 100 })

        env.frame(1000)
        env.frame(1050)
        await env.settle()

        const draws = ctx.lastFlushDraws()
        expect(draws).toHaveLength(12)
        // The first six are around (10, 10), the next six around (200, 100): nodes are offsets, not rewritten vertices.
        expect(draws.slice(0, 6).every((draw) => draw.transform[4] < 100)).toBe(true)
        expect(draws.slice(6).every((draw) => draw.transform[4] > 100)).toBe(true)
        perseon.destroy()
    })

    test('playing and then destroying the integration leaves nothing behind: no listener, no sheet, no draw waiting', async () => {
        env.withResizeObserver()
        const { perseon, stage, canvas, ctx } = await setup()
        perseon.createAnimation(SPARKS).play({ parent: stage, x: 100, y: 50 })
        env.frame(1000)
        env.frame(1050)
        await env.settle()
        expect(ctx.lastFlushDraws().length).toBeGreaterThan(0)

        perseon.destroy()
        const calls = ctx.calls.length
        await env.settle()

        expect(stage.isDestroyed).toBe(true)
        expect(canvas.listenerCount()).toBe(0)
        expect(FakeOffscreenCanvas.instances.every((sheet) => sheet.width === 0 && sheet.height === 0)).toBe(true)
        expect(ctx.calls).toHaveLength(calls)
        expect(env.pendingFrames).toBe(0)
    })

    test('the stage warned once that it was drawing with Canvas 2D, and the effect did not add to it', async () => {
        const { perseon, stage, warn } = await setup()
        perseon.createAnimation(SPARKS).play({ parent: stage })

        for (let frame = 0; frame < 20; frame += 1) env.frame(1000 + frame * 50)
        await env.settle()

        expect(warn.mock.calls.filter((call) => /Canvas 2D/.test(String(call[0])))).toHaveLength(1)
        perseon.destroy()
    })
})

describe('a stream with a sprite sheet on a canvas with no WebGL', () => {
    afterEach(() => vi.restoreAllMocks())

    test('every drawImage mirrors its particle, frame of the sheet included, while particles are born and die each step', async () => {
        const { perseon, stage, ctx } = await setup()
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
            const draws = ctx.lastFlushDraws()
            expect(draws).toHaveLength(live.length)
            most = Math.max(most, live.length)
            if (live.length <= previous && previous > 0) diedWhileBorn = true
            previous = live.length
            live.forEach((particle, index) => {
                const texture = particle.texture as WebGLTextureRef
                expect(
                    closeTo(draws[index].transform, expectedMatrix(particle, [200, 150]), 3),
                    `frame ${frame} particle ${index}`,
                ).toBeNull()
                // White: drawn from the atlas, at the frame of the sheet the particle shows now.
                expect(draws[index].image).not.toBeInstanceOf(FakeOffscreenCanvas)
                expect(draws[index].source).toEqual({
                    x: texture.u0 * 64,
                    y: texture.v0 * 64,
                    w: texture.width,
                    h: texture.height,
                })
                sizesSeen.add(`${texture.width}x${texture.height}`)
            })
            expect(ctx.problems).toEqual([])
        }

        expect(most).toBeGreaterThan(5)
        expect(diedWhileBorn).toBe(true)
        expect([...sizesSeen].sort()).toEqual(['16x16', '8x16', '8x8'])
        expect(FakeOffscreenCanvas.instances).toEqual([])
        perseon.destroy()
    })

    test('with the effect moved while it plays, the particles stay where the engine put them under the new position', async () => {
        const { perseon, stage, ctx } = await setup()
        const { live } = followTheEngine()
        const playback = perseon.createAnimation(STREAM).play({ parent: stage, x: 0, y: 0 })

        for (let frame = 0; frame < 20; frame += 1) {
            env.frame(1000 + frame * 50)
            playback.x = frame * 3
            playback.y = 150 - frame
            await env.settle()

            const draws = ctx.lastFlushDraws()
            expect(draws).toHaveLength(live.length)
            live.forEach((particle, index) => {
                expect(
                    closeTo(draws[index].transform, expectedMatrix(particle, [frame * 3, 150 - frame]), 3),
                ).toBeNull()
            })
        }
        perseon.destroy()
    })
})
