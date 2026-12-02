import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { animation, emitter, layer, type EmitterSpec, type LayerSpec } from '../../characterization/fixtures'
import { FakeRenderer, type FakeParticleGroup } from '../testing'
import { SeededRNG, streamSeed } from '../utils/SeededRNG'
import type {
    ParameterInitOptions,
    ParameterUpdateOptions,
    ParticleAnimationOptions,
    ParticleLimitStrategy,
    ParticleSpawnStrategy,
} from '../types'
import type { Emitter } from './Emitter'
import { PerseonAnimation } from './PerseonAnimation'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * What a particle draws at birth depends on its emitter's seed and its birth number, and on nothing else.
 * What these tests SUPPOSE is the following declaration:
 *
 *  - Particle n of an emitter (counting every attempt, the dropped ones too) gets the same values whatever
 *    the step size, whatever the limit strategy does with the live ones, and whatever the host's own hooks
 *    draw. Its values are its life, velocity, tint, texture, a particle-scope local, its `seed` and the
 *    numbers its `onInit` receives.
 *  - The locals of an emitter that are drawn once per cycle do not depend on how many particles an earlier
 *    cycle gave birth to, nor on another emitter of the animation.
 *  - Neighbouring particles show no pattern: no correlation, no lattice.
 *  - A weighted layer choice and a shuffled list depend on the seed and on the order of births only.
 *
 * Births are compared by their number, never by their instant, and only over the births both runs have:
 * how many births a step gives is the scheduler's business, not the randomness'.
 */

const WORLD = { name: 'world' }
const TEXTURES = ['tex-a', 'tex-b', 'tex-c', 'tex-d', 'tex-e']
const COLORS = [0xff0000, 0x00ff00, 0x0000ff, 0xffff00, 0xff00ff]

// ── Observation ─────────────────────────────────────────────────────────────

/**
 * What the engine applies once the particle has taken its first step: the draws of its color, texture and
 * locals are read then, because a host's `onInit` runs before the engine has written them to the particle.
 */
interface Late {
    tint: number
    texture: string
    /** The particle-scope local, read by `rotation` (0 to 1). */
    p: number
    /** The emitter-scope local, read by `alpha` (0 to 1): one value per emission cycle. */
    e: number
}

interface Birth {
    life: number
    vx: number
    vy: number
    /** Absent for a particle that left before its first step. */
    late: Late | undefined
    seed: number
    x: number
    y: number
    layerId: string | undefined
    /** The first number the host's `onInit` drew, when asked for. */
    draw: number | undefined
}

const SPAN = { min: 0, max: 100 }
const identity = (sourceParameterId: string) => ({
    sourceParameterId,
    transferFunction: {
        points: [
            { x: 0, y: 0 },
            { x: 100, y: 1 },
        ],
        segmentBends: [0],
    },
})
const local = (id: string) => ({ id, type: 'continuous' as const, label: id, domain: SPAN, value: SPAN })

interface EmitterOptions {
    rate?: number
    count?: number
    duration?: number
    interval?: number
    repeat?: number
    maxAlive?: number
    limit?: ParticleLimitStrategy
    spawn?: ParticleSpawnStrategy
    lifetime?: { min: number; max: number }
    /** Draws this many numbers from the hook's generator in every `onUpdate`. */
    updateDraws?: number
    /** Draws one number in `onInit` and records it. */
    drawInInit?: boolean
    /** Draws this many more numbers in `onInit`, after the recorded one. */
    initDraws?: number
    seedMode?: 'fixed' | 'auto'
    seed?: number
    /** Particles that do not move, so that where one was born tells it apart for good. */
    still?: boolean
}

/** The records of a rig: one list of births per emitter id, and what the particles told. */
class Rig {
    public readonly renderer = new FakeRenderer()
    public readonly births = new Map<string, Birth[]>()
    /** The births whose late values have not been read yet, by their seed. */
    protected readonly _pending = new Map<number, Birth>()

    public log(id: string): Birth[] {
        let list = this.births.get(id)
        if (list === undefined) this.births.set(id, (list = []))
        return list
    }

    protected _textureName(ref: unknown): string {
        for (const [source, known] of this.renderer.textureCache) if (known === ref) return String(source)
        return '?'
    }

