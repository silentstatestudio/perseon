import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { DOMAdapter, Particle, Rectangle, Texture, TextureSource } from 'pixi.js'
import type { IParticleGroupOptions, IParticleVisualState } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'
import { PixiV8ParticleGroup } from './PixiV8ParticleGroup'

/**
 * Removals on the Pixi v8 group are deferred: `removeParticle` only counts a
 * particle out, and the next `syncFrame` drops every retired slot in one pass,
 * reusing their Pixi particles for later additions. These tests hold the
 * group to what the straightforward version did (look the particle up and
 * splice it out of both lists at once): same size at every moment, and the
 * same particles in the same draw order once synced.
 */

const browserAdapter = DOMAdapter.get()
beforeAll(() => DOMAdapter.set({ ...browserAdapter, createCanvas: () => ({ getContext: () => null }) as never }))
afterAll(() => DOMAdapter.set(browserAdapter))

const source = new TextureSource({ width: 64, height: 32 })
const textures = [
    new Texture({ source, frame: new Rectangle(0, 0, 32, 32) }),
    new Texture({ source, frame: new Rectangle(32, 0, 32, 32) }),
]

const options = (blendMode: ParticleBlendMode): IParticleGroupOptions => ({
    blendMode,
    dynamicProperties: { vertex: true, rotation: true, color: true, uvs: true },
})

/** Small seeded generator, so a failing sequence can be replayed. */
const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const engineParticle = (): IParticleVisualState =>
    ({
        x: 0,
        y: 0,
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
        alpha: 1,
        tint: 0xffffff,
        anchorX: 0.5,
        anchorY: 0.5,
        texture: textures[0],
        renderHandle: undefined,
    }) as unknown as IParticleVisualState

/** Gives the particle a fresh visual state, as a simulation step would. */
const scramble = (p: IParticleVisualState, next: () => number) => {
    p.x = Math.round(next() * 2000 - 1000)
    p.y = Math.round(next() * 2000 - 1000)
    p.scaleX = next() * 3
    p.scaleY = next() * 3
    p.rotation = next() * 6
    p.alpha = next()
    p.tint = Math.floor(next() * 0x1000000)
    p.anchorX = next()
    p.anchorY = next()
    ;(p as { texture: unknown }).texture = textures[next() < 0.5 ? 0 : 1]
}

/** What a Pixi particle draws: every field the group writes, read back. */
const drawn = (pixi: Particle) => ({
    x: pixi.x,
    y: pixi.y,
    scaleX: pixi.scaleX,
    scaleY: pixi.scaleY,
    rotation: pixi.rotation,
    alpha: pixi.alpha,
    tint: pixi.tint,
    color: pixi.color,
    anchorX: pixi.anchorX,
    anchorY: pixi.anchorY,
    texture: pixi.texture,
})

/** The same fields as a fresh Pixi particle given the engine particle's state would have. */
const expected = (p: IParticleVisualState) => {
    const pixi = new Particle({ texture: p.texture as unknown as Texture })
    pixi.x = p.x
    pixi.y = p.y
    pixi.scaleX = p.scaleX
    pixi.scaleY = p.scaleY
    pixi.rotation = p.rotation
    pixi.alpha = p.alpha
    // Older Pixi 8 releases store a numeric tint as-is; a non-numeric colour source is converted on every release.
    pixi.tint = `#${p.tint.toString(16).padStart(6, '0')}`
    pixi.anchorX = p.anchorX
    pixi.anchorY = p.anchorY
    return drawn(pixi)
}

const childrenOf = (group: PixiV8ParticleGroup) => group.container.particleChildren as Particle[]

/**
 * The straightforward group the deferred one must match: removal looks the
 * particle up and splices it out at once.
 */
class NaiveGroup {
    readonly particles: IParticleVisualState[] = []
    add(p: IParticleVisualState, index: number) {
        this.particles.splice(index, 0, p)
    }
    remove(p: IParticleVisualState) {
        const i = this.particles.indexOf(p)
        if (i >= 0) this.particles.splice(i, 1)
    }
    clear() {
        this.particles.length = 0
    }
}

/** After a sync, the group draws exactly the model's particles, in its order. */
const expectMatches = (group: PixiV8ParticleGroup, model: NaiveGroup) => {
    const children = childrenOf(group)
    expect(group.size).toBe(model.particles.length)
    expect(children).toHaveLength(model.particles.length)
    model.particles.forEach((p, i) => {
        expect(children[i]).toBe(p.renderHandle)
        expect(drawn(children[i])).toEqual(expected(p))
    })
}

