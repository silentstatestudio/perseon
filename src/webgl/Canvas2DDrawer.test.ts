import { describe, expect, test, vi } from 'vitest'
import type { IParticleVisualState } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'
import { WebGLParticleAtlas, WebGLParticleRenderer } from './index'
import { context2dOf, makeStageWorld, useCanvas2D } from './test2d/fixtures'
import { FakeOffscreenCanvas } from './test2d/support'
import type { Transform } from './test2d/support'
import { DYNAMIC, atlasData, loadAtlas, particle, trackAtlas } from './webglFixtures'
import { FakeCanvas, FakeImage, FakeImageBitmap } from './webglTestSupport'

/**
 * The Canvas 2D drawer: what a stage draws with when `backend` is `'canvas2d'`. It reads the vertices the group
 * already writes (three corners of a quad give the matrix of a `setTransform`, the texture coordinates the source
 * rectangle, the packed color the alpha) and draws each particle with one `setTransform` and one `drawImage` of
 * the unit square, so the position, scale, rotation and anchor come out as they do in WebGL.
 *
 * The matrices below are worked out by hand from the rules of a `Sprite`: scale, then rotation, then position,
 * with the anchor taken over the size of the frame; the atlas image is 64 by 64 so the texture coordinates are
 * exact in 32 bits. What the two drawers have in common (order, visibility, one draw per task) is checked once
 * for both in `WebGLStage.drawers.test.ts`; the color is in `tintSheet.test.ts`.
 */
const env = useCanvas2D()

/** The frames: `spark` is 16 by 8 at (8, 16) of the 64 by 64 image, `ember` 8 by 8 at (16, 0). */
const FRAMES = { spark: [8, 16, 16, 8], ember: [16, 0, 8, 8] } as const satisfies Record<
    string,
    [number, number, number, number]
>

async function setup(options: { cssWidth?: number; cssHeight?: number; pixelRatio?: number } = {}) {
    await loadAtlas({ spark: [...FRAMES.spark], ember: [...FRAMES.ember] }, [64, 64])
    const world = makeStageWorld(env, 'canvas2d', options)
    const spark = world.renderer.resolveTexture('spark')
    const ember = world.renderer.resolveTexture('ember')
    return { ...world, spark, ember, ctx: context2dOf(world.canvas) }
}

/** Draws one particle of `spark` with `overrides`, and gives back what the context saw of the last flush. */
async function drawOne(
    overrides: Partial<IParticleVisualState>,
    options: Parameters<typeof setup>[0] = {},
    offset: { x?: number; y?: number } = {},
) {
    const world = await setup(options)
    world.root.x = offset.x ?? 0
    world.root.y = offset.y ?? 0
    const group = world.root.createParticleGroup(DYNAMIC)
    group.addParticle(particle(world.spark, overrides), 0)
    group.syncFrame()
    await env.settle()
    return { ...world, draws: world.ctx.lastFlushDraws() }
}

/** Compares a transform with the one worked out by hand, to 4 decimals, naming where they differ. */
function sameTransform(actual: Transform, expected: Transform): string | null {
    for (let index = 0; index < 6; index += 1) {
        if (Math.abs(actual[index] - expected[index]) >= 0.00005) {
            return `[${'abcdef'[index]}] is ${actual[index]}, expected ${expected[index]}`
        }
    }
    return null
}