    /** The layer every test uses: every value of a particle is a draw, so any shared stream shows. */
    public layerOf(id: string, options: EmitterOptions = {}, layerId?: string): LayerSpec {
        const list = this.log(id)
        const { updateDraws = 0, drawInInit = false, initDraws = 0 } = options
        // The animation's locals share one namespace: each emitter and layer takes its own names.
        const localId = layerId === undefined ? `p-${id}` : `p-${id}-${layerId}`
        const onInit = ({ particle, rng }: ParameterInitOptions) => {
            const draw = drawInInit ? rng.next() : undefined
            for (let i = 0; i < initDraws; i++) rng.next()
            const birth: Birth = {
                life: particle.lifetime,
                vx: particle.velocityX,
                vy: particle.velocityY,
                late: undefined,
                seed: particle.seed,
                x: particle.x,
                y: particle.y,
                layerId: particle.sourceParticleId,
                draw,
            }
            list.push(birth)
            this._pending.set(particle.seed, birth)
        }
        const onUpdate =
            updateDraws > 0
                ? ({ rng }: ParameterUpdateOptions) => {
                      for (let i = 0; i < updateDraws; i++) rng.next()
                  }
                : undefined
        return layer({
            ...(layerId === undefined ? {} : { id: layerId }),
            texture: { values: TEXTURES.map((value) => ({ value })), selectionMode: 'random' },
            lifetime: options.lifetime ?? { min: 0.3, max: 0.9 },
            kinetics: {
                position: { x: { min: 0, max: 1000 }, y: { min: 0, max: 1000 } },
                velocity: { angle: { min: 0, max: 6.28 }, magnitude: options.still ? 0 : { min: 50, max: 150 } },
            },
            color: { value: { values: COLORS.map((value) => ({ value })), selectionMode: 'random' } },
            rotation: { value: identity(localId) },
            alpha: { value: identity(`e-${id}`) },
            localParameters: [local(localId)],
            onInit,
            ...(onUpdate === undefined ? {} : { onUpdate }),
        })
    }

    public emitterOf(id: string, options: EmitterOptions = {}): EmitterSpec {
        const emission =
            options.count !== undefined
                ? { count: options.count, spawnStrategy: options.spawn }
                : {
                      rate: options.rate ?? 120,
                      ...(options.duration === undefined ? {} : { duration: options.duration }),
                      spawnStrategy: options.spawn,
                  }
        return emitter({
            id,
            emission,
            capacity: { maxAlive: options.maxAlive ?? 10_000, limitStrategy: options.limit },
            ...(options.interval === undefined && options.repeat === undefined
                ? {}
                : { playback: { interval: options.interval, repeat: options.repeat } }),
            ...(options.seedMode === undefined
                ? {}
                : { randomness: { seedMode: options.seedMode, seed: options.seed } }),
            localParameters: [local(`e-${id}`)],
            particles: this.layerOf(id, options),
        })
    }

    public config(emitters: EmitterSpec[], seed: number | undefined = 1234): ParticleAnimationOptions {
        return animation({
            performance: { maxUpdateRate: 1000 },
            ...(seed === undefined ? {} : { randomness: { seed } }),
            emitters,
        })
    }

    /** Reads, from the particles alive after a step, what the births of that step did not show yet. */
    public collect(playback: PerseonPlayback): void {
        for (const emitterOfPlayback of playback.instance.emitters) {
            for (const particle of emitterOfPlayback.particles) {
                const birth = this._pending.get(particle.seed)
                if (birth === undefined) continue
                birth.late = {
                    tint: particle.tint,
                    texture: this._textureName(particle.texture),
                    p: particle.rotation,
                    e: particle.alpha,
                }
                this._pending.delete(particle.seed)
            }
        }
    }

    /** Plays `config` through `steps` (milliseconds each) and returns the births of each emitter. */
    public run(
        config: ParticleAnimationOptions,
        steps: readonly number[],
        setup?: (playback: PerseonPlayback) => void,
    ): Map<string, Birth[]> {
        const anim = new PerseonAnimation(config, this.renderer)
        const playback = anim.play({ parent: WORLD })
        setup?.(playback)
        for (const step of steps) {
            playback.update(step)
            this.collect(playback)
        }
        anim.destroy()
        return this.births
    }
}

