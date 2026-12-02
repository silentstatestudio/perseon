import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, type Stage } from '../../characterization/harness'
import { animation, emitter, layer, type LayerSpec } from '../../characterization/fixtures'
import { SimulationOnlyRenderer } from '../../testSupport/SimulationOnlyRenderer'
import { FakeTicker } from '../testing'
import type { ParticleAnimationOptions } from '../types'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { EmissionTransform } from './TransformFacade'
import { PerseonAnimation } from './PerseonAnimation'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * Where the particles born in a step are placed when the origin of the emission moves.
 *
 * What these tests SUPPOSE is the following declaration:
 *
 *  - Writing `x` or `y` of a `transform` places the origin at once: everything born afterwards is born there. A
 *    fast-moving emitter that is placed once per step leaves one bead per step.
 *  - `transform.set(x, y)` is the same as writing both fields: it places the origin at once, and drops the path.
 *  - `transform.traceTo(x, y)` continues the path of the origin up to that point. It can be called any number of
 *    times between two steps; `x` and `y` read the last point at once. The path starts where the origin was when
 *    the first call of the step came in. The `N` points of a step are spread in equal shares of the step: the
 *    k-th of them is reached at the fraction k/N of it.
 *  - A particle born inside a step is placed on the path at the fraction of the step at which it is born,
 *    `1 - age / step`. Every level (playback, emitter, layer) has a path of its own, and the three add up.
 *  - A path holds 64 points; one more call replaces the last of them.
 *  - Nothing steps, nothing is spent: with no step (a pause, a time scale of 0, a frame the rate cap holds back) the
 *    path is kept and is spread over the next step. A new session (a new `play()`, `reset()`, `stop()`) begins with
 *    an empty path. The warm-up and the top-up to a minimum of live particles are born at the current position.
 *  - It draws nothing from the random generator, and it allocates nothing after its first call.
 */

const WORLD = { name: 'world' }
const EPSILON = 1e-6

let warn: MockInstance
let animations: PerseonAnimation[] = []
let stages: Stage[] = []
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    animations.forEach((anim) => anim.destroy())
    animations = []
    stages.forEach((stage) => stage.destroy())
    stages = []
    warn.mockRestore()
})

// ── Rig ─────────────────────────────────────────────────────────────────────

type Level = 'playback' | 'emitter' | 'layer'
const LEVELS: Level[] = ['playback', 'emitter', 'layer']

const transformOf = (playback: PerseonPlayback, level: Level): EmissionTransform =>
    level === 'playback'
        ? playback.transform
        : level === 'emitter'
          ? playback.getEmitter('a')!.transform
          : playback.getEmitter('a')!.getLayer('main')!.transform

interface Rig {
    anim: PerseonAnimation
    playback: PerseonPlayback
    ticker: FakeTicker
    /** The emission transform of each level of the playback. */
    level: (level: Level) => EmissionTransform
}

const rigOf = (config: ParticleAnimationOptions, transform?: { x: number; y: number }): Rig => {
    const ticker = new FakeTicker()
    const anim = new PerseonAnimation(config, new SimulationOnlyRenderer(), ticker)
    animations.push(anim)
    const playback = anim.play({ parent: WORLD, ...(transform ? { transform } : {}) })
    return { anim, playback, ticker, level: (level) => transformOf(playback, level) }
}

const particlesOf = (rig: Rig) => [...rig.playback.instance.emitters[0].particles]

/** The particles that did not exist before `act` ran. */
const bornDuring = (rig: Rig, act: () => void) => {
    const known = new Set<unknown>(particlesOf(rig))
    act()
    return particlesOf(rig).filter((particle) => !known.has(particle))
}

/** Particles of a layer that stand still where they are born and never die. */
const still = (overrides: Partial<LayerSpec> = {}): LayerSpec =>
    layer({ id: 'main', lifetime: 100, kinetics: { position: { x: 0, y: 0 } }, ...overrides })

/** An emitter that gives `rate` still particles a second, at 1000 steps a second at most, so any step passes. */
const emitting = (rate = 6000, extra: Partial<ParticleAnimationOptions> = {}, particles = still()) =>
    animation({
        performance: { maxUpdateRate: 1000 },
        randomness: { seed: 4 },
        ...extra,
        emitters: [emitter({ id: 'a', emission: { rate }, capacity: { maxAlive: 20_000 }, particles })],
    })

// ── Geometry ────────────────────────────────────────────────────────────────

interface Point {
    x: number
    y: number
}

