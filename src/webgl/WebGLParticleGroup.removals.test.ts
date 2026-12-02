import { describe, expect, test } from 'vitest'
import type { IParticleVisualState } from '../core/rendering'
import { DYNAMIC, drawnOrder, loadAtlas, makeWorld, particle, useWebGL } from './webglFixtures'

/**
 * Removals are deferred: a removed particle's slot stays in the list until the next write, which drops it in the
 * same pass that writes the others. What a host sees must not change: the order is the one the calls of the
 * engine describe, a removed particle is not drawn in any frame after its removal, and one that comes back to the
 * group (a particle recycled from the pool) is drawn once. Each particle's x says which it is.
 */
const env = useWebGL()

/** A small generator with a seed, so a failing sequence can be run again. */
function random(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0
        return state / 2 ** 32
    }
}

async function setup() {
    await loadAtlas({ spark: [0, 0, 8, 8] }, [16, 16])
    const world = makeWorld(env)
    const group = world.root.createParticleGroup(DYNAMIC)
    const spark = world.renderer.resolveTexture('spark')
    return { ...world, group, spark }
}

/** What the group should hold, by the rules of the interface: an index past the end is the end, below 0 the start. */
function modelAdd(model: IParticleVisualState[], p: IParticleVisualState, index: number): void {
    const held = model.indexOf(p)
    if (held >= 0) model.splice(held, 1)
    const at = index >= model.length ? model.length : index <= 0 ? 0 : index
    model.splice(at, 0, p)
}

describe('deferred removals', () => {
    test.each([1, 2, 3, 4, 5, 6])(
        'adds and removes in random order, within a frame and across frames, always draw what the model holds (seed %i)',
        async (seed) => {
            const { group, gl, spark } = await setup()
            const next = random(seed)
            const pool = Array.from({ length: 60 }, (_unused, x) => particle(spark, { x }))
            const model: IParticleVisualState[] = []

            for (let frame = 0; frame < 40; frame += 1) {
                const steps = 1 + Math.floor(next() * 12)
                for (let step = 0; step < steps; step += 1) {
                    const roll = next()
                    if (roll < 0.45 || model.length === 0) {
                        // A particle from the pool, held or not: a held one moves, as on PixiJS.
                        const p = pool[Math.floor(next() * pool.length)]
                        const index = Math.floor(next() * (model.length + 4)) - 2
                        modelAdd(model, p, index)
                        group.addParticle(p, index)
                    } else if (roll < 0.9) {
                        const p = model[Math.floor(next() * model.length)]
                        model.splice(model.indexOf(p), 1)
                        group.removeParticle(p)
                    } else {
                        // One the group does not hold: ignored.
                        const stranger = pool.find((p) => !model.includes(p))
                        if (stranger) group.removeParticle(stranger)
                    }
                    expect(group.size, `frame ${frame} step ${step}`).toBe(model.length)
                }
                // Most frames end with the engine's syncFrame; some do not, and the stage writes the group itself.
                if (next() < 0.7) group.syncFrame()
                await env.settle()

                expect(drawnOrder(gl), `frame ${frame}`).toEqual(model.map((p) => p.x))
            }
            expect(gl.problems).toEqual([])
        },
    )

    test('a particle removed is not drawn in the frame of its removal, synced or not', async () => {
        const { group, gl, spark } = await setup()
        const [a, b, c] = [1, 2, 3].map((x) => particle(spark, { x }))
        ;[a, b, c].forEach((p, index) => group.addParticle(p, index))
        group.syncFrame()
        await env.settle()

        group.removeParticle(b)
        await env.settle()
        expect(drawnOrder(gl)).toEqual([1, 3])

        group.removeParticle(a)
        group.syncFrame()
        await env.settle()
        expect(drawnOrder(gl)).toEqual([3])
    })

    test('a particle that comes back to the group before the dead slots are dropped is drawn once, where it was added', async () => {
        const { group, gl, spark } = await setup()
        const ps = [1, 2, 3, 4].map((x) => particle(spark, { x }))
        ps.forEach((p, index) => group.addParticle(p, index))
        group.syncFrame()
        await env.settle()

        // Recycled from the pool: removed, the engine resets its handle, and it is born again in the same step.
        group.removeParticle(ps[1])
        ps[1].renderHandle = undefined
        group.addParticle(ps[1], 3)
        group.removeParticle(ps[0])
        group.addParticle(ps[0], 0)
        group.syncFrame()
        await env.settle()

        expect(drawnOrder(gl)).toEqual([1, 3, 4, 2])
        expect(group.size).toBe(4)
    })

    test('a particle whose handle the engine reset is still removed from the order at the next write', async () => {
        const { group, gl, spark } = await setup()
        const ps = [1, 2, 3].map((x) => particle(spark, { x }))
        ps.forEach((p, index) => group.addParticle(p, index))

        group.removeParticle(ps[1])
        ps[1].renderHandle = undefined
        group.syncFrame()
        await env.settle()

        expect(drawnOrder(gl)).toEqual([1, 3])
    })

    test('many deaths in a frame cost one pass: removing the oldest tenth of a large group keeps the rest in order', async () => {
        const { group, gl, spark } = await setup()
        const ps = Array.from({ length: 5000 }, (_unused, x) => particle(spark, { x }))
        ps.forEach((p, index) => group.addParticle(p, index))
        group.syncFrame()

        for (let index = 0; index < 500; index += 1) group.removeParticle(ps[index])
        for (let index = 0; index < 500; index += 1) group.addParticle(particle(spark, { x: 5000 + index }), group.size)
        group.syncFrame()
        await env.settle()

        const order = drawnOrder(gl)
        expect(order).toHaveLength(5000)
        expect(order.every((x, index) => x === 500 + index)).toBe(true)
    })
})
