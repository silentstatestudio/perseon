import { beforeEach, describe, expect, test } from 'vitest'
import { EmissionScheduler } from './EmissionScheduler'
import { MAX_PARAMETER_VALUE } from '../parameters/parametersDefinitions'

const FRAME = 0.02

/** A scheduler armed as the emitter does: parameters set, repeats loaded, spawn on. */
const armed = (config: { repeat: number; count?: number; rate?: number; duration?: number }) => {
    let spawned = 0
    const scheduler = new EmissionScheduler({
        spawnParticle: () => {
            spawned++
        },
        onEmissionArming: () => {},
        onEmissionStarted: () => {},
        onEmissionStopped: () => {},
    })
    scheduler.spawnCount = config.count ?? 0
    scheduler.spawnRate = config.rate ?? 0
    scheduler.spawnDuration = config.duration ?? 0
    scheduler.repeat = config.repeat
    scheduler.repeatInterval = 0
    scheduler.resetRepeatsRemaining()
    scheduler.spawn = true
    return { scheduler, spawned: () => spawned }
}

describe('EmissionScheduler infinite repeat', () => {
    beforeEach(() => expect.hasAssertions())

    // A burst with no gap, or a cycle one step long with no gap, repeats once a step: 1 100 000 steps are past
    // the million repetitions a finite value would allow.
    const PAST_A_MILLION = 1_100_000

    test('repeat = MAX_PARAMETER_VALUE never reports exhausted by repetitions (burst)', () => {
        const { scheduler, spawned } = armed({ repeat: MAX_PARAMETER_VALUE, count: 1 })
        let everExhausted = false
        for (let i = 0; i < PAST_A_MILLION; i++) {
            scheduler.advance(FRAME)
            if (scheduler.isExhausted) everExhausted = true
        }
        expect(everExhausted).toBe(false)
        expect(scheduler.isExhausted).toBe(false)
        // It keeps firing: still bursting after a million repetitions.
        expect(spawned()).toBeGreaterThan(MAX_PARAMETER_VALUE + 1)
    }, 60_000)

    test('repeat = MAX_PARAMETER_VALUE never reports exhausted for a rate cycle with duration', () => {
        const { scheduler, spawned } = armed({ repeat: MAX_PARAMETER_VALUE, rate: 50, duration: 0.02 })
        let everExhausted = false
        for (let i = 0; i < PAST_A_MILLION; i++) {
            scheduler.advance(FRAME)
            if (scheduler.isExhausted) everExhausted = true
        }
        expect(everExhausted).toBe(false)
        expect(spawned()).toBeGreaterThan(MAX_PARAMETER_VALUE)
    }, 60_000)

    test('repeat = MAX_PARAMETER_VALUE - 1 is finite: it runs out', () => {
        const { scheduler, spawned } = armed({ repeat: MAX_PARAMETER_VALUE - 1, count: 1 })
        let updates = 0
        // A burst with no gap repeats once a step; bounded a little above the expected 1 000 000.
        while (!scheduler.isExhausted && updates < 1_100_000) {
            scheduler.advance(FRAME)
            updates++
        }
        expect(scheduler.isExhausted).toBe(true)
        expect(spawned()).toBe(MAX_PARAMETER_VALUE)
    }, 60_000)

    test('a finite repeat still runs out after its repetitions', () => {
        const { scheduler, spawned } = armed({ repeat: 3, count: 1 })
        for (let i = 0; i < 100; i++) scheduler.advance(FRAME)
        expect(scheduler.isExhausted).toBe(true)
        expect(spawned()).toBe(4)
    })
})

// ── Who closed the cycle ────────────────────────────────────────────────────

/** Each hook a scheduler fires, in order, with the frame it fired in. */
interface Recording {
    scheduler: EmissionScheduler
    /** `start` / `stop` per frame, `frame` counted from the first `run`. */
    log: { frame: number; hook: 'start' | 'stop' }[]
    spawned: () => number
    starts: () => number
    /** Advance `frames` steps of `FRAME` seconds. */
    run: (frames: number) => void
}