/** The point of a broken line, `points[0]` to `points[n]`, at a fraction of the whole: `n` equal shares of it. */
const along = (points: readonly Point[], fraction: number): Point => {
    const count = points.length - 1
    const s = Math.min(Math.max(fraction, 0), 1) * count
    const k = Math.floor(s)
    if (k >= count) return points[count]
    const from = points[k]
    const to = points[k + 1]
    return { x: from.x + (to.x - from.x) * (s - k), y: from.y + (to.y - from.y) * (s - k) }
}

/** How far a point is from a segment. */
const distanceToSegment = (p: Point, a: Point, b: Point): number => {
    const dx = b.x - a.x
    const dy = b.y - a.y
    const length2 = dx * dx + dy * dy
    const u = length2 === 0 ? 0 : Math.min(Math.max(((p.x - a.x) * dx + (p.y - a.y) * dy) / length2, 0), 1)
    return Math.hypot(p.x - (a.x + dx * u), p.y - (a.y + dy * u))
}

const distanceToLine = (p: Point, points: readonly Point[]): number =>
    Math.min(...points.slice(1).map((to, i) => distanceToSegment(p, points[i], to)))

/** The fraction of its step at which a particle that is alive at the end of that step was born. */
const bornAt = (particle: { currentLife: number }, stepSeconds: number): number =>
    Math.min(Math.max(1 - particle.currentLife / stepSeconds, 0), 1)

/** Checks that each particle stands where the path says for its instant, and that none stands anywhere else. */
const expectOnPath = (fresh: readonly { x: number; y: number; currentLife: number }[], dt: number, path: Point[]) => {
    for (const particle of fresh) {
        const expected = along(path, bornAt(particle, dt))
        expect(Math.abs(particle.x - expected.x)).toBeLessThan(EPSILON)
        expect(Math.abs(particle.y - expected.y)).toBeLessThan(EPSILON)
    }
}

// ── 1. A string of beads against a trail ────────────────────────────────────

describe('an origin that goes from 0 to 600 in a second, once a step, with 6000 births a second', () => {
    /** The sorted horizontal positions of everything born over the second. */
    const sweep = (hz: number, move: (transform: EmissionTransform, x: number) => void): number[] => {
        const rig = rigOf(emitting())
        const transform = rig.level('playback')
        for (let step = 1; step <= hz; step++) {
            move(transform, (600 * step) / hz)
            rig.playback.update(1000 / hz)
        }
        return particlesOf(rig)
            .map((particle) => particle.x)
            .sort((a, b) => a - b)
    }

    const writes: [string, (transform: EmissionTransform, x: number) => void][] = [
        ['writing x', (transform, x) => void (transform.x = x)],
        ['set', (transform, x) => transform.set(x, 0)],
    ]

    describe.each(writes)('%s', (_name, move) => {
        test.each([30, 60, 144])(
            'at %i steps a second everything of a step is born on one spot: a bead a step',
            (hz) => {
                const xs = sweep(hz, move)
                expect(xs.length).toBeGreaterThan(5000)
                const spots = [...new Set(xs.map((x) => Math.round(x * 1e6)))].map((x) => x / 1e6)
                expect(spots).toHaveLength(hz)
                for (let i = 1; i < spots.length; i++)
                    expect(Math.abs(spots[i] - spots[i - 1] - 600 / hz)).toBeLessThan(EPSILON)
            },
        )
    })

    test.each([30, 60, 144])('at %i steps a second, with traceTo, there is no gap wider than 0.2 px', (hz) => {
        const xs = sweep(hz, (transform, x) => transform.traceTo(x, 0))
        expect(xs.length).toBeGreaterThan(5000)
        let widest = 0
        for (let i = 1; i < xs.length; i++) widest = Math.max(widest, xs[i] - xs[i - 1])
        expect(widest).toBeLessThanOrEqual(0.2)
        // The trail covers the whole way.
        expect(xs[0]).toBeLessThan(0.2)
        expect(xs[xs.length - 1]).toBeGreaterThan(599.7)
    })
})

// ── 2. Several notices in a step ────────────────────────────────────────────

