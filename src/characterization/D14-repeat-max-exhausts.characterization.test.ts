// D14-repeat-max-exhausts.characterization.test.ts — D14 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Status } from './harness'
import { singleLayer } from './fixtures'

export const status: Status = 'changed'

/** MAX_PARAMETER_VALUE: what the editor exports as "repeat forever". */
const MAX_REPEAT = 1_000_000

/**
 * The pump (counted from 0) during which the playback reports it finished, or -1
 * if it did not within `limit`. A burst of one particle with `interval` 0 re-arms
 * every other frame, so it is the counter, not the clock, that runs out. Goes
 * through `ticker.pump` directly: a snapshot per frame would make a million slow.
 */
const finishPump = (repeat: number, limit: number): number => {
    const stage = createStage(
        singleLayer({ lifetime: 0.001 }, { emission: { count: 1 }, playback: { repeat, interval: 0 } }),
    )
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

describe('[D14] repeat equal to the maximum of its domain', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D14] a finite repeat finishes after 2 pumps per repetition (3 → pump 7, 1000 → pump 2001)', () => {
        expect(finishPump(3, 100)).toBe(7)
        expect(finishPump(1000, 5000)).toBe(2001)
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

    test('[D14] a Linked repeat (source 3) repeats 3 times: it finishes in pump 7, like the Fixed one', () => {
        expect(linkedFinishPump(3, 100)).toBe(7)
    })

    test('[D14] a Linked repeat at the maximum of its domain is infinite: the playback does not finish', () => {
        expect(linkedFinishPump(MAX_REPEAT, 5000)).toBe(-1)
    })
})
