import { describe, expect, test } from 'vitest'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { describeAllocation, settledGrowth } from '../../testSupport/allocation'
import { SimulationOnlyRenderer } from '../../testSupport/SimulationOnlyRenderer'
import { FakeTicker } from '../testing'
import { PerseonAnimation } from '../simulation/PerseonAnimation'
import type { ParticleAnimationOptions, ShapeArea } from '../types'
import { SeededRNG } from '../utils/SeededRNG'
import { pickAreaSampler } from './compiler/areas'

const WORLD = { name: 'world' }
const FRAME_MS = 1000 / 60

// First in the file: how many numbers the engine boxes depends on what the process has already compiled, so
// only the first measurement of a file reads the same as it does alone.
describeAllocation('births inside a rectangle area', () => {
    const FRAMES = 3_000
    /** Particles born (and dying) a frame by each emitter: 600 a second at 60 steps a second. */
    const PER_FRAME = 10

    const rectangle = { center: { x: 5, y: 5 }, width: 40, height: 20 }

    /** Two emitters that churn, one inside a rectangle and one inside a rotated one. */
    const churning = (): ParticleAnimationOptions =>
        animation({
            performance: { maxUpdateRate: 60 },
            randomness: { seed: 3 },
            emitters: [rectangle, { ...rectangle, rotation: 0.5 }].map((position, index) =>
                emitter({
                    id: `area${index}`,
                    emission: { rate: PER_FRAME * 60 },
                    capacity: { maxAlive: 200 },
                    particles: layer({
                        lifetime: 0.1,
                        kinetics: { position, velocity: { angle: 1, magnitude: 50 } },
                        scale: { value: 1 },
                        rotation: { value: 1 },
                    }),
                }),
            ),
        })

    // The floor of a step of the neighbouring tests, with both emitters' steps in it. A point drawn inside an
    // area is read from the typed array the sampler fills, so it adds nothing; an object per birth (two for a
    // rotated rectangle) would put this scene far above the bound.
    test(`${FRAMES} frames of ${PER_FRAME} births and deaths in each of two areas allocate nothing per birth`, () => {
        const BOUND = 64
        const anim = new PerseonAnimation(churning(), new SimulationOnlyRenderer(), new FakeTicker())
        const playback = anim.play({ parent: WORLD })
        const update = playback.instance.update.bind(playback.instance)
        const run = () => {
            for (let i = 0; i < FRAMES; i++) update(FRAME_MS)
        }
        const growth = settledGrowth(run, BOUND * FRAMES) / FRAMES
        const alive = playback.instance.emitters.map((e) => e.numberOfParticles)
        anim.destroy()
        expect(alive[0]).toBeGreaterThan(20)
        expect(alive[1]).toBeGreaterThan(20)
        expect(growth).toBeLessThan(BOUND)
    })
})

const CENTER = { x: 10, y: -20 }

