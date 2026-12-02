import { describe, expect, test } from 'vitest'
import * as pixi from 'pixi.js'
import { Texture } from 'pixi.js'
import { PARTICLES_PER_BUFFER, PixiV7ParticleGroup } from './PixiV7ParticleGroup'
import type { IParticleGroupOptions, IParticleVisualState, ITextureRef } from '../core/rendering'

/**
 * Deferred removals in the PixiJS 6 and 7 group: `removeParticle` hides the sprite and the next `syncFrame`, or
 * the next draw of the container, takes it out in one pass. What Pixi draws is every child of the container, in
 * order, visible or not, so the checks read `container.children`: between two passes, through the visible ones;
 * at a draw, all of them, through the container's own `render` with a renderer that only records what it is
 * handed.
 */

const ALL_DYNAMIC: IParticleGroupOptions['dynamicProperties'] = { vertex: true, rotation: true, color: true, uvs: true }
const ALL_STATIC: IParticleGroupOptions['dynamicProperties'] = {
    vertex: false,
    rotation: false,
    color: false,
    uvs: false,
}

const particle = (x: number, texture: ITextureRef = Texture.EMPTY): IParticleVisualState => ({
    x,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    alpha: 1,
    tint: 0xffffff,
    anchorX: 0.5,
    anchorY: 0.5,
    texture,
})

interface DrawnSprite {
    x: number
    visible: boolean
    parent: unknown
    _texture: unknown
}

interface ContainerInternals {
    children: DrawnSprite[]
    _updateID: number
    _bufferUpdateIDs: number[]
    render(renderer: unknown): void
    on(event: string, listener: (...args: unknown[]) => void): void
}

const internals = (group: PixiV7ParticleGroup) => group.container as unknown as ContainerInternals
const children = (group: PixiV7ParticleGroup) => internals(group).children
const spare = (group: PixiV7ParticleGroup): DrawnSprite[] => (group as unknown as { _spare: DrawnSprite[] })._spare
/** The sprites that can show between two passes: the visible children, in order. */
const visibleXs = (group: PixiV7ParticleGroup) =>
    children(group)
        .filter((sprite) => sprite.visible)
        .map((s) => s.x)

/** What Pixi's particle renderer would be handed if the container were drawn now: every child, in order. */
const drawnAtRender = (group: PixiV7ParticleGroup): number[] => {
    let handed: number[] = []
    const renderer = {
        batch: { setObjectRenderer: () => undefined },
        plugins: {
            particle: { render: (container: ContainerInternals) => (handed = container.children.map((s) => s.x)) },
        },
    }
    internals(group).render(renderer)
    return handed
}

/** A small generator with a seed, so a failing sequence can be run again. */
function random(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0
        return state / 0x1_0000_0000
    }
}

/** What the contract says the order is after adding `p` at `index`. */
function modelAdd(model: IParticleVisualState[], p: IParticleVisualState, index: number): void {
    const held = model.indexOf(p)
    if (held >= 0) model.splice(held, 1)
    const at = index >= model.length ? model.length : index <= 0 ? 0 : index
    model.splice(at, 0, p)
}

/** Whether the group has stopped deferring removals. */
const immediate = (group: PixiV7ParticleGroup) => (group as unknown as { _immediate: boolean })._immediate