describe('the matrix of a particle', () => {
    test('no rotation, scaled, with the anchor in the middle, under a moved node: a 16 by 8 frame at (10, 20) with scale (2, 3) under (100, 50)', async () => {
        // 32 by 24 after scale; the top left corner is (10 − 16, 20 − 12) = (−6, 8), plus the node: (94, 58).
        const { draws, ctx } = await drawOne({ x: 10, y: 20, scaleX: 2, scaleY: 3 }, {}, { x: 100, y: 50 })

        expect(draws).toHaveLength(1)
        expect(draws[0].transform).toEqual([32, 0, 0, 24, 94, 58])
        expect(ctx.problems).toEqual([])
    })

    test('draws the unit square, so the matrix is all that places and sizes it', async () => {
        const { draws } = await drawOne({})

        expect(draws[0].dest).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    })

    test('a ratio of 2 doubles the matrix, the translation included: the buffer is twice the CSS size', async () => {
        env.devicePixelRatio = 2
        const { draws, canvas } = await drawOne({ x: 10, y: 20, scaleX: 2, scaleY: 3 }, {}, { x: 100, y: 50 })

        expect([canvas.width, canvas.height]).toEqual([400, 200])
        expect(draws[0].transform).toEqual([64, 0, 0, 48, 188, 116])
    })

    test('a ratio that does not divide the size takes the ratio of the rounded buffer, as WebGL projects with it', async () => {
        // 100.5 × 1.5 = 150.75, rounded to 151: the matrix scales by 151 / 100.5, and 75 / 50.2 vertically.
        env.devicePixelRatio = 1.5
        const { draws, canvas } = await drawOne({ x: 0, y: 0 }, { cssWidth: 100.5, cssHeight: 50.2 })

        expect([canvas.width, canvas.height]).toEqual([151, 75])
        const rx = 151 / 100.5
        const ry = 75 / 50.2
        expect(sameTransform(draws[0].transform, [16 * rx, 0, 0, 8 * ry, -8 * rx, -4 * ry])).toBeNull()
    })

    test('a negative scale flips the frame: scale x of −1 goes left from the anchor', async () => {
        // Anchor in the middle of 16 by 8: x0 = −0.5 · 16 · −1 = 8, and the right edge is at 8 − 16 = −8, so the
        // top left corner of the unit square lands on (x + 8, y − 4) and the x edge points left.
        const { draws } = await drawOne({ x: 30, y: 40, scaleX: -1 })

        expect(draws[0].transform).toEqual([-16, 0, 0, 8, 38, 36])
    })

    test('a negative scale on both axes flips both edges', async () => {
        const { draws } = await drawOne({ x: 30, y: 40, scaleX: -1, scaleY: -1 })

        expect(draws[0].transform).toEqual([-16, 0, 0, -8, 38, 44])
    })

    test('the anchor is taken over the scaled frame: (1, 1) puts the bottom right corner on the position', async () => {
        const { draws } = await drawOne({ x: 100, y: 100, anchorX: 1, anchorY: 1 })

        expect(draws[0].transform).toEqual([16, 0, 0, 8, 84, 92])
    })

    test('the anchor (0, 0) puts the top left corner on the position', async () => {
        const { draws } = await drawOne({ x: 100, y: 100, anchorX: 0, anchorY: 0 })

        expect(draws[0].transform).toEqual([16, 0, 0, 8, 100, 100])
    })

    test('a quarter turn with the anchor in the middle rotates the frame about the position, clockwise as the canvas goes', async () => {
        // Top left corner: (50 − (−4)·1, 60 + (−8)·1) = (54, 52); the x edge points down (0, 16), the y edge left (−8, 0).
        const { draws } = await drawOne({ x: 50, y: 60, rotation: Math.PI / 2 })

        expect(sameTransform(draws[0].transform, [0, 16, -8, 0, 54, 52])).toBeNull()
    })

    test('a quarter turn about the top left corner leaves that corner on the position', async () => {
        const { draws } = await drawOne({ x: 50, y: 60, rotation: Math.PI / 2, anchorX: 0, anchorY: 0 })

        expect(sameTransform(draws[0].transform, [0, 16, -8, 0, 50, 60])).toBeNull()
    })

    test('a half turn is a flip of both edges, about the anchor', async () => {
        const { draws } = await drawOne({ x: 50, y: 60, rotation: Math.PI })

        expect(sameTransform(draws[0].transform, [-16, 0, 0, -8, 58, 64])).toBeNull()
    })

    test('an eighth of a turn, scaled: the edges are the scaled frame turned', async () => {
        const turn = Math.PI / 4
        const cos = Math.cos(turn)
        const sin = Math.sin(turn)
        // 32 by 8 after scale, anchor (0, 0), at (10, 10): a = 32·cos, b = 32·sin, c = −8·sin, d = 8·cos.
        const { draws } = await drawOne({ x: 10, y: 10, rotation: turn, scaleX: 2, anchorX: 0, anchorY: 0 })

        expect(sameTransform(draws[0].transform, [32 * cos, 32 * sin, -8 * sin, 8 * cos, 10, 10])).toBeNull()
    })

    test('rotation is applied after scale: a stretched frame turned a quarter keeps its long edge, now vertical', async () => {
        const { draws } = await drawOne({ rotation: Math.PI / 2, scaleX: 3, anchorX: 0, anchorY: 0, x: 5, y: 5 })

        expect(sameTransform(draws[0].transform, [0, 48, -8, 0, 5, 5])).toBeNull()
    })

    test('the offsets of the root and of a child node are added to the translation', async () => {
        const world = await setup()
        world.root.x = 100
        world.root.y = 20
        const child = world.root.createChildNode()
        child.x = 7
        child.y = 3
        const group = child.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.spark, { x: 5, y: 6, anchorX: 0, anchorY: 0 }), 0)
        group.syncFrame()

        await env.settle()

        expect(world.ctx.lastFlushDraws()[0].transform).toEqual([16, 0, 0, 8, 112, 29])
    })

    test('a node moved after the draw moves the particle at the next one, with nothing rewritten', async () => {
        const world = await setup()
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.spark, { anchorX: 0, anchorY: 0 }), 0)
        group.syncFrame()
        await env.settle()

        world.root.x = 30
        world.root.y = 40
        await env.settle()

        expect(world.ctx.lastFlushDraws()[0].transform).toEqual([16, 0, 0, 8, 30, 40])
    })

    test('the transform is set again for each particle: the matrices of two particles do not leak into each other', async () => {
        const world = await setup()
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.spark, { x: 10, y: 10, anchorX: 0, anchorY: 0, scaleX: 3 }), 0)
        group.addParticle(particle(world.ember, { x: 50, y: 60, anchorX: 0, anchorY: 0 }), 1)
        group.syncFrame()

        await env.settle()

        expect(world.ctx.lastFlushDraws().map((draw) => draw.transform)).toEqual([
            [48, 0, 0, 8, 10, 10],
            [8, 0, 0, 8, 50, 60],
        ])
    })
})

