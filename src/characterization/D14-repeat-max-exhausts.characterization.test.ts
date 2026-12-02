// D14-repeat-max-exhausts.characterization.test.ts — D14 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Status } from './harness'
import { singleLayer } from './fixtures'

export const status: Status = 'changed'

/** MAX_PARAMETER_VALUE: what the editor exports as "repeat forever". */
const MAX_REPEAT = 1_000_000

/**
 * The pump (counted from 0) during which the playback reports it finished, or -1
 * if it did not within `limit`. A burst of one particle with `interval` 0 re-opens
 * once per step, so it is the counter, not the clock, that runs out. Goes
 * through `ticker.pump` directly: a snapshot per frame would make a million slow.
 */
const finishPump = (repeat: number, limit: number, deltaMS = 20): number => {
    const stage = createStage(
        singleLayer({ lifetime: 0.001 }, { emission: { count: 1 }, playback: { repeat, interval: 0 } }),
    )
    const playback = stage.play()
    let pump = 0
    let finishedAt = -1
    playback.onFinished(() => {
        finishedAt = pump
    })
    for (; pump < limit && finishedAt < 0; pump++) stage.ticker.pump(deltaMS)
    // Read before destroy(), which announces its own end with `'destroyed'`.
    const result = finishedAt
    stage.destroy()
    return result
}

describe('[D14] repeat equal to the maximum of its domain', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D14] a finite repeat finishes after 1 pump per repetition (3 → pump 3, 1000 → pump 1000)', () => {
        // formerly: 2 pumps per repetition (3 → pump 7, 1000 → pump 2001): a burst with no interval waited a
        // step between one opening and the next, and the end came a step after the last burst.
        // Derived: a burst has no length and no interval, so its cycle reopens once per step: the first burst is
        // born in pump 0 and each repetition in the next pump, the last one (the one that is repeat number
        // `repeat`) in pump `repeat`; the end is announced in the pump of the last cycle, a pump earlier than before.
        expect(finishPump(3, 100)).toBe(3)
        expect(finishPump(1000, 5000)).toBe(1000)
    })

    test('[D14] the pump of the end does not depend on the step: 30 and 60 steps a second give the same', () => {
        // The reopening is once per step, not once per fixed time, so the count of pumps is the count of repetitions.
        expect(finishPump(3, 100, 1000 / 30)).toBe(3)
        expect(finishPump(3, 100, 1000 / 60)).toBe(3)
    })

    test('[D14] repeat = MAX_PARAMETER_VALUE is infinite: the playback never finishes by repetitions', () => {
        // formerly: it finished at pump 2 000 001 (a million repetitions, 2 pumps each).
        // Bounded: 2 100 000 pumps exceed a million repetitions (2 pumps each).
        expect(finishPump(MAX_REPEAT, 2_100_000)).toBe(-1)
    }, 60_000)
})

/** A repeat that follows a source declared over [0, MAX_REPEAT]: the link reads it verbatim. */
const linkedRepeat = (value: number) =>
    singleLayer(
        { lifetime: 0.001 },
        {
            emission: { count: 1 },
            playback: {
                repeat: {
                    sourceParameterId: 'repeatSource',
                    transferFunction: {
                        points: [
                            { x: 0, y: 0 },
                            { x: MAX_REPEAT, y: MAX_REPEAT },
                        ],
                        segmentBends: [0],
                    },
                },
                interval: 0,
            },
        },
        {
            globalParameters: [
                {
                    id: 'repeatSource',
                    type: 'continuous',
                    label: 'repeatSource',
                    domain: { min: 0, max: MAX_REPEAT },
                    value,
                },
            ],
        },
    )

/** Same as `finishPump` for a Linked repeat. */
const linkedFinishPump = (value: number, limit: number): number => {
    const stage = createStage(linkedRepeat(value))
    const playback = stage.play()
    let pump = 0
    let finishedAt = -1
    playback.onFinished(() => {
        finishedAt = pump
    })
    for (; pump < limit && finishedAt < 0; pump++) stage.ticker.pump(20)
    // Read before destroy(), which announces its own end with `'destroyed'`.
    const result = finishedAt
    stage.destroy()
    return result
}

describe('[D14] repeat Linked (session nodes are evaluated in beginSession)', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D14] a Linked repeat (source 3) repeats 3 times: it finishes in pump 3, like the Fixed one', () => {
        // formerly: pump 7, like the Fixed one of the time (2 pumps per repetition).
        expect(linkedFinishPump(3, 100)).toBe(3)
    })

    test('[D14] a Linked repeat at the maximum of its domain is infinite: the playback does not finish', () => {
        expect(linkedFinishPump(MAX_REPEAT, 5000)).toBe(-1)
    })
})
