import { afterEach, describe, expect, test, vi } from 'vitest'
import type { IParticleVisualState } from '../core/rendering'
import { EMPTY_TEXTURE_REF } from '../core/rendering'
import type { WebGLTextureRef } from './index'
import {
    type FrameTable,
    DYNAMIC,
    closeTo,
    cornersOf,
    drawnOrder,
    expectedCorners,
    loadAtlas,
    makeWorld,
    packColor,
    particle,
    useWebGL,
} from './webglFixtures'
import { FakeGLShader, GLC } from './webglTestSupport'

/**
 * `WebGLParticleGroup`: the particles of one layer of an effect, in draw order, and the bytes they become. Each
 * particle is a quad of four vertices of twenty bytes (position, texture coordinates, color), the
 * corners worked out on the CPU in the order a PixiJS `Sprite` does it: scale, then rotation, then position,
 * with the anchor taken over the texture's size. The tests read the quads out of the draw, not out of the
 * adapter, so they hold whatever the buffer is made of.
 *
 * A group is made by a node: `node.createParticleGroup(options)`.
 */
const env = useWebGL()

/** An atlas on a 64 by 32 image: `spark` is 16 by 8 at (16, 8), `big` 32 by 16 at the corner, `other` 8 by 8 at (32, 16). */
const FRAMES: FrameTable = { spark: [16, 8, 16, 8], big: [0, 0, 32, 16], other: [32, 16, 8, 8] }

async function setup() {
    await loadAtlas(FRAMES, [64, 32])
    const world = makeWorld(env)
    const group = world.root.createParticleGroup(DYNAMIC)
    const texture = (id: string) => world.renderer.resolveTexture(id) as WebGLTextureRef
    return { ...world, group, texture }
}

