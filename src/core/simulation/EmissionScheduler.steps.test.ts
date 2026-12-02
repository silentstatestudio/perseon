import { describe, expect, test } from 'vitest'
import { EmissionScheduler } from './EmissionScheduler'
import { MAX_PARAMETER_VALUE } from '../parameters/parametersDefinitions'

/**
 * The emission scheduler counted in STEPS: at a given step rate, in which step is each birth, and in which step does
 * each cycle start.
 *
 * Applications that draw when something is born (a timeline, for one) need the engine's own figures. The scheduler
 * hands every birth out at its exact instant of the animation's time, so the step in which it shows is read off that
 * instant, with no counting of steps and no rounding of the declaration:
 *
 *   - The instant of every event comes from the declaration alone. A cycle opens at `startDelay + i · (duration +
 *     repeatInterval)`; inside a cycle at rate R the k-th particle is born `k / R` seconds after the opening, and the
 *     cycle gives exactly `duration · R` of them (the one that would fall on the end of the duration is not of the
 *     cycle). A burst gives all its particles at the instant its cycle opens, and a burst's cycle has no length, so it
 *     reopens every `repeatInterval`. A burst with no interval has no instant to reopen at: it reopens once per step,
 *     at the start of each.
 *   - A step spans `[(n − 1) / hz, n / hz)`: the instant `t` shows in step `⌊t · hz⌋ + 1`. That is the edge rule: no
 *     birth is ever handed out with an age of 0, so an instant that falls exactly on the end of a step belongs to the
 *     next one, as its start (an interval of 0.10 s at 60 Hz is the end of step 6: its burst is born in step 7).
 *   - The scheduler adds the steps up in floating point, and so does the product `t · hz` carry its own rounding, so an
 *     exact multiple can come out a hair either side of the whole number. `stepOf` reads both sides of that hair as
 *     the engine does, with the engine's own tolerance of a nanosecond; nothing wider.
 *
 * These tests CHARACTERIZE the engine: each figure is derived from that rule, written next to the expectation, and
 * never recorded from a run. The `dt` is the one a host gives the scheduler: `1000 / hz / 1000` seconds a step. Where a
 * figure differs from what the scheduler gave when it counted steps and rounded each pause up to a whole number of
 * them, a `formerly:` note says what it was and why it moved.
 *
 * The harness arms the scheduler like an emitter starting a session: parameters set, `spawn = true`, repeats loaded.
 * A "cycle" starts at the first birth after arming. Step 1 = first `advance`.
 */

const stepDt = (hz: number) => 1000 / hz / 1000

/** The scheduler's own tolerance on instants, in seconds. */
const TOLERANCE_SECONDS = 1e-9

/** The step in which an instant shows: `⌊t · hz⌋ + 1`, with an exact end of step belonging to the next one. */
const stepOf = (instant: number, hz: number): number => Math.floor((instant + TOLERANCE_SECONDS) * hz) + 1

type Config = {
    count?: number
    rate?: number
    duration?: number
    startDelay?: number
    repeat?: number
    interval?: number
}

type Run = {
    /** Particles born on each step (index 0 = step 1). */
    births: number[]
    /** Step of the first birth of each cycle. */
    cycleStarts: number[]
}

const run = (config: Config, hz: number, steps: number): Run => {
    const dt = stepDt(hz)
    let step = 0
    let armed = false
    const births: number[] = []
    const cycleStarts: number[] = []
    const scheduler = new EmissionScheduler({
        spawnParticle: () => {
            births[step - 1] = (births[step - 1] ?? 0) + 1
            if (armed) {
                armed = false
                cycleStarts.push(step)
            }
        },
        onEmissionArming: () => {},
        onEmissionStarted: () => {
            armed = true
        },
        onEmissionStopped: () => {},
    })
    scheduler.spawnCount = config.count ?? 0
    scheduler.spawnRate = config.rate ?? 0
    scheduler.spawnDuration = config.duration ?? 0
    scheduler.startDelay = config.startDelay ?? 0
    scheduler.repeat = config.repeat ?? 0
    scheduler.repeatInterval = config.interval ?? 0
    scheduler.spawn = true
    scheduler.resetRepeatsRemaining()
    for (step = 1; step <= steps; step++) {
        births[step - 1] ??= 0
        scheduler.advance(dt)
    }
    return { births, cycleStarts }
}

/**
 * The same figures derived from the declaration alone, with no scheduler in it: the instant of every birth by the
 * rule of the header, then the step each one shows in. Covers a burst (`count`) or a rate with or without a duration,
 * with a start delay and repeats; a burst with no interval reopens once per step, and only without a delay.
 */
