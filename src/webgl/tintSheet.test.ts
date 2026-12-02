import { describe, expect, test, vi } from 'vitest'
import type { IParticleVisualState } from '../core/rendering'
import { context2dOf, makeStageWorld, useCanvas2D } from './test2d/fixtures'
import type { StageWorld } from './test2d/fixtures'
import { FakeContext2D, FakeOffscreenCanvas, parseFillStyle } from './test2d/support'
import type { DrawImageRecord } from './test2d/support'
import { DYNAMIC, atlasData, particle, trackAtlas } from './webglFixtures'
import { levelOf } from './tintSheet'
import { FakeCanvas, FakeImage } from './webglTestSupport'

/**
 * The color of a particle in the Canvas 2D fallback. Canvas 2D has no tint, so a particle with a color that is not
 * white is drawn from a copy of its frame already multiplied by that color, kept on a sheet the stage makes the
 * first time it needs one (an `OffscreenCanvas`, or a `<canvas>` where there is none). The color is quantized to
 * 16 levels per channel, rounding, so the same few copies serve a whole effect whose tint changes with life; a
 * copy is made when it is first wanted, a stage makes only so many at each draw, and a particle whose copy is not
 * there yet is drawn without tint that frame and with it in the next. The sheet starts at 512 by 512 and grows to
 * 2048 by 2048, keeping its copies; when that is full it makes no more, until a draw uses none of them and it is
 * emptied. White is drawn from the atlas as it is.
 *
 * What the tests read is what the contexts saw: the copy of a frame is built on the context of the sheet (the
 * frame drawn, a `multiply` fill of the color, and a `destination-in` draw that gives the alpha back), and a
 * particle is drawn from the sheet at the place of that copy.
 */
const env = useCanvas2D()

/** The frames of the atlas image of these tests: 16 by 16 each, so a few hundred copies fit on a sheet. */
const IMAGE_SIZE = 256

interface Setup extends StageWorld {
    image: FakeImage
    ctx: FakeContext2D
    /** Puts the particles in a new group of the root, synced. */
    add(particles: IParticleVisualState[]): ReturnType<StageWorld['root']['createParticleGroup']>
    /** A particle of the frame `name` with `tint`. */
    of(tint: number, overrides?: Partial<IParticleVisualState>, name?: 'a' | 'b'): IParticleVisualState
    /** The sheets the stage has made, in order. */
    sheets(): FakeOffscreenCanvas[]
    /** The draws of the last flush, with their image told apart: a sheet, or the atlas. */
    flush(): DrawImageRecord[]
}

/** A 2D stage on an atlas with frames `a` and `b` of the size given. */
async function setup(frame = 16, imageSize = IMAGE_SIZE): Promise<Setup> {
    const image = new FakeImage(imageSize, imageSize)
    await trackAtlas().load(image.asElement(), atlasData({ a: [0, 0, frame, frame], b: [frame + 4, 0, frame, frame] }))
    const world = makeStageWorld(env, 'canvas2d', { cssWidth: 400, cssHeight: 300 })
    const ctx = context2dOf(world.canvas)
    const textures = { a: world.renderer.resolveTexture('a'), b: world.renderer.resolveTexture('b') }
    return {
        ...world,
        image,
        ctx,
        add(particles) {
            const group = world.root.createParticleGroup(DYNAMIC)
            particles.forEach((p, index) => group.addParticle(p, index))
            group.syncFrame()
            return group
        },
        of: (tint, overrides = {}, name = 'a') =>
            particle(textures[name], { tint, anchorX: 0, anchorY: 0, ...overrides }),
        sheets: () => FakeOffscreenCanvas.instances,
        flush: () => ctx.lastFlushDraws(),
    }
}

/** The tints of `count` colors that are all different once quantized to 16 levels (multiples of 17, which are the levels themselves): 4096 of them exist. */
function distinctTints(count: number): number[] {
    return Array.from({ length: count }, (_, index) => {
        const r = (index % 16) * 17
        const g = (Math.floor(index / 16) % 16) * 17
        const b = (Math.floor(index / 256) % 16) * 17
        // Nothing here is white, and the first is black: a color that is not white is tinted, black included.
        return (r << 16) | (g << 8) | b
    })
}

/** The copies built on `sheet`: the draws of the atlas image onto its context that put a frame there (the one that gives the alpha back is part of the same copy). */
const builtOn = (sheet: FakeOffscreenCanvas, image: FakeImage): DrawImageRecord[] =>
    sheet.ctx!.draws.filter((draw) => draw.image === image && draw.globalCompositeOperation !== 'destination-in')

