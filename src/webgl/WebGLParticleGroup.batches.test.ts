import { describe, expect, test } from 'vitest'
import { DYNAMIC, drawnOrder, loadAtlas, makeWorld, particle, useWebGL } from './webglFixtures'
import { VERTEX_BYTES } from './webglTestSupport'

/**
 * A group with more particles than a batch holds. A batch is 16 383 quads, not 16 384: the 16 384th would use the
 * vertex index 65 535, which a WebGL 2 context reads as "restart the primitive" and drops the last triangle, and
 * the adapter keeps the limit below it so a move to WebGL 2 breaks nothing. Each batch is its own upload and its
 * own draw, in order.
 */
const env = useWebGL()
const BATCH = 16383

async function filled(count: number, groups = 1) {
    await loadAtlas({ spark: [0, 0, 8, 8] }, [16, 16])
    const world = makeWorld(env)
    const spark = world.renderer.resolveTexture('spark')
    const made = Array.from({ length: groups }, (_unused, which) => {
        const group = world.root.createParticleGroup({ ...DYNAMIC, blendMode: which % 2 === 0 ? 'normal' : 'add' })
        for (let index = 0; index < count; index += 1) {
            group.addParticle(particle(spark, { x: index + which * 100000 }), index)
        }
        group.syncFrame()
        return group
    })
    await env.settle()
    return { ...world, groups: made }
}

describe('a group of more than a batch', () => {
    test('40 000 particles are three draws: two full batches and the rest, in order, none lost', async () => {
        const { gl } = await filled(40000)

        const draws = gl.lastFlushDraws()
        expect(draws.map((draw) => draw.count / 6)).toEqual([BATCH, BATCH, 40000 - 2 * BATCH])
        expect(gl.lastFlushQuads()).toHaveLength(40000)
        const order = drawnOrder(gl)
        expect(order.every((x, index) => x === index)).toBe(true)
        expect(gl.problems).toEqual([])
    })

    test('no index is above 65 531, so the one that restarts a primitive in WebGL 2 is never used', async () => {
        const { gl } = await filled(40000)

        const highest = gl.lastFlushDraws().reduce((most, draw) => Math.max(most, ...draw.indices), 0)
        expect(highest).toBe(BATCH * 4 - 1)
        expect(highest).toBeLessThan(65535)
    })

    test('exactly one batch is one draw, and one more particle is a second draw of one quad', async () => {
        const full = await filled(BATCH)
        expect(full.gl.lastFlushDraws().map((draw) => draw.count / 6)).toEqual([BATCH])

        const over = await filled(BATCH + 1)
        expect(over.gl.lastFlushDraws().map((draw) => draw.count / 6)).toEqual([BATCH, 1])
        expect(drawnOrder(over.gl).at(-1)).toBe(BATCH)
    })

    test('uploads each batch to the vertex buffer before its draw, never more than a batch', async () => {
        const { gl } = await filled(40000)

        const uploads = gl.argsOf('bufferSubData').filter(([target]) => target === gl.ARRAY_BUFFER)
        expect(uploads).toHaveLength(3)
        for (const [, offset, data] of uploads) {
            expect(offset).toBe(0)
            expect((data as ArrayBufferView).byteLength).toBeLessThanOrEqual(BATCH * 4 * VERTEX_BYTES)
        }
    })

    test('the indices of the batch are filled once, when the stage is made, not at every flush', async () => {
        const { gl, stage } = await filled(100)
        gl.reset()

        stage.invalidate()
        await env.settle()

        expect(gl.argsOf('bufferSubData').filter(([target]) => target === gl.ELEMENT_ARRAY_BUFFER)).toEqual([])
        expect(gl.argsOf('bufferData')).toEqual([])
    })

    test('two groups are drawn one after the other, each in its own batches, in the order of the groups', async () => {
        const { gl } = await filled(20000, 2)

        const draws = gl.lastFlushDraws()
        expect(draws.map((draw) => draw.count / 6)).toEqual([BATCH, 20000 - BATCH, BATCH, 20000 - BATCH])
        expect(draws.map((draw) => draw.blend.func[0])).toEqual(['ONE', 'ONE', 'ONE', 'ONE'])
        expect(draws.map((draw) => draw.blend.func[1])).toEqual([
            'ONE_MINUS_SRC_ALPHA',
            'ONE_MINUS_SRC_ALPHA',
            'ONE',
            'ONE',
        ])
        const order = drawnOrder(gl)
        expect(order[0]).toBe(0)
        expect(order[20000]).toBe(100000)
    })
})