/**
 * A scheduler set up as `Emitter.begin` sets it up: parameters, repeats loaded,
 * then `spawn = emit`. The hooks record; `onStart` / `onStop` stand in for the
 * host's listeners and may throw.
 */
const recorded = (config: {
    repeat: number
    rate: number
    duration: number
    interval: number
    emit: boolean
    onStart?: () => void
    onStop?: () => void
}): Recording => {
    let spawned = 0
    let frame = 0
    const log: Recording['log'] = []
    const scheduler = new EmissionScheduler({
        spawnParticle: () => {
            spawned++
        },
        onEmissionArming: () => {},
        onEmissionStarted: () => {
            log.push({ frame, hook: 'start' })
            config.onStart?.()
        },
        onEmissionStopped: () => {
            log.push({ frame, hook: 'stop' })
            config.onStop?.()
        },
    })
    scheduler.spawnRate = config.rate
    scheduler.spawnDuration = config.duration
    scheduler.repeat = config.repeat
    scheduler.repeatInterval = config.interval
    scheduler.reset()
    scheduler.spawn = config.emit
    scheduler.resetRepeatsRemaining()
    return {
        scheduler,
        log,
        spawned: () => spawned,
        starts: () => log.filter(({ hook }) => hook === 'start').length,
        run: (frames) => {
            for (let i = 0; i < frames; i++) {
                frame += 1
                scheduler.advance(FRAME)
            }
        },
    }
}

/** 0.1 s of emission, 0.1 s of gap, three cycles: 5 frames of 0.02 s each. */
const THREE_CYCLES = { repeat: 2, rate: 50, duration: 0.1, interval: 0.1 }