const isSheet = (draw: DrawImageRecord): boolean => draw.image instanceof FakeOffscreenCanvas

/** The key of a place on the sheet. */
const place = (draw: DrawImageRecord): string => `${draw.source!.x},${draw.source!.y}`

describe('white, which needs no copy', () => {
    test('is drawn straight from the atlas, and no sheet is made', async () => {
        const world = await setup()
        world.add([world.of(0xffffff, { x: 10, y: 20 })])

        await env.settle()

        expect(world.flush()).toHaveLength(1)
        expect(world.flush()[0].image).toBe(world.image)
        expect(world.flush()[0].source).toEqual({ x: 0, y: 0, w: 16, h: 16 })
        expect(world.sheets()).toEqual([])
    })

    test('a particle with the default tint (white) never makes a sheet, however many frames are drawn', async () => {
        const world = await setup()
        world.add(Array.from({ length: 50 }, (_, index) => world.of(0xffffff, { x: index })))
        await env.settle()

        world.stage.invalidate()
        await env.settle()

        expect(world.flush().every((draw) => draw.image === world.image)).toBe(true)
        expect(world.sheets()).toHaveLength(0)
    })
})

describe('a color, which is drawn from a copy of its frame', () => {
    test('is drawn from the sheet, at the same place and size and with the same alpha as the white one would be', async () => {
        const world = await setup()
        world.add([world.of(0xffffff, { x: 30, y: 40, alpha: 0.5 }), world.of(0xff8040, { x: 30, y: 40, alpha: 0.5 })])

        await env.settle()

        const [white, colored] = world.flush()
        expect(colored.image).toBeInstanceOf(FakeOffscreenCanvas)
        expect(colored.transform).toEqual(white.transform)
        expect(colored.dest).toEqual(white.dest)
        expect(colored.globalAlpha).toBe(white.globalAlpha)
        expect(colored.globalCompositeOperation).toBe(white.globalCompositeOperation)
        expect(colored.source).toMatchObject({ w: 16, h: 16 })
    })

    test('the sheet is made the first time a color is drawn, and starts at 512 by 512', async () => {
        const world = await setup()
        world.add([world.of(0xffffff)])
        await env.settle()
        expect(world.sheets()).toHaveLength(0)

        world.add([world.of(0x336699)])
        await env.settle()

        expect(world.sheets()).toHaveLength(1)
        expect([world.sheets()[0].width, world.sheets()[0].height]).toEqual([512, 512])
    })

    test('the copy is built on the sheet: the frame, a multiply fill of the color over its place, and a destination-in draw that keeps its alpha', async () => {
        const world = await setup()
        world.add([world.of(0xff8044, { x: 5, y: 5 })])

        await env.settle()

        const sheet = world.sheets()[0]
        const ctx = sheet.ctx!
        const built = builtOn(sheet, world.image)
        expect(built).toHaveLength(1)
        // The frame, as it is on the atlas, onto a place of the sheet that is the size of the frame.
        expect(built[0].source).toEqual({ x: 0, y: 0, w: 16, h: 16 })
        expect(built[0].dest.w).toBe(16)
        expect(built[0].dest.h).toBe(16)
        const spot = built[0].dest
        // The color over exactly that place, multiplied.
        const fills = ctx.fills
        expect(fills).toHaveLength(1)
        expect(fills[0].rect).toEqual(spot)
        expect(fills[0].globalCompositeOperation).toBe('multiply')
        expect(parseFillStyle(fills[0].fillStyle)).toEqual([255, 136, 68])
        // And the alpha of the frame given back over that place.
        const keep = ctx.draws.filter((draw) => draw.globalCompositeOperation === 'destination-in')
        expect(keep).toHaveLength(1)
        expect(keep[0].dest).toEqual(spot)
        // The particle is drawn from that place.
        expect(world.flush()[0].source).toEqual({ x: spot.x, y: spot.y, w: 16, h: 16 })
        expect(world.flush()[0].image).toBe(sheet)
        expect(ctx.problems).toEqual([])
        expect(world.ctx.problems).toEqual([])
    })

    test('making a second copy does not touch the first: every operation that clears outside what it draws is clipped to the place of its own copy', async () => {
        const world = await setup()
        world.add([world.of(0xff8044, { x: 0 }), world.of(0x3366cc, { x: 20 })])

        await env.settle()

        const ctx = world.sheets()[0].ctx!
        const spots = builtOn(world.sheets()[0], world.image).map((draw) => draw.dest)
        expect(spots).toHaveLength(2)
        expect(ctx.unbounded.length).toBeGreaterThan(0)
        for (const record of ctx.unbounded) {
            expect(record.clip, `${record.call} with ${record.operation}`).not.toBeNull()
            const clip = record.clip!
            // The clip holds the copy being made and nothing of the other.
            const own = spots.find((spot) => spot.x === record.dest.x && spot.y === record.dest.y)!
            expect(own).toBeDefined()
            for (const other of spots.filter((spot) => spot !== own)) {
                const apart =
                    clip.x + clip.w <= other.x ||
                    other.x + other.w <= clip.x ||
                    clip.y + clip.h <= other.y ||
                    other.y + other.h <= clip.y
                expect(apart, 'the clip reaches the other copy').toBe(true)
            }
        }
        expect(ctx.problems).toEqual([])
        // And the clip does not outlive the copy: the sheet is left with none.
        expect(ctx.clipRect).toBeNull()
    })

    test('the place of a copy is inside the sheet, and the copies of two colors do not overlap', async () => {
        const world = await setup()
        world.add(distinctTints(20).map((tint, index) => world.of(tint, { x: index })))

        await env.settle()

        const sheet = world.sheets()[0]
        const spots = builtOn(sheet, world.image).map((draw) => draw.dest)
        expect(spots).toHaveLength(20)
        for (const spot of spots) {
            expect(spot.x).toBeGreaterThanOrEqual(0)
            expect(spot.y).toBeGreaterThanOrEqual(0)
            expect(spot.x + spot.w).toBeLessThanOrEqual(sheet.width)
            expect(spot.y + spot.h).toBeLessThanOrEqual(sheet.height)
        }
        for (let first = 0; first < spots.length; first += 1) {
            for (let second = first + 1; second < spots.length; second += 1) {
                const a = spots[first]
                const b = spots[second]
                const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y
                expect(apart, `copies ${first} and ${second}`).toBe(true)
            }
        }
        expect(world.ctx.problems).toEqual([])
    })

    test('the color of the fill is written as #rrggbb, the form a browser parses fastest and serializes itself', async () => {
        const world = await setup()
        world.add([world.of(0x0b8cf5)])

        await env.settle()

        expect(world.sheets()[0].ctx!.fills[0].fillStyle).toBe('#1188ee')
    })

    test('black is a color like any other: it is multiplied, not skipped', async () => {
        const world = await setup()
        world.add([world.of(0x000000)])

        await env.settle()

        expect(isSheet(world.flush()[0])).toBe(true)
        expect(parseFillStyle(world.sheets()[0].ctx!.fills[0].fillStyle)).toEqual([0, 0, 0])
    })
})