describe('the quad of a particle', () => {
    test('at rest, it is the frame of the texture around the anchor, at the position', async () => {
        const { group, gl, texture } = await setup()
        group.addParticle(particle(texture('spark'), { x: 10, y: 20 }), 0)

        group.syncFrame()
        await env.settle()

        const [quad] = gl.lastFlushQuads()
        // 16 by 8, anchored at the center: x from 2 to 18, y from 16 to 24. The frame is (16, 8) to (32, 16) of 64 by 32.
        expect(
            closeTo(cornersOf(quad).flat(), [2, 16, 0.25, 0.25, 18, 16, 0.5, 0.25, 2, 24, 0.25, 0.5, 18, 24, 0.5, 0.5]),
        ).toBeNull()
        expect(quad.color).toBe(0xffffffff)
        expect(gl.problems).toEqual([])
    })

    test('scale, anchor and a quarter turn, worked out by hand', async () => {
        const { group, gl, texture } = await setup()
        // 16 by 8 scaled to 32 by 24, anchored a quarter across and half down, turned 90 degrees around (100, 50).
        group.addParticle(
            particle(texture('spark'), {
                x: 100,
                y: 50,
                scaleX: 2,
                scaleY: 3,
                rotation: Math.PI / 2,
                anchorX: 0.25,
                anchorY: 0.5,
            }),
            0,
        )

        group.syncFrame()
        await env.settle()

        // Before turning the corners are (-8, -12), (24, -12), (-8, 12) and (24, 12); turned, (x, y) is at (100 - y, 50 + x).
        expect(
            closeTo(
                cornersOf(gl.lastFlushQuads()[0]).flat(),
                [112, 42, 0.25, 0.25, 112, 74, 0.5, 0.25, 88, 42, 0.25, 0.5, 88, 74, 0.5, 0.5],
            ),
        ).toBeNull()
    })

    test.each([
        ['a third of a turn, off center', { rotation: 2.1, anchorX: 0.1, anchorY: 0.9, x: -30, y: 15 }],
        ['a mirrored scale', { scaleX: -1.5, scaleY: 0.5, rotation: 0.3, x: 7, y: 8 }],
        ['a negative turn and a big scale', { rotation: -4.2, scaleX: 3, scaleY: 3, anchorX: 0, anchorY: 0 }],
        ['an anchor outside the texture', { anchorX: 1.5, anchorY: -0.5, rotation: 1, x: 1, y: 1 }],
    ])('%s: the corners are those of a Sprite', async (_name, overrides) => {
        const { group, gl, texture } = await setup()
        const p = particle(texture('big'), overrides as Partial<IParticleVisualState>)
        group.addParticle(p, 0)

        group.syncFrame()
        await env.settle()

        const big = texture('big')
        const expected = expectedCorners(p, [big.u0, big.v0, big.u1, big.v1]).flat()
        expect(closeTo(cornersOf(gl.lastFlushQuads()[0]).flat(), expected)).toBeNull()
    })

    test('the size of the quad is the size of the texture in CSS pixels, not in pixels of the image', async () => {
        await loadAtlas({ half: [0, 0, 32, 16] }, [64, 32], 2)
        const { gl, renderer, root } = makeWorld(env)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('half'), { anchorX: 0, anchorY: 0 }), 0)

        group.syncFrame()
        await env.settle()

        // 32 by 16 pixels at a scale of 2 are 16 by 8 CSS pixels; the frame is half the image across and half down.
        const [topLeft, topRight, bottomLeft] = cornersOf(gl.lastFlushQuads()[0])
        expect([topRight[0] - topLeft[0], bottomLeft[1] - topLeft[1]]).toEqual([16, 8])
        expect([topRight[2], bottomLeft[3]]).toEqual([0.5, 0.5])
    })

    test('the color is the tint and the alpha truncated to a byte, as PixiJS 8 packs them: red lowest, alpha highest', async () => {
        const { group, gl, texture } = await setup()
        // 0x80ff40 at a quarter: 128, 255, 64 and an alpha of 63 (63.75 truncated); the shader premultiplies.
        group.addParticle(particle(texture('spark'), { tint: 0x80ff40, alpha: 0.25 }), 0)
        group.addParticle(particle(texture('spark'), { tint: 0xff8000, alpha: 1 }), 1)
        group.addParticle(particle(texture('spark'), { tint: 0x336699, alpha: 0 }), 2)
        group.addParticle(particle(texture('spark'), { tint: 0xffffff, alpha: 1 }), 3)

        group.syncFrame()
        await env.settle()

        const colors = gl.lastFlushQuads().map((quad) => quad.color)
        expect(colors).toEqual([0x3f40ff80, 0xff0080ff, 0x00996633, 0xffffffff])
        expect(packColor(0x80ff40, 0.25)).toBe(0x3f40ff80)
        expect(gl.problems).toEqual([])
    })

    test('the vertex shader premultiplies the color by its alpha, as PixiJS 8 does', async () => {
        const { gl } = await setup()

        const vertex = gl.objects.find(
            (object): object is FakeGLShader => object instanceof FakeGLShader && object.type === GLC.VERTEX_SHADER,
        )!
        expect(vertex.source.replace(/\s+/g, ' ')).toContain('vec4(a_color.rgb * a_color.a, a_color.a)')
    })

    test('an alpha outside 0 to 1 is clipped to it, as PixiJS does', async () => {
        const { group, gl, texture } = await setup()
        group.addParticle(particle(texture('spark'), { tint: 0x80ff40, alpha: 1.5 }), 0)
        group.addParticle(particle(texture('spark'), { tint: 0x80ff40, alpha: -0.5 }), 1)

        group.syncFrame()
        await env.settle()

        expect(gl.lastFlushQuads().map((quad) => quad.color)).toEqual([packColor(0x80ff40, 1), 0x0040ff80])
    })

    test('all four corners of a quad carry the same color', async () => {
        const { group, gl, texture } = await setup()
        group.addParticle(particle(texture('spark'), { tint: 0x80ff40, alpha: 0.6 }), 0)

        group.syncFrame()
        await env.settle()

        const colors = new Set(gl.lastFlushQuads()[0].vertices.map((vertex) => vertex.color))
        expect(colors.size).toBe(1)
        expect(gl.problems).toEqual([])
    })

    test('every property of every particle is written again at each syncFrame, whatever dynamicProperties says', async () => {
        const { root, gl, renderer } = await setup()
        const group = root.createParticleGroup({
            dynamicProperties: { vertex: false, rotation: false, color: false, uvs: false },
        })
        const spark = renderer.resolveTexture('spark') as WebGLTextureRef
        const other = renderer.resolveTexture('other') as WebGLTextureRef
        const p = particle(spark, { x: 10, y: 10 })
        group.addParticle(p, 0)
        group.syncFrame()
        await env.settle()

        p.x = 50
        p.scaleX = 2
        p.rotation = 1
        p.alpha = 0.5
        p.tint = 0x00ff00
        p.texture = other
        group.syncFrame()
        await env.settle()

        const [quad] = gl.lastFlushQuads()
        expect(
            closeTo(cornersOf(quad).flat(), expectedCorners(p, [other.u0, other.v0, other.u1, other.v1]).flat()),
        ).toBeNull()
        expect(quad.color).toBe(packColor(0x00ff00, 0.5))
    })

    test('a particle that changes between two frames is drawn with its new values, and only after syncFrame has copied them', async () => {
        const { group, gl, texture } = await setup()
        const p = particle(texture('spark'), { x: 10 })
        group.addParticle(p, 0)
        group.syncFrame()
        await env.settle()

        p.x = 99
        group.syncFrame()
        await env.settle()

        expect(drawnOrder(gl)).toEqual([99])
    })
})