const even = (hz: number, seconds: number): number[] =>
    Array.from({ length: Math.round(hz * seconds) }, () => 1000 / hz)

/** Steps of 4 to 40 ms from a seeded generator (never `Math.random`: a failure must be reproducible). */
const irregular = (seconds: number, seed: number): number[] => {
    let state = seed >>> 0
    const next = () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const steps: number[] = []
    let total = 0
    while (total < seconds * 1000) {
        const step = 4 + next() * 36
        steps.push(step)
        total += step
    }
    return steps
}

const births = (rig: Rig, id = 'a') => rig.log(id)

/** Both lists over the births they have in common, which must be at least `minimum`. */
const expectSamePrefix = (a: readonly unknown[], b: readonly unknown[], minimum: number) => {
    const n = Math.min(a.length, b.length)
    expect(n).toBeGreaterThanOrEqual(minimum)
    expect(a.slice(0, n)).toEqual(b.slice(0, n))
}

const withoutLate = (birth: Birth) => ({ ...birth, late: undefined })

/** Two births that are the same particle: everything known at birth, and what was read later if both have it. */
const expectSameBirth = (a: Birth, b: Birth) => {
    expect(withoutLate(a)).toEqual(withoutLate(b))
    if (a.late !== undefined && b.late !== undefined) expect(a.late).toEqual(b.late)
}

/**
 * Two runs with the same births. A particle evicted before its first step has no late values, so those are
 * compared where both have them, and nearly all must (or the comparison would say little).
 */
const expectSameBirths = (a: readonly Birth[], b: readonly Birth[]) => {
    expect(a.length).toBe(b.length)
    a.forEach((birth, index) => expectSameBirth(birth, b[index]))
    for (const list of [a, b]) {
        expect(list.filter((birth) => birth.late !== undefined).length).toBeGreaterThan(list.length * 0.85)
    }
}

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

// ── 1. The same values for the same birth number ────────────────────────────

describe('particle n gets the same values whatever the steps', () => {
    const SECONDS = 3
    const reference = (options: EmitterOptions = {}) => {
        const rig = new Rig()
        rig.run(rig.config([rig.emitterOf('a', options)]), even(60, SECONDS))
        return births(rig)
    }

    test('every value is a real draw (no value repeats), so the comparisons below mean something', () => {
        const list = reference()
        expect(list.length).toBeGreaterThan(300)
        for (const key of ['life', 'vx', 'vy', 'seed', 'x', 'y'] as const) {
            expect(new Set(list.map((birth) => birth[key])).size).toBe(list.length)
        }
        expect(new Set(list.map((birth) => birth.late?.p)).size).toBe(list.length)
        expect(new Set(list.map((birth) => birth.late?.texture)).size).toBe(TEXTURES.length)
        expect(new Set(list.map((birth) => birth.late?.tint)).size).toBe(COLORS.length)
    })

    test.each([
        ['30 steps a second', even(30, SECONDS)],
        ['144 steps a second', even(144, SECONDS)],
        ['irregular steps', irregular(SECONDS, 11)],
        ['other irregular steps', irregular(SECONDS, 99)],
    ])('at %s the common births are the same as at 60', (_name, steps) => {
        const rig = new Rig()
        rig.run(rig.config([rig.emitterOf('a')]), steps)
        expectSamePrefix(births(rig), reference(), 300)
    })

    test('a random insertion depth does not touch the values either', () => {
        const rig = new Rig()
        rig.run(rig.config([rig.emitterOf('a', { spawn: 'random' })]), even(144, SECONDS))
        expectSamePrefix(births(rig), reference(), 300)
    })

    test('a seed changes every value of every particle', () => {
        const rig = new Rig()
        rig.run(rig.config([rig.emitterOf('a')], 4321), even(60, SECONDS))
        const other = births(rig)
        const base = reference()
        const n = Math.min(other.length, base.length)
        for (let i = 0; i < n; i++) expect(other[i].seed).not.toBe(base[i].seed)
    })
})