describe('the color is quantized to 16 levels per channel, rounding', () => {
    // A level is round(c / 17), drawn as level · 17: one scale, so 0 and 255 are exact and no channel is more than
    // 8 off. Levels in steps of 16 drawn in steps of 17 would drift brighter, up to 23 off at the light end.
    test('every channel value is drawn at most 8 off, and 0 and 255 exactly', () => {
        for (let channel = 0; channel < 256; channel += 1) {
            const level = levelOf(channel)
            expect(level).toBeGreaterThanOrEqual(0)
            expect(level).toBeLessThanOrEqual(15)
            expect(Math.abs(level * 17 - channel), `channel ${channel}`).toBeLessThanOrEqual(8)
        }
        expect(levelOf(0) * 17).toBe(0)
        expect(levelOf(255) * 17).toBe(255)
    })

    test.each([
        ['7 is still level 0', 0x070707, [0, 0, 0]],
        ['8 is still level 0: 17 is 9 away', 0x080808, [0, 0, 0]],
        ['9 is level 1, the first rounded up', 0x090909, [17, 17, 17]],
        ['23 is level 1', 0x171717, [17, 17, 17]],
        ['25 is level 1, the last before 26 goes up to 34', 0x191919, [17, 17, 17]],
        ['216 is level 13, drawn as 221', 0xd8d8d8, [221, 221, 221]],
        ['247 is level 15', 0xf7f7f7, [255, 255, 255]],
        ['248 is level 15: the scale has no level past 255', 0xf8f8f8, [255, 255, 255]],
        ['254, next to white, is level 15', 0xfefefe, [255, 255, 255]],
        ['128 is level 8', 0x808080, [136, 136, 136]],
        ['each channel is its own: 0b8cf5 is levels 1, 8 and 14', 0x0b8cf5, [17, 136, 238]],
        ['and the channels are red, green, blue from the high byte', 0xff0010, [255, 0, 17]],
    ])('%s', async (_name, tint, expected) => {
        const world = await setup()
        world.add([world.of(tint)])

        await env.settle()

        expect(parseFillStyle(world.sheets()[0].ctx!.fills[0].fillStyle)).toEqual(expected)
    })

    test('two colors of one level share a copy: 808080 and 818181, and 070707 with 000000', async () => {
        const world = await setup()
        world.add([
            world.of(0x808080, { x: 0 }),
            world.of(0x818181, { x: 1 }),
            world.of(0x000000, { x: 2 }),
            world.of(0x070707, { x: 3 }),
        ])

        await env.settle()

        const draws = world.flush()
        expect(place(draws[0])).toBe(place(draws[1]))
        expect(place(draws[2])).toBe(place(draws[3]))
        expect(place(draws[0])).not.toBe(place(draws[2]))
        expect(builtOn(world.sheets()[0], world.image)).toHaveLength(2)
    })

    test('colors of different levels do not', async () => {
        const world = await setup()
        world.add([world.of(0x808080, { x: 0 }), world.of(0x919191, { x: 1 })])

        await env.settle()

        const draws = world.flush()
        expect(place(draws[0])).not.toBe(place(draws[1]))
    })
})