describe('PixiV7ParticleGroup defers removals to one pass per frame', () => {
    // `back`: every addition at the end, so removals stay deferred; `ends`: at the end or the start; `anywhere`:
    // in the middle too. The group switches to immediate removals at the first addition before the end of a group
    // that holds particles, wherever in the sequence that happens.
    test.each(
        [1, 2, 3, 4, 5, 6, 7, 8].flatMap((seed) => [
            [seed, 'back'],
            [seed, 'ends'],
            [seed, 'anywhere'],
        ]) as [number, 'back' | 'ends' | 'anywhere'][],
    )(
        'adds and removes in random order, within a frame and across frames, keep the order of the model (seed %i, %s)',
        (seed, where) => {
            const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
            const next = random(seed)
            const pool = Array.from({ length: 40 }, (_, i) => particle(i))
            const model: IParticleVisualState[] = []
            // A third of the sequences of `anywhere` start at the ends, so the switch comes with removals pending.
            const middleFrom = where === 'anywhere' ? (seed % 3) * 10 : Infinity
            let expectImmediate = false
            for (let frame = 0; frame < 60; frame++) {
                const steps = 1 + Math.floor(next() * 12)
                for (let step = 0; step < steps; step++) {
                    const roll = next()
                    if (roll < 0.45 || model.length === 0) {
                        // Held or not: a held one moves.
                        const p = pool[Math.floor(next() * pool.length)]
                        const index =
                            frame >= middleFrom
                                ? Math.floor(next() * (model.length + 4)) - 2
                                : where === 'ends' && next() < 0.5
                                  ? -Math.floor(next() * 2)
                                  : model.length + Math.floor(next() * 2)
                        // Before the end of a group that holds particles (without `p` itself, which moves).
                        const others = model.length - (model.includes(p) ? 1 : 0)
                        if (others > 0 && index < others) expectImmediate = true
                        modelAdd(model, p, index)
                        group.addParticle(p, index)
                    } else if (roll < 0.9) {
                        const p = model[Math.floor(next() * model.length)]
                        model.splice(model.indexOf(p), 1)
                        group.removeParticle(p)
                    } else {
                        const stranger = pool.find((p) => !model.includes(p))
                        if (stranger) group.removeParticle(stranger)
                    }
                    expect(group.size, `frame ${frame} step ${step}`).toBe(model.length)
                    expect(visibleXs(group), `frame ${frame} step ${step}`).toEqual(model.map((p) => p.x))
                }
                // Frames end in a sync or, if something removed after it, in a draw.
                const expected = model.map((p) => p.x)
                if (frame % 3 === 2) {
                    expect(drawnAtRender(group), `frame ${frame}`).toEqual(expected)
                } else {
                    group.syncFrame()
                    expect(
                        children(group).map((s) => s.x),
                        `frame ${frame}`,
                    ).toEqual(expected)
                }
                expect(children(group).every((s) => s.visible && s.parent === group.container)).toBe(true)
                expect(spare(group).every((s) => s.parent === null)).toBe(true)
                // Every sprite is either drawn or kept, never both.
                expect(new Set([...children(group), ...spare(group)]).size).toBe(
                    children(group).length + spare(group).length,
                )
                expect(immediate(group), `frame ${frame}`).toBe(expectImmediate)
            }
            if (where === 'back') expect(expectImmediate).toBe(false)
            group.destroy()
        },
    )

    test('a removed particle is hidden at once and not drawn, synced or not', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const ps = [0, 1, 2, 3].map((x) => particle(x))
        ps.forEach((p, i) => group.addParticle(p, i))
        group.syncFrame()
        const sprite = children(group)[0]

        group.removeParticle(ps[0])

        expect(sprite.visible).toBe(false)
        expect(group.size).toBe(3)
        expect(drawnAtRender(group)).toEqual([1, 2, 3])
        expect(sprite.parent).toBeNull()
        expect(spare(group)).toContain(sprite)
        group.destroy()
    })

    test('the deaths of a frame leave the container in one pass, with one event each once the list is consistent', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const ps = Array.from({ length: 10 }, (_, i) => particle(i))
        ps.forEach((p, i) => group.addParticle(p, i))
        const seen: number[] = []
        internals(group).on('childRemoved', () => seen.push(children(group).length))

        for (let i = 0; i < 4; i++) group.removeParticle(ps[i])
        expect(seen).toEqual([])
        group.syncFrame()

        expect(seen).toEqual([6, 6, 6, 6])
        expect(children(group).map((s) => s.x)).toEqual([4, 5, 6, 7, 8, 9])
        group.destroy()
    })

    test('a particle recycled in the same step comes back once, where it was added', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const ps = [0, 1, 2].map((x) => particle(x))
        ps.forEach((p, i) => group.addParticle(p, i))
        group.syncFrame()

        group.removeParticle(ps[0])
        ps[0].x = 10
        group.addParticle(ps[0], group.size)

        expect(group.size).toBe(3)
        expect(visibleXs(group)).toEqual([1, 2, 10])
        group.syncFrame()
        expect(children(group).map((s) => s.x)).toEqual([1, 2, 10])
        expect(ps[0].renderHandle).toBe(children(group)[2])
        group.destroy()
    })

    test('a particle whose handle was reset from outside leaves the order at the next pass', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const ps = [0, 1, 2].map((x) => particle(x))
        ps.forEach((p, i) => group.addParticle(p, i))
        ps[1].renderHandle = undefined
        group.removeParticle(ps[0])

        group.syncFrame()

        expect(children(group).map((s) => s.x)).toEqual([2])
        expect(group.size).toBe(1)
        group.destroy()
    })

    test('removeAll with removals pending empties the container and keeps every sprite', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const ps = [0, 1, 2, 3].map((x) => particle(x))
        ps.forEach((p, i) => group.addParticle(p, i))
        group.removeParticle(ps[1])

        group.removeAll()

        expect(group.size).toBe(0)
        expect(children(group)).toHaveLength(0)
        expect(spare(group)).toHaveLength(4)
        expect(ps.every((p) => p.renderHandle === undefined)).toBe(true)
        // The group is still usable, and a later removal of an old particle is ignored.
        group.removeParticle(ps[0])
        group.addParticle(particle(7), 0)
        expect(drawnAtRender(group)).toEqual([7])
        group.destroy()
    })

    test('destroy with removals pending destroys their sprites with the spares', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const ps = [0, 1, 2].map((x) => particle(x))
        ps.forEach((p, i) => group.addParticle(p, i))
        const removed = children(group)[0]
        group.removeParticle(ps[0])

        group.destroy()

        expect(removed._texture).toBeNull()
        expect(removed.parent).toBeNull()
        expect(spare(group)).toHaveLength(0)
        expect(group.size).toBe(0)
        expect(ps.every((p) => p.renderHandle === undefined)).toBe(true)
    })

    test('with deaths and births every frame, sprites stop being created once warm, even when they alternate', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const live: IParticleVisualState[] = []
        for (let i = 0; i < 50; i++) {
            live.push(particle(i))
            group.addParticle(live[i], i)
        }
        group.syncFrame()
        const everSeen = new Set(children(group))
        const record = () => children(group).forEach((s) => everSeen.add(s))

        for (let frame = 0; frame < 40; frame++) {
            for (let k = 0; k < 5; k++) {
                // A full pool: each birth evicts the oldest.
                const old = live.shift()!
                group.removeParticle(old)
                old.x += 100
                live.push(old)
                group.addParticle(old, group.size)
                record()
            }
            group.syncFrame()
        }
        const warm = everSeen.size
        for (let frame = 0; frame < 40; frame++) {
            for (let k = 0; k < 5; k++) {
                const old = live.shift()!
                group.removeParticle(old)
                live.push(old)
                group.addParticle(old, group.size)
                record()
            }
            group.syncFrame()
        }

        expect(everSeen.size).toBe(warm)
        expect(warm).toBeLessThanOrEqual(50 + 5)
        expect(children(group).map((s) => s.x)).toEqual(live.map((p) => p.x))
        group.destroy()
    })
})