describe('EmissionScheduler re-arms only a cycle it closed itself', () => {
    beforeEach(() => expect.hasAssertions())

    test('never opened: with repeats pending it stays closed and births nothing', () => {
        const machine = recorded({ ...THREE_CYCLES, emit: false })

        machine.run(100)

        expect(machine.scheduler.spawn).toBe(false)
        expect(machine.spawned()).toBe(0)
        expect(machine.log).toEqual([])
    })

    test('with no host in the way, three cycles open and close at their instants', () => {
        const machine = recorded({ ...THREE_CYCLES, emit: true })

        machine.run(100)

        // A cycle opens at the end of its gap (0.2 s, 0.4 s), and an instant on the end of a step belongs to the
        // next one: the end of frame 10 is the start of frame 11. A cycle closes at the end of its duration.
        expect(machine.log).toEqual([
            { frame: 0, hook: 'start' },
            { frame: 5, hook: 'stop' },
            { frame: 11, hook: 'start' },
            { frame: 15, hook: 'stop' },
            { frame: 21, hook: 'start' },
            { frame: 25, hook: 'stop' },
        ])
        // A cycle of duration D at rate R gives D·R particles: 0.1 s × 50 = 5 a cycle, 15 over the three.
        expect(machine.spawned()).toBe(15)
        expect(machine.scheduler.isExhausted).toBe(true)
    })

    test('closed by the host mid-cycle: it does not reopen, nor spend a repeat', () => {
        const machine = recorded({ ...THREE_CYCLES, emit: true })
        machine.run(2)

        machine.scheduler.spawn = false
        const before = machine.spawned()
        machine.run(100)

        expect(machine.scheduler.spawn).toBe(false)
        expect(machine.spawned()).toBe(before)
        expect(machine.starts()).toBe(1)
        expect(machine.scheduler.isExhausted).toBe(false)

        // Opened again, it emits, and both repeats are still there to run.
        machine.scheduler.spawn = true
        machine.run(100)
        expect(machine.spawned()).toBeGreaterThan(before)
        expect(machine.starts()).toBe(4)
        expect(machine.scheduler.isExhausted).toBe(true)
    })

    test('closed by the host in the gap between repeats: it does not reopen', () => {
        const machine = recorded({ ...THREE_CYCLES, emit: true })
        // Past the end of the first cycle (frame 5), inside the gap.
        machine.run(7)
        expect(machine.scheduler.spawn).toBe(false)

        machine.scheduler.spawn = false
        machine.run(100)

        expect(machine.scheduler.spawn).toBe(false)
        expect(machine.starts()).toBe(1)
        expect(machine.scheduler.isExhausted).toBe(false)
    })

    test('a reset forgets that the machine closed the last cycle', () => {
        const machine = recorded({ ...THREE_CYCLES, emit: true })
        machine.run(100)
        expect(machine.scheduler.isExhausted).toBe(true)

        // `Emitter.begin(false)` also writes `spawn = false`; the reset alone has to be enough.
        machine.scheduler.reset()
        machine.scheduler.resetRepeatsRemaining()
        const before = machine.spawned()
        machine.run(100)

        expect(machine.scheduler.spawn).toBe(false)
        expect(machine.spawned()).toBe(before)
    })

    test('opened by the host in the gap between repeats, the repeats still follow its cycle', () => {
        const machine = recorded({ ...THREE_CYCLES, emit: true })
        machine.run(7)
        machine.scheduler.spawn = true

        machine.run(100)

        // The host's cycle spends no repeat: both still run after it.
        expect(machine.starts()).toBe(4)
        expect(machine.scheduler.isExhausted).toBe(true)
    })

    test('a stop listener that throws on the last cycle still leaves the machine exhausted', () => {
        const machine = recorded({
            ...THREE_CYCLES,
            repeat: 0,
            emit: true,
            onStop: () => {
                throw new Error('host listener')
            },
        })

        expect(() => machine.run(5)).toThrow('host listener')

        expect(machine.scheduler.spawn).toBe(false)
        expect(machine.scheduler.isExhausted).toBe(true)
    })

    test('a stop listener that throws on a middle cycle does not cost the repeats', () => {
        let throwing = true
        const machine = recorded({
            ...THREE_CYCLES,
            emit: true,
            onStop: () => {
                if (throwing) throw new Error('host listener')
            },
        })

        expect(() => machine.run(5)).toThrow('host listener')
        throwing = false
        machine.run(100)

        expect(machine.starts()).toBe(3)
        expect(machine.scheduler.isExhausted).toBe(true)
    })

    test('a start listener that throws on a re-arm leaves the cycle fully armed', () => {
        let throwing = false
        const machine = recorded({
            ...THREE_CYCLES,
            emit: true,
            onStart: () => {
                if (throwing) throw new Error('host listener')
            },
        })
        machine.run(5)
        throwing = true

        // The second cycle opens in frame 11.
        expect(() => machine.run(6)).toThrow('host listener')
        throwing = false
        expect(machine.scheduler.spawn).toBe(true)

        machine.run(100)

        // The throw breaks frame 11 at the instant the cycle opens, so the rest of that step is lost to the
        // machine; the second cycle still runs its full 0.1 s, from frame 12, and the third follows it.
        expect(machine.log).toEqual([
            { frame: 0, hook: 'start' },
            { frame: 5, hook: 'stop' },
            { frame: 11, hook: 'start' },
            { frame: 16, hook: 'stop' },
            { frame: 22, hook: 'start' },
            { frame: 26, hook: 'stop' },
        ])
        expect(machine.scheduler.isExhausted).toBe(true)
    })
})

// ── The end of a step ───────────────────────────────────────────────────────

describe('EmissionScheduler births nothing at the very end of a step', () => {
    beforeEach(() => expect.hasAssertions())

    /**
     * A rate whose births fall exactly on the ends of the steps. Every birth is handed with an age in (0, step]:
     * one whose instant is the end of a step belongs to the next one, as its start, with the whole step as age.
     */
    test.each([
        [50, 0.02],
        [600, 1 / 60],
    ])('%d a second in steps of %f s: no age of 0, and every instant k / rate', (rate, step) => {
        const STEPS = 60
        const instants: number[] = []
        let elapsed = 0
        const scheduler: EmissionScheduler = new EmissionScheduler({
            spawnParticle: () => {
                const age = scheduler.birthAge
                expect(age).toBeGreaterThan(0)
                expect(age).toBeLessThanOrEqual(step + 1e-12)
                instants.push(elapsed + step - age)
            },
            onEmissionArming: () => {},
            onEmissionStarted: () => {},
            onEmissionStopped: () => {},
        })
        scheduler.spawnRate = rate
        scheduler.resetRepeatsRemaining()
        scheduler.spawn = true
        for (let i = 0; i < STEPS; i++) {
            scheduler.advance(step)
            elapsed += step
        }

        // Born in [0, STEPS · step): the one on the end of the last step is still due.
        const expected = Math.round(STEPS * step * rate)
        expect(instants).toHaveLength(expected)
        instants.forEach((instant, k) => expect(Math.abs(instant - k / rate)).toBeLessThan(1e-9))
    })
})