describe('several traceTo calls in one step', () => {
    const DT = 100
    /** Unequal legs, so that sharing the step by time is not sharing it by length. */
    const ZIGZAG: Point[] = [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 300 },
        { x: 40, y: 300 },
        { x: 40, y: 310 },
    ]

    const zigzag = () => {
        const rig = rigOf(emitting())
        // A step before, so the rest is not the first of the session.
        rig.playback.update(DT)
        const transform = rig.level('playback')
        const fresh = bornDuring(rig, () => {
            for (const point of ZIGZAG.slice(1)) transform.traceTo(point.x, point.y)
            rig.playback.update(DT)
        })
        return { rig, fresh }
    }

    test('every particle born stands on the broken line', () => {
        const { fresh } = zigzag()
        expect(fresh.length).toBeGreaterThan(500)
        for (const particle of fresh) expect(distanceToLine(particle, ZIGZAG)).toBeLessThan(EPSILON)
    })

    test('the points are shared in equal parts of the step: the k-th is reached at k/N of it', () => {
        const { fresh } = zigzag()
        expectOnPath(fresh, DT / 1000, ZIGZAG)
        // Born at the quarter, half and three quarters of the step, a particle stands on the second, third and
        // fourth point. A share by length would put the first of them 300 px further along.
        const near = (fraction: number) =>
            fresh.reduce((best, particle) =>
                Math.abs(bornAt(particle, DT / 1000) - fraction) < Math.abs(bornAt(best, DT / 1000) - fraction)
                    ? particle
                    : best,
            )
        expect(near(0.25).y).toBeLessThan(1)
        expect(near(0.5).y).toBeGreaterThan(299)
        expect(near(0.75).x).toBeGreaterThan(39)
    })

    test('x and y read the last point at once', () => {
        const { rig } = zigzag()
        expect(rig.level('playback').x).toBe(40)
        expect(rig.level('playback').y).toBe(310)
    })

    test('traceTo(x, y) makes x and y read it before any step', () => {
        const rig = rigOf(emitting())
        const transform = rig.level('playback')
        transform.traceTo(7, 9)
        expect([transform.x, transform.y]).toEqual([7, 9])
        transform.traceTo(8, 10)
        expect([transform.x, transform.y]).toEqual([8, 10])
    })
})

// ── 3. A jump drops the path ────────────────────────────────────────────────

describe('a jump after traceTo, in the same step', () => {
    const jumps: [string, (transform: EmissionTransform) => void][] = [
        ['set', (transform) => transform.set(50, 60)],
        [
            'writing x and y',
            (transform) => {
                transform.x = 50
                transform.y = 60
            },
        ],
    ]

    test.each(jumps)('%s: everything is born at the point of the jump', (_name, jump) => {
        const rig = rigOf(emitting())
        const transform = rig.level('playback')
        const fresh = bornDuring(rig, () => {
            transform.traceTo(100, 0)
            transform.traceTo(200, 0)
            jump(transform)
            rig.playback.update(100)
        })
        expect(fresh.length).toBeGreaterThan(500)
        for (const particle of fresh) expect([particle.x, particle.y]).toEqual([50, 60])
    })

    test('a traceTo after the jump goes on from the jump, not from where the origin was before', () => {
        const rig = rigOf(emitting())
        const transform = rig.level('playback')
        const fresh = bornDuring(rig, () => {
            transform.traceTo(100, 0)
            transform.set(50, 60)
            transform.traceTo(150, 60)
            rig.playback.update(100)
        })
        expect(fresh.length).toBeGreaterThan(500)
        expectOnPath(fresh, 0.1, [
            { x: 50, y: 60 },
            { x: 150, y: 60 },
        ])
    })
})

// ── 4. More than 64 notices ─────────────────────────────────────────────────

describe('more notices than a path holds in one step', () => {
    // The 64 slots hold the first 63 and, in the last, the newest.
    test.each([64, 65, 200])('%i calls: the path keeps the first 63 points and ends at the last call', (calls) => {
        const rig = rigOf(emitting())
        const transform = rig.level('playback')
        const path: Point[] = [{ x: 0, y: 0 }]
        for (let i = 1; i <= Math.min(calls, 63); i++) path.push({ x: i, y: 0 })
        path.push({ x: calls, y: 0 })
        const fresh = bornDuring(rig, () => {
            for (let i = 1; i <= calls; i++) transform.traceTo(i, 0)
            rig.playback.update(1000)
        })
        expect(fresh.length).toBeGreaterThan(5000)
        expect(transform.x).toBe(calls)
        expectOnPath(fresh, 1, path)
        // Nothing is born past the last point, and the path really gets there.
        const xs = fresh.map((particle) => particle.x)
        expect(Math.max(...xs)).toBeLessThanOrEqual(calls + EPSILON)
        expect(Math.max(...xs)).toBeGreaterThan(calls - 2)
    })
})

// ── 5. A frame with no step ─────────────────────────────────────────────────

