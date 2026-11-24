// H07-emitter-linked-runtime.characterization.test.ts — H07 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Status } from './harness'
import { singleLayer } from './fixtures'
import { setParameter } from './surface'

// Emitter Linked values and rate/duration are evaluated before the scheduler runs.
// Every case that changed carries a `Formerly` comment.
export const status: Status = 'changed'

/** Identity curve over [0, 100]: the Linked value is the source verbatim. */
const linkTo = (sourceParameterId: string) => ({
    sourceParameterId,
    transferFunction: {
        points: [
            { x: 0, y: 0 },
            { x: 100, y: 100 },
        ],
        segmentBends: [0],
    },
})

const source = (id: string, value: number) => ({
    id,
    type: 'continuous' as const,
    label: id,
    domain: { min: 0, max: 100 },
    value,
})

type Config = Parameters<typeof createStage>[0]

/** Alive count per frame and the pump the playback finished in (-1 if it did not). */
const run = (
    config: Config,
    frames: number,
    beforeFrame?: (frame: number, playback: ReturnType<ReturnType<typeof createStage>['play']>) => void,
) => {
    const stage = createStage(config)
    const playback = stage.play()
    let pump = 0
    let finishedAt = -1
    playback.onFinished(() => {
        finishedAt = pump
    })
    const alive: number[] = []
    for (; pump < frames; pump++) {
        beforeFrame?.(pump + 1, playback)
        alive.push(stage.pump(20).particles.length)
    }
    return { alive, finishedAt, playback }
}

describe('[H07] Linked emitter values while the playback runs', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H07] a Linked rate (source 50) emits and the playback keeps running, frame for frame like a Fixed rate', () => {
        const { alive, finishedAt, playback } = run(
            singleLayer(
                { lifetime: 0.1 },
                { emission: { rate: linkTo('rateSource') } },
                { globalParameters: [source('rateSource', 50)] },
            ),
            10,
        )
        const control = run(singleLayer({ lifetime: 0.1 }, { emission: { rate: 50 } }), 10)

        // formerly: alive all 0, finishedAt 0 and isRunning false.
        expect(alive.some((count) => count > 0)).toBe(true)
        expect(alive).toEqual(control.alive)
        expect(finishedAt).toBe(-1)
        expect(playback.isRunning).toBe(true)
    })

    test('[H07] a Linked rate at 0 does not exhaust the cycle: it emits as soon as the source rises', () => {
        const { alive, finishedAt } = run(
            singleLayer(
                { lifetime: 0.1 },
                { emission: { rate: linkTo('rateSource') } },
                { globalParameters: [source('rateSource', 0)] },
            ),
            10,
            (frame, playback) => {
                if (frame === 4) setParameter(playback, 'rateSource', 50)
            },
        )

        // Formerly (the source was raised on frame 1): nothing was born and finishedAt was 0.
        expect(alive.slice(0, 3)).toEqual([0, 0, 0])
        expect(alive.slice(3).some((count) => count > 0)).toBe(true)
        expect(finishedAt).toBe(-1)
    })

    test('[H07] with a duration and repeats the first cycle is not lost: the three cycles match the Fixed rate', () => {
        // Three cycles are declared (repeat 2).
        const { alive, finishedAt } = run(
            singleLayer(
                { lifetime: 0.1 },
                { emission: { rate: linkTo('rateSource'), duration: 0.2 }, playback: { repeat: 2, interval: 0.1 } },
                { globalParameters: [source('rateSource', 50)] },
            ),
            30,
        )
        const control = run(
            singleLayer(
                { lifetime: 0.1 },
                { emission: { rate: 50, duration: 0.2 }, playback: { repeat: 2, interval: 0.1 } },
            ),
            30,
        )

        // formerly: the first cycle was lost (alive[0..5] at 0), the second gave
        // [2, 3, 4, 5, 6, 5] from frame 6 and only 2 of 3 cycles emitted.
        expect(alive).toEqual(control.alive)
        expect(alive.slice(0, 6).some((count) => count > 0)).toBe(true)
        expect(finishedAt).toBe(control.finishedAt)
    })
})