const derive = (config: Config, hz: number, steps: number): Run => {
    const horizon = steps / hz
    const delay = config.startDelay ?? 0
    const interval = config.interval ?? 0
    const duration = config.duration ?? 0
    const rate = config.rate ?? 0
    const count = config.count ?? 0
    const births: number[] = Array.from({ length: steps }, () => 0)
    const cycleStarts: number[] = []
    const bornAt = (instant: number): number => {
        const step = stepOf(instant, hz)
        if (step <= steps) births[step - 1] += 1
        return step
    }
    // Only a cycle with an end repeats: a rate with no duration is one cycle forever.
    const finite = count > 0 || duration > 0
    const cycles = finite ? (config.repeat ?? 0) + 1 : 1
    for (let i = 0; i < cycles; i++) {
        if (count > 0) {
            const start = interval > 0 ? delay + i * interval : i / hz
            if (start >= horizon) break
            const first = stepOf(start, hz)
            for (let n = 0; n < count; n++) bornAt(start)
            if (first <= steps) cycleStarts.push(first)
        } else if (rate > 0) {
            const start = delay + i * (duration + interval)
            if (start >= horizon) break
            const own = duration > 0 ? Math.ceil(duration * rate - TOLERANCE_SECONDS) : Infinity
            for (let k = 0; k < own && start + k / rate < horizon; k++) {
                const step = bornAt(start + k / rate)
                if (k === 0 && step <= steps) cycleStarts.push(step)
            }
        }
    }
    return { births, cycleStarts }
}

const arithmetic = (from: number, by: number, count: number) =>
    Array.from({ length: count }, (_, index) => from + index * by)

describe('burst with Repeat 10 at 60 Hz: the steps of the reference figures', () => {
    const burst = (interval: number) => run({ count: 1, repeat: 10, interval }, 60, 120)

    test('Interval 0 → births at 1, 2, 3, …, 11', () => {
        // The cycle has no length and no gap, so it reopens once per step, at the start of each.
        // formerly: 1, 3, 5, …, 21: a burst was born one step after its cycle opened, so each took two steps.
        expect(burst(0).cycleStarts).toEqual(arithmetic(1, 1, 11))
        expect(derive({ count: 1, repeat: 10, interval: 0 }, 60, 120).cycleStarts).toEqual(arithmetic(1, 1, 11))
    })

    test('Interval 0.10 → 1, 7, 13, …, 61 (period 6: 0.10 s is exactly six steps of 1/60)', () => {
        // Instants 0, 0.1, 0.2…: each is an exact end of step 6, 12, 18…, which belongs to the step after.
        // formerly: 1, 9, 17, …, 81 (period 8): the pause was rounded up to 7 steps, and the burst waited one more.
        expect(burst(0.1).cycleStarts).toEqual(arithmetic(1, 6, 11))
        expect(derive({ count: 1, repeat: 10, interval: 0.1 }, 60, 120).cycleStarts).toEqual(arithmetic(1, 6, 11))
    })

    test('Interval 0.15 → 1, 10, 19, …, 91', () => {
        // 0.15 s is exactly nine steps of 1/60: the i-th burst is at 9·i steps, so in step 9·i + 1.
        // formerly: 1, 11, 21, …, 101 (period 10): the pause was rounded up to 9 steps, and the burst waited one more.
        expect(burst(0.15).cycleStarts).toEqual(arithmetic(1, 9, 11))
        expect(derive({ count: 1, repeat: 10, interval: 0.15 }, 60, 120).cycleStarts).toEqual(arithmetic(1, 9, 11))
    })

    test('the Count 1 burst is born exactly at those steps and at no other', () => {
        const { births } = burst(0.1)
        const bornAt = births.flatMap((count, index) => (count > 0 ? [index + 1] : []))
        // formerly: 1, 9, 17, …, 81, for the same cause as the Interval 0.10 case above.
        expect(bornAt).toEqual(arithmetic(1, 6, 11))
        expect(births.reduce((total, count) => total + count, 0)).toBe(11)
    })
})