describe('a frame in which nothing steps keeps the path for the next step', () => {
    const THREE = [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 200, y: 0 },
    ]

    test('a time scale of 0', () => {
        const rig = rigOf(emitting())
        const transform = rig.level('playback')
        rig.playback.timeScale = 0
        transform.traceTo(100, 0)
        rig.playback.update(100)
        expect(rig.playback.instance.numberOfParticles).toBe(0)
        rig.playback.timeScale = 1
        transform.traceTo(200, 0)
        const fresh = bornDuring(rig, () => rig.playback.update(100))
        expect(fresh.length).toBeGreaterThan(500)
        expectOnPath(fresh, 0.1, THREE)
    })

    test('a pause', () => {
        const rig = rigOf(emitting())
        const transform = rig.level('playback')
        rig.ticker.pump(100)
        rig.playback.pause()
        const before = rig.playback.instance.numberOfParticles
        transform.traceTo(100, 0)
        rig.ticker.pump(50)
        transform.traceTo(200, 0)
        rig.ticker.pump(50)
        expect(rig.playback.instance.numberOfParticles).toBe(before)
        rig.playback.start()
        const fresh = bornDuring(rig, () => rig.ticker.pump(100))
        expect(fresh.length).toBeGreaterThan(500)
        // The position the origin had when the first notice came in is where the path starts.
        expectOnPath(fresh, 0.1, THREE)
    })

    test('a frame that the cap of maxUpdateRate holds back', () => {
        // 20 steps a second: frames of 20 ms are held back until the third.
        const rig = rigOf(emitting(6000, { performance: { maxUpdateRate: 20 } }))
        const transform = rig.level('playback')
        const fresh = bornDuring(rig, () => {
            for (let frame = 1; frame <= 3; frame++) {
                transform.traceTo(10 * frame, 0)
                rig.playback.update(20)
                // Only the third frame steps.
                if (frame < 3) expect(rig.playback.instance.numberOfParticles).toBe(0)
            }
        })
        expect(fresh.length).toBeGreaterThan(200)
        expectOnPath(fresh, 0.06, [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
            { x: 20, y: 0 },
            { x: 30, y: 0 },
        ])
    })
})

// ── 6. The warm-up and the top-up ───────────────────────────────────────────

describe('what is born before the session runs', () => {
    const prepared = (initialState: { simulateTime?: number; ensureAliveCount?: number }) => {
        const anim = new PerseonAnimation(
            animation({
                performance: { maxUpdateRate: 60 },
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 100 },
                        capacity: { maxAlive: 1000 },
                        initialState,
                        particles: still(),
                    }),
                ],
            }),
            new SimulationOnlyRenderer(),
            new FakeTicker(),
        )
        animations.push(anim)
        return anim.prepare({ parent: WORLD })
    }

    test('a traceTo before the start is a jump: the warm-up is born at that point', () => {
        const playback = prepared({ simulateTime: 1 })
        const transform = playback.transform
        transform.traceTo(300, 40)
        playback.start(true)
        const particles = [...playback.instance.emitters[0].particles]
        expect(particles.length).toBeGreaterThanOrEqual(100)
        for (const particle of particles) expect([particle.x, particle.y]).toEqual([300, 40])
    })

    test('a traceTo before the start is a jump: the top-up to the minimum of live particles is born at that point', () => {
        const playback = prepared({ ensureAliveCount: 20 })
        playback.getEmitter('a')!.transform.traceTo(-50, 8)
        playback.start(true)
        const particles = [...playback.instance.emitters[0].particles]
        expect(particles.length).toBeGreaterThanOrEqual(20)
        for (const particle of particles) expect([particle.x, particle.y]).toEqual([-50, 8])
    })
})

// ── 7. A new session starts without a path ──────────────────────────────────

describe('a new session starts with an empty path', () => {
    test.each(['reset', 'stop'] as const)('%s() leaves no trail of a traceTo that came before it', (cut) => {
        const rig = rigOf(emitting())
        const transform = rig.level('playback')
        transform.traceTo(100, 0)
        rig.playback[cut]()
        if (cut === 'stop') rig.playback.start(true)
        // The transform is kept; only the way to it is gone.
        expect(transform.x).toBe(100)
        const fresh = bornDuring(rig, () => rig.playback.update(100))
        expect(fresh.length).toBeGreaterThan(500)
        for (const particle of fresh) expect([particle.x, particle.y]).toEqual([100, 0])
    })

    test('a playback that comes out of the pool does not draw the path of the one that was there before', () => {
        const rig = rigOf(emitting())
        rig.level('playback').traceTo(100, 0)
        rig.level('emitter').traceTo(0, 80)
        rig.level('layer').traceTo(90, 90)
        rig.playback.release()
        const next = rig.anim.play({ parent: WORLD, transform: { x: 50, y: 0 } })
        const before = [...next.instance.emitters[0].particles]
        next.update(100)
        const born = [...next.instance.emitters[0].particles].filter((particle) => !before.includes(particle))
        expect(born.length).toBeGreaterThan(500)
        for (const particle of born) expect([particle.x, particle.y]).toEqual([50, 0])
    })
})