describe('PixiV7ParticleGroup deferred removals past one Pixi buffer', () => {
    const COUNT = PARTICLES_PER_BUFFER + 117

    const fill = (group: PixiV7ParticleGroup) => {
        const live: IParticleVisualState[] = []
        for (let i = 0; i < COUNT; i++) {
            live.push(particle(i))
            group.addParticle(live[i], i)
        }
        group.syncFrame()
        return live
    }

    test('deaths at the start and births at the end keep the order across the buffer boundary and flag every buffer', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const live = fill(group)
        const deaths = Math.round(COUNT / 60)
        for (let frame = 0; frame < 3; frame++) {
            const before = internals(group)._updateID
            for (let k = 0; k < deaths; k++) group.removeParticle(live.shift()!)
            for (let k = 0; k < deaths; k++) {
                const p = particle(COUNT * 10 + frame * deaths + k)
                live.push(p)
                group.addParticle(p, group.size)
            }
            group.syncFrame()

            const xs = children(group).map((s) => s.x)
            expect(xs).toHaveLength(COUNT)
            for (let i = 0; i < xs.length; i++) if (xs[i] !== live[i].x) throw new Error(`child ${i} out of order`)
            // The first buffer was flagged by the pass, and Pixi uploads the static data of every buffer after it.
            const ids = internals(group)._bufferUpdateIDs
            expect(ids[0]).toBeGreaterThan(before)
        }
        group.destroy()
    })

    test('deaths only in the second buffer flag that one and leave the first alone', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const live = fill(group)
        const first = internals(group)._bufferUpdateIDs[0]

        for (let i = PARTICLES_PER_BUFFER + 10; i < PARTICLES_PER_BUFFER + 20; i++) group.removeParticle(live[i])
        group.syncFrame()

        const container = internals(group)
        expect(container._bufferUpdateIDs[0]).toBe(first)
        expect(container._bufferUpdateIDs[1]).toBe(container._updateID)
        expect(children(group)).toHaveLength(COUNT - 10)
        expect(children(group)[PARTICLES_PER_BUFFER + 10].x).toBe(PARTICLES_PER_BUFFER + 20)
        group.destroy()
    })
})

