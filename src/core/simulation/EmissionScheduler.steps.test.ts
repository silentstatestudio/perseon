import { describe, expect, test } from 'vitest'
import { EmissionScheduler } from './EmissionScheduler'
import { MAX_PARAMETER_VALUE } from '../parameters/parametersDefinitions'

/**
 * The emission scheduler counted in STEPS.
 *
 * The editor timeline draws when something is born. Its arithmetic (`reach`) has to be the real scheduler's: the
 * scheduler SUMS `dt` in floating point on every step and compares with `>=`, so `ceil(x / dt)` is not enough (with
 * Interval 0.10 at 60 Hz it gives 6 steps of pause and the engine needs 7). These tests CHARACTERIZE the engine: they
 * pass today, without touching the library, and they are the source of the figures the editor's timeline drawing is
 * held to. If the engine said something else, the editor's formula would be adjusted; never the engine.
 *
 * The `dt` is the one the editor gives the scheduler: the preview clock delivers `1000 / maxUpdateRate` ms per step,
 * the emitter's `FrameGate` divides it by 1000 and passes it unchanged to `update`.
 *
 * The harness arms the scheduler like `Emitter.begin`: parameters set, `spawn = true`, repeats loaded. A "cycle"
 * starts at the first birth after arming. Step 1 = first `update`.
 */

const stepDt = (hz: number) => 1000 / hz / 1000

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
        scheduler.update(dt)
    }
    return { births, cycleStarts }
}

/** `reach(x)`: the smallest `k >= 1` such that adding `dt` `k` times from 0, in floating point and in that order, gives `>= x`. */
const reach = (x: number, hz: number): number => {
    const dt = stepDt(hz)
    let sum = 0
    let k = 0
    do {
        sum += dt
        k += 1
    } while (sum < x)
    return k
}

const arithmetic = (from: number, by: number, count: number) =>
    Array.from({ length: count }, (_, index) => from + index * by)

describe('burst with Repeat 10 at 60 Hz: the steps of the reference figures', () => {
    const burst = (interval: number) => run({ count: 1, repeat: 10, interval }, 60, 120)

    test('Interval 0 → births at 1, 3, 5, …, 21', () => {
        expect(burst(0).cycleStarts).toEqual(arithmetic(1, 2, 11))
    })

    test('Interval 0.10 → 1, 9, 17, …, 81 (period 8, not 7: ceil(0.10 / dt) falls short)', () => {
        expect(burst(0.1).cycleStarts).toEqual(arithmetic(1, 8, 11))
    })

    test('Interval 0.15 → 1, 11, 21, …, 101', () => {
        expect(burst(0.15).cycleStarts).toEqual(arithmetic(1, 10, 11))
    })

    test('the Count 1 burst is born exactly at those steps and at no other', () => {
        const { births } = burst(0.1)
        const bornAt = births.flatMap((count, index) => (count > 0 ? [index + 1] : []))
        expect(bornAt).toEqual(arithmetic(1, 8, 11))
        expect(births.reduce((total, count) => total + count, 0)).toBe(11)
    })
})

describe('the formula: period = 1 + reach(Interval) in a burst', () => {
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
    ])('at $hz Hz with Interval $interval, every cycle falls at 1 + i · (1 + reach)', ({ hz, interval }) => {
        const period = 1 + reach(interval, hz)
        const cycles = 12
        const { cycleStarts } = run({ count: 1, repeat: cycles - 1, interval }, hz, period * cycles + 5)
        expect(cycleStarts).toEqual(arithmetic(1, period, cycles))
    })

    test('ceil(x / dt) is NOT the formula: with Interval 0.10 at 60 Hz it falls one step short', () => {
        // Why `reach` exists: the real sum of 6 steps of 1/60 does not reach 0.10 in floating point.
        expect(Math.ceil(0.1 / stepDt(60))).toBe(6)
        expect(reach(0.1, 60)).toBe(7)
    })
})

describe('at 30 Hz dt is 1000 / 30 / 1000', () => {
    test('burst, Repeat 10 and Interval 0.10: period = 1 + reach(0.10) at 30 Hz', () => {
        const period = 1 + reach(0.1, 30)
        const { cycleStarts } = run({ count: 1, repeat: 10, interval: 0.1 }, 30, 120)
        expect(cycleStarts).toEqual(arithmetic(1, period, 11))
    })

    test('the first birth is still step 1', () => {
        expect(run({ count: 1 }, 30, 5).cycleStarts).toEqual([1])
    })
})

