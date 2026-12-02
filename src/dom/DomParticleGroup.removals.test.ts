import { describe, expect, test } from 'vitest'
import type { IParticleVisualState } from '../core/rendering'
import { addGroup, elementsOf, loadAtlas, makeWorld, particle, random, useDom, xsOf } from './domTestSupport'

/**
 * Removals leave the page at once, and the group drops the dead entries of its list a little later, in the same
 * pass that writes the others. What a host sees must not change with that: the elements are exactly the live
 * particles, in the order the calls of the engine describe, at every moment; a removed particle is not in the
 * page in any frame after its removal, and one that comes back to the group (a particle recycled from the pool)
 * is drawn once. Each particle's x says which it is.
 */
const env = useDom()

async function setup() {
    await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
    const world = makeWorld(env)
    const { group, div } = addGroup(world)
    const spark = world.renderer.resolveTexture('spark')
    return { ...world, group, div, spark }
}

/** What the group should hold, by the rules of the interface: an index past the end is the end, below 0 the start. */
function modelAdd(model: IParticleVisualState[], p: IParticleVisualState, index: number): void {
    const held = model.indexOf(p)
    if (held >= 0) model.splice(held, 1)
    const at = index >= model.length ? model.length : index <= 0 ? 0 : index
    model.splice(at, 0, p)
}

describe('removals that are written down later', () => {
    test.each([1, 2, 3, 4, 5, 6])(
        'adds and removes in random order, within a frame and across frames, always draw what the model holds (seed %i)',
        async (seed) => {
            const { group, div, spark } = await setup()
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
                    // The page is right after every call, not only after a syncFrame.
                    expect(xsOf(div), `frame ${frame} step ${step}`).toEqual(model.map((p) => p.x))
                }
                // Most frames end with the engine's syncFrame; some do not.
                if (next() < 0.7) group.syncFrame()

                expect(xsOf(div), `frame ${frame}`).toEqual(model.map((p) => p.x))
            }
        },
    )

    test('a particle removed is not in the page in the frame of its removal, synced or not', async () => {
        const { group, div, spark } = await setup()
        const [a, b, c] = [1, 2, 3].map((x) => particle(spark, { x }))
        group.addParticle(a, 0)
        group.addParticle(b, 1)
        group.addParticle(c, 2)
        group.syncFrame()

        group.removeParticle(b)
        expect(xsOf(div)).toEqual([1, 3])

        group.syncFrame()
        expect(xsOf(div)).toEqual([1, 3])
    })

    test('a death at the start of the list and a birth in the middle in one step: the index counts the living', async () => {
        const { group, div, spark } = await setup()
        const ps = [1, 2, 3, 4].map((x) => particle(spark, { x }))
        ps.forEach((p, index) => group.addParticle(p, index))
        group.syncFrame()

        // Two of the oldest die, then one is born between the two that are left.
        group.removeParticle(ps[0])
        group.removeParticle(ps[1])
        group.addParticle(particle(spark, { x: 9 }), 1)

        expect(xsOf(div)).toEqual([3, 9, 4])
        group.syncFrame()
        expect(xsOf(div)).toEqual([3, 9, 4])
    })

    test('several births in the middle after one pass of deaths come in the order the engine gives them', async () => {
        const { group, div, spark } = await setup()
        const ps = [1, 2, 3, 4, 5].map((x) => particle(spark, { x }))
        ps.forEach((p, index) => group.addParticle(p, index))
        group.syncFrame()

        group.removeParticle(ps[1])
        group.removeParticle(ps[3])
        group.addParticle(particle(spark, { x: 7 }), 1)
        group.addParticle(particle(spark, { x: 8 }), 2)
        group.addParticle(particle(spark, { x: 6 }), 1)

        expect(xsOf(div)).toEqual([1, 6, 7, 8, 3, 5])
    })

    test('a dead particle that is added again takes the place it is given, and is not drawn twice', async () => {
        const { group, div, spark } = await setup()
        const ps = [1, 2, 3].map((x) => particle(spark, { x }))
        ps.forEach((p, index) => group.addParticle(p, index))

        group.removeParticle(ps[0])
        group.addParticle(ps[0], 2)
        group.syncFrame()

        expect(xsOf(div)).toEqual([2, 3, 1])
        expect(group.size).toBe(3)
    })

    test('a group emptied and filled again reuses its elements, not new ones', async () => {
        const { group, div, spark } = await setup()
        const seen = new Set<Element>()
        const ps = [1, 2, 3, 4, 5].map((x) => particle(spark, { x }))
        ps.forEach((p, index) => group.addParticle(p, index))
        for (const element of elementsOf(div)) seen.add(element)

        group.removeAll()
        group.syncFrame()
        ps.forEach((p, index) => group.addParticle(p, index))
        for (const element of elementsOf(div)) seen.add(element)

        expect(seen.size).toBe(5)
    })

    test('a stream of births and deaths in steady state makes elements for the most that were ever alive, not for every birth', async () => {
        const { group, div, spark } = await setup()
        const seen = new Set<Element>()
        const live: IParticleVisualState[] = []
        let x = 0

        for (let frame = 0; frame < 100; frame += 1) {
            // Two die, then two are born: four alive at the end of every frame.
            for (const dead of live.splice(0, live.length >= 4 ? 2 : 0)) group.removeParticle(dead)
            while (live.length < 4) {
                const born = particle(spark, { x: x++ })
                live.push(born)
                group.addParticle(born, live.length - 1)
            }
            group.syncFrame()
            for (const element of elementsOf(div)) seen.add(element)
        }

        expect(group.size).toBe(4)
        expect(div.children).toHaveLength(4)
        expect(seen.size).toBeLessThanOrEqual(6)
    })
})