describe('the order of the particles', () => {
    test('is the index of addParticle: at the start, in the middle and at the end', async () => {
        const { group, gl, texture } = await setup()
        const at = (x: number) => particle(texture('spark'), { x })
        group.addParticle(at(1), 0)
        group.addParticle(at(2), 1)
        group.addParticle(at(3), 0)
        group.addParticle(at(4), 2)
        group.addParticle(at(5), 4)

        group.syncFrame()
        await env.settle()

        expect(drawnOrder(gl)).toEqual([3, 1, 4, 2, 5])
        expect(group.size).toBe(5)
    })

    test('an index past the end draws the particle last, and one below 0 draws it first, as PixiJS does', async () => {
        const { group, gl, texture } = await setup()
        const at = (x: number) => particle(texture('spark'), { x })
        group.addParticle(at(1), 0)
        group.addParticle(at(2), 99)
        group.addParticle(at(3), -5)

        group.syncFrame()
        await env.settle()

        expect(drawnOrder(gl)).toEqual([3, 1, 2])
    })

    test('adding a particle the group already holds moves it, and it is drawn once', async () => {
        const { group, gl, texture } = await setup()
        const a = particle(texture('spark'), { x: 1 })
        group.addParticle(a, 0)
        group.addParticle(particle(texture('spark'), { x: 2 }), 1)

        group.addParticle(a, 2)
        group.syncFrame()
        await env.settle()

        expect(drawnOrder(gl)).toEqual([2, 1])
        expect(group.size).toBe(2)
        group.removeParticle(a)
        expect(group.size).toBe(1)
    })

    test('a particle another group holds is not removed by this one', async () => {
        const { root, group, texture } = await setup()
        const other = root.createParticleGroup(DYNAMIC)
        const p = particle(texture('spark'))
        other.addParticle(p, 0)

        group.removeParticle(p)

        expect(other.size).toBe(1)
    })

    test('keeps the order of the rest when one leaves, in the middle, at the start and at the end', async () => {
        const { group, gl, texture } = await setup()
        const ps = [1, 2, 3, 4, 5].map((x) => particle(texture('spark'), { x }))
        ps.forEach((p, index) => group.addParticle(p, index))

        group.removeParticle(ps[2])
        group.removeParticle(ps[0])
        group.removeParticle(ps[4])
        group.syncFrame()
        await env.settle()

        expect(drawnOrder(gl)).toEqual([2, 4])
        expect(group.size).toBe(2)
    })

    test('a particle the group does not hold is ignored, and so is one that already left', async () => {
        const { group, gl, texture } = await setup()
        const held = particle(texture('spark'), { x: 1 })
        const stranger = particle(texture('spark'), { x: 2 })
        group.addParticle(held, 0)

        expect(() => group.removeParticle(stranger)).not.toThrow()
        group.removeParticle(held)
        expect(() => group.removeParticle(held)).not.toThrow()

        expect(group.size).toBe(0)
        group.syncFrame()
        await env.settle()
        expect(gl.lastFlushQuads()).toEqual([])
    })

    test('removeAll empties the group, which stays usable', async () => {
        const { group, gl, texture } = await setup()
        for (let x = 0; x < 5; x += 1) group.addParticle(particle(texture('spark'), { x }), x)
        group.syncFrame()
        await env.settle()

        group.removeAll()
        group.syncFrame()
        await env.settle()
        expect(group.size).toBe(0)
        expect(gl.lastFlushQuads()).toEqual([])

        group.addParticle(particle(texture('spark'), { x: 7 }), 0)
        group.syncFrame()
        await env.settle()
        expect(drawnOrder(gl)).toEqual([7])
    })

    test('a particle that left can be added again, and is drawn once', async () => {
        const { group, gl, texture } = await setup()
        const p = particle(texture('spark'), { x: 3 })
        group.addParticle(p, 0)
        group.removeParticle(p)

        group.addParticle(p, 0)
        group.syncFrame()
        await env.settle()

        expect(drawnOrder(gl)).toEqual([3])
        expect(group.size).toBe(1)
    })

    test('draws what was added or removed even when no syncFrame came after, as the engine does when it recycles a playback', async () => {
        const { group, gl, texture } = await setup()
        const a = particle(texture('spark'), { x: 1 })
        const b = particle(texture('spark'), { x: 2 })
        group.addParticle(a, 0)
        group.addParticle(b, 1)
        group.syncFrame()
        await env.settle()

        group.addParticle(particle(texture('spark'), { x: 3 }), 0)
        group.removeParticle(b)
        await env.settle()

        expect(drawnOrder(gl)).toEqual([3, 1])
    })

    test('draws none of its particles while it is hidden, still keeps and syncs them, and draws the latest when shown', async () => {
        const { group, gl, texture } = await setup()
        const p = particle(texture('spark'), { x: 1 })
        group.addParticle(p, 0)
        group.syncFrame()
        await env.settle()

        group.visible = false
        await env.settle()
        expect(gl.lastFlushQuads()).toEqual([])
        p.x = 8
        group.syncFrame()
        await env.settle()
        expect(gl.lastFlushQuads()).toEqual([])
        expect(group.size).toBe(1)

        group.visible = true
        await env.settle()
        expect(drawnOrder(gl)).toEqual([8])
    })

    test('is created visible, and says what it holds', async () => {
        const { group } = await setup()

        expect(group.visible).toBe(true)
        expect(group.size).toBe(0)
    })
})