describe('copies are reused', () => {
    test('two particles of one color and frame are drawn from one copy, built once, whatever their alpha', async () => {
        const world = await setup()
        world.add([
            world.of(0x3366cc, { x: 0, alpha: 1 }),
            world.of(0x3366cc, { x: 50, alpha: 0.4 }),
            world.of(0x3366cc, { x: 90, rotation: 1, scaleX: 3 }),
        ])

        await env.settle()

        const draws = world.flush()
        expect(new Set(draws.map(place)).size).toBe(1)
        expect(builtOn(world.sheets()[0], world.image)).toHaveLength(1)
        expect(world.sheets()[0].ctx!.fills).toHaveLength(1)
        expect(draws.map((draw) => draw.globalAlpha)).toEqual([1, 102 / 255, 1])
    })

    test('a frame is a copy of its own: the same color on another frame is built again, from that frame', async () => {
        const world = await setup()
        world.add([world.of(0x3366cc, { x: 0 }, 'a'), world.of(0x3366cc, { x: 50 }, 'b')])

        await env.settle()

        const draws = world.flush()
        expect(place(draws[0])).not.toBe(place(draws[1]))
        const built = builtOn(world.sheets()[0], world.image)
        expect(built.map((draw) => draw.source)).toEqual([
            { x: 0, y: 0, w: 16, h: 16 },
            { x: 20, y: 0, w: 16, h: 16 },
        ])
    })

    test('the next draw builds nothing for what was built: the copies stay on the sheet', async () => {
        const world = await setup()
        const group = world.add([world.of(0x3366cc, { x: 0 }), world.of(0xcc6633, { x: 20 })])
        await env.settle()
        const sheet = world.sheets()[0]
        const first = world.flush().map(place)
        sheet.ctx!.reset()

        group.syncFrame()
        await env.settle()

        expect(world.flush().map(place)).toEqual(first)
        expect(sheet.ctx!.draws).toEqual([])
        expect(sheet.ctx!.fills).toEqual([])
        expect(world.sheets()).toHaveLength(1)
    })

    test('a color that changes every frame, within a few levels, is built once per level and no more', async () => {
        const world = await setup()
        const first = world.of(0x00ff40, { x: 0 })
        const group = world.add([first])
        await env.settle()

        for (let step = 0; step < 40; step += 1) {
            first.tint = ((step * 6) << 16) | ((255 - step * 6) << 8) | 0x40
            group.syncFrame()
            await env.settle()
        }

        // 40 steps of 6 over three channels: far fewer levels than steps, and never one built twice.
        const levels = new Set<number>()
        for (let step = 0; step < 40; step += 1) {
            const q = (c: number): number => Math.round(c / 17)
            levels.add((q(step * 6) << 8) | (q(255 - step * 6) << 4) | q(0x40))
        }
        expect(builtOn(world.sheets()[0], world.image)).toHaveLength(levels.size)
        expect(levels.size).toBeLessThan(40)
    })
})

