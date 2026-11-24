// DX1-stale-handle.characterization.test.ts — DX1 is the file's id.
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, type Status } from './harness'
import { animation, emitter, layer } from './fixtures'

export const status: Status = 'changed'

// A one-shot of one particle that lives 0.1 s.
const oneShot = () =>
    animation({ emitters: [emitter({ emission: { count: 1 }, particles: layer({ lifetime: 0.1 }) })] })

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    // The default policy is 'warn': a late call on a dead handle says so.
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

describe('[DX1] the handle of a finished play() is dead and play() gives a new one', () => {
    test('[DX1] play() after a natural end returns a new object and the old one is not alive', () => {
        const stage = createStage(oneShot())
        const first = stage.play()
        stage.pump(20, 10)
        expect(first.isRunning).toBe(false)

        const second = stage.play()

        // formerly: `expect(second).toBe(first)` (the pool object itself).
        expect(second).not.toBe(first)
        expect(first.alive).toBe(false)
        expect(second.alive).toBe(true)
        expect(second.isRunning).toBe(true)
    })

    test('[DX1] a late stop() on the old handle is a no-op with a warning and leaves whoever owns the instance', () => {
        const stage = createStage(oneShot())
        const stale = stage.play()
        stage.pump(20, 10)

        const owner = stage.play()
        stage.pump(20, 2)
        expect(owner.isRunning).toBe(true)
        expect(stage.snapshot().particles).toHaveLength(1)

        stale.stop()

        // formerly: `owner.isRunning === false` and no particles, the late stop() stopped the new owner.
        expect(owner.isRunning).toBe(true)
        expect(stage.snapshot().particles).toHaveLength(1)
        expect(warn).toHaveBeenCalledTimes(1)
    })
})