describe('the source rectangle', () => {
    test('is the frame in pixels of the image, from the texture coordinates', async () => {
        const { draws, ctx } = await drawOne({})

        expect(draws[0].source).toEqual({ x: 8, y: 16, w: 16, h: 8 })
        expect(ctx.problems).toEqual([])
    })

    test('is the frame of each particle, so frames of different sizes are told apart', async () => {
        const world = await setup()
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.ember, { x: 1 }), 0)
        group.addParticle(particle(world.spark, { x: 2 }), 1)
        group.addParticle(particle(world.ember, { x: 3 }), 2)
        group.syncFrame()

        await env.settle()

        expect(world.ctx.lastFlushDraws().map((draw) => draw.source)).toEqual([
            { x: 16, y: 0, w: 8, h: 8 },
            { x: 8, y: 16, w: 16, h: 8 },
            { x: 16, y: 0, w: 8, h: 8 },
        ])
    })

    test('is read at the scale of the atlas: the pixels of the image, whatever the CSS size of the frame is', async () => {
        await loadAtlas({ half: [8, 16, 32, 16] }, [64, 64], 2)
        const world = makeStageWorld(env, 'canvas2d')
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.renderer.resolveTexture('half'), { anchorX: 0, anchorY: 0 }), 0)
        group.syncFrame()

        await env.settle()

        const draw = context2dOf(world.canvas).lastFlushDraws()[0]
        expect(draw.source).toEqual({ x: 8, y: 16, w: 32, h: 16 })
        // 32 by 16 pixels at a scale of 2 are 16 by 8 CSS pixels.
        expect(draw.transform).toEqual([16, 0, 0, 8, 0, 0])
    })

    test('is in whole pixels, though the texture coordinates are 32-bit floats that do not land on them', async () => {
        // 33 / 100 and 7 / 100 are not exact in 32 bits: times 100 they come back a hair off the pixel.
        await loadAtlas({ odd: [33, 7, 21, 13] }, [100, 100])
        const world = makeStageWorld(env, 'canvas2d')
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.renderer.resolveTexture('odd'), { tint: 0xffffff }), 0)
        group.addParticle(particle(world.renderer.resolveTexture('odd'), { tint: 0x336699 }), 1)
        group.syncFrame()

        await env.settle()

        const ctx = context2dOf(world.canvas)
        const [white, tinted] = ctx.lastFlushDraws()
        expect(white.source).toEqual({ x: 33, y: 7, w: 21, h: 13 })
        expect(tinted.source).toMatchObject({ w: 21, h: 13 })
        const sheet = FakeOffscreenCanvas.instances[0]
        expect(sheet.ctx!.draws[0].source).toEqual({ x: 33, y: 7, w: 21, h: 13 })
        expect(sheet.ctx!.fills[0].rect).toMatchObject({ w: 21, h: 13 })
    })

    test('draws from the image of the atlas page itself, not from a copy', async () => {
        const world = await setup()
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.spark), 0)
        group.syncFrame()
        await env.settle()

        const image = world.ctx.lastFlushDraws()[0].image

        expect(image).toBeInstanceOf(FakeImage)
        expect((image as FakeImage).width).toBe(64)
    })
})