describe('the formula: cycle i of a burst falls at the instant i · Interval, in step ⌊i · Interval · hz⌋ + 1', () => {
    // With no Interval a burst reopens once per step: cycle i is in step i + 1.
    const burstStep = (i: number, interval: number, hz: number) => (interval === 0 ? i + 1 : stepOf(i * interval, hz))

    test.each([
        { hz: 60, interval: 0 },
        { hz: 60, interval: 0.1 },
        { hz: 60, interval: 0.15 },
        { hz: 60, interval: 0.2 },
        { hz: 60, interval: 0.3 },
        { hz: 60, interval: 0.5 },
        { hz: 60, interval: 1 },
        { hz: 30, interval: 0 },
        { hz: 30, interval: 0.1 },
        { hz: 30, interval: 0.15 },
        { hz: 30, interval: 0.2 },
        { hz: 30, interval: 0.3 },
        { hz: 30, interval: 1 },
    ])('at $hz Hz with Interval $interval, every cycle falls at ⌊i · Interval · hz⌋ + 1', ({ hz, interval }) => {
        // formerly: a fixed period of 1 + reach(Interval) steps, where reach rounded the pause up to a whole number of
        // steps (at 60 Hz: 2, 8, 10, 14, 19, 32, 61 steps for 0, 0.1, 0.15, 0.2, 0.3, 0.5, 1 s; now 1, 6, 9, 12, 18, 30,
        // 60). The instant is not rounded now, so at 30 Hz a pause of 0.15 s is four and a half steps and the cycles
        // alternate between four and five steps apart instead of keeping a period.
        const cycles = 12
        const expected = Array.from({ length: cycles }, (_, i) => burstStep(i, interval, hz))
        const steps = expected[cycles - 1] + 5
        const { cycleStarts } = run({ count: 1, repeat: cycles - 1, interval }, hz, steps)
        expect(cycleStarts).toEqual(expected)
        expect(derive({ count: 1, repeat: cycles - 1, interval }, hz, steps).cycleStarts).toEqual(expected)
    })

    test('rounding the pause up to whole steps is NOT the formula: 0.10 s at 60 Hz ends exactly on the end of step 6', () => {
        // formerly: the test showed that ceil(Interval / dt) fell one step short of the sum the scheduler made (6 against
        // 7). The scheduler no longer sums steps: the instant 0.10 s is exactly the end of step 6, where nothing is born
        // (it would have no age), so the second burst is the first thing of step 7.
        expect(Math.ceil(0.1 * 60)).toBe(6)
        expect(stepOf(0.1, 60)).toBe(7)
        expect(run({ count: 1, repeat: 1, interval: 0.1 }, 60, 20).cycleStarts).toEqual([1, 7])
    })
})

describe('at 30 Hz dt is 1000 / 30 / 1000', () => {
    test('burst, Repeat 10 and Interval 0.10: cycle i falls at step ⌊3·i⌋ + 1', () => {
        // 0.10 s is exactly three steps of 1/30: the i-th burst is at 3·i steps, so in step 3·i + 1.
        // formerly: 1, 5, 9, …, 41 (period 1 + reach(0.10) = 4): the pause was rounded up to 3 steps, and one more waited.
        const { cycleStarts } = run({ count: 1, repeat: 10, interval: 0.1 }, 30, 120)
        expect(cycleStarts).toEqual(arithmetic(1, 3, 11))
    })

    test('the first birth is still step 1', () => {
        expect(run({ count: 1 }, 30, 5).cycleStarts).toEqual([1])
    })
})