// ── 8. Three levels ─────────────────────────────────────────────────────────

describe('the three levels add up, each with its own path', () => {
    test('the playback, the emitter and the layer', () => {
        const rig = rigOf(emitting())
        const playbackPath = [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
        ]
        const emitterPath = [
            { x: 0, y: 0 },
            { x: 0, y: 50 },
            { x: 0, y: 450 },
        ]
        const layerPath = [
            { x: 5, y: 0 },
            { x: 5, y: 0 },
            { x: 25, y: 0 },
            { x: 25, y: 7 },
        ]
        rig.level('layer').set(5, 0)
        const fresh = bornDuring(rig, () => {
            rig.level('playback').traceTo(100, 0)
            emitterPath.slice(1).forEach((point) => rig.level('emitter').traceTo(point.x, point.y))
            layerPath.slice(1).forEach((point) => rig.level('layer').traceTo(point.x, point.y))
            rig.playback.update(100)
        })
        expect(fresh.length).toBeGreaterThan(500)
        for (const particle of fresh) {
            const f = bornAt(particle, 0.1)
            const [a, b, c] = [along(playbackPath, f), along(emitterPath, f), along(layerPath, f)]
            expect(Math.abs(particle.x - (a.x + b.x + c.x))).toBeLessThan(EPSILON)
            expect(Math.abs(particle.y - (a.y + b.y + c.y))).toBeLessThan(EPSILON)
        }
        // Each of them reads its own last point.
        expect([rig.level('playback').x, rig.level('playback').y]).toEqual([100, 0])
        expect([rig.level('emitter').x, rig.level('emitter').y]).toEqual([0, 450])
        expect([rig.level('layer').x, rig.level('layer').y]).toEqual([25, 7])
    })

    test.each(LEVELS)('the %s: set places what is born next at that point at once', (level) => {
        const rig = rigOf(emitting())
        rig.level(level).set(30, 40)
        expect([rig.level(level).x, rig.level(level).y]).toEqual([30, 40])
        const fresh = bornDuring(rig, () => rig.playback.update(100))
        expect(fresh.length).toBeGreaterThan(500)
        for (const particle of fresh) expect([particle.x, particle.y]).toEqual([30, 40])
    })

    test.each(LEVELS)('the %s: traceTo spreads the births over the way', (level) => {
        const rig = rigOf(emitting())
        const fresh = bornDuring(rig, () => {
            rig.level(level).traceTo(200, 100)
            rig.playback.update(100)
        })
        expect(fresh.length).toBeGreaterThan(500)
        expectOnPath(fresh, 0.1, [
            { x: 0, y: 0 },
            { x: 200, y: 100 },
        ])
        expect(Math.min(...fresh.map((particle) => particle.x))).toBeLessThan(1)
        expect(Math.max(...fresh.map((particle) => particle.x))).toBeGreaterThan(199)
    })
})

// ── 9. Determinism ──────────────────────────────────────────────────────────

describe('determinism', () => {
    const wandering = (): ParticleAnimationOptions =>
        emitting(
            3000,
            { randomness: { seed: 5 } },
            still({
                lifetime: { min: 1, max: 8 },
                kinetics: {
                    position: { x: { min: 0, max: 10 }, y: { min: -5, max: 5 } },
                    velocity: { angle: { min: 0, max: 2 * Math.PI }, magnitude: { min: 0, max: 50 } },
                },
            }),
        )

    /** Moves the origin along x in 40 steps, `notices(step)` calls at each, and says what every particle is like. */
    const record = (config: ParticleAnimationOptions, move: (transform: EmissionTransform, step: number) => void) => {
        const rig = rigOf(config)
        for (let step = 0; step < 40; step++) {
            move(rig.level('playback'), step)
            rig.playback.update(1000 / 60)
        }
        return particlesOf(rig).map((p) => ({ x: p.x, y: p.y, age: p.currentLife, lifetime: p.lifetime }))
    }

    test('the same seed and the same calls in the same steps give the same positions, run after run', () => {
        const move = (transform: EmissionTransform, step: number) => {
            for (let k = 1; k <= 1 + (step % 3); k++) transform.traceTo(step * 7 + k * 2, (step % 5) * 3)
        }
        const first = record(wandering(), move)
        const second = record(wandering(), move)
        expect(first.length).toBeGreaterThan(300)
        expect(second).toEqual(first)
    })

    test('traceTo draws nothing from the generator: everything else is as with set', () => {
        const traced = record(wandering(), (transform, step) => transform.traceTo(step * 7, 0))
        const placed = record(wandering(), (transform, step) => transform.set(step * 7, 0))
        expect(traced.length).toBe(placed.length)
        expect(traced.length).toBeGreaterThan(300)
        // The origin lies on the x axis only, so y, the age and the life are all the generator's and the step's.
        expect(traced.map(({ y, age, lifetime }) => ({ y, age, lifetime }))).toEqual(
            placed.map(({ y, age, lifetime }) => ({ y, age, lifetime })),
        )
        // And the births are not where they would be with a set: the path did something.
        expect(traced.some((particle, i) => Math.abs(particle.x - placed[i].x) > 1)).toBe(true)
    })
})