describe('copies are made a few at a time', () => {
    test('a draw builds at most 32 new copies: the particles whose copy is not there yet are drawn without tint, from the atlas', async () => {
        const world = await setup()
        const tints = distinctTints(40)
        world.add(tints.map((tint, index) => world.of(tint, { x: index })))

        await env.settle()

        const draws = world.flush()
        expect(draws).toHaveLength(40)
        expect(draws.slice(0, 32).every(isSheet)).toBe(true)
        expect(draws.slice(32).every((draw) => draw.image === world.image)).toBe(true)
        expect(builtOn(world.sheets()[0], world.image)).toHaveLength(32)
        // Without tint, but where they belong: the same matrix and frame as the white one.
        expect(draws[39].source).toEqual({ x: 0, y: 0, w: 16, h: 16 })
        expect(draws[39].transform[4]).toBe(39)
    })

    test('the next draw builds the rest, and nothing that was built', async () => {
        const world = await setup()
        const group = world.add(distinctTints(40).map((tint, index) => world.of(tint, { x: index })))
        await env.settle()

        group.syncFrame()
        await env.settle()

        expect(world.flush().every(isSheet)).toBe(true)
        expect(builtOn(world.sheets()[0], world.image)).toHaveLength(40)
        expect(world.sheets()[0].ctx!.fills).toHaveLength(40)
    })

    test('the limit is for the whole draw, not for each group', async () => {
        const world = await setup()
        const tints = distinctTints(40)
        world.add(tints.slice(0, 20).map((tint, index) => world.of(tint, { x: index })))
        world.add(tints.slice(20).map((tint, index) => world.of(tint, { x: index })))

        await env.settle()

        const draws = world.flush()
        expect(draws.filter(isSheet)).toHaveLength(32)
        expect(draws.filter((draw) => draw.image === world.image)).toHaveLength(8)
        expect(builtOn(world.sheets()[0], world.image)).toHaveLength(32)
    })

    test('copies that are already there do not count: any number of particles of 10 colors are drawn tinted at once', async () => {
        const world = await setup()
        const tints = distinctTints(10)
        world.add(Array.from({ length: 200 }, (_, index) => world.of(tints[index % 10], { x: index })))

        await env.settle()

        expect(world.flush().every(isSheet)).toBe(true)
        expect(builtOn(world.sheets()[0], world.image)).toHaveLength(10)
    })

    test('the count starts again at every draw', async () => {
        const world = await setup()
        const group = world.add(distinctTints(64).map((tint, index) => world.of(tint, { x: index })))
        await env.settle()
        expect(world.flush().filter(isSheet)).toHaveLength(32)

        group.syncFrame()
        await env.settle()

        expect(world.flush().filter(isSheet)).toHaveLength(64)
    })
})