describe('continuous with Duration + Repeat + Interval: cycle i opens at i · (Duration + Interval)', () => {
    test.each([
        { hz: 60, duration: 0.1, interval: 0 },
        { hz: 60, duration: 0.1, interval: 0.1 },
        { hz: 60, duration: 0.1, interval: 0.15 },
        { hz: 60, duration: 0.3, interval: 0 },
        { hz: 60, duration: 0.3, interval: 0.1 },
        { hz: 60, duration: 0.3, interval: 0.15 },
        { hz: 30, duration: 0.1, interval: 0.1 },
        { hz: 30, duration: 0.3, interval: 0.15 },
    ])(
        'at $hz Hz, Duration $duration and Interval $interval: cycle i starts in step ⌊i · (Duration + Interval) · hz⌋ + 1',
        ({ hz, duration, interval }) => {
            // formerly: a fixed period of reach(Duration) + reach(Interval) steps, each rounded up on its own (at 60 Hz
            // for 0.1 + 0.1: 14 steps, now 12; for 0.3 + 0.15: 27, now 27 as both are whole numbers of steps there).
            const cycles = 15
            const expected = Array.from({ length: cycles }, (_, i) => stepOf(i * (duration + interval), hz))
            const steps = expected[cycles - 1] + 10
            // Rate = 4 × the steps per second: something is born on every step of the cycle, so the first step of a cycle shows.
            const { cycleStarts } = run({ rate: hz * 4, duration, repeat: cycles - 1, interval }, hz, steps)
            expect(cycleStarts).toEqual(expected)
            expect(derive({ rate: hz * 4, duration, repeat: cycles - 1, interval }, hz, steps).cycleStarts).toEqual(
                expected,
            )
        },
    )

    test('Duration 0.10 and Interval 0.10 at 60 Hz: each cycle emits for 6 steps and is silent for another 6', () => {
        const { births } = run({ rate: 240, duration: 0.1, repeat: 1, interval: 0.1 }, 60, 40)
        const emittingSteps = births.flatMap((count, index) => (count > 0 ? [index + 1] : []))
        // Cycle 0: births at k / 240 for k < 24 (0.0958 s the last), steps 1 to 6; the 0.10 s that ends it is the start of
        // step 7, which belongs to the gap. Cycle 1 opens at 0.20 s, the start of step 13, and emits through step 18.
        // formerly: [1…7, 15…21]: the scheduler emitted the step that held the end of the duration in full, and rounded
        // the 0.10 s of the gap up to 7 steps.
        expect(emittingSteps).toEqual([1, 2, 3, 4, 5, 6, 13, 14, 15, 16, 17, 18])
        expect(derive({ rate: 240, duration: 0.1, repeat: 1, interval: 0.1 }, 60, 40).births).toEqual(births)
    })

    test('Duration 0.30 at 60 Hz with 3 cycles: 18 steps of emission and 27 between openings, and it does not drift', () => {
        // 0.30 s is exactly 18 steps, so a cycle emits through step 18 (its last birth, at 71 / 240 s, is in it); with
        // the 0.15 s gap (9 steps) the openings are 27 steps apart: steps 1, 28 and 55.
        // formerly: the same 1, 28, 55 (n + m = 27 from the floating-point sum of the steps), but the test only bounded n
        // between 18 and 19; the emitting steps are new, and come from the instants of the births.
        const { births, cycleStarts } = run({ rate: 240, duration: 0.3, repeat: 2, interval: 0.15 }, 60, 200)
        expect(cycleStarts).toEqual([1, 28, 55])
        const emittingSteps = births.flatMap((count, index) => (count > 0 ? [index + 1] : []))
        expect(emittingSteps).toEqual([...arithmetic(1, 1, 18), ...arithmetic(28, 1, 18), ...arithmetic(55, 1, 18)])
    })
})

describe('the delay (Start Delay)', () => {
    test('Start Delay 0 → first birth at step 1', () => {
        expect(run({ count: 1, startDelay: 0 }, 60, 10).cycleStarts).toEqual([1])
    })

    test('Start Delay 0.05 → first birth at step 4 at 60 Hz and at step 2 at 30 Hz', () => {
        // 0.05 s is exactly three steps of 1/60, the end of step 3: the birth is the start of step 4. At 30 Hz it is
        // one and a half steps, in the middle of step 2.
        // formerly: step 3 at 60 Hz (the delay was spent as soon as the sum reached it, and the birth came out in that
        // same step with no age); step 2 at 30 Hz, unchanged.
        expect(run({ count: 1, startDelay: 0.05 }, 60, 20).cycleStarts).toEqual([4])
        expect(run({ count: 1, startDelay: 0.05 }, 30, 20).cycleStarts).toEqual([2])
    })

    test('Start Delay 0.10 → step 7 at 60 Hz: 0.10 s is the exact end of step 6, so the birth is the start of step 7', () => {
        // Same figure as the scheduler gave when it counted steps; now it comes from the edge rule, not from a sum.
        expect(Math.ceil(0.1 * 60)).toBe(6)
        expect(run({ count: 1, startDelay: 0.1 }, 60, 20).cycleStarts).toEqual([7])
    })

    test.each([0.05, 0.1, 0.2, 0.25, 0.5])(
        'Start Delay %s at 60 and 30 Hz: the first birth is in step ⌊delay · hz⌋ + 1',
        (delay) => {
            // formerly: 3 for 0.05 at 60 Hz and 3 for 0.1 at 30 Hz, one step earlier than now: the sum of steps reached
            // the delay at the end of that step and the birth came out in it; the other figures are the same as now.
            for (const hz of [60, 30]) {
                expect(run({ count: 1, startDelay: delay }, hz, 80).cycleStarts).toEqual([stepOf(delay, hz)])
            }
        },
    )

    test('the delay is counted ONCE per session: later cycles only use Interval', () => {
        // Instants 0.05, 0.15, 0.25, 0.35: the delay is in the first one only; the others are 0.10 s apart.
        // At 60 Hz they are in steps 4, 10, 16 and 22.
        // formerly: 3, 11, 19, 27 (period 8): the first from the sum of steps, and the pause rounded up to 7 steps.
        const { cycleStarts } = run({ count: 1, startDelay: 0.05, repeat: 3, interval: 0.1 }, 60, 80)
        expect(cycleStarts).toEqual([4, 10, 16, 22])
        expect(cycleStarts).toEqual([0.05, 0.15, 0.25, 0.35].map((instant) => stepOf(instant, 60)))
    })

    test('continuous with delay: the cycle starts at stepOf(delay) and the next one 27 steps later', () => {
        // Openings at 0.05, 0.50 and 0.95 s: 0.45 s apart, 27 steps of 1/60 each, so steps 4, 31 and 58.
        // formerly: 3, 30, 57 (the delay one step early, as above; period reach(0.3) + reach(0.15) = 27).
        const { cycleStarts } = run({ rate: 240, duration: 0.3, startDelay: 0.05, repeat: 2, interval: 0.15 }, 60, 200)
        expect(cycleStarts).toEqual([4, 31, 58])
        expect(cycleStarts).toEqual([0.05, 0.5, 0.95].map((instant) => stepOf(instant, 60)))
    })
})

