// D08-initial-pool-above-max-alive.characterization.test.ts — D08 is the file's id.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createStage, runTrace, type Status } from './harness'
import { animation, emitter, singleLayer } from './fixtures'

export const status: Status = 'changed'

describe('[D08] initialPoolSize above maxAlive is capped to maxAlive', () => {
    beforeEach(() => expect.hasAssertions())
    afterEach(() => vi.restoreAllMocks())

    test('[D08] maxAlive 2 with initialPoolSize 5 and a burst of 5 leaves 2 alive', () => {
        const trace = runTrace(
            singleLayer({}, { emission: { count: 5 }, capacity: { maxAlive: 2, initialPoolSize: 5 } }),
            { frames: 3 },
        )
        // formerly: 5 alive
        expect(trace.last.particles).toHaveLength(2)
    })

    test('[D08] control: maxAlive 2 with no initialPoolSize keeps 2 alive out of the same burst', () => {
        const trace = runTrace(singleLayer({}, { emission: { count: 5 }, capacity: { maxAlive: 2 } }), { frames: 3 })
        expect(trace.last.particles).toHaveLength(2)
    })

    test('[D08] control: initialPoolSize equal to maxAlive keeps 2 alive', () => {
        const trace = runTrace(
            singleLayer({}, { emission: { count: 5 }, capacity: { maxAlive: 2, initialPoolSize: 2 } }),
            { frames: 3 },
        )
        expect(trace.last.particles).toHaveLength(2)
    })

    test('[D08] initialPoolSize above maxAlive warns once, with the Perseon - prefix, however many frames run', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        runTrace(singleLayer({}, { emission: { count: 5 }, capacity: { maxAlive: 2, initialPoolSize: 5 } }), {
            frames: 10,
        })
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - /)
    })

    test('[D08] playing again after the first playback finished does not warn a second time', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const stage = createStage(
            singleLayer({ lifetime: 0.1 }, { emission: { count: 5 }, capacity: { maxAlive: 2, initialPoolSize: 5 } }),
        )
        stage.play()
        stage.pump(20, 20)
        stage.play()
        stage.pump(20, 3)
        expect(warn).toHaveBeenCalledTimes(1)
    })

    test('[D08] two emitters with the same cut warn once each', () => {
        // The warning goes through the animation's diagnostics channel, keyed per emitter
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const capped = () => emitter({ emission: { count: 5 }, capacity: { maxAlive: 2, initialPoolSize: 5 } })
        runTrace(animation({ emitters: [capped(), capped()] }), { frames: 3 })
        expect(warn).toHaveBeenCalledTimes(2)
    })

    test('[D08] initialPoolSize not above maxAlive does not warn', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        runTrace(singleLayer({}, { emission: { count: 5 }, capacity: { maxAlive: 2, initialPoolSize: 2 } }), {
            frames: 3,
        })
        expect(warn).not.toHaveBeenCalled()
    })
})