describe('the particle limit does not move the values of the births', () => {
    const SECONDS = 3
    const FULL = 30
    const run = (options: EmitterOptions, steps: readonly number[]) => {
        const rig = new Rig()
        rig.run(rig.config([rig.emitterOf('a', options)]), steps)
        return births(rig)
    }

    test.each<ParticleLimitStrategy>(['killOldest', 'killRandom'])(
        '%s with the limit full: birth n is the one of an unlimited emitter',
        (limit) => {
            for (const steps of [even(60, SECONDS), even(30, SECONDS), irregular(SECONDS, 5)]) {
                const unlimited = run({}, steps)
                const limited = run({ maxAlive: FULL, limit }, steps)
                // The limit really was reached: 120 a second living 0.3 to 0.9 s is far above 30.
                expect(unlimited.length).toBeGreaterThan(FULL * 4)
                expectSameBirths(limited, unlimited)
            }
        },
    )

    test.each<ParticleSpawnStrategy>(['back', 'front', 'random'])(
        'preventNew drops births but the ones that happen keep their numbers (%s insertion)',
        (spawn) => {
            const steps = even(60, SECONDS)
            const unlimited = run({ spawn }, steps)
            const limited = run({ maxAlive: FULL, limit: 'preventNew', spawn }, steps)
            // Some attempts really were dropped, and many did happen.
            expect(limited.length).toBeLessThan(unlimited.length)
            expect(limited.length).toBeGreaterThan(FULL)

            // Every birth that happened is the unlimited one of the same number: found by its seed,
            // equal in every value, and in the same order.
            const numberOf = new Map(unlimited.map((birth, index) => [birth.seed, index]))
            let previous = -1
            for (const birth of limited) {
                const index = numberOf.get(birth.seed)
                expect(index).toBeDefined()
                expectSameBirth(birth, unlimited[index as number])
                expect(index as number).toBeGreaterThan(previous)
                previous = index as number
            }
        },
    )

    test('preventNew gives the same ones at another step size (their numbers are the attempts)', () => {
        const at60 = run({ maxAlive: FULL, limit: 'preventNew' }, even(60, SECONDS))
        const unlimited144 = run({}, even(144, SECONDS))
        const numberOf = new Map(unlimited144.map((birth, index) => [birth.seed, index]))
        const found = at60.filter((birth) => numberOf.has(birth.seed))
        // The first attempts, before the pool filled, are the same particles at any step size.
        expect(found.length).toBeGreaterThanOrEqual(FULL)
        for (const birth of found) expectSameBirth(birth, unlimited144[numberOf.get(birth.seed) as number])
    })
})

// ── 2. Independence ─────────────────────────────────────────────────────────

describe('what one draws does not move what another gets', () => {
    const CYCLES = { rate: 80, duration: 0.2, interval: 0.15, repeat: 5 }
    const STEPS = even(60, 3)

    const run = (options: EmitterOptions, steps: readonly number[] = STEPS) => {
        const rig = new Rig()
        rig.run(rig.config([rig.emitterOf('a', options)]), steps)
        return births(rig)
    }
    /** The value of `e` of each cycle, in order. */
    const cyclesOf = (list: readonly Birth[]) =>
        list
            .flatMap((birth) => (birth.late === undefined ? [] : [birth.late.e]))
            .filter((value, index, all) => index === 0 || value !== all[index - 1])

    test('a game onUpdate that draws 100 numbers a particle and step changes no birth and no cycle local', () => {
        const quiet = run(CYCLES)
        const noisy = run({ ...CYCLES, updateDraws: 100 })
        expect(cyclesOf(quiet).length).toBeGreaterThanOrEqual(4)
        expect(noisy).toEqual(quiet)
    })

    test('the same holds with the limit full and killRandom', () => {
        const limited = { maxAlive: 20, limit: 'killRandom' as const, lifetime: { min: 5, max: 6 } }
        const quiet = run({ ...CYCLES, ...limited })
        const noisy = run({ ...CYCLES, ...limited, updateDraws: 100 })
        expectSameBirths(noisy, quiet)
    })

    test.each([
        ['a faster first cycle', { ...CYCLES, rate: 300 }],
        ['a longer first cycle', { ...CYCLES, duration: 0.35, interval: 0.05 }],
        ['a slower first cycle', { ...CYCLES, rate: 20 }],
    ])('%s does not change the locals of the following ones', (_name, other) => {
        const base = cyclesOf(run(CYCLES))
        const changed = cyclesOf(run(other))
        expect(base.length).toBeGreaterThanOrEqual(4)
        expect(changed.slice(0, 4)).toEqual(base.slice(0, 4))
        expect(new Set(base).size).toBe(base.length)
    })

    test('how many particles a cycle gave birth to does not change the next cycle (steps of 144)', () => {
        const base = cyclesOf(run(CYCLES))
        const faster = cyclesOf(run(CYCLES, even(144, 3)))
        expect(faster.slice(0, 4)).toEqual(base.slice(0, 4))
    })

    test('a second emitter in the animation, before or after, changes nothing of the first', () => {
        const alone = new Rig()
        alone.run(alone.config([alone.emitterOf('a', CYCLES)]), STEPS)

        for (const order of ['after', 'before'] as const) {
            const rig = new Rig()
            const first = rig.emitterOf('a', CYCLES)
            const second = rig.emitterOf('b', { rate: 77, updateDraws: 100, spawn: 'random' })
            rig.run(rig.config(order === 'after' ? [first, second] : [second, first]), STEPS)
            expect(births(rig, 'a')).toEqual(births(alone, 'a'))
            // The second one did run, and it is not a copy of the first.
            expect(births(rig, 'b').length).toBeGreaterThan(50)
            expect(births(rig, 'b').map((b) => b.seed)).not.toEqual(births(rig, 'a').map((b) => b.seed))
        }
    })
})