// ── 10. Bad values and dead handles ─────────────────────────────────────────

describe('values that are not numbers', () => {
    const BAD: [string, number, number][] = [
        ['NaN as x', NaN, 0],
        ['NaN as y', 0, NaN],
        ['Infinity as x', Infinity, 0],
        ['-Infinity as y', 0, -Infinity],
    ]

    describe.each(LEVELS)('the %s transform', (level) => {
        test.each(BAD)('set(%s) is refused as writing it is', (_name, x, y) => {
            const transform = transformOf(rigOf(emitting()).playback, level)
            expect(() => transform.set(x, y)).toThrow(PerseonConfigError)
        })

        test.each(BAD)('traceTo(%s) is refused as writing it is', (_name, x, y) => {
            const transform = transformOf(rigOf(emitting()).playback, level)
            expect(() => transform.traceTo(x, y)).toThrow(PerseonConfigError)
        })
    })

    test.each(['set', 'traceTo'] as const)('%s(5, NaN) changes nothing: not x, not the path', (method) => {
        const rig = rigOf(emitting())
        const transform = rig.level('playback')
        transform.set(10, 20)
        expect(() => transform[method](5, NaN)).toThrow(PerseonConfigError)
        expect([transform.x, transform.y]).toEqual([10, 20])
        const fresh = bornDuring(rig, () => rig.playback.update(100))
        expect(fresh.length).toBeGreaterThan(500)
        for (const particle of fresh) expect([particle.x, particle.y]).toEqual([10, 20])
    })

    test('writing x is refused too, so this is the same refusal', () => {
        const transform = rigOf(emitting()).playback.transform
        expect(() => (transform.x = NaN)).toThrow(PerseonConfigError)
    })
})

describe('a handle that is no longer alive', () => {
    const oneAt = (): ParticleAnimationOptions =>
        animation({
            emitters: [emitter({ id: 'a', emission: { count: 1 }, particles: layer({ id: 'main', lifetime: 0.1 }) })],
        })

    test('set and traceTo of every level do nothing to the new owner and say so', () => {
        const stage = createStage(oneAt())
        stages.push(stage)
        const stale = stage.animation.play({ parent: WORLD })
        const facades = LEVELS.map((level) => transformOf(stale, level))
        stage.pump(20, 30)
        expect(stale.alive).toBe(false)
        const owner = stage.animation.play({ parent: WORLD, transform: { x: 1, y: 2 } })
        const mine = LEVELS.map((level) => transformOf(owner, level))
        warn.mockClear()

        for (const facade of facades) {
            facade.set(999, 999)
            facade.traceTo(999, 999)
        }

        expect([mine[0].x, mine[0].y]).toEqual([1, 2])
        expect([mine[1].x, mine[1].y]).toEqual([0, 0])
        expect([mine[2].x, mine[2].y]).toEqual([0, 0])
        expect(warn).toHaveBeenCalled()
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - /)
        // Nothing reaches what the owner gives birth to.
        const born = stage.pump(20, 1).particles
        expect(born.length).toBeGreaterThan(0)
        expect(born.every((particle) => particle.x === 1 && particle.y === 2)).toBe(true)
    })
})

// ── 11. Calls inside a step, and an emitter with a rate of its own ──────────