describe('what neither repeats nor ends', () => {
    test('continuous without Duration: a single cycle, born on every step and no repeat even with Repeat and Interval', () => {
        const { births, cycleStarts } = run({ rate: 240, repeat: 5, interval: 0.1 }, 60, 200)
        expect(cycleStarts).toEqual([1])
        expect(births.every((count) => count > 0)).toBe(true)
    })

    test('burst without Repeat: a single pulse', () => {
        const { cycleStarts, births } = run({ count: 3 }, 60, 100)
        expect(cycleStarts).toEqual([1])
        expect(births.reduce((total, count) => total + count, 0)).toBe(3)
    })

    test('empty cycle (Rate 0 and Count 0): nothing is ever born', () => {
        const { births, cycleStarts } = run({ repeat: 3, interval: 0.1 }, 60, 100)
        expect(cycleStarts).toEqual([])
        expect(births.every((count) => count === 0)).toBe(true)
    })
})

describe('Repeat Fixed = MAX_PARAMETER_VALUE is infinite even with "Infinite repeat" off', () => {
    test('a burst with Interval 0 keeps going at 1, 2, 3… without ending (5,000 steps: 5,000 pulses)', () => {
        // formerly: 2,500 pulses at 1, 3, 5… up to step 4999: the burst could only reopen every other step.
        const { cycleStarts } = run({ count: 1, repeat: MAX_PARAMETER_VALUE, interval: 0 }, 60, 5000)
        expect(cycleStarts).toHaveLength(5000)
        expect(cycleStarts[0]).toBe(1)
        expect(cycleStarts.at(-1)).toBe(5000)
    })
})

describe('the error of the LAST cycle, not only the first', () => {
    test('burst Repeat 10 and Interval 0.10: the last pulse falls at 61; rounding each pause up would drift', () => {
        const { cycleStarts } = run({ count: 1, repeat: 10, interval: 0.1 }, 60, 120)
        // formerly: 81, against 71 for the ceil formula (an error of 10 steps, one per cycle).
        // Ten pauses of 0.10 s are exactly 1 s: the end of step 60, so the last burst is the start of step 61.
        expect(cycleStarts.at(-1)).toBe(61)
        // A pause rounded up to whole steps does not drift at 60 Hz (6 exactly), but at 144 Hz 0.10 s is 14.4 steps:
        // rounding up to 15 would put the last of ten at step 151; the instant 1 s is the end of step 144, so step 145.
        const fast = run({ count: 1, repeat: 10, interval: 0.1 }, 144, 300)
        expect(fast.cycleStarts.at(-1)).toBe(145)
        const withCeil = 1 + 10 * Math.ceil(0.1 * 144)
        expect(withCeil).toBe(151)
        expect(withCeil - fast.cycleStarts.at(-1)!).toBe(6)
    })

    test('Interval 0.15 at 60 Hz with 100 repeats: the last pulse falls at 1 + 100 · 9', () => {
        // formerly: 1001 (1 + 100 · 10): the pause was rounded up to 9 steps and one more was waited each time.
        const { cycleStarts } = run({ count: 1, repeat: 100, interval: 0.15 }, 60, 1100)
        expect(cycleStarts).toHaveLength(101)
        expect(cycleStarts.at(-1)).toBe(901)
    })
})