// ── 3. No patterns between neighbours ───────────────────────────────────────

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

/** Pearson correlation of each value with the next one. */
const serialCorrelation = (values: readonly number[]): number => {
    const a = values.slice(0, -1)
    const b = values.slice(1)
    const ma = mean(a)
    const mb = mean(b)
    let cov = 0
    let va = 0
    let vb = 0
    for (let i = 0; i < a.length; i++) {
        cov += (a[i] - ma) * (b[i] - mb)
        va += (a[i] - ma) ** 2
        vb += (b[i] - mb) ** 2
    }
    return cov / Math.sqrt(va * vb)
}

/**
 * How far from uniform the points of the unit square are, over a grid of `cells` by `cells`: the chi-square
 * statistic as a z score against its degrees of freedom. Near 0 for a uniform scatter, large and positive
 * for a pattern of bands or lines, large and negative for one that is too regular.
 */
const gridZ = (points: ReadonlyArray<readonly [number, number]>, cells = 64): number => {
    const counts = new Float64Array(cells * cells)
    for (const [u, v] of points) {
        counts[Math.min(cells - 1, Math.floor(u * cells)) * cells + Math.min(cells - 1, Math.floor(v * cells))] += 1
    }
    const expected = points.length / counts.length
    let chi = 0
    for (const count of counts) chi += (count - expected) ** 2 / expected
    const df = counts.length - 1
    return (chi - df) / Math.sqrt(2 * df)
}

/** Which z score is too far from a uniform scatter; a pattern of 9 % relative modulation reaches 20. */
const Z_LIMIT = 5