describe('continuous with Duration + Repeat + Interval: period = reach(Duration) + reach(Interval)', () => {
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
        'at $hz Hz, Duration $duration and Interval $interval: 1 + i · (n + m) in every cycle, the last one included',
        ({ hz, duration, interval }) => {
            const period = reach(duration, hz) + reach(interval, hz)
            const cycles = 15
            // Rate = 4 × the steps per second: something is born on every step of the cycle, so the first step of a cycle shows.
            const { cycleStarts } = run(
                { rate: hz * 4, duration, repeat: cycles - 1, interval },
                hz,
                period * cycles + 10,
            )
            expect(cycleStarts).toEqual(arithmetic(1, period, cycles))
        },
    )

    test('Duration 0.10 and Interval 0.10 at 60 Hz: each cycle emits for 7 steps and is silent for another 7', () => {
        const { births } = run({ rate: 240, duration: 0.1, repeat: 1, interval: 0.1 }, 60, 40)
        const emittingSteps = births.flatMap((count, index) => (count > 0 ? [index + 1] : []))
        expect(emittingSteps).toEqual([1, 2, 3, 4, 5, 6, 7, 15, 16, 17, 18, 19, 20, 21])
    })

    test('Duration 0.30 at 60 Hz with 3 cycles: 19, 18 or 17 steps depending on the real sum, and it does not drift', () => {
        const n = reach(0.3, 60)
        expect(n).toBeGreaterThanOrEqual(18)
        expect(n).toBeLessThanOrEqual(19)
        const m = reach(0.15, 60)
        const { cycleStarts } = run({ rate: 240, duration: 0.3, repeat: 2, interval: 0.15 }, 60, 200)
        expect(cycleStarts).toEqual([1, 1 + (n + m), 1 + 2 * (n + m)])
    })
})

describe('the delay (Start Delay)', () => {
    test('Start Delay 0 → first birth at step 1', () => {
        expect(run({ count: 1, startDelay: 0 }, 60, 10).cycleStarts).toEqual([1])
    })

    test('Start Delay 0.05 → first birth at step 3 at 60 Hz and at step 2 at 30 Hz', () => {
        expect(run({ count: 1, startDelay: 0.05 }, 60, 20).cycleStarts).toEqual([3])
        expect(run({ count: 1, startDelay: 0.05 }, 30, 20).cycleStarts).toEqual([2])
    })

    test('Start Delay 0.10 → step 7 at 60 Hz (ceil would give 6): the delay uses the same sum as the pause', () => {
        expect(Math.ceil(0.1 / stepDt(60))).toBe(6)
        expect(run({ count: 1, startDelay: 0.1 }, 60, 20).cycleStarts).toEqual([7])
    })

    test.each([0.05, 0.1, 0.2, 0.25, 0.5])(
        'Start Delay %s at 60 and 30 Hz: the first birth is reach(delay)',
        (delay) => {
            for (const hz of [60, 30]) {
                expect(run({ count: 1, startDelay: delay }, hz, 80).cycleStarts).toEqual([reach(delay, hz)])
            }
        },
    )

    test('the delay is counted ONCE per session: later cycles only use Interval', () => {
        const first = reach(0.05, 60)
        const period = 1 + reach(0.1, 60)
        const { cycleStarts } = run({ count: 1, startDelay: 0.05, repeat: 3, interval: 0.1 }, 60, 80)
        expect(cycleStarts).toEqual(arithmetic(first, period, 4))
    })

    test('continuous with delay: the cycle starts at reach(delay) and the next one n + m steps later', () => {
        const first = reach(0.05, 60)
        const period = reach(0.3, 60) + reach(0.15, 60)
        const { cycleStarts } = run({ rate: 240, duration: 0.3, startDelay: 0.05, repeat: 2, interval: 0.15 }, 60, 200)
        expect(cycleStarts).toEqual(arithmetic(first, period, 3))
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
    test('a burst with Interval 0 keeps going at 1, 3, 5… without ending (5,000 steps: 2,500 pulses)', () => {
        const { cycleStarts } = run({ count: 1, repeat: MAX_PARAMETER_VALUE, interval: 0 }, 60, 5000)
        expect(cycleStarts).toHaveLength(2500)
        expect(cycleStarts[0]).toBe(1)
        expect(cycleStarts.at(-1)).toBe(4999)
    })
})

describe('the error of the LAST cycle, not only the first', () => {
    test('burst Repeat 10 and Interval 0.10: the last pulse falls at 81; the ceil formula would give 71', () => {
        const { cycleStarts } = run({ count: 1, repeat: 10, interval: 0.1 }, 60, 120)
        expect(cycleStarts.at(-1)).toBe(81)
        const withCeil = 1 + 10 * (1 + Math.ceil(0.1 / stepDt(60)))
        expect(withCeil).toBe(71)
        // The ceil error accumulates once per cycle: 10 steps by the last one.
        expect(cycleStarts.at(-1)! - withCeil).toBe(10)
    })

    test('Interval 0.15 at 60 Hz with 100 repeats: the last pulse falls at 1 + 100 · 10', () => {
        const { cycleStarts } = run({ count: 1, repeat: 100, interval: 0.15 }, 60, 1100)
        expect(cycleStarts).toHaveLength(101)
        expect(cycleStarts.at(-1)).toBe(1001)
    })
})
