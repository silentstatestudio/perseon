import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { SimulationOnlyRenderer } from '../../testSupport/SimulationOnlyRenderer'
import { FakeTicker } from '../testing'
import { PerseonAnimation } from './PerseonAnimation'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * The instants at which particles are born. What these tests SUPPOSE is the following declaration:
 *
 *  - A birth happens at an instant of the animation's own time, and that instant depends on the emission
 *    declaration alone, never on how the time is cut into steps: the same scene fed at 30, 60 or 144 steps a
 *    second, or in irregular steps, gives the same number of births at the same instants.
 *  - A cycle opens at the instant it is armed (time 0 for the first one), and its first birth is born at that
 *    very instant. A cycle of duration D at rate R therefore gives exactly D·R particles, at 0, 1/R, 2/R… after
 *    its opening. The start delay, the duration and the gap between repeats are all measured in that same time.
 *  - A particle born inside a step is born with an age: the part of the step that was left after its instant.
 *    The instant is read here as the animation's time at the end of the step minus the particle's age at the
 *    end of that same step, which needs nothing of the engine's internals.
 *  - A burst and a cycle that reopens inside a step are born in that step, not in the next one, and as many
 *    cycles fit in a step as the repeat interval allows.
 *  - The rate holds for the whole step. A rate that rises leaves no backlog, and one that is 0 owes nothing.
 *  - A step is capped to 50 000 births and 1000 cycles; what does not fit is dropped, not paid later.
 *
 * The births are read over the first `TOTAL` seconds only, and a birth within a microsecond of the end is left
 * out of every list, because which step it belongs to is a matter of rounding.
 */

const WORLD = { name: 'world' }
const TOTAL = 2
const EPSILON = 1e-6

let warn: MockInstance
let animations: PerseonAnimation[] = []
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    animations.forEach((anim) => anim.destroy())
    animations = []
    warn.mockRestore()
})

// ── Scenes ──────────────────────────────────────────────────────────────────

interface Scene {
    emission: { rate?: number; count?: number; duration?: number }
    playback?: { startDelay?: number; repeat?: number; interval?: number }
    maxAlive?: number
}

/** What the particles expose to the test: how long each has lived once the step is over. */
interface Aged {
    currentLife: number
}

const configOf = (scene: Scene, fresh: Aged[]) =>
    animation({
        // Far above any step used here, so that every call of `update` is exactly one step.
        performance: { maxUpdateRate: 1000 },
        randomness: { seed: 5 },
        emitters: [
            emitter({
                id: 'a',
                emission: scene.emission,
                capacity: { maxAlive: scene.maxAlive ?? 10_000 },
                ...(scene.playback === undefined ? {} : { playback: scene.playback }),
                particles: layer({
                    lifetime: 1000,
                    onInit: ({ particle }) => {
                        fresh.push(particle as unknown as Aged)
                    },
                }),
            }),
        ],
    })

interface StepRecord {
    /** Length of the step, in seconds. */
    dt: number
    /** The age, at the end of the step, of every particle born in it. */
    ages: number[]
}

interface Run {
    /** Instant of every birth, sorted. */
    instants: number[]
    steps: StepRecord[]
    total: number
}

/**
 * Feeds `stepsMs` to the playback, one `update` each, and records the instant of every birth. `before` runs
 * ahead of each step with the playback in hand, to change a rate from the host's side.
 */
const observe = (
    scene: Scene,
    stepsMs: readonly number[],
    before?: (index: number, playback: PerseonPlayback) => void,
): Run => {
    const fresh: Aged[] = []
    const anim = new PerseonAnimation(configOf(scene, fresh), new SimulationOnlyRenderer(), new FakeTicker())
    animations.push(anim)
    const playback = anim.play({ parent: WORLD })
    const instants: number[] = []
    const steps: StepRecord[] = []
    let time = 0
    stepsMs.forEach((ms, index) => {
        before?.(index, playback)
        playback.update(ms)
        time += ms / 1000
        const ages = fresh.map((particle) => particle.currentLife)
        fresh.length = 0
        for (const age of ages) instants.push(time - age)
        steps.push({ dt: ms / 1000, ages })
    })
    return { instants: instants.sort((a, b) => a - b), steps, total: time }
}

// ── Steps ───────────────────────────────────────────────────────────────────

/** `TOTAL` seconds in the whole number of equal steps of `hz` a second, so the total is exact. */
const even = (hz: number): number[] => {
    const count = Math.round(TOTAL * hz)
    return Array.from({ length: count }, () => (1000 * TOTAL) / count)
}