const mulberry = (seed: number) => {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

describe('the statistics used below see a pattern when there is one', () => {
    const N = 20_000

    test('a uniform scatter is inside the limit', () => {
        const random = mulberry(1)
        const points = Array.from({ length: N }, () => [random(), random()] as const)
        expect(Math.abs(gridZ(points))).toBeLessThan(Z_LIMIT)
    })

    test('a scatter with bands 30 % denser in alternate columns is far outside it', () => {
        const random = mulberry(2)
        const points: Array<readonly [number, number]> = []
        while (points.length < N) {
            const u = random()
            const dense = Math.floor(u * 64) % 2 === 0
            if (dense || random() < 0.7 / 1.3) points.push([u, random()])
        }
        expect(gridZ(points)).toBeGreaterThan(Z_LIMIT * 2)
    })

    test('consecutive pairs of a short-period linear generator are far outside it', () => {
        let state = 1
        const poor = () => {
            state = (137 * state + 187) % 256
            return state / 256
        }
        const values = Array.from({ length: N + 1 }, poor)
        const pairs = values.slice(0, -1).map((value, i) => [value, values[i + 1]] as const)
        expect(gridZ(pairs)).toBeGreaterThan(Z_LIMIT * 2)
    })

    test('a sequence with a correlation of 0.2 between neighbours is over the 4 / sqrt(N) limit', () => {
        const random = mulberry(3)
        let value = 0.5
        const values = Array.from({ length: N }, () => (value = 0.2 * value + 0.8 * random()))
        expect(Math.abs(serialCorrelation(values))).toBeGreaterThan(4 / Math.sqrt(N))
    })
})

describe('twenty thousand particles born in an area show no pattern between neighbours', () => {
    const N = 20_000
    const WIDTH = 640
    const HEIGHT = 480

    const born = (() => {
        let cache: Birth[] | undefined
        return () => {
            if (cache !== undefined) return cache
            const rig = new Rig()
            const config = rig.config([
                emitter({
                    id: 'a',
                    emission: { count: N },
                    capacity: { maxAlive: N + 100 },
                    particles: layer({
                        lifetime: { min: 1, max: 5 },
                        kinetics: {
                            position: { x: { min: 0, max: WIDTH }, y: { min: 0, max: HEIGHT } },
                            velocity: { angle: 0, magnitude: { min: 10, max: 20 } },
                        },
                        onInit: ({ particle }) => {
                            rig.log('a').push({
                                life: particle.lifetime,
                                x: particle.x,
                                y: particle.y,
                            } as Birth)
                        },
                    }),
                }),
            ])
            rig.run(config, [20])
            cache = rig.log('a')
            return cache
        }
    })()

    test('the emitter gave all of them', () => {
        expect(born()).toHaveLength(N)
    })

    test('x, y and life of consecutive particles are not correlated', () => {
        const limit = 4 / Math.sqrt(N)
        const list = born()
        expect(Math.abs(serialCorrelation(list.map((b) => b.x)))).toBeLessThan(limit)
        expect(Math.abs(serialCorrelation(list.map((b) => b.y)))).toBeLessThan(limit)
        expect(Math.abs(serialCorrelation(list.map((b) => b.life)))).toBeLessThan(limit)
    })

    test('the 64 by 64 occupation of (x, y) is the one of a uniform scatter', () => {
        const points = born().map((b) => [b.x / WIDTH, b.y / HEIGHT] as const)
        expect(Math.abs(gridZ(points))).toBeLessThan(Z_LIMIT)
    })

    test('the pairs (x of n, x of n + 1) fill their grid as a uniform scatter does', () => {
        const xs = born().map((b) => b.x / WIDTH)
        const pairs = xs.slice(0, -1).map((x, i) => [x, xs[i + 1]] as const)
        expect(Math.abs(gridZ(pairs))).toBeLessThan(Z_LIMIT)
    })

    test('the pairs (x of n, x of n + 2) and (life of n, life of n + 1) do too', () => {
        const list = born()
        const xs = list.map((b) => b.x / WIDTH)
        const lives = list.map((b) => (b.life - 1) / 4)
        const skip = xs.slice(0, -2).map((x, i) => [x, xs[i + 2]] as const)
        const life = lives.slice(0, -1).map((value, i) => [value, lives[i + 1]] as const)
        expect(Math.abs(gridZ(skip))).toBeLessThan(Z_LIMIT)
        expect(Math.abs(gridZ(life))).toBeLessThan(Z_LIMIT)
    })
})

// ── 4. What a game's onInit receives ────────────────────────────────────────

describe('the first number a game onInit draws for particle n', () => {
    const SECONDS = 3
    const draws = (steps: readonly number[], extra: EmitterOptions = {}) => {
        const rig = new Rig()
        rig.run(rig.config([rig.emitterOf('a', { drawInInit: true, ...extra })]), steps)
        return births(rig).map((birth) => birth.draw as number)
    }

    test('is the same at any step size, and differs from one particle to the next', () => {
        const base = draws(even(60, SECONDS))
        expect(base.length).toBeGreaterThan(300)
        expect(new Set(base).size).toBe(base.length)
        for (const steps of [even(30, SECONDS), even(144, SECONDS), irregular(SECONDS, 3)]) {
            expectSamePrefix(draws(steps), base, 300)
        }
    })

    test('is the same with the limit full, whatever the strategy', () => {
        const base = draws(even(60, SECONDS))
        for (const limit of ['killOldest', 'killRandom'] as const) {
            expect(draws(even(60, SECONDS), { maxAlive: 25, limit })).toEqual(base)
        }
    })
})

// ── 5. Who is evicted does not change the next births ───────────────────────

describe('with killRandom and the limit full', () => {
    const SECONDS = 2
    const LONG = { lifetime: { min: 50, max: 60 }, maxAlive: 15, still: true }

    interface Result {
        born: Birth[]
        evicted: number[]
    }
    const run = (options: EmitterOptions, steps: readonly number[] = even(60, SECONDS)): Result => {
        const rig = new Rig()
        const config = rig.config([rig.emitterOf('a', { still: true, ...options })])
        config.events = ['gone']
        ;(config.emitters[0].particles as LayerSpec).events = { gone: { particleTrigger: 'onDeath' } }
        const evicted: number[] = []
        rig.run(config, steps, (playback) =>
            playback.on('gone', (event) => {
                if (event.particle !== undefined) evicted.push(event.particle.x)
            }),
        )
        return { born: births(rig), evicted }
    }

    test('the births are the ones of killOldest and of an emitter without limit', () => {
        const random = run({ ...LONG, limit: 'killRandom' })
        const oldest = run({ ...LONG, limit: 'killOldest' })
        const unlimited = run({ lifetime: LONG.lifetime })
        expect(random.born.length).toBeGreaterThan(LONG.maxAlive * 4)
        expectSameBirths(random.born, oldest.born)
        expectSameBirths(random.born, unlimited.born)
    })

    test('the evicted ones are chosen at random, and the same ones on every run', () => {
        const first = run({ ...LONG, limit: 'killRandom' })
        const second = run({ ...LONG, limit: 'killRandom' })
        const oldest = run({ ...LONG, limit: 'killOldest' })
        expect(first.evicted.length).toBeGreaterThan(50)
        expect(second.evicted).toEqual(first.evicted)
        // killOldest evicts in birth order; a random eviction does not.
        expect(oldest.evicted).toEqual(oldest.born.slice(0, oldest.evicted.length).map((b) => b.x))
        expect(first.evicted).not.toEqual(oldest.evicted)
    })

    test('the births do not depend on the step size either, over the births both runs have', () => {
        const a = run({ ...LONG, limit: 'killRandom' }, even(60, SECONDS))
        const b = run({ ...LONG, limit: 'killRandom' }, even(30, SECONDS))
        // Which live particle the n-th eviction removes depends on who is alive, which depends on when the
        // earlier ones were born; what the contract states is that birth n itself is the same.
        const n = Math.min(a.born.length, b.born.length)
        expect(n).toBeGreaterThanOrEqual(100)
        for (let i = 0; i < n; i++) expectSameBirth(a.born[i], b.born[i])
    })
})

// ── 6. Layers and lists ─────────────────────────────────────────────────────

describe('a weighted layer choice and a shuffled list are deterministic with a seed', () => {
    const SECONDS = 3
    const layers = (rig: Rig, options: EmitterOptions = {}): EmitterSpec => {
        const base = rig.emitterOf('a', options)
        return {
            ...base,
            particles: {
                selectionMode: 'random',
                values: [
                    { value: rig.layerOf('a', options, 'L0'), weight: 1 },
                    { value: rig.layerOf('a', options, 'L1'), weight: 2 },
                    { value: rig.layerOf('a', options, 'L2'), weight: 3 },
                ],
            },
        }
    }
    const chosen = (steps: readonly number[], seed = 1234) => {
        const rig = new Rig()
        rig.run(rig.config([layers(rig)], seed), steps)
        return births(rig).map((birth) => birth.layerId)
    }

    test('two reproductions of the same seed choose the same layers, and the weights are followed', () => {
        const first = chosen(even(60, SECONDS))
        expect(chosen(even(60, SECONDS))).toEqual(first)
        expect(first.length).toBeGreaterThan(300)
        const share = (id: string) => first.filter((value) => value === id).length / first.length
        expect(share('L0')).toBeGreaterThan(1 / 6 - 0.06)
        expect(share('L0')).toBeLessThan(1 / 6 + 0.06)
        expect(share('L2')).toBeGreaterThan(1 / 2 - 0.08)
        expect(share('L2')).toBeLessThan(1 / 2 + 0.08)
    })

    test('another seed chooses another sequence', () => {
        expect(chosen(even(60, SECONDS), 99)).not.toEqual(chosen(even(60, SECONDS)))
    })

    test('the choice of birth n does not depend on the step size', () => {
        expectSamePrefix(chosen(even(144, SECONDS)), chosen(even(30, SECONDS)), 300)
    })

    test('a recycled playback chooses the same layers as a new one', () => {
        const rig = new Rig()
        const anim = new PerseonAnimation(rig.config([layers(rig)]), rig.renderer)
        const take = () => {
            const playback = anim.play({ parent: WORLD })
            for (const step of even(60, 1)) playback.update(step)
            const list = births(rig).map((birth) => birth.layerId)
            births(rig).length = 0
            playback.release()
            return list
        }
        const first = take()
        const second = take()
        expect(anim.idleCount).toBe(1)
        expect(second).toEqual(first)
        anim.destroy()
    })

    test('a shuffled texture list gives each texture once per round, in the same order on every run', () => {
        const shuffled = (steps: readonly number[]) => {
            const rig = new Rig()
            const spec = rig.emitterOf('a')
            const particles = spec.particles as LayerSpec
            const config = rig.config([
                {
                    ...spec,
                    particles: {
                        ...particles,
                        texture: { values: TEXTURES.map((value) => ({ value })), selectionMode: 'shuffle' },
                    },
                },
            ])
            rig.run(config, steps)
            return births(rig).map((birth) => birth.late?.texture)
        }
        const first = shuffled(even(60, SECONDS))
        expect(shuffled(even(60, SECONDS))).toEqual(first)
        // Each full round of five holds every texture once.
        for (let round = 0; round + 5 <= first.length; round += 5) {
            expect(new Set(first.slice(round, round + 5)).size).toBe(TEXTURES.length)
        }
        expectSamePrefix(shuffled(even(144, SECONDS)), first, 300)
    })
})

// ── 7. Streams that must not meet ───────────────────────────────────────────

describe('the seeds of the births of an emitter', () => {
    test('an emitter with the id "births" and a fixed one on the animation seed share no stream', () => {
        const SEED = 1234
        const rig = new Rig()
        rig.run(
            rig.config(
                [
                    rig.emitterOf('births', { count: 40 }),
                    rig.emitterOf('x', { count: 40, seedMode: 'fixed', seed: SEED }),
                ],
                SEED,
            ),
            [20],
        )
        const ofX = births(rig, 'x').map((birth) => birth.seed)
        const ofBirths = births(rig, 'births').map((birth) => birth.seed)
        expect(ofX).toHaveLength(40)
        expect(ofBirths).toHaveLength(40)
        expect(new Set([...ofX, ...ofBirths]).size).toBe(80)
        // The seed the emitter named "births" derives is not the base of the fixed one's births.
        const derived = SeededRNG.deriveSeed(SEED, 'births')
        expect(ofX).not.toEqual(Array.from({ length: 40 }, (_, n) => streamSeed(derived, n)))
        expect(ofBirths).not.toEqual(Array.from({ length: 40 }, (_, n) => streamSeed(derived, n)))
    })
})

describe('a random insertion depth', () => {
    /** The seeds of the particles of the only layer, in the order the group draws them. */
    const drawOrder = (options: EmitterOptions) => {
        const rig = new Rig()
        const anim = new PerseonAnimation(rig.config([rig.emitterOf('a', options)]), rig.renderer)
        const playback = anim.play({ parent: WORLD })
        playback.update(20)
        const layerOfEmitter = (playback.instance.emitters[0] as Emitter).layers[0]
        const group = (layerOfEmitter as unknown as { _group: FakeParticleGroup })._group
        const order = group.particles.map((particle) => (particle as unknown as { seed: number }).seed)
        anim.destroy()
        return order
    }
    const STILL = { count: 60, lifetime: { min: 50, max: 60 }, still: true }

    test('does not depend on how many numbers a game onInit draws', () => {
        const none = drawOrder({ ...STILL, spawn: 'random' })
        expect(none).toHaveLength(60)
        expect(drawOrder({ ...STILL, spawn: 'random', initDraws: 50 })).toEqual(none)
        expect(drawOrder({ ...STILL, spawn: 'random', drawInInit: true, initDraws: 1 })).toEqual(none)
        // The depth really is random: the order is neither the birth order nor its reverse.
        const back = drawOrder({ ...STILL, spawn: 'back' })
        expect(none).not.toEqual(back)
        expect(none).not.toEqual([...back].reverse())
    })
})