describe('the sheet grows and empties', () => {
    /** 400 by 400 frames: one fits on 512 by 512, four on 1024 by 1024, twenty-five on 2048 by 2048. */
    async function large() {
        return setup(400, 1024)
    }

    test('a copy that does not fit makes the sheet grow, and the particle is still drawn tinted', async () => {
        const world = await large()
        world.add(distinctTints(3).map((tint, index) => world.of(tint, { x: index * 10 })))

        await env.settle()

        expect(world.flush().every(isSheet)).toBe(true)
        const widths = world
            .sheets()
            .flatMap((sheet) => sheet.sizes.filter(([w, h]) => w === h).map(([width]) => width))
        expect(Math.max(...widths)).toBe(1024)
        expect(world.ctx.problems).toEqual([])
    })

    test('a frame larger than the sheet it has, but not than the largest, makes it grow until it fits, and is drawn tinted', async () => {
        const world = await setup(1500, 4096)
        world.add([world.of(0x336699)])

        await env.settle()

        const live = world.sheets().filter((sheet) => sheet.width > 0)
        expect(live).toHaveLength(1)
        expect([live[0].width, live[0].height]).toEqual([2048, 2048])
        expect(world.flush()[0].image).toBe(live[0])
        expect(live[0].ctx!.problems).toEqual([])
    })

    test('it grows by moving what it holds onto a sheet twice the size: no copy is made again, and the old sheet is freed', async () => {
        const world = await large()
        const group = world.add(distinctTints(2).map((tint, index) => world.of(tint, { x: index * 10 })))
        await env.settle()
        const [small, grown] = world.sheets()
        expect(world.sheets()).toHaveLength(2)
        expect([small.width, small.height]).toEqual([0, 0])
        expect([grown.width, grown.height]).toEqual([1024, 1024])
        // The whole small sheet, drawn at the top left corner of the new one, before its own copy.
        const moved = grown.ctx!.draws.filter((draw) => draw.image === small)
        expect(moved).toHaveLength(1)
        expect(moved[0].dest).toMatchObject({ x: 0, y: 0, w: 512, h: 512 })
        expect(moved[0].index).toBe(0)
        expect(builtOn(small, world.image)).toHaveLength(1)
        expect(builtOn(grown, world.image)).toHaveLength(1)

        group.syncFrame()
        await env.settle()

        // The first copy kept its place: the next draw finds both and makes nothing.
        expect(builtOn(small, world.image)).toHaveLength(1)
        expect(builtOn(grown, world.image)).toHaveLength(1)
        expect(world.flush().every((draw) => draw.image === grown)).toBe(true)
        expect(world.ctx.problems).toEqual([])
    })

    test('it never has any size but 512, 1024 and 2048, square, and never more than 2048', async () => {
        const world = await large()
        const group = world.add(distinctTints(120).map((tint, index) => world.of(tint, { x: index })))
        for (let frame = 0; frame < 12; frame += 1) {
            group.syncFrame()
            await env.settle()
        }

        // A sheet that was grown out of is freed (0 by 0), which is not a size it draws at.
        const sizes = new Set(
            world
                .sheets()
                .flatMap((sheet) => sheet.sizes.filter(([w, h]) => w === h && w > 0).map(([w, h]) => `${w}x${h}`)),
        )
        expect([...sizes].sort()).toEqual(['1024x1024', '2048x2048', '512x512'])
        expect(world.sheets().filter((sheet) => sheet.width > 0)).toHaveLength(1)
        expect(world.ctx.problems).toEqual([])
    })

    test('a full sheet of the largest size makes no more copies: the colors it holds stay tinted, the others are drawn without, and nothing is drawn outside it', async () => {
        const world = await large()
        const tints = distinctTints(200)
        const group = world.add(tints.map((tint, index) => world.of(tint, { x: index })))

        // Two hundred colors of 160 000 pixels do not fit on 2048 by 2048, which holds twenty-five.
        for (let frame = 0; frame < 16; frame += 1) {
            group.syncFrame()
            await env.settle()
        }

        // At most twenty-five fit; fewer, as the shelves of the smaller sheets keep their places when it grows.
        const built = world.sheets().reduce((total, sheet) => total + builtOn(sheet, world.image).length, 0)
        expect(built).toBeGreaterThanOrEqual(16)
        expect(built).toBeLessThanOrEqual(25)
        const draws = world.flush()
        expect(draws).toHaveLength(200)
        expect(draws.slice(0, built).every(isSheet)).toBe(true)
        expect(draws.slice(built).every((draw) => draw.image === world.image)).toBe(true)
        expect(world.ctx.problems).toEqual([])
        for (const sheet of world.sheets()) {
            expect(sheet.ctx!.problems).toEqual([])
            expect(sheet.ctx!.clearRects).toEqual([])
            for (const fill of sheet.ctx!.fills) {
                expect(fill.rect.x + fill.rect.w).toBeLessThanOrEqual(2048)
                expect(fill.rect.y + fill.rect.h).toBeLessThanOrEqual(2048)
            }
        }
    })

    test('a full sheet is emptied after a draw that used none of its copies, and the colors wanted then are made on it', async () => {
        const world = await large()
        const tints = distinctTints(60)
        const first = world.add(tints.slice(0, 30).map((tint, index) => world.of(tint, { x: index })))
        for (let frame = 0; frame < 3; frame += 1) {
            first.syncFrame()
            await env.settle()
        }
        const sheet = world.sheets().at(-1)!
        expect(builtOn(sheet, world.image).length).toBeLessThan(30)

        // The effect it served ends, and one of other colors starts.
        first.removeAll()
        const second = world.add(tints.slice(30).map((tint, index) => world.of(tint, { x: index })))
        await env.settle()
        // That draw used none of the copies: drawn without color, and the sheet is emptied before the next.
        expect(world.flush().some(isSheet)).toBe(false)

        second.syncFrame()
        await env.settle()

        expect(sheet.ctx!.clearRects).toHaveLength(1)
        expect(world.flush().filter(isSheet)).toHaveLength(25)
        expect(sheet.ctx!.problems).toEqual([])
    })

    test.each([
        ['wide and low', 1000, 10],
        ['tall and narrow', 10, 1000],
    ])(
        'a frame %s, larger than the sheet on one side only, makes it grow until it fits whole',
        async (_name, width, height) => {
            const image = new FakeImage(2048, 2048)
            await trackAtlas().load(image.asElement(), atlasData({ long: [0, 0, width, height] }))
            const world = makeStageWorld(env, 'canvas2d', { cssWidth: 400, cssHeight: 300 })
            const group = world.root.createParticleGroup(DYNAMIC)
            group.addParticle(particle(world.renderer.resolveTexture('long'), { tint: 0x336699 }), 0)
            group.syncFrame()

            await env.settle()

            const live = FakeOffscreenCanvas.instances.filter((sheet) => sheet.width > 0)
            expect(live).toHaveLength(1)
            expect(live[0].width).toBe(1024)
            const built = builtOn(live[0], image)
            expect(built).toHaveLength(1)
            expect(built[0].dest.x + built[0].dest.w).toBeLessThanOrEqual(live[0].width)
            expect(built[0].dest.y + built[0].dest.h).toBeLessThanOrEqual(live[0].height)
            expect(context2dOf(world.canvas).lastFlushDraws()[0].image).toBe(live[0])
        },
    )

    test('a full sheet is not emptied by a draw with no colored particle: the copies it holds are still wanted', async () => {
        const world = await large()
        const tints = distinctTints(30)
        const group = world.add(tints.map((tint, index) => world.of(tint, { x: index })))
        await env.settle()
        const sheet = world.sheets().at(-1)!
        // The copies made on the smaller sheets were moved onto this one when it grew.
        const builtAll = (): number =>
            world.sheets().reduce((total, each) => total + builtOn(each, world.image).length, 0)
        const built = builtAll()

        // A frame where the tinted layer is hidden, and one where only a white effect moves.
        group.visible = false
        await env.settle()
        const white = world.add([world.of(0xffffff)])
        world.root.x = 1
        await env.settle()
        white.visible = false
        group.visible = true
        await env.settle()

        expect(sheet.ctx!.clearRects).toEqual([])
        expect(builtAll()).toBe(built)
        expect(world.flush().filter(isSheet)).toHaveLength(built)
    })

    test('a sheet that is not full is not emptied by a draw that does not use it', async () => {
        const world = await setup()
        const group = world.add([world.of(0x336699)])
        await env.settle()
        group.removeAll()
        world.add([world.of(0xffffff)])
        await env.settle()
        world.stage.invalidate()
        await env.settle()

        world.add([world.of(0x336699, { x: 5 })])
        await env.settle()

        expect(world.sheets()[0].ctx!.clearRects).toEqual([])
        expect(builtOn(world.sheets()[0], world.image)).toHaveLength(1)
    })

    test('a frame bigger than the largest sheet is drawn without tint, from the atlas, and never makes a sheet of its own', async () => {
        const image = new FakeImage(4096, 4096)
        await trackAtlas().load(image.asElement(), atlasData({ huge: [0, 0, 3000, 3000], small: [3100, 0, 16, 16] }))
        const world = makeStageWorld(env, 'canvas2d', { cssWidth: 400, cssHeight: 300 })
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.renderer.resolveTexture('huge'), { tint: 0xff8040 }), 0)
        group.addParticle(particle(world.renderer.resolveTexture('small'), { tint: 0xff8040 }), 1)
        group.syncFrame()

        await env.settle()

        const draws = context2dOf(world.canvas).lastFlushDraws()
        expect(draws).toHaveLength(2)
        expect(draws[0].image).toBe(image)
        expect(draws[0].source).toEqual({ x: 0, y: 0, w: 3000, h: 3000 })
        expect(isSheet(draws[1])).toBe(true)
        expect(
            FakeOffscreenCanvas.instances.every((sheet) => sheet.sizes.every(([w, h]) => w <= 2048 && h <= 2048)),
        ).toBe(true)
    })
})