describe('alpha', () => {
    test('is the byte the group keeps, over 255', async () => {
        const world = await setup()
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.spark, { alpha: 0.5 }), 0)
        group.addParticle(particle(world.spark, { alpha: 1 }), 1)
        group.addParticle(particle(world.spark, { alpha: 0.2 }), 2)
        group.syncFrame()

        await env.settle()

        const alphas = world.ctx.lastFlushDraws().map((draw) => draw.globalAlpha)
        expect(alphas[0]).toBeCloseTo(127 / 255, 6)
        expect(alphas[1]).toBe(1)
        expect(alphas[2]).toBeCloseTo(51 / 255, 6)
    })

    test('an alpha of 0, and one so small that its byte is 0, draw nothing', async () => {
        const world = await setup()
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.spark, { x: 1, alpha: 0 }), 0)
        group.addParticle(particle(world.spark, { x: 2, alpha: 0.003 }), 1)
        group.addParticle(particle(world.spark, { x: 3, alpha: 0.004 }), 2)
        group.addParticle(particle(world.spark, { x: 4, alpha: -1 }), 3)
        group.syncFrame()

        await env.settle()

        // Only the third has a byte of 1; the particles are not reordered.
        const draws = world.ctx.lastFlushDraws()
        expect(draws).toHaveLength(1)
        expect(draws[0].globalAlpha).toBeCloseTo(1 / 255, 6)
    })

    test('an alpha above 1 is 1', async () => {
        const { draws } = await drawOne({ alpha: 7 })

        expect(draws[0].globalAlpha).toBe(1)
    })

    test('is set only when it changes along the draw, not once per particle', async () => {
        const world = await setup()
        const group = world.root.createParticleGroup(DYNAMIC)
        const alphas = [0.5, 0.5, 0.5, 1, 1, 0.5, 0.5]
        alphas.forEach((alpha, index) => group.addParticle(particle(world.spark, { alpha, x: index }), index))
        group.syncFrame()
        await env.settle()
        world.ctx.reset()

        group.syncFrame()
        await env.settle()

        // Three runs of one alpha: at most three writes for seven particles.
        expect(world.ctx.lastFlushDraws()).toHaveLength(7)
        expect(world.ctx.writes.globalAlpha ?? 0).toBeLessThanOrEqual(3)
    })

    test('is set again in the next draw: it does not trust what it set before, since a resize resets it', async () => {
        const world = await setup({ cssWidth: 200, cssHeight: 100 })
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.spark, { alpha: 0.5, anchorX: 0, anchorY: 0 }), 0)
        group.syncFrame()
        await env.settle()

        env.devicePixelRatio = 2
        world.stage.invalidate()
        await env.settle()

        const draws = world.ctx.lastFlushDraws()
        expect(draws).toHaveLength(1)
        expect(draws[0].globalAlpha).toBeCloseTo(127 / 255, 6)
        expect(draws[0].transform).toEqual([32, 0, 0, 16, 0, 0])
        expect(world.ctx.problems).toEqual([])
    })
})