// ── A listener that reaches back into the machine ───────────────────────────

describe('EmissionScheduler when a listener changes the emission from inside a step', () => {
    beforeEach(() => expect.hasAssertions())

    test('a stop that opens the emission again does not reopen the cycle for ever inside one step', () => {
        let births = 0
        const scheduler: EmissionScheduler = new EmissionScheduler({
            spawnParticle: () => {
                births++
                // A runaway machine would never leave `advance`: it is cut here instead.
                if (births > 1000) throw new Error('runaway')
            },
            onEmissionArming: () => {},
            onEmissionStarted: () => {},
            onEmissionStopped: () => {
                scheduler.spawn = true
            },
        })
        scheduler.spawnCount = 3
        scheduler.repeat = MAX_PARAMETER_VALUE
        scheduler.repeatInterval = 0.1
        scheduler.resetRepeatsRemaining()
        scheduler.spawn = true

        for (let i = 0; i < 10; i++) {
            const before = births
            scheduler.advance(FRAME)
            // One burst a step at most.
            expect(births - before).toBeLessThanOrEqual(3)
        }
        expect(births).toBeGreaterThan(0)
    })

    test('the same for a rate cycle that runs its duration out', () => {
        let births = 0
        const scheduler: EmissionScheduler = new EmissionScheduler({
            spawnParticle: () => {
                births++
                if (births > 1000) throw new Error('runaway')
            },
            onEmissionArming: () => {},
            onEmissionStarted: () => {},
            onEmissionStopped: () => {
                scheduler.spawn = true
            },
        })
        scheduler.spawnRate = 100
        scheduler.spawnDuration = 0.05
        scheduler.repeat = MAX_PARAMETER_VALUE
        scheduler.repeatInterval = 0.1
        scheduler.resetRepeatsRemaining()
        scheduler.spawn = true

        for (let i = 0; i < 10; i++) scheduler.advance(FRAME)
        expect(births).toBeGreaterThan(0)
    })

    test('a birth that closes the emission on the third of ten leaves the other seven unborn', () => {
        let births = 0
        const scheduler: EmissionScheduler = new EmissionScheduler({
            spawnParticle: () => {
                births++
                if (births === 3) scheduler.spawn = false
            },
            onEmissionArming: () => {},
            onEmissionStarted: () => {},
            onEmissionStopped: () => {},
        })
        scheduler.spawnRate = 500
        scheduler.resetRepeatsRemaining()
        scheduler.spawn = true

        // 500 a second over 20 ms: ten births, the first at the start.
        scheduler.advance(0.02)
        expect(births).toBe(3)
    })

    test('a birth that closes a burst on its second particle leaves the rest of the burst unborn', () => {
        let births = 0
        const scheduler: EmissionScheduler = new EmissionScheduler({
            spawnParticle: () => {
                births++
                if (births === 2) scheduler.spawn = false
            },
            onEmissionArming: () => {},
            onEmissionStarted: () => {},
            onEmissionStopped: () => {},
        })
        scheduler.spawnCount = 10
        scheduler.resetRepeatsRemaining()
        scheduler.spawn = true

        scheduler.advance(FRAME)
        expect(births).toBe(2)
    })

    test('a birth that runs a step of its own does not change the age of the births that follow it', () => {
        const outer: number[] = []
        const nested: number[] = []
        let inside = false
        const scheduler: EmissionScheduler = new EmissionScheduler({
            spawnParticle: () => {
                const age = scheduler.birthAge
                if (inside) {
                    nested.push(age)
                    return
                }
                outer.push(age)
                if (outer.length === 1) {
                    inside = true
                    scheduler.advance(0.001)
                    inside = false
                }
            },
            onEmissionArming: () => {},
            onEmissionStarted: () => {},
            onEmissionStopped: () => {},
        })
        scheduler.spawnRate = 500
        scheduler.resetRepeatsRemaining()
        scheduler.spawn = true

        scheduler.advance(0.02)
        expect(outer).toHaveLength(10)
        // The births of the outer step are 2 ms apart, the first of them a whole step old; the nested step is
        // 1 ms long, so none of its ages may reach an outer birth.
        outer.forEach((age, n) => expect(Math.abs(age - (0.02 - n * 0.002))).toBeLessThan(1e-9))
        nested.forEach((age) => expect(age).toBeLessThanOrEqual(0.001 + 1e-12))
    })
})