describe('the sheet of a stage', () => {
    test("is the stage's own: two stages that draw colors make a sheet each, and a stage that does not makes none", async () => {
        const world = await setup()
        const other = makeStageWorld(env, 'canvas2d')
        world.add([world.of(0x336699)])
        const otherGroup = other.root.createParticleGroup(DYNAMIC)
        otherGroup.addParticle(particle(world.renderer.resolveTexture('a'), { tint: 0x996633 }), 0)
        otherGroup.syncFrame()
        const idle = makeStageWorld(env, 'canvas2d')

        await env.settle()

        expect(world.sheets()).toHaveLength(2)
        expect(world.flush()[0].image).not.toBe(context2dOf(other.canvas).lastFlushDraws()[0].image)
        expect(idle.ctx!.draws).toEqual([])
    })

    test('is freed when the stage is destroyed: its size goes to 0, the memory of a canvas', async () => {
        const world = await setup()
        world.add([world.of(0x336699)])
        await env.settle()
        const sheet = world.sheets()[0]
        expect([sheet.width, sheet.height]).toEqual([512, 512])

        world.stage.destroy()

        expect([sheet.width, sheet.height]).toEqual([0, 0])
    })

    test('is freed whichever size it had grown to', async () => {
        const world = await setup(400, 1024)
        world.add(distinctTints(3).map((tint) => world.of(tint)))
        await env.settle()

        world.stage.destroy()

        for (const sheet of world.sheets()) expect([sheet.width, sheet.height]).toEqual([0, 0])
    })

    test('a stage that never drew a color has nothing to free, and destroying it makes no sheet', async () => {
        const world = await setup()
        world.add([world.of(0xffffff)])
        await env.settle()

        world.stage.destroy()

        expect(world.sheets()).toEqual([])
    })

    test('is emptied when the context comes back from a loss: what was built is built again', async () => {
        const world = await setup()
        const group = world.add([world.of(0x336699)])
        await env.settle()
        const built = () => world.sheets().reduce((total, sheet) => total + builtOn(sheet, world.image).length, 0)
        expect(built()).toBe(1)

        world.ctx.lose()
        world.ctx.restoreContext()
        group.syncFrame()
        await env.settle()

        expect(built()).toBe(2)
        expect(world.flush().every(isSheet)).toBe(true)
        expect(world.ctx.problems).toEqual([])
    })

    test('forgets the copies of an atlas that is destroyed, and a new atlas with the same frame names gets copies of its own', async () => {
        const first = new FakeImage(IMAGE_SIZE, IMAGE_SIZE)
        const atlas = trackAtlas()
        await atlas.load(first.asElement(), atlasData({ a: [0, 0, 16, 16] }))
        const world = makeStageWorld(env, 'canvas2d')
        const group = world.root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(world.renderer.resolveTexture('a'), { tint: 0x336699 }), 0)
        group.syncFrame()
        await env.settle()
        expect(context2dOf(world.canvas).lastFlushDraws()).toHaveLength(1)

        atlas.destroy()
        world.renderer.clearTextureCache()
        const second = new FakeImage(IMAGE_SIZE, IMAGE_SIZE)
        await trackAtlas().load(second.asElement(), atlasData({ a: [0, 0, 16, 16] }))
        const again = world.root.createParticleGroup(DYNAMIC)
        again.addParticle(particle(world.renderer.resolveTexture('a'), { tint: 0x336699 }), 0)
        again.syncFrame()
        await env.settle()

        const ctx = context2dOf(world.canvas)
        expect(ctx.lastFlushDraws().filter(isSheet)).toHaveLength(1)
        const builtFromSecond = FakeOffscreenCanvas.instances.flatMap((sheet) => builtOn(sheet, second))
        expect(builtFromSecond).toHaveLength(1)
    })
})

describe('where there is no OffscreenCanvas', () => {
    test('the sheet is a <canvas> made with document.createElement, drawn from like any other, and freed the same way', async () => {
        vi.stubGlobal('OffscreenCanvas', undefined)
        const made: FakeCanvas[] = []
        vi.stubGlobal('document', {
            createElement: (tag: string) => {
                expect(tag).toBe('canvas')
                const canvas = new FakeCanvas()
                canvas.context2dAvailable = true
                made.push(canvas)
                return canvas
            },
        })
        const world = await setup()
        world.add([world.of(0xff8044)])

        await env.settle()

        expect(made).toHaveLength(1)
        const draw = world.flush()[0]
        expect(draw.image).toBe(made[0])
        expect([made[0].width, made[0].height]).toEqual([512, 512])
        expect(parseFillStyle(made[0].ctx2d!.fills[0].fillStyle)).toEqual([255, 136, 68])
        world.stage.destroy()
        expect([made[0].width, made[0].height]).toEqual([0, 0])
    })
})