describe('the blend of a group', () => {
    /** Draws one particle in a group of `mode` and gives the composite operation it ran with. */
    async function operationOf(mode: ParticleBlendMode | undefined): Promise<string> {
        const world = await setup()
        const group = world.root.createParticleGroup({ ...DYNAMIC, blendMode: mode })
        group.addParticle(particle(world.spark), 0)
        group.syncFrame()
        await env.settle()
        return world.ctx.lastFlushDraws()[0].globalCompositeOperation
    }

    test.each([
        ['normal', 'source-over'],
        ['add', 'lighter'],
        ['multiply', 'multiply'],
        ['screen', 'screen'],
        ['exclusion', 'exclusion'],
    ] as const)('%s draws with %s', async (mode, operation) => {
        expect(await operationOf(mode)).toBe(operation)
    })

    test('a group with no blend mode draws normal', async () => {
        expect(await operationOf(undefined)).toBe('source-over')
    })

    test('subtract draws as normal: Canvas 2D has no subtraction', async () => {
        expect(await operationOf('subtract')).toBe('source-over')
    })

    test.each([
        'overlay',
        'darken',
        'lighten',
        'color-dodge',
        'color-burn',
        'hard-light',
        'soft-light',
        'difference',
    ] as const)('%s, which WebGL does not do either, draws as normal even though Canvas 2D has it', async (mode) => {
        expect(await operationOf(mode)).toBe('source-over')
    })

    test('each group draws with its own mode, in order, and a mode is set only when it changes', async () => {
        const world = await setup()
        const modes: ParticleBlendMode[] = ['normal', 'add', 'add', 'multiply', 'add']
        for (const mode of modes) {
            const group = world.root.createParticleGroup({ ...DYNAMIC, blendMode: mode })
            group.addParticle(particle(world.spark), 0)
            group.syncFrame()
        }
        await env.settle()
        world.ctx.reset()

        world.stage.invalidate()
        await env.settle()

        expect(world.ctx.lastFlushDraws().map((draw) => draw.globalCompositeOperation)).toEqual([
            'source-over',
            'lighter',
            'lighter',
            'multiply',
            'lighter',
        ])
        // Four runs of one mode, and the first may set 'source-over' too: at most five writes, fewer than particles.
        expect(world.ctx.writes.globalCompositeOperation ?? 0).toBeLessThanOrEqual(4)
        expect(world.ctx.problems).toEqual([])
    })

    test('an empty group sets nothing', async () => {
        const world = await setup()
        world.root.createParticleGroup({ ...DYNAMIC, blendMode: 'add' })
        world.ctx.reset()

        world.stage.invalidate()
        await env.settle()

        expect(world.ctx.draws).toEqual([])
    })
})