describe('PixiV7ParticleGroup deferred removals on a layer with static properties', () => {
    /** v7-only names, reached through casts: `tsc` resolves `pixi.js` to the installed v8. */
    const v7 = pixi as unknown as {
        Texture: {
            new (base: unknown, frame: unknown): ITextureRef
            fromBuffer(buffer: Uint8Array, width: number, height: number): ITextureRef & { baseTexture: unknown }
        }
        Rectangle: new (x: number, y: number, w: number, h: number) => unknown
        ParticleRenderer: {
            prototype: Record<'uploadVertices' | 'uploadUvs' | 'uploadTint', (...args: unknown[]) => void>
        }
    }
    const sheet = v7.Texture.fromBuffer(new Uint8Array(8 * 8 * 4), 8, 8)
    const frameAt = (x: number, y: number, size: number): ITextureRef =>
        new v7.Texture(sheet.baseTexture, new v7.Rectangle(x, y, size, size))

    /** What Pixi's own upload functions would copy out of the children for the static properties. */
    const uploaded = (group: PixiV7ParticleGroup) => {
        const list = children(group)
        const n = list.length
        const proto = v7.ParticleRenderer.prototype
        const vertices = new Float32Array(n * 8)
        const uvs = new Float32Array(n * 8)
        const tint = new Uint32Array(n * 4)
        proto.uploadVertices.call(null, list, 0, n, vertices, 2, 0)
        proto.uploadUvs.call(null, list, 0, n, uvs, 2, 0)
        proto.uploadTint.call(null, list, 0, n, tint, 1, 0)
        return { vertices: [...vertices], uvs: [...uvs], tint: [...tint] }
    }

    const textured = (x: number, texture: ITextureRef, tint: number, scale: number): IParticleVisualState => ({
        ...particle(x, texture),
        tint,
        scaleX: scale,
        scaleY: scale,
    })

    // `end`: the second birth goes last too, removals stay deferred; `start` and `middle`: it goes at the start
    // or in the middle, so from the first frame on removals are immediate.
    test.each(['end', 'start', 'middle'] as const)(
        'after deaths and reused sprites, the static data equals that of a layer built fresh in the same order (%s)',
        (where) => {
            const textures = [frameAt(0, 0, 2), frameAt(4, 0, 4), frameAt(0, 4, 2), frameAt(4, 4, 4)]
            const spec = (i: number) => textured(i, textures[i % 4], (0x102030 * (i + 1)) & 0xffffff, 1 + (i % 3))
            const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_STATIC })
            const live = Array.from({ length: 6 }, (_, i) => spec(i))
            live.forEach((p, i) => group.addParticle(p, i))
            group.syncFrame()

            for (let frame = 0; frame < 3; frame++) {
                const before = internals(group)._updateID
                // Two oldest die, one is born at the end and one at the end, the start or the middle.
                group.removeParticle(live.shift()!)
                group.removeParticle(live.shift()!)
                const end = spec(10 + frame * 2)
                const middle = spec(11 + frame * 2)
                live.push(end)
                group.addParticle(end, group.size)
                const at = where === 'middle' ? 2 : where === 'start' ? 0 : live.length
                live.splice(at, 0, middle)
                group.addParticle(middle, at)
                group.syncFrame()

                const fresh = new PixiV7ParticleGroup({ dynamicProperties: ALL_STATIC })
                live.forEach((p, i) => fresh.addParticle({ ...p }, i))
                expect(uploaded(group), `frame ${frame}`).toEqual(uploaded(fresh))
                fresh.destroy()
                // And the change reached Pixi's flags, so the static buffers are uploaded again.
                expect(internals(group)._bufferUpdateIDs[0]).toBeGreaterThan(before)
            }
            expect(immediate(group)).toBe(where !== 'end')
            group.destroy()
        },
    )
})