describe('the textures of a group', () => {
    /** Two atlases on two images, so the particles can use two pages. */
    async function twoPages() {
        await loadAtlas({ a1: [0, 0, 8, 8], a2: [8, 0, 8, 8] }, [16, 16])
        await loadAtlas({ b1: [0, 0, 4, 4] }, [8, 8])
        const world = makeWorld(env)
        const group = world.root.createParticleGroup(DYNAMIC)
        const ref = (id: string) => world.renderer.resolveTexture(id)
        return { ...world, group, ref }
    }

    test('draws a run of particles on one page together, and a new draw when the page changes', async () => {
        const { group, gl, ref } = await twoPages()
        ;['a1', 'a2', 'b1', 'a1'].forEach((id, index) => group.addParticle(particle(ref(id), { x: index }), index))

        group.syncFrame()
        await env.settle()

        const draws = gl.lastFlushDraws()
        expect(draws.map((draw) => draw.quads.length)).toEqual([2, 1, 1])
        expect(draws[0].texture).toBe(draws[2].texture)
        expect(draws[1].texture).not.toBe(draws[0].texture)
        expect(drawnOrder(gl)).toEqual([0, 1, 2, 3])
    })

    test('puts a page up once, however many times it is drawn, with the premultiplied alpha of an element of the page', async () => {
        const { group, gl, ref } = await twoPages()
        ;['a1', 'b1', 'a2'].forEach((id, index) => group.addParticle(particle(ref(id), { x: index }), index))
        group.syncFrame()
        await env.settle()
        group.syncFrame()
        await env.settle()

        const textures = gl.texturesMade()
        expect(textures).toHaveLength(2)
        for (const texture of textures) {
            expect(texture.uploads).toHaveLength(1)
            expect(texture.uploads[0]).toEqual({
                source: expect.anything(),
                premultiply: true,
                flipY: false,
                internalformat: GLC.RGBA,
                format: GLC.RGBA,
                type: GLC.UNSIGNED_BYTE,
            })
            expect(texture.params.get(GLC.TEXTURE_MIN_FILTER)).toBe(GLC.LINEAR)
            expect(texture.params.get(GLC.TEXTURE_MAG_FILTER)).toBe(GLC.LINEAR)
            expect(texture.params.get(GLC.TEXTURE_WRAP_S)).toBe(GLC.CLAMP_TO_EDGE)
            expect(texture.params.get(GLC.TEXTURE_WRAP_T)).toBe(GLC.CLAMP_TO_EDGE)
        }
        expect(gl.count('generateMipmap')).toBe(0)
        expect(gl.problems).toEqual([])
    })

    test('does not draw a particle that has no texture, and draws the others in their order', async () => {
        const { group, gl, ref } = await twoPages()
        group.addParticle(particle(ref('a1'), { x: 1 }), 0)
        group.addParticle(particle(EMPTY_TEXTURE_REF, { x: 2 }), 1)
        group.addParticle(particle(ref('a2'), { x: 3 }), 2)

        group.syncFrame()
        await env.settle()

        expect(drawnOrder(gl)).toEqual([1, 3])
        expect(group.size).toBe(3)
        expect(gl.problems).toEqual([])
    })

    test('when an atlas is destroyed, the particles that used it stop being drawn, and its texture is deleted, with no other change', async () => {
        const first = await loadAtlas({ a1: [0, 0, 8, 8] }, [16, 16])
        await loadAtlas({ b1: [0, 0, 4, 4] }, [8, 8])
        const { renderer, root, gl } = makeWorld(env)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('a1'), { x: 1 }), 0)
        group.addParticle(particle(renderer.resolveTexture('b1'), { x: 2 }), 1)
        group.syncFrame()
        await env.settle()
        expect(gl.live().textures).toBe(2)

        first.destroy()
        await env.settle()

        expect(drawnOrder(gl)).toEqual([2])
        expect(gl.live().textures).toBe(1)
        expect(gl.problems).toEqual([])
        expect(gl.invalidUses).toEqual([])
    })

    describe('a page the context refuses, such as an image of another origin without CORS', () => {
        afterEach(() => vi.restoreAllMocks())

        test('is not drawn and not tried again, its texture is deleted, it is told once, and the rest is drawn', async () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const { group, gl, ref, stage } = await twoPages()
            const upload = vi.spyOn(gl, 'texImage2D').mockImplementationOnce(() => {
                throw new DOMException('The image element contains cross-origin data', 'SecurityError')
            })
            group.addParticle(particle(ref('a1'), { x: 1 }), 0)
            group.addParticle(particle(ref('b1'), { x: 2 }), 1)

            group.syncFrame()
            await env.settle()
            stage.invalidate()
            await env.settle()

            expect(drawnOrder(gl)).toEqual([2])
            expect(upload).toHaveBeenCalledTimes(2)
            expect(gl.live().textures).toBe(1)
            expect(warn).toHaveBeenCalledTimes(1)
            expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - .*SecurityError.*CORS.*crossOrigin="anonymous"/)
            expect(gl.problems).toEqual([])
        })
    })

    describe('a page larger than the context can hold', () => {
        afterEach(() => vi.restoreAllMocks())

        test('is not drawn, and says so once, with the name of the library', async () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            await loadAtlas({ huge: [0, 0, 16, 16] }, [4096, 4096])
            const { renderer, root, gl, stage } = makeWorld(env, { gl: { maxTextureSize: 2048 } })
            const group = root.createParticleGroup(DYNAMIC)
            group.addParticle(particle(renderer.resolveTexture('huge')), 0)

            group.syncFrame()
            await env.settle()
            stage.invalidate()
            await env.settle()

            expect(gl.lastFlushQuads()).toEqual([])
            expect(gl.live().textures).toBe(0)
            expect(warn).toHaveBeenCalledTimes(1)
            expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - /)
        })
    })
})