describe('a traceTo or an update() asked from a listener in the middle of a step', () => {
    /** A rig whose births fire `hit`, and a listener that runs `act` once, at the 50th birth of a step. */
    const listening = (act: (rig: Rig) => void) => {
        const rig = rigOf(
            emitting(6000, { events: ['hit'] }, still({ events: { hit: { particleTrigger: 'onSpawn' } } })),
        )
        let births = Infinity
        rig.anim.on('hit', () => {
            if (++births === 50) act(rig)
        })
        rig.playback.update(100)
        return {
            rig,
            /** The particles born in one step of 100 ms, with the listener armed. */
            step: () =>
                bornDuring(rig, () => {
                    births = 0
                    rig.playback.update(100)
                }),
        }
    }

    test('a traceTo waits for the next step: what is born in this one stays where the origin was', () => {
        const { rig, step } = listening(({ level }) => level('playback').traceTo(300, 0))
        const fresh = step()
        expect(fresh.length).toBeGreaterThan(500)
        for (const particle of fresh) expect([particle.x, particle.y]).toEqual([0, 0])
        // x reads it at once, and the next step goes the way.
        expect(rig.level('playback').x).toBe(300)
        const next = bornDuring(rig, () => rig.playback.update(100))
        expect(next.length).toBeGreaterThan(500)
        expectOnPath(next, 0.1, [
            { x: 0, y: 0 },
            { x: 300, y: 0 },
        ])
    })

    test('an update() only moves the clock on: the path of the step it is asked from stays', () => {
        const { rig, step } = listening(({ playback }) => playback.update(1))
        rig.level('playback').traceTo(600, 0)
        const fresh = step()
        expect(fresh.length).toBeGreaterThan(500)
        // The births of the outer step spread along the way: no gap, and no pile at its end. (The inner step
        // aged every particle by 1 ms, so their ages no longer give their instants exactly.)
        const xs = fresh.map((particle) => particle.x).sort((a, b) => a - b)
        for (const particle of fresh)
            expect(
                distanceToLine(particle, [
                    { x: 0, y: 0 },
                    { x: 600, y: 0 },
                ]),
            ).toBeLessThan(EPSILON)
        let widest = 0
        for (let i = 1; i < xs.length; i++) widest = Math.max(widest, xs[i] - xs[i - 1])
        expect(widest).toBeLessThan(10)
        // Only the 6 born in the inner step of 1 ms itself, after the end of the outer one, stand at its end.
        expect(fresh.filter((particle) => particle.x === 600).length).toBe(6)
    })
})

describe('an emitter with a maxUpdateRate of its own', () => {
    /** Two emitters under a playback at 60 steps a second, each with the rate of its own given (or none). */
    const pair = (rates: (number | undefined)[]) =>
        rigOf(
            animation({
                performance: { maxUpdateRate: 60 },
                randomness: { seed: 4 },
                emitters: rates.map((rate, index) =>
                    emitter({
                        id: index === 0 ? 'a' : `e${index}`,
                        emission: { rate: 6000 },
                        capacity: { maxAlive: 20_000 },
                        ...(rate === undefined ? {} : { performance: { maxUpdateRate: rate } }),
                        particles: still(),
                    }),
                ),
            }),
        )
    /** An origin that goes 10 px a frame along x for a second, followed with traceTo. */
    const sweep = (rig: Rig) => {
        for (let frame = 1; frame <= 60; frame++) {
            rig.level('playback').traceTo(10 * frame, 0)
            rig.playback.update(1000 / 60)
        }
    }
    const xsOf = (rig: Rig, index: number) =>
        [...rig.playback.instance.emitters[index].particles].map((particle) => particle.x).sort((a, b) => a - b)
    const widestGap = (xs: number[]) => {
        let widest = 0
        for (let i = 1; i < xs.length; i++) widest = Math.max(widest, xs[i] - xs[i - 1])
        return widest
    }

    test('below the playback, 20 steps a second under 60: the trail is as continuous as without it', () => {
        const rig = pair([20])
        sweep(rig)
        const xs = xsOf(rig, 0)
        expect(xs.length).toBeGreaterThan(5000)
        expect(new Set(xs).size).toBe(xs.length)
        expect(widestGap(xs)).toBeLessThanOrEqual(0.2)
        expect(xs[0]).toBeLessThan(0.2)
        // Its last step covers the frames it held: nothing is born past the newest point.
        expect(xs[xs.length - 1]).toBeLessThanOrEqual(600)
    })

    test.each([60, 120])(
        'at %i steps a second, not below the playback, it is born where an emitter without one is',
        (rate) => {
            const own = pair([rate])
            const none = pair([undefined])
            sweep(own)
            sweep(none)
            expect(xsOf(own, 0)).toEqual(xsOf(none, 0))
        },
    )

    test('a jump while it holds frames: what it gives birth to before the jump stays on the way, the rest at the jump', () => {
        const rig = pair([20])
        for (let frame = 1; frame <= 18; frame++) {
            if (frame < 14) rig.level('playback').traceTo(10 * frame, 0)
            else if (frame === 14) rig.level('playback').set(1000, 0)
            rig.playback.update(1000 / 60)
        }
        const xs = xsOf(rig, 0)
        const before = xs.filter((x) => x <= 130)
        const after = xs.filter((x) => x === 1000)
        expect(before.length).toBeGreaterThan(1000)
        expect(after.length).toBeGreaterThan(100)
        // None in between, and the way before the jump has no gap.
        expect(before.length + after.length).toBe(xs.length)
        expect(widestGap(before)).toBeLessThanOrEqual(0.2)
        expect(before[before.length - 1]).toBeGreaterThan(129.8)
    })

    test('two emitters at 20 and 30 steps a second share the path of the playback, each continuous', () => {
        const rig = pair([20, 30])
        sweep(rig)
        for (const index of [0, 1]) {
            const xs = xsOf(rig, index)
            expect(xs.length).toBeGreaterThan(4000)
            expect(widestGap(xs)).toBeLessThanOrEqual(0.2)
        }
    })
})