describe('what a flush does to the canvas', () => {
    test('clears the whole buffer once, with the identity transform, before it draws anything', async () => {
        const world = await setup({ cssWidth: 200, cssHeight: 100 })
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.spark, { x: 10, y: 10 }), 0)
        group.addParticle(particle(world.spark, { x: 20, y: 10 }), 1)
        group.syncFrame()
        await env.settle()

        world.ctx.reset()
        group.syncFrame()
        await env.settle()

        expect(world.ctx.clearRects).toEqual([{ rect: { x: 0, y: 0, w: 200, h: 100 }, transform: [1, 0, 0, 1, 0, 0] }])
        const order = world.ctx.calls.map((call) => call.name)
        expect(order.indexOf('clearRect')).toBeLessThan(order.indexOf('drawImage'))
        expect(world.ctx.lastFlushDraws()).toHaveLength(2)
    })

    test('clears the buffer at its size in pixels, not in CSS pixels', async () => {
        env.devicePixelRatio = 2
        const world = await setup({ cssWidth: 200, cssHeight: 100 })

        world.stage.invalidate()
        await env.settle()

        expect(world.ctx.clearRects.at(-1)?.rect).toEqual({ x: 0, y: 0, w: 400, h: 200 })
    })

    test('clears the canvas when there is nothing to draw, and when the last effect leaves', async () => {
        const world = await setup()
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.spark), 0)
        group.syncFrame()
        await env.settle()
        const clears = world.ctx.clears

        world.root.unmount()
        await env.settle()

        expect(world.ctx.clears).toBe(clears + 1)
        expect(world.ctx.lastFlushDraws()).toEqual([])
    })

    test('one clear and one draw per canvas and frame, however many groups and particles: the same microtask', async () => {
        const world = await setup()
        const groups = [0, 1, 2].map(() => world.root.createParticleGroup(DYNAMIC))
        groups.forEach((group, which) => {
            for (let index = 0; index < 5; index += 1)
                group.addParticle(particle(world.spark, { x: which * 10 + index }), index)
        })
        await env.settle()
        const clears = world.ctx.clears

        for (const group of groups) group.syncFrame()
        world.root.x += 1
        await Promise.resolve()

        expect(world.ctx.clears).toBe(clears + 1)
        expect(world.ctx.lastFlushDraws()).toHaveLength(15)
    })

    test('draws one particle with one setTransform and one drawImage, and nothing else per particle', async () => {
        const world = await setup()
        const group = world.root.createParticleGroup(DYNAMIC)
        for (let index = 0; index < 10; index += 1) group.addParticle(particle(world.spark, { x: index }), index)
        group.syncFrame()
        await env.settle()
        world.ctx.reset()

        group.syncFrame()
        await env.settle()

        expect(world.ctx.count('drawImage')).toBe(10)
        expect(world.ctx.count('setTransform')).toBeLessThanOrEqual(11)
        expect(world.ctx.count('fillRect')).toBe(0)
    })

    test('smooths the images, and says so in every draw: a size change resets it, and a page may have turned it off', async () => {
        const world = await setup()
        world.ctx.imageSmoothingEnabled = false
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.spark), 0)
        group.syncFrame()

        await env.settle()
        expect(world.ctx.lastFlushDraws()[0].imageSmoothingEnabled).toBe(true)

        world.ctx.imageSmoothingEnabled = false
        env.devicePixelRatio = 2
        world.stage.invalidate()
        await env.settle()
        expect(world.ctx.lastFlushDraws()[0].imageSmoothingEnabled).toBe(true)
    })

    test('takes a 2D context the page already used as it is, and draws from a clean transform whatever the page left', async () => {
        await loadAtlas({ spark: [...FRAMES.spark] }, [64, 64])
        const canvas = env.createCanvas({ cssWidth: 200, cssHeight: 100 })
        canvas.context2dAvailable = true
        canvas.webglAvailable = false
        const pageContext = canvas.getContext('2d')!
        pageContext.setTransform(3, 0, 0, 3, 7, 7)
        pageContext.globalAlpha = 0.1
        pageContext.globalCompositeOperation = 'xor'
        const renderer = new WebGLParticleRenderer()
        const stage = renderer.createStage(canvas.asElement(), { backend: 'canvas2d' })
        const root = renderer.createRootNode()
        root.mount(stage)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark'), { anchorX: 0, anchorY: 0 }), 0)
        group.syncFrame()

        await env.settle()

        expect(canvas.ctx2d).toBe(pageContext)
        expect(pageContext.clearRects.at(-1)).toEqual({
            rect: { x: 0, y: 0, w: 200, h: 100 },
            transform: [1, 0, 0, 1, 0, 0],
        })
        const draw = pageContext.lastFlushDraws()[0]
        expect(draw.transform).toEqual([16, 0, 0, 8, 0, 0])
        expect(draw.globalAlpha).toBe(1)
        expect(draw.globalCompositeOperation).toBe('source-over')
        renderer.destroy()
    })

    test('does not touch the size of the buffer when it has not changed: setting it clears the canvas and resets the context', async () => {
        const world = await setup()
        world.stage.invalidate()
        await env.settle()
        const writes = world.canvas.sizeWrites

        world.stage.invalidate()
        await env.settle()

        expect(world.canvas.sizeWrites).toBe(writes)
    })
})

describe('a draw the browser refuses', () => {
    test('ends its group for that frame, not the frame: the next groups are drawn, it is said once, and the next frame is whole', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const world = await setup()
        const first = world.root.createParticleGroup(DYNAMIC)
        first.addParticle(particle(world.spark, { x: 1 }), 0)
        first.addParticle(particle(world.spark, { x: 2, alpha: 0.5 }), 1)
        const second = world.root.createParticleGroup(DYNAMIC)
        second.addParticle(particle(world.spark, { x: 3, alpha: 0.5 }), 0)
        first.syncFrame()
        second.syncFrame()
        await env.settle()
        const original = world.ctx.drawImage.bind(world.ctx)
        // The next drawImage is refused, once.
        let refuse = true
        world.ctx.drawImage = (...args: unknown[]): void => {
            if (refuse) {
                refuse = false
                throw new DOMException('The image is broken', 'InvalidStateError')
            }
            original(...args)
        }

        world.stage.invalidate()
        await env.settle()

        // The refusal ends the first group; the second group draws, and its alpha is set again.
        expect(world.ctx.lastFlushDraws().map((draw) => draw.transform[4])).toEqual([-5])
        expect(world.ctx.lastFlushDraws()[0].globalAlpha).toBeCloseTo(127 / 255, 6)
        expect(warn.mock.calls.filter((call) => /Canvas 2D could not draw/.test(String(call[0])))).toHaveLength(1)

        refuse = true
        world.stage.invalidate()
        await env.settle()
        world.stage.invalidate()
        await env.settle()

        expect(world.ctx.lastFlushDraws()).toHaveLength(3)
        expect(warn.mock.calls.filter((call) => /Canvas 2D could not draw/.test(String(call[0])))).toHaveLength(1)
        vi.restoreAllMocks()
    })
})