describe('PixiV8ParticleGroup deferred removals', () => {
    test.each([1, 2, 3, 4, 5, 6, 7, 8])(
        'random additions, removals and syncs match the splice-at-once group (seed %i)',
        (seed) => {
            const next = random(seed)
            const groups = [new PixiV8ParticleGroup(options('normal')), new PixiV8ParticleGroup(options('overlay'))]
            const models = [new NaiveGroup(), new NaiveGroup()]
            // Which group holds each engine particle, as the engine tracks it.
            const owner = new Map<IParticleVisualState, number>()
            const free: IParticleVisualState[] = Array.from({ length: 40 }, engineParticle)
            const pick = <T>(list: T[]) => list[Math.floor(next() * list.length)]
            const indexFor = (g: number) => {
                const size = models[g].particles.length
                const r = next()
                if (r < 0.4) return size
                if (r < 0.6) return 0
                return Math.floor(next() * (size + 1))
            }
            const add = (g: number, p: IParticleVisualState) => {
                scramble(p, next)
                const index = indexFor(g)
                groups[g].addParticle(p, index)
                models[g].add(p, index)
                owner.set(p, g)
            }
            const remove = (p: IParticleVisualState) => {
                const g = owner.get(p)!
                groups[g].removeParticle(p)
                models[g].remove(p)
                owner.delete(p)
            }
            const live = () => [...owner.keys()]

            for (let step = 0; step < 400; step++) {
                const r = next()
                const g = next() < 0.5 ? 0 : 1
                if (r < 0.35 && free.length > 0) {
                    add(g, free.pop()!)
                } else if (r < 0.6 && owner.size > 0) {
                    const p = pick(live())
                    remove(p)
                    free.push(p)
                } else if (r < 0.72 && owner.size > 0) {
                    // Back to the pool and born again in the same step, into
                    // either group.
                    const p = pick(live())
                    remove(p)
                    add(g, p)
                } else if (r < 0.77) {
                    // Not in the group: never added, or held by the other one.
                    const stranger = owner.size > 0 && next() < 0.5 ? pick(live()) : engineParticle()
                    const handle = stranger.renderHandle
                    const holder = owner.get(stranger)
                    const target = holder === undefined ? g : 1 - holder
                    groups[target].removeParticle(stranger)
                    expect(stranger.renderHandle).toBe(handle)
                } else if (r < 0.8) {
                    // A reset: the engine clears the handles and empties every layer.
                    for (const p of live()) {
                        p.renderHandle = undefined
                        free.push(p)
                    }
                    owner.clear()
                    groups.forEach((group, i) => {
                        group.removeAll()
                        models[i].clear()
                    })
                } else if (owner.size > 0 && r < 0.85) {
                    scramble(pick(live()), next)
                } else {
                    groups.forEach((group, i) => {
                        group.syncFrame()
                        // Every slot left is a live particle's: nothing retired stays referenced.
                        expectMatches(group, models[i])
                    })
                }
                groups.forEach((group, i) => {
                    expect(group.size).toBe(models[i].particles.length)
                    // A Pixi particle is never in two slots, of one group or two.
                    const children = childrenOf(group)
                    expect(new Set(children).size).toBe(children.length)
                })
                const all = [...childrenOf(groups[0]), ...childrenOf(groups[1])]
                expect(new Set(all).size).toBe(all.length)
            }
            groups.forEach((group, i) => {
                group.syncFrame()
                expectMatches(group, models[i])
                group.destroy()
            })
        },
    )

    test('a removal neither searches nor splices the Pixi list: it waits for the sync', () => {
        const group = new PixiV8ParticleGroup(options('normal'))
        const particles = [engineParticle(), engineParticle(), engineParticle()]
        particles.forEach((p, i) => group.addParticle(p, i))
        group.syncFrame()
        const pixiRemove = vi.spyOn(group.container, 'removeParticle')
        const [first] = childrenOf(group)

        group.removeParticle(particles[0])

        expect(pixiRemove).not.toHaveBeenCalled()
        expect(group.size).toBe(2)
        expect(particles[0].renderHandle).toBeUndefined()
        expect(childrenOf(group)[0]).toBe(first)

        group.syncFrame()

        expect(childrenOf(group)).toEqual([particles[1].renderHandle, particles[2].renderHandle])
        group.destroy()
    })

    test('the sync tells Pixi its list changed, so the next draw uploads it again', () => {
        const group = new PixiV8ParticleGroup(options('normal'))
        const particles = [engineParticle(), engineParticle()]
        particles.forEach((p, i) => group.addParticle(p, i))
        const flags = group.container as unknown as { _childrenDirty: boolean }
        flags._childrenDirty = false

        group.removeParticle(particles[0])
        group.syncFrame()

        expect(flags._childrenDirty).toBe(true)
        group.destroy()
    })

    test('a particle removed and added back before the sync is drawn once, where it was added', () => {
        const group = new PixiV8ParticleGroup(options('normal'))
        const [a, b, c] = [engineParticle(), engineParticle(), engineParticle()]
        ;[a, b, c].forEach((p, i) => group.addParticle(p, i))
        group.syncFrame()
        const oldHandle = a.renderHandle

        group.removeParticle(a)
        group.addParticle(a, 2)
        expect(group.size).toBe(3)
        group.syncFrame()

        expect(childrenOf(group)).toEqual([b.renderHandle, c.renderHandle, a.renderHandle])
        expect(a.renderHandle).not.toBe(oldHandle)
        group.destroy()
    })

    test('removing a particle the group does not hold changes nothing, even one another group draws', () => {
        const group = new PixiV8ParticleGroup(options('normal'))
        const other = new PixiV8ParticleGroup(options('normal'))
        const mine = engineParticle()
        const theirs = engineParticle()
        group.addParticle(mine, 0)
        other.addParticle(theirs, 0)
        const handle = theirs.renderHandle

        group.removeParticle(theirs)
        group.removeParticle(engineParticle())
        group.removeParticle(mine)
        group.removeParticle(mine)

        expect(group.size).toBe(0)
        expect(other.size).toBe(1)
        expect(theirs.renderHandle).toBe(handle)
        other.syncFrame()
        expect(childrenOf(other)).toEqual([handle])
        group.destroy()
        other.destroy()
    })
})