describe('EmissionScheduler bounds the age of every birth to (0, step]', () => {
    beforeEach(() => expect.hasAssertions())

    test('a duration that ends a fraction of a nanosecond after the end of the step, with an instant between', () => {
        const STEP = 0.02
        const ages: number[] = []
        const scheduler: EmissionScheduler = new EmissionScheduler({
            spawnParticle: () => ages.push(scheduler.birthAge),
            onEmissionArming: () => {},
            onEmissionStarted: () => {},
            onEmissionStopped: () => {},
        })
        // The second instant falls 0.3 ns past the end of the step, inside the 0.5 ns the duration goes on for.
        scheduler.spawnRate = 1 / (STEP + 3e-10)
        scheduler.spawnDuration = STEP + 5e-10
        scheduler.repeat = 0
        scheduler.resetRepeatsRemaining()
        scheduler.spawn = true

        scheduler.advance(STEP)
        expect(ages.length).toBeGreaterThan(1)
        ages.forEach((age) => {
            expect(age).toBeGreaterThan(0)
            expect(age).toBeLessThanOrEqual(STEP)
        })
    })

    test.each([
        [60, 1 / 60],
        [37, 1 / 144],
        [100, 1 / 30],
    ])('rate %d in steps of %f s: every age in (0, step]', (rate, step) => {
        let low = Infinity
        let high = 0
        const scheduler: EmissionScheduler = new EmissionScheduler({
            spawnParticle: () => {
                low = Math.min(low, scheduler.birthAge)
                high = Math.max(high, scheduler.birthAge)
            },
            onEmissionArming: () => {},
            onEmissionStarted: () => {},
            onEmissionStopped: () => {},
        })
        scheduler.spawnRate = rate
        scheduler.resetRepeatsRemaining()
        scheduler.spawn = true
        for (let i = 0; i < 5000; i++) scheduler.advance(step)
        expect(low).toBeGreaterThan(0)
        expect(high).toBeLessThanOrEqual(step)
    })
})

describe('EmissionScheduler over a long session', () => {
    beforeEach(() => expect.hasAssertions())

    const born = (rate: number, step: number, steps: number): number => {
        let births = 0
        const scheduler = new EmissionScheduler({
            spawnParticle: () => {
                births++
            },
            onEmissionArming: () => {},
            onEmissionStarted: () => {},
            onEmissionStopped: () => {},
        })
        scheduler.spawnRate = rate
        scheduler.resetRepeatsRemaining()
        scheduler.spawn = true
        for (let i = 0; i < steps; i++) scheduler.advance(step)
        return births
    }

    test('200 000 steps of 1/60 s at a rate of 60 give exactly 200 000 births', () => {
        // Instants k / 60 below 200 000 / 60 s: k = 0 … 199 999.
        expect(born(60, 1 / 60, 200_000)).toBe(200_000)
    })

    test('200 000 steps of 1/144 s at a rate of 37 give the births the count says', () => {
        // The session lasts 200 000 / 144 s, and the instants are k / 37 for k = 0, 1, 2 …, so the births are the
        // k with k < 37 · 200 000 / 144 = 51 388.88…: k = 0 … 51 388, that is floor(51 388.88…) + 1 births.
        expect(born(37, 1 / 144, 200_000)).toBe(51_389)
    })
})