/** The first five points of each area on seed 12345, drawn before the samplers wrote into a destination. */
const DRAWN_BEFORE: Record<string, { area: ShapeArea; points: number[][] }> = {
    rectangle: {
        area: { center: CENTER, width: 40, height: 10 },
        points: [
            [25.534818517044187, -23.506142012774944],
            [-9.91890280507505, -17.06730172969401],
            [1.408768706023693, -18.79827724536881],
            [18.840428795665503, -15.70180005626753],
            [11.000948082655668, -24.813297579530627],
        ],
    },
    'rotated rectangle': {
        area: { center: CENTER, width: 40, height: 10, rotation: 0.7 },
        points: [
            [24.140403272240427, -12.673840469273365],
            [-7.124113286803237, -30.589058137691534],
            [2.654892811958801, -24.61549489456783],
            [13.992556469573074, -11.017394760716476],
            [13.866378755568572, -23.0365845899259],
        ],
    },
    circle: {
        area: { center: CENTER, radius: 20 },
        points: [
            [15.905377268291263, -24.98806964748399],
            [27.81169398110346, -19.773089586482953],
            [6.543031190590719, -4.633859403349874],
            [6.506645524711436, -38.96640377771391],
            [7.300926892336014, -20.42790323469216],
        ],
    },
    ring: {
        area: { center: CENTER, innerRadius: 5, outerRadius: 20 },
        points: [
            [16.876354257349742, -25.808220609478226],
            [27.95616490701702, -19.771249112602423],
            [6.477488813679921, -4.34252516396978],
            [6.498415598829734, -39.01108635958105],
            [4.412805817360528, -20.88577758668932],
        ],
    },
    capsule: {
        area: { center: CENTER, radius: 5, length: 40, rotation: 0.3 },
        points: [
            [24.403464391413678, -15.354369075460347],
            [-6.290940709410847, -21.018245431911158],
            [22.244731635354846, -15.950324636298948],
            [-1.7100968728801202, -21.37953599459167],
            [2.327977346616505, -23.825708180009464],
        ],
    },
    polygon: {
        area: {
            points: [
                { x: 0, y: 0 },
                { x: 30, y: 0 },
                { x: 30, y: 10 },
                { x: 10, y: 20 },
            ],
        },
        points: [
            [29.959451402537525, 1.534406584687531],
            [17.596554490737617, 15.255637685768306],
            [18.797725902404636, 9.096873928792775],
            [23.15021954709664, 3.4445440489798784],
            [15.044777283910662, 8.415159974247217],
        ],
    },
}

const draw = (area: ShapeArea, count: number, seed: number) => {
    const sampler = pickAreaSampler(area)
    const rng = new SeededRNG(seed)
    const out = new Float64Array(2)
    return Array.from({ length: count }, () => {
        sampler(rng, out)
        return [out[0], out[1]]
    })
}

describe('the points drawn inside an area', () => {
    test.each(Object.entries(DRAWN_BEFORE))(
        '%s: the same points as before the sampler wrote into a destination',
        (_name, { area, points }) => {
            expect(draw(area, points.length, 12345)).toEqual(points)
        },
    )

    test('a rectangle consumes two draws a point, x then y, whatever its rotation', () => {
        for (const rotation of [0, 0.7]) {
            const rng = new SeededRNG(77)
            const reference = new SeededRNG(77)
            const sampler = pickAreaSampler({ center: CENTER, width: 6, height: 2, rotation })
            const out = new Float64Array(2)
            for (let i = 0; i < 10; i++) sampler(rng, out)
            for (let i = 0; i < 20; i++) reference.next()
            expect(rng.next()).toBe(reference.next())
        }
    })

    test.each([0, 0.7])('a rectangle (rotation %s) is uniform: every cell of its grid gets its share', (rotation) => {
        const width = 40
        const height = 10
        const total = 40_000
        const columns = 8
        const rows = 2
        const cells = new Array<number>(columns * rows).fill(0)
        const cos = Math.cos(rotation)
        const sin = Math.sin(rotation)
        for (const [x, y] of draw({ center: CENTER, width, height, rotation }, total, 5)) {
            // Back to the rectangle's own axes.
            const dx = x - CENTER.x
            const dy = y - CENTER.y
            const localX = dx * cos + dy * sin
            const localY = -dx * sin + dy * cos
            expect(Math.abs(localX)).toBeLessThanOrEqual(width / 2 + 1e-9)
            expect(Math.abs(localY)).toBeLessThanOrEqual(height / 2 + 1e-9)
            const column = Math.min(columns - 1, Math.floor(((localX + width / 2) / width) * columns))
            const row = Math.min(rows - 1, Math.floor(((localY + height / 2) / height) * rows))
            cells[row * columns + column]++
        }
        const expected = total / cells.length
        for (const count of cells) expect(Math.abs(count - expected)).toBeLessThan(expected * 0.1)
    })
})