describe('PixiV8ParticleGroup deferred removals · emptying', () => {
    const textureOf = (group: PixiV8ParticleGroup) => group.container.texture as Texture | null
    const drawnOnce = (group: PixiV8ParticleGroup) => {
        group.container.texture ||= childrenOf(group)[0].texture
    }
    const filterOf = (group: PixiV8ParticleGroup) => (group.container.filters as unknown as { enabled: boolean }[])[0]

    test('the last removal lets go of the texture and turns the blend pass off before any sync', () => {
        const group = new PixiV8ParticleGroup(options('overlay'))
        const particles = [engineParticle(), engineParticle(), engineParticle()]

        for (let round = 0; round < 3; round++) {
            particles.forEach((p, i) => group.addParticle(p, i))
            group.syncFrame()
            drawnOnce(group)
            expect(filterOf(group).enabled).toBe(true)

            group.removeParticle(particles[1])
            group.removeParticle(particles[0])
            expect(textureOf(group)).toBe(textures[0])
            expect(filterOf(group).enabled).toBe(true)

            group.removeParticle(particles[2])
            expect(group.size).toBe(0)
            expect(textureOf(group)).toBeNull()
            expect(filterOf(group).enabled).toBe(false)
            // Nothing left for a draw to pick a texture from.
            expect(childrenOf(group)).toEqual([])
        }
        group.destroy()
    })

    test('removeAll with removals pending empties both lists and keeps the group usable', () => {
        const group = new PixiV8ParticleGroup(options('overlay'))
        const particles = [engineParticle(), engineParticle(), engineParticle()]
        particles.forEach((p, i) => group.addParticle(p, i))
        group.syncFrame()
        drawnOnce(group)
        group.removeParticle(particles[1])

        group.removeAll()

        expect(group.size).toBe(0)
        expect(childrenOf(group)).toEqual([])
        expect(textureOf(group)).toBeNull()
        expect(filterOf(group).enabled).toBe(false)
        // The live ones lost their handles: removing them again is ignored.
        particles.forEach((p) => expect(p.renderHandle).toBeUndefined())
        group.removeParticle(particles[0])
        expect(group.size).toBe(0)

        group.addParticle(particles[2], 0)
        group.syncFrame()
        expect(group.size).toBe(1)
        expect(childrenOf(group)).toEqual([particles[2].renderHandle])
        expect(filterOf(group).enabled).toBe(true)
        group.destroy()
    })

    test('destroy with removals pending lets go of every particle', () => {
        const group = new PixiV8ParticleGroup(options('normal'))
        const particles = [engineParticle(), engineParticle()]
        particles.forEach((p, i) => group.addParticle(p, i))
        group.removeParticle(particles[0])

        group.destroy()

        const internals = group as unknown as { _particles: unknown[]; _spare: unknown[] }
        expect(internals._particles).toEqual([])
        expect(internals._spare).toEqual([])
    })
})

