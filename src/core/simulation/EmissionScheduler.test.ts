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

    // 2 updates per repetition: 2 100 000 updates are past the million repetitions a finite value would allow.
    const PAST_A_MILLION = 2_100_000

    test('repeat = MAX_PARAMETER_VALUE never reports exhausted by repetitions (burst)', () => {
        const { scheduler, spawned } = armed({ repeat: MAX_PARAMETER_VALUE, count: 1 })
        let everExhausted = false
        for (let i = 0; i < PAST_A_MILLION; i++) {
            scheduler.update(FRAME)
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
            scheduler.update(FRAME)
            if (scheduler.isExhausted) everExhausted = true
        }
        expect(everExhausted).toBe(false)
        expect(spawned()).toBeGreaterThan(MAX_PARAMETER_VALUE)
    }, 60_000)

    test('repeat = MAX_PARAMETER_VALUE - 1 is finite: it runs out', () => {
        const { scheduler, spawned } = armed({ repeat: MAX_PARAMETER_VALUE - 1, count: 1 })
        let updates = 0
        // 2 updates per repetition; bounded a little above the expected 2 000 000.
        while (!scheduler.isExhausted && updates < 2_100_000) {
            scheduler.update(FRAME)
            updates++
        }
        expect(scheduler.isExhausted).toBe(true)
        expect(spawned()).toBe(MAX_PARAMETER_VALUE)
    }, 60_000)

    test('a finite repeat still runs out after its repetitions', () => {
        const { scheduler, spawned } = armed({ repeat: 3, count: 1 })
        for (let i = 0; i < 100; i++) scheduler.update(FRAME)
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
    /** Advance `frames` frames of `FRAME` seconds. */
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
                scheduler.update(FRAME)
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

    test('with no host in the way, three cycles open and close on the same frames as always', () => {
        const machine = recorded({ ...THREE_CYCLES, emit: true })

        machine.run(100)

        expect(machine.log).toEqual([
            { frame: 0, hook: 'start' },
            { frame: 5, hook: 'stop' },
            { frame: 10, hook: 'start' },
            { frame: 15, hook: 'stop' },
            { frame: 20, hook: 'start' },
            { frame: 25, hook: 'stop' },
        ])
        expect(machine.spawned()).toBe(18)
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

        expect(() => machine.run(5)).toThrow('host listener')
        throwing = false
        expect(machine.scheduler.spawn).toBe(true)

        machine.run(100)

        // The second cycle runs its full 0.1 s and the third follows it, as without the throw.
        expect(machine.log).toEqual([
            { frame: 0, hook: 'start' },
            { frame: 5, hook: 'stop' },
            { frame: 10, hook: 'start' },
            { frame: 15, hook: 'stop' },
            { frame: 20, hook: 'start' },
            { frame: 25, hook: 'stop' },
        ])
        expect(machine.scheduler.isExhausted).toBe(true)
    })
})
