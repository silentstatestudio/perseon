// H06-rate-zero.characterization.test.ts — H06 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Status } from './harness'
import { singleLayer } from './fixtures'
import { setEmission } from './surface'

// A `rate` of 0 emits nothing; the phantom particle no longer appears.
// Every case that changed carries a `Formerly` comment.
export const status: Status = 'changed'

/** Play a config; pump `frames` frames; report the alive count per frame and the pump the playback finished in. */
const run = (
    frames: number,
    beforeFrame?: (frame: number, playback: ReturnType<ReturnType<typeof createStage>['play']>) => void,
    rate: number = 0,
) => {
    const stage = createStage(singleLayer({ lifetime: 0.1 }, { emission: { rate, count: 0 } }))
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
    return { alive, finishedAt }
}

describe('[H06] rate and count at 0 exhaust the cycle', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H06] the cycle closes on its first frame with nothing born and the playback finishes on the first pump', () => {
        const { alive, finishedAt } = run(10)

        // formerly: alive [1, 1, 1, 1, 1, 0, 0, 0, 0, 0] and finishedAt 5. A rate of 0 let
        // one particle out (the accumulator primed to Infinity was spent once).
        expect(alive).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
        expect(finishedAt).toBe(0)
    })

    test('[H06] a spawnRate set afterwards does not revive it: still no birth and it stays finished', () => {
        const { alive, finishedAt } = run(25, (frame, playback) => {
            if (frame === 3) setEmission(playback, 0, 'emission.rate', 10)
        })

        // formerly: a single particle (at most 1 alive) and finishedAt 5.
        expect(alive.every((count) => count === 0)).toBe(true)
        expect(finishedAt).toBe(0)
    })
})

describe('[H06] rate 0 raised before the first tick', () => {
    beforeEach(() => expect.hasAssertions())

    test('[H06] a spawnRate set before the first frame emits frame for frame like that rate in the config', () => {
        const raised = run(6, (frame, playback) => {
            if (frame === 1) setEmission(playback, 0, 'emission.rate', 50)
        })
        const control = run(6, undefined, 50)

        // formerly: [2, 3, 4, 5, 6, 5], the first particle born primed and each one drawn on the frame it
        // completed its life. Derived: rate 50 gives one birth per 20 ms frame (1, 2, 3 …) and a life of 0.1 s is
        // 5 frames, the last one not drawn: each particle is on screen 4 frames, so [1, 2, 3, 4, 4, 4].
        // Same as the control, with the first particle on the first frame.
        expect(raised.alive).toEqual(control.alive)
        expect(raised.alive).toEqual([1, 2, 3, 4, 4, 4])
        expect(raised.alive[0]).toBe(1)
    })
})