const seeded = (seed: number): (() => number) => {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

/** Steps of 4 to 50 ms from a seeded generator, scaled so that they add up to `TOTAL` seconds exactly. */
const irregular = (seed: number): number[] => {
    const next = seeded(seed)
    const raw: number[] = []
    let sum = 0
    while (sum < TOTAL * 1000) {
        const step = 4 + next() * 46
        raw.push(step)
        sum += step
    }
    return raw.map((step) => (step * TOTAL * 1000) / sum)
}

const SERIES: [string, number[]][] = [
    ['30 steps a second', even(30)],
    ['60 steps a second', even(60)],
    ['144 steps a second', even(144)],
    ['irregular steps (seed 1)', irregular(1)],
    ['irregular steps (seed 2)', irregular(2)],
]

// ── Lists computed by hand ──────────────────────────────────────────────────

/** `count` instants `start + k / rate`. */
const ladder = (start: number, rate: number, count: number): number[] =>
    Array.from({ length: count }, (_, k) => start + k / rate)

/** The instants worth comparing: those that cannot be told apart from the end of the observation. */
const inWindow = (instants: readonly number[]): number[] => instants.filter((instant) => instant < TOTAL - EPSILON)

const expectInstants = (run: Run, expected: readonly number[]) => {
    const measured = inWindow(run.instants)
    const wanted = inWindow([...expected].sort((a, b) => a - b))
    expect(measured).toHaveLength(wanted.length)
    let worst = 0
    for (let i = 0; i < wanted.length; i++) worst = Math.max(worst, Math.abs(measured[i] - wanted[i]))
    expect(worst).toBeLessThan(EPSILON)
}

interface Case {
    title: string
    scene: Scene
    expected: number[]
}

const CASES: Case[] = [
    // The first cycle opens at time 0 and its first particle is born then: the contract D·R is what fixes this.
    { title: 'a constant rate of 10 with no duration', scene: { emission: { rate: 10 } }, expected: ladder(0, 10, 40) },
    { title: 'a constant rate of 25 with no duration', scene: { emission: { rate: 25 } }, expected: ladder(0, 25, 80) },
    {
        title: 'a constant rate of 100 with no duration',
        scene: { emission: { rate: 100 } },
        expected: ladder(0, 100, 300),
    },
    {
        title: 'rate 100 for 1 s: exactly 100 births, not 101',
        scene: { emission: { rate: 100, duration: 1 } },
        expected: ladder(0, 100, 100),
    },
    {
        title: 'rate 100 for 0.25 s, repeated 3 times with a gap of 0.1 s: 25 a cycle, cycles at 0, 0.35, 0.70, 1.05',
        scene: { emission: { rate: 100, duration: 0.25 }, playback: { repeat: 3, interval: 0.1 } },
        expected: [0, 0.35, 0.7, 1.05].flatMap((start) => ladder(start, 100, 25)),
    },
    {
        title: 'a start delay of 0.05 s with rate 50 for 1 s: the first is born at 0.05 s even in a step of 1/30 s',
        scene: { emission: { rate: 50, duration: 1 }, playback: { startDelay: 0.05 } },
        expected: ladder(0.05, 50, 50),
    },
    {
        title: 'a burst of 5 after a start delay of 0.1 s: all five at 0.1 s',
        scene: { emission: { count: 5 }, playback: { startDelay: 0.1 } },
        expected: [0.1, 0.1, 0.1, 0.1, 0.1],
    },
    {
        title: 'a burst of 3 repeated every 0.004 s, shorter than any step: 250 bursts, several of them in a step',
        scene: { emission: { count: 3 }, playback: { repeat: 249, interval: 0.004 } },
        expected: ladder(0, 250, 250).flatMap((start) => [start, start, start]),
    },
    {
        title: 'a burst of 1 every 0.1 s: at 0, 0.1, 0.2… and not one step later each time',
        scene: { emission: { count: 1 }, playback: { repeat: 9, interval: 0.1 } },
        expected: ladder(0, 10, 10),
    },
    {
        title: 'rate 10 000 for 0.5 s: 5000 births, 0.1 ms apart',
        scene: { emission: { rate: 10_000, duration: 0.5 }, maxAlive: 20_000 },
        expected: ladder(0, 10_000, 5000),
    },
]

describe('the instants of the births do not depend on the steps', () => {
    for (const { title, scene, expected } of CASES) {
        describe(title, () => {
            test.each(SERIES)('%s: the instants are the ones computed by hand', (_name, steps) => {
                expectInstants(observe(scene, steps), expected)
            })

            test('every way of cutting the time gives the same births at the same instants', () => {
                const runs = SERIES.map(([, steps]) => inWindow(observe(scene, steps).instants))
                for (const other of runs.slice(1)) {
                    expect(other).toHaveLength(runs[0].length)
                    let worst = 0
                    for (let i = 0; i < other.length; i++) worst = Math.max(worst, Math.abs(other[i] - runs[0][i]))
                    expect(worst).toBeLessThan(EPSILON)
                }
                expect(runs[0].length).toBeGreaterThan(0)
            })
        })
    }

    test.each(SERIES)('%s: a cycle of duration D at rate R gives D·R particles, with no extra', (_name, steps) => {
        const run = observe({ emission: { rate: 100, duration: 1 } }, steps)
        expect(run.instants).toHaveLength(100)
        const burst = observe({ emission: { rate: 40, duration: 0.5 } }, steps)
        expect(burst.instants).toHaveLength(20)
    })
})

describe('births in a step', () => {
    test.each(SERIES)('%s: a burst after a delay is born together, with one age', (_name, steps) => {
        const run = observe({ emission: { count: 5 }, playback: { startDelay: 0.1 } }, steps)
        const withBirths = run.steps.filter((step) => step.ages.length > 0)
        expect(withBirths).toHaveLength(1)
        const { ages, dt } = withBirths[0]
        expect(ages).toHaveLength(5)
        for (const age of ages) expect(Math.abs(age - ages[0])).toBeLessThan(1e-9)
        expect(ages[0]).toBeGreaterThanOrEqual(-1e-12)
        expect(ages[0]).toBeLessThanOrEqual(dt + 1e-12)
        // What is left of the step is what the delay did not take: the instant is 0.1 s whatever the step.
        expect(Math.abs(run.instants[0] - 0.1)).toBeLessThan(EPSILON)
    })

    test.each(SERIES)('%s: several cycles inside one step all give birth in it', (_name, steps) => {
        const run = observe({ emission: { count: 3 }, playback: { repeat: 249, interval: 0.004 } }, steps)
        const perStep = run.steps.map((step) => step.ages.length)
        const total = perStep.reduce((sum, n) => sum + n, 0)
        expect(total).toBe(750)
        // A step longer than a cycle holds more than one burst: the machine did not wait for the next step.
        const longest = Math.max(...run.steps.map((step) => step.dt))
        if (longest > 0.008) expect(Math.max(...perStep)).toBeGreaterThanOrEqual(6)
        // And after the last burst nothing else is born.
        expect(run.instants[run.instants.length - 1]).toBeLessThan(0.996 + EPSILON)
    })

    test.each(SERIES)('%s: a rate of 10 000 a second spreads the ages evenly over the step', (_name, steps) => {
        const run = observe({ emission: { rate: 10_000, duration: 0.5 }, maxAlive: 20_000 }, steps)
        let measured = 0
        let elapsed = 0
        for (const step of run.steps) {
            elapsed += step.dt
            // Only the steps that lie wholly inside the 0.5 s of the cycle.
            if (elapsed > 0.5 - 1e-9) break
            measured += 1
            const ages = [...step.ages].sort((a, b) => a - b)
            const expectedCount = step.dt * 10_000
            expect(ages.length).toBeGreaterThanOrEqual(Math.floor(expectedCount))
            expect(ages.length).toBeLessThanOrEqual(Math.ceil(expectedCount) + 1)
            // All different, 0.1 ms apart, from the end of the step back to its start.
            for (let i = 1; i < ages.length; i++) expect(Math.abs(ages[i] - ages[i - 1] - 1e-4)).toBeLessThan(1e-8)
            expect(ages[0]).toBeGreaterThanOrEqual(-1e-12)
            expect(ages[0]).toBeLessThan(1e-4 + 1e-8)
            expect(ages[ages.length - 1]).toBeLessThanOrEqual(step.dt + 1e-12)
            expect(ages[ages.length - 1]).toBeGreaterThan(step.dt - 1e-4 - 1e-8)
        }
        expect(measured).toBeGreaterThan(5)
        expect(run.instants).toHaveLength(5000)
    })
})

describe('a burst repeated with no gap', () => {
    // By definition this one depends on the steps: a cycle that closes and reopens in the same instant can only
    // give one burst a step, or it would never leave the step. What it must not do is skip steps.
    test.each(SERIES)('%s: one burst every step, for as many steps as there are bursts', (_name, steps) => {
        const run = observe({ emission: { count: 2 }, playback: { repeat: 9, interval: 0 } }, steps)
        const perStep = run.steps.map((step) => step.ages.length)
        expect(perStep.slice(0, 10)).toEqual(Array.from({ length: 10 }, () => 2))
        expect(perStep.slice(10).every((n) => n === 0)).toBe(true)
    })
})

describe('a rate that changes between steps', () => {
    const FRAME_MS = 1000 / 60
    /** Rate, and how many steps of 1/60 s it lasts. */
    const PHASES: [number, number][] = [
        [100, 30],
        [400, 30],
        [0, 60],
        [100, 30],
    ]
    const steps = PHASES.flatMap(([, count]) => Array.from({ length: count }, () => FRAME_MS))
    const rateAt = (index: number): number => {
        let left = index
        for (const [rate, count] of PHASES) {
            if (left < count) return rate
            left -= count
        }
        return 0
    }

    const run = () =>
        observe({ emission: { rate: 100 }, maxAlive: 20_000 }, steps, (index, playback) => {
            const wanted = rateAt(index)
            if (index === 0 || wanted !== rateAt(index - 1)) {
                const view = playback.getEmitter('a')
                if (view === undefined) throw new Error('the emitter is missing')
                view.spawnRate = wanted
            }
        })

    test('each phase gives what its rate and its time say, with no backlog on the way up or after a rate of 0', () => {
        const result = run()
        const perPhase: number[] = []
        let from = 0
        for (const [, count] of PHASES) {
            perPhase.push(result.steps.slice(from, from + count).reduce((sum, step) => sum + step.ages.length, 0))
            from += count
        }
        expect(Math.abs(perPhase[0] - 50)).toBeLessThanOrEqual(1)
        expect(Math.abs(perPhase[1] - 200)).toBeLessThanOrEqual(1)
        // A rate of 0 owes nothing.
        expect(perPhase[2]).toBe(0)
        expect(Math.abs(perPhase[3] - 50)).toBeLessThanOrEqual(1)
    })

    test('the first step after a rise or after a rate of 0 holds only its own share', () => {
        const result = run()
        const dt = FRAME_MS / 1000
        const firstOf = (phase: number) =>
            result.steps[PHASES.slice(0, phase).reduce((sum, [, count]) => sum + count, 0)].ages.length
        expect(firstOf(1)).toBeLessThanOrEqual(Math.ceil(dt * 400) + 1)
        expect(firstOf(3)).toBeLessThanOrEqual(Math.ceil(dt * 100) + 1)
    })

    test('the births of each phase are spaced by the rate of that phase', () => {
        const result = run()
        const second = result.instants.filter((instant) => instant >= 0.5 && instant < 1 - EPSILON)
        for (let i = 1; i < second.length; i++) expect(Math.abs(second[i] - second[i - 1] - 1 / 400)).toBeLessThan(1e-6)
    })
})

describe('the caps of a step', () => {
    const FRAME_MS = 1000 / 60

    test('a single step of 10 000 ms at 100 000 births a second gives at most 50 000 and does not hang', () => {
        const run = observe({ emission: { rate: 100_000 }, maxAlive: 100_000 }, [10_000, FRAME_MS, FRAME_MS])
        const first = run.steps[0].ages.length
        expect(first).toBeGreaterThan(0)
        expect(first).toBeLessThanOrEqual(50_000)
        // The next normal step gives its own 1/60 s of births (1667), not the ones that were lost.
        for (const step of run.steps.slice(1)) {
            expect(step.ages.length).toBeGreaterThanOrEqual(1665)
            expect(step.ages.length).toBeLessThanOrEqual(1668)
        }
    })

    test('a burst repeated every 0.1 ms over a step of 10 000 ms is cut, and the next step does not make up for it', () => {
        const run = observe({ emission: { count: 1 }, playback: { repeat: 100_000, interval: 0.0001 } }, [
            10_000,
            FRAME_MS,
            FRAME_MS,
        ])
        const first = run.steps[0].ages.length
        expect(first).toBeGreaterThan(0)
        // 1000 cycles a step, give or take the one the cap lets through.
        expect(first).toBeLessThanOrEqual(1001)
        for (const step of run.steps.slice(1)) {
            expect(step.ages.length).toBeGreaterThanOrEqual(160)
            expect(step.ages.length).toBeLessThanOrEqual(168)
        }
    })
})