describe('PixiV7ParticleGroup switches to immediate removals at the first addition before the end', () => {
    test.each([0, -1, 2])(
        'an addition at index %i of a group that holds particles switches at once, and the removed sprite leaves the container',
        (index) => {
            const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
            const ps = [0, 1, 2, 3].map((x) => particle(x))
            ps.forEach((p, i) => group.addParticle(p, i))
            group.syncFrame()
            group.removeParticle(ps[0])
            expect(children(group)).toHaveLength(4)
            expect(immediate(group)).toBe(false)

            const born = particle(9)
            group.addParticle(born, index)

            expect(immediate(group)).toBe(true)
            // The removed sprite is out of the container now, and the new one is where it was added.
            expect(children(group).map((s) => s.x)).toEqual(index === 2 ? [1, 2, 9, 3] : [9, 1, 2, 3])
            expect(spare(group)).toHaveLength(0)
            group.removeParticle(ps[1])
            expect(children(group).map((s) => s.x)).toEqual(index === 2 ? [2, 9, 3] : [9, 2, 3])
            group.destroy()
        },
    )

    test('an addition at the start of an empty group is an addition at the end: removals stay deferred', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const first = particle(0)
        group.addParticle(first, 0)
        expect(immediate(group)).toBe(false)
        // Emptied, then added at the start again: still the end of an empty group.
        group.removeParticle(first)
        group.addParticle(particle(1), -1)
        expect(immediate(group)).toBe(false)
        group.addParticle(particle(2), 1)
        group.removeParticle(first)
        expect(immediate(group)).toBe(false)
        expect(drawnAtRender(group)).toEqual([1, 2])
        group.destroy()
    })

    test('the order holds before, at and after the switch, and removals then leave the container at once', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const model = Array.from({ length: 8 }, (_, i) => particle(i))
        model.forEach((p, i) => group.addParticle(p, i))
        group.syncFrame()

        // Deferred: the two oldest leave on the pass.
        group.removeParticle(model.shift()!)
        group.removeParticle(model.shift()!)
        expect(children(group)).toHaveLength(8)
        expect(immediate(group)).toBe(false)

        // In the middle: the pending ones go now, and the new one lands among live particles only.
        const middle = particle(100)
        model.splice(3, 0, middle)
        group.addParticle(middle, 3)
        expect(immediate(group)).toBe(true)
        expect(children(group).map((s) => s.x)).toEqual(model.map((p) => p.x))

        // Immediate: each removal takes its sprite out at once, whatever comes next.
        group.removeParticle(model.shift()!)
        expect(children(group).map((s) => s.x)).toEqual(model.map((p) => p.x))
        const front = particle(200)
        const back = particle(300)
        model.unshift(front)
        group.addParticle(front, 0)
        model.push(back)
        group.addParticle(back, group.size)
        expect(drawnAtRender(group)).toEqual(model.map((p) => p.x))

        model.forEach((p) => (p.x += 0.5))
        group.syncFrame()
        expect(children(group).map((s) => s.x)).toEqual(model.map((p) => p.x))
        expect(model.every((p, i) => p.renderHandle === children(group)[i])).toBe(true)
        group.destroy()
    })

    test('a particle recycled in the same step, at the switch and after it, comes back once, where it was added', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const ps = [0, 1, 2, 3].map((x) => particle(x))
        ps.forEach((p, i) => group.addParticle(p, i))
        group.syncFrame()

        // Removed (pending), then back in the middle: the switch.
        group.removeParticle(ps[0])
        group.addParticle(ps[0], 2)
        expect(children(group).map((s) => s.x)).toEqual([1, 2, 0, 3])
        // Immediate: removed and back in the same step.
        group.removeParticle(ps[3])
        group.addParticle(ps[3], 1)
        expect(children(group).map((s) => s.x)).toEqual([1, 3, 2, 0])
        // And moved while held.
        group.addParticle(ps[1], 3)
        expect(children(group).map((s) => s.x)).toEqual([3, 2, 0, 1])
        expect(group.size).toBe(4)
        expect(spare(group)).toHaveLength(0)
        group.destroy()
    })

    test('removeAll after the switch empties the container, keeps every sprite, and the group stays immediate', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const ps = [0, 1, 2, 3].map((x) => particle(x))
        ps.forEach((p, i) => group.addParticle(p, i))
        group.addParticle(particle(9), 2)

        group.removeAll()

        expect(group.size).toBe(0)
        expect(children(group)).toHaveLength(0)
        expect(spare(group)).toHaveLength(5)
        expect(ps.every((p) => p.renderHandle === undefined)).toBe(true)
        expect(immediate(group)).toBe(true)
        group.addParticle(particle(7), 0)
        group.addParticle(particle(8), 1)
        group.removeParticle(ps[0])
        expect(drawnAtRender(group)).toEqual([7, 8])
        group.destroy()
    })

    test('past one Pixi buffer, the switch keeps the order, and an immediate removal flags only its buffer', () => {
        const COUNT = PARTICLES_PER_BUFFER + 417
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const model: IParticleVisualState[] = []
        for (let i = 0; i < COUNT; i++) {
            model.push(particle(i))
            group.addParticle(model[i], i)
        }
        group.syncFrame()
        for (let k = 0; k < 300; k++) group.removeParticle(model.shift()!)

        const middle = particle(-1)
        model.splice(PARTICLES_PER_BUFFER - 10, 0, middle)
        group.addParticle(middle, PARTICLES_PER_BUFFER - 10)
        group.syncFrame()

        const xs = children(group).map((s) => s.x)
        expect(xs).toHaveLength(model.length)
        for (let i = 0; i < xs.length; i++) if (xs[i] !== model[i].x) throw new Error(`child ${i} out of order`)

        const container = internals(group)
        const first = container._bufferUpdateIDs[0]
        const [gone] = model.splice(PARTICLES_PER_BUFFER + 5, 1)
        group.removeParticle(gone)
        expect(container._bufferUpdateIDs[0]).toBe(first)
        expect(container._bufferUpdateIDs[1]).toBe(container._updateID)
        expect(children(group)[PARTICLES_PER_BUFFER + 5].x).toBe(model[PARTICLES_PER_BUFFER + 5].x)
        group.destroy()
    })
})