describe('many particles', () => {
    test('are drawn one by one in the order of the group, with no batches and no limit of a batch', async () => {
        const world = await setup({ cssWidth: 2000, cssHeight: 100 })
        const group = world.root.createParticleGroup(DYNAMIC)
        const count = 20_000
        for (let index = 0; index < count; index += 1) {
            group.addParticle(particle(world.spark, { x: index % 2000, y: (index / 2000) | 0 }), index)
        }
        group.syncFrame()

        await env.settle()

        const draws = world.ctx.lastFlushDraws()
        expect(draws).toHaveLength(count)
        expect(draws[16_384].transform[4]).toBeCloseTo((16_384 % 2000) - 8, 3)
        expect(draws[count - 1].transform[4]).toBeCloseTo(((count - 1) % 2000) - 8, 3)
        expect(world.ctx.problems).toEqual([])
    })

    test('the draw order is the order of the layers and then of the particles of each', async () => {
        const world = await setup()
        const bottom = world.root.createParticleGroup(DYNAMIC)
        const top = world.root.createParticleGroup(DYNAMIC)
        top.addParticle(particle(world.spark, { x: 3 }), 0)
        bottom.addParticle(particle(world.spark, { x: 1 }), 0)
        bottom.addParticle(particle(world.spark, { x: 2 }), 1)
        bottom.syncFrame()
        top.syncFrame()

        await env.settle()

        expect(world.ctx.lastFlushDraws().map((draw) => draw.transform[4])).toEqual([-7, -6, -5])
    })

    test('moving a group in the list of its node changes the order the next draw uses', async () => {
        const world = await setup()
        const first = world.root.createParticleGroup(DYNAMIC)
        const second = world.root.createParticleGroup(DYNAMIC)
        first.addParticle(particle(world.spark, { x: 1 }), 0)
        second.addParticle(particle(world.spark, { x: 2 }), 0)
        first.syncFrame()
        second.syncFrame()
        await env.settle()

        world.root.setGroupIndex(first, 1)
        await env.settle()

        expect(world.ctx.lastFlushDraws().map((draw) => draw.transform[4])).toEqual([-6, -7])
    })
})

describe('the images an atlas can be made of', () => {
    const data = () => atlasData({ spark: [...FRAMES.spark] })

    test("an <img> element is drawn as it is, and is the page's: the atlas does not close it", async () => {
        const image = new FakeImage(64, 64)
        const atlas = trackAtlas()
        await atlas.load(image.asElement(), data())
        const world = makeStageWorld(env, 'canvas2d')
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.renderer.resolveTexture('spark')), 0)
        group.syncFrame()

        await env.settle()

        expect(context2dOf(world.canvas).lastFlushDraws()[0].image).toBe(image)
    })

    test('a <canvas> is drawn as it is, with whatever it holds when the draw happens', async () => {
        const sheet = new FakeCanvas({ width: 64, height: 64 })
        const atlas = trackAtlas()
        await atlas.load(sheet.asElement(), data())
        const world = makeStageWorld(env, 'canvas2d')
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.renderer.resolveTexture('spark')), 0)
        group.syncFrame()

        await env.settle()

        const ctx = context2dOf(world.canvas)
        expect(ctx.lastFlushDraws()[0].image).toBe(sheet)
        expect(ctx.problems).toEqual([])
    })

    test('an image fetched from a URL is the ImageBitmap the atlas decoded, drawn without being premultiplied again', async () => {
        env.serve('/fx/atlas.png', { width: 64, height: 64 })
        const atlas = trackAtlas()
        await atlas.load('/fx/atlas.png', data())
        const world = makeStageWorld(env, 'canvas2d')
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.renderer.resolveTexture('spark')), 0)
        group.syncFrame()

        await env.settle()

        const ctx = context2dOf(world.canvas)
        const image = ctx.lastFlushDraws()[0].image
        expect(image).toBeInstanceOf(FakeImageBitmap)
        expect(image).toBe(env.bitmaps[0])
        expect(ctx.problems).toEqual([])
    })

    test('a Blob, a file the page picked, is decoded and drawn the same way', async () => {
        const atlas = trackAtlas()
        await atlas.load(env.blob(64, 64), data())
        const world = makeStageWorld(env, 'canvas2d')
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.renderer.resolveTexture('spark')), 0)
        group.syncFrame()

        await env.settle()

        expect(context2dOf(world.canvas).lastFlushDraws()[0].image).toBe(env.bitmaps[0])
    })

    test('an atlas image of another origin that a WebGL stage could not use is drawn all the same: no texture, no CORS check', async () => {
        const image = new FakeImage(64, 64)
        const atlas = trackAtlas()
        await atlas.load(image.asElement(), data())
        const world = makeStageWorld(env, 'canvas2d')
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.renderer.resolveTexture('spark')), 0)
        group.syncFrame()

        await env.settle()

        expect(world.canvas.gl).toBeUndefined()
        expect(context2dOf(world.canvas).lastFlushDraws()).toHaveLength(1)
    })

    test('an atlas image larger than any texture of a GPU is drawn: there is no texture limit', async () => {
        await loadAtlas({ big: [0, 0, 16, 8] }, [20_000, 100])
        const world = makeStageWorld(env, 'canvas2d')
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.renderer.resolveTexture('big')), 0)
        group.syncFrame()

        await env.settle()

        expect(context2dOf(world.canvas).lastFlushDraws()).toHaveLength(1)
    })
})