describe('the points a path keeps', () => {
    /** Under a playback at 60 steps a second: emitter `a` at `slow` steps a second of its own, `b` without one. */
    const slowAndFast = (slow: number) =>
        rigOf(
            animation({
                performance: { maxUpdateRate: 60 },
                randomness: { seed: 4 },
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 4000 },
                        capacity: { maxAlive: 50_000 },
                        performance: { maxUpdateRate: slow },
                        particles: still({ lifetime: 1000 }),
                    }),
                    emitter({ id: 'b', emission: { rate: 600 }, capacity: { maxAlive: 40_000 }, particles: still() }),
                ],
            }),
        )

    test('are only what the slowest emitter may still ask for, and it loses none of them', () => {
        const rig = slowAndFast(5)
        const path = () => rig.playback.instance.transformPath!
        let most = 0
        for (let frame = 1; frame <= 600; frame++) {
            rig.level('playback').traceTo(10 * frame, 0)
            rig.playback.update(1000 / 60)
            most = Math.max(most, path().count)
        }
        // At 5 steps a second the emitter holds 12 frames: their points, and the one before them.
        expect(most).toBeLessThanOrEqual(14)
        expect(path().count).toBeGreaterThan(0)
        // And its trail has no gap over the 6000 px: nothing it needed was dropped.
        const xs = [...rig.playback.instance.emitters[0].particles].map((particle) => particle.x).sort((a, b) => a - b)
        expect(xs.length).toBeGreaterThan(35_000)
        let widest = 0
        for (let i = 1; i < xs.length; i++) widest = Math.max(widest, xs[i] - xs[i - 1])
        expect(widest).toBeLessThanOrEqual(0.2)
    })

    test('without a slower emitter, only the step in course and the point before it', () => {
        const rig = rigOf(emitting())
        for (let frame = 1; frame <= 100; frame++) {
            for (let k = 1; k <= 8; k++) rig.level('playback').traceTo(frame * 8 + k, 0)
            rig.playback.update(10)
        }
        // Pruned at the start of each step: the last step's calls and the point before them.
        expect(rig.playback.instance.transformPath!.count).toBe(9)
    })

    test('full, each new call replaces the newest point: the way keeps its beginning and ends at the origin', () => {
        // 64 calls a frame of 100 ms along x = 640 t, for an emitter that steps twice a second: the 5 frames it
        // holds are 320 points, more than the 256 a path holds.
        const rig = rigOf(
            animation({
                performance: { maxUpdateRate: 1000 },
                randomness: { seed: 4 },
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 6000 },
                        capacity: { maxAlive: 20_000 },
                        performance: { maxUpdateRate: 2 },
                        particles: still(),
                    }),
                ],
            }),
        )
        const transform = rig.level('playback')
        let calls = 0
        let checked = 0
        for (let frame = 1; frame <= 12; frame++) {
            const fresh = bornDuring(rig, () => {
                for (let k = 0; k < 64; k++) transform.traceTo(++calls, 0)
                rig.playback.update(100)
            })
            if (fresh.length < 1000) continue
            checked += 1
            const now = rig.playback.instance.elapsedTotal
            const xs = fresh.map((particle) => particle.x)
            // The beginning of the window is kept: the oldest births are where the origin was.
            const early = fresh.filter((particle) => now - particle.currentLife < now - 0.4)
            expect(early.length).toBeGreaterThan(100)
            for (const particle of early)
                expect(Math.abs(particle.x - 640 * (now - particle.currentLife))).toBeLessThan(1e-6)
            // And the way ends where the origin really is.
            expect(Math.max(...xs)).toBeLessThanOrEqual(calls + 1e-6)
            expect(Math.max(...xs)).toBeGreaterThan(calls - 2)
        }
        expect(checked).toBeGreaterThan(0)
    })
})