describe('PixiV7ParticleGroup leaves children it did not add where they are', () => {
    /** A child of the host's own, put straight into the container. */
    const foreign = (x: number): DrawnSprite => {
        const sprite = new pixi.Sprite(Texture.EMPTY) as unknown as DrawnSprite
        sprite.x = x
        return sprite
    }
    const addForeign = (group: PixiV7ParticleGroup, sprite: DrawnSprite, at?: number) => {
        const container = group.container as unknown as {
            addChild(child: unknown): void
            addChildAt(child: unknown, index: number): void
        }
        if (at === undefined) container.addChild(sprite)
        else container.addChildAt(sprite, at)
    }

    test.each(['ends', 'middle'] as const)(
        'deaths, births and removeAll keep the host children in the container, untouched (%s)',
        (where) => {
            const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
            const model = Array.from({ length: 6 }, (_, i) => particle(i))
            model.forEach((p, i) => group.addParticle(p, i))
            group.syncFrame()
            const mine = [foreign(-10), foreign(-20)]
            addForeign(group, mine[0], 2)
            addForeign(group, mine[1])

            group.removeParticle(model.shift()!)
            group.removeParticle(model.shift()!)
            const born = particle(50)
            if (where === 'middle') {
                model.splice(1, 0, born)
                group.addParticle(born, 1)
            } else {
                model.push(born)
                group.addParticle(born, group.size)
            }
            group.syncFrame()
            // With host children among them, an index counts every child, as it always did: what is checked here
            // is that each particle is drawn once and nothing of the host's is lost.
            const drawn = drawnAtRender(group)
            expect(drawn.filter((x) => x >= 0).sort((a, b) => a - b)).toEqual(
                model.map((p) => p.x).sort((a, b) => a - b),
            )
            expect(drawn.filter((x) => x < 0)).toEqual([-10, -20])

            for (const sprite of mine) {
                expect(children(group)).toContain(sprite)
                expect(sprite.parent).toBe(group.container)
                expect(spare(group)).not.toContain(sprite)
            }
            expect(group.size).toBe(model.length)

            group.removeAll()
            expect(children(group)).toEqual(mine)
            expect(spare(group).some((s) => mine.includes(s))).toBe(false)
            // The group goes on working beside them.
            group.addParticle(particle(70), 0)
            group.syncFrame()
            expect(
                children(group)
                    .filter((s) => !mine.includes(s))
                    .map((s) => s.x),
            ).toEqual([70])
            group.destroy()
            expect(mine.every((s) => s._texture !== null)).toBe(true)
        },
    )
})