describe('PixiV8ParticleGroup deferred removals · reuse', () => {
    test('a reused Pixi particle is indistinguishable from a new one', () => {
        const next = random(42)
        const group = new PixiV8ParticleGroup(options('normal'))
        const fresh = new PixiV8ParticleGroup(options('normal'))
        const old = engineParticle()
        scramble(old, next)
        old.alpha = 0.25
        old.tint = 0x123456
        ;(old as { texture: unknown }).texture = textures[1]
        // Keeps one live particle, so the group does not empty on the removal.
        group.addParticle(engineParticle(), 0)
        group.addParticle(old, 1)
        const recycled = old.renderHandle as Particle
        group.removeParticle(old)
        group.syncFrame()

        const born = engineParticle()
        scramble(born, next)
        ;(born as { texture: unknown }).texture = textures[0]
        const twin = { ...born, renderHandle: undefined } as IParticleVisualState
        group.addParticle(born, 1)
        fresh.addParticle(twin, 0)

        const reused = born.renderHandle as Particle
        const created = twin.renderHandle as Particle
        expect(reused).toBe(recycled)
        expect(Object.getPrototypeOf(reused)).toBe(Object.getPrototypeOf(created))
        expect(Object.keys(reused)).toEqual(Object.keys(created))
        const { owner: reusedOwner, ...reusedState } = reused as unknown as Record<string, unknown>
        const { owner: createdOwner, ...createdState } = created as unknown as Record<string, unknown>
        expect(reusedState).toEqual(createdState)
        expect(reusedOwner).toBe(group)
        expect(createdOwner).toBe(fresh)
        expect(drawn(reused)).toEqual(expected(born))
        group.destroy()
        fresh.destroy()
    })

    test('a Pixi particle is reused only after the sync drops its slot', () => {
        const group = new PixiV8ParticleGroup(options('normal'))
        const [keep, a, b] = [engineParticle(), engineParticle(), engineParticle()]
        group.addParticle(keep, 0)
        group.addParticle(a, 1)
        const retired = a.renderHandle

        group.removeParticle(a)
        group.addParticle(b, 1)
        expect(b.renderHandle).not.toBe(retired)

        group.syncFrame()
        group.removeParticle(b)
        group.addParticle(a, 1)
        expect(a.renderHandle).toBe(retired)
        group.syncFrame()
        expect(childrenOf(group)).toEqual([keep.renderHandle, a.renderHandle])
        group.destroy()
    })
})

describe('PixiV8ParticleGroup deferred removals · insertion and spares', () => {
    test('inserting in the middle with no removal pending tells Pixi once and keeps the order', () => {
        const group = new PixiV8ParticleGroup(options('normal'))
        const [a, b, c] = [engineParticle(), engineParticle(), engineParticle()]
        group.addParticle(a, 0)
        group.addParticle(b, 1)
        const update = vi.spyOn(group.container, 'update')
        const dropRetired = vi.spyOn(group as unknown as { _dropRetired(): void }, '_dropRetired')

        group.addParticle(c, 1)

        expect(dropRetired).not.toHaveBeenCalled()
        expect(update).toHaveBeenCalledTimes(1)
        expect(childrenOf(group)).toEqual([a.renderHandle, c.renderHandle, b.renderHandle])
        group.destroy()
    })

    test('an emptied group keeps no texture on its spare Pixi particles, and a reuse writes it again', () => {
        const group = new PixiV8ParticleGroup(options('normal'))
        const [a, b] = [engineParticle(), engineParticle()]
        ;(a as { texture: unknown }).texture = textures[1]
        ;(b as { texture: unknown }).texture = textures[1]
        group.addParticle(a, 0)
        group.addParticle(b, 1)
        const pixiA = a.renderHandle as Particle
        const pixiB = b.renderHandle as Particle

        group.removeParticle(a)
        group.syncFrame()
        group.removeParticle(b)

        expect(group.size).toBe(0)
        const spare = (group as unknown as { _spare: Particle[] })._spare
        expect(spare).toHaveLength(2)
        spare.forEach((pixi) => expect(pixi.texture).toBe(Texture.EMPTY))

        group.addParticle(a, 0)
        expect(a.renderHandle).toBe(pixiB)
        expect(pixiB.texture).toBe(textures[1])
        expect(pixiA.texture).toBe(Texture.EMPTY)
        group.destroy()
    })
})