describe('an atlas shared by a WebGL stage and a Canvas 2D one', () => {
    const data = () => atlasData({ spark: [...FRAMES.spark] })

    /** Two canvases of one renderer, the first drawn with WebGL and the second with Canvas 2D, with a particle each. */
    async function twoStages() {
        const image = new FakeImage(64, 64)
        const atlas = new WebGLParticleAtlas()
        await atlas.load(image.asElement(), data())
        const renderer = new WebGLParticleRenderer()
        const make = (backend: 'webgl' | 'canvas2d') => {
            const canvas = env.createCanvas({ cssWidth: 100, cssHeight: 100 })
            canvas.context2dAvailable = true
            const stage = renderer.createStage(canvas.asElement(), { backend })
            const root = renderer.createRootNode()
            root.mount(stage)
            const group = root.createParticleGroup(DYNAMIC)
            group.addParticle(particle(renderer.resolveTexture('spark'), { x: 40, y: 40 }), 0)
            group.syncFrame()
            return { canvas, stage, root, group }
        }
        const webgl = make('webgl')
        const canvas2d = make('canvas2d')
        await env.settle()
        return { atlas, image, renderer, webgl, canvas2d }
    }

    test('both draw the same frame of the same image', async () => {
        const { image, webgl, canvas2d, renderer } = await twoStages()

        expect(webgl.canvas.gl!.texturesMade()[0].source).toBe(image)
        const drawn = context2dOf(canvas2d.canvas).lastFlushDraws()
        expect(drawn[0].image).toBe(image)
        expect(drawn[0].source).toEqual({ x: 8, y: 16, w: 16, h: 8 })
        expect(webgl.canvas.gl!.lastFlushQuads()).toHaveLength(1)
        expect(webgl.stage.backend).toBe('webgl')
        expect(canvas2d.stage.backend).toBe('canvas2d')
        renderer.destroy()
        await env.settle()
    })

    test('destroying the atlas stops both from drawing it, each in its own way', async () => {
        const { atlas, webgl, canvas2d, renderer } = await twoStages()

        atlas.destroy()
        await env.settle()

        expect(webgl.canvas.gl!.lastFlushQuads()).toEqual([])
        expect(context2dOf(canvas2d.canvas).lastFlushDraws()).toEqual([])
        expect(webgl.canvas.gl!.live().textures).toBe(0)
        renderer.destroy()
    })

    test('destroying one stage leaves the other drawing, and neither loses the image', async () => {
        const { webgl, canvas2d, renderer } = await twoStages()

        webgl.stage.destroy()
        canvas2d.group.syncFrame()
        await env.settle()

        expect(context2dOf(canvas2d.canvas).lastFlushDraws()).toHaveLength(1)
        renderer.destroy()
        await env.settle()
    })
})
