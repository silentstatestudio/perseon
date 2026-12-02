// D26-pool-keeps-changes-and-listeners.characterization.test.ts — D26 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Status } from './harness'
import { animation, emitter, layer } from './fixtures'
import { patchAnimation, readParameter, setParameter, subscribe } from './surface'

export const status: Status = 'changed'

// A one-shot of one still particle that lives 0.1 s, with a root knob of 0.2.
const config = () =>
    animation({
        events: ['gone'],
        globalParameters: [{ id: 'knob', type: 'continuous', label: 'Knob', domain: { min: 0, max: 1 }, value: 0.2 }],
        emitters: [
            emitter({
                emission: { count: 1 },
                particles: layer({ lifetime: 0.1, events: { gone: { particleTrigger: 'onDeath' } } }),
            }),
        ],
    })

describe('[D26] a playback back from the pool starts from the data and the declared listeners', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D26] a gravity patch does not survive the trip through the pool and does not act on the next play', () => {
        const stage = createStage(config())
        const first = stage.play()
        patchAnimation(first, { externalForces: { gravity: 500 } })
        stage.pump(20, 10)

        const second = stage.play()
        // formerly: `expect(second.gravity).toBe(500)`.
        expect(second.gravity).toBe(0)

        // The particle lives 0.1 s (5 frames of 20 ms) and is not drawn on the frame it completes its life, so it is
        // read on frame 4, while it is alive (formerly it was read on frame 5).
        const particle = stage.pump(20, 4).particles[0]
        // formerly: `toBeCloseTo(50, 6)` on frame 5 (500 px/s² × 0.1 s). A patch that had survived would give
        // 500 × 4 × 0.02 s = 40 on frame 4; the declared gravity of 0 gives 0.
        expect(particle.vy).toBeCloseTo(0, 6)
    })

    test('[D26] a parameter pushed from outside goes back to the declared value', () => {
        const stage = createStage(config())
        const first = stage.play()
        expect(readParameter(first, 'knob')).toBe(0.2)
        setParameter(first, 'knob', 0.9)
        stage.pump(20, 10)

        const second = stage.play()

        // formerly: `expect(readParameter(second, 'knob')).toBe(0.9)`.
        expect(readParameter(second, 'knob')).toBe(0.2)
    })

    test('[D26] a listener subscribed in one session does not fire in the next', () => {
        const stage = createStage(config())
        const first = stage.play()
        let fired = 0
        subscribe(first, 'gone', () => fired++)

        stage.pump(20, 10)
        expect(fired).toBe(1)

        stage.play()
        stage.pump(20, 10)
        // formerly: `expect(fired).toBe(2)`.
        expect(fired).toBe(1)
    })
})
