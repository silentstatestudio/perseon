// D07-sprite-long-step.characterization.test.ts — D07 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'

// formerly 'as-is' (a sprite advanced at most one frame per step)
export const status: Status = 'changed'

const sprite = (animationLoop?: boolean) => ({
    textures: ['f0', 'f1', 'f2', 'f3', 'f4', 'f5'],
    animationFPS: 10, // one frame per 100 ms
    ...(animationLoop === undefined ? {} : { animationLoop }),
})

describe('[D07] a sprite advances every frame the step covers', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D07] a 300 ms step at 10 fps shows frame 3', () => {
        // formerly: frame 1 ('f1')
        const trace = runTrace(singleLayer({ texture: sprite() }), { frames: 1, deltaMS: 300 })
        expect(trace.last.particles).toHaveLength(1)
        expect(trace.last.particles[0].texture).toBe('f3')
    })

    test('[D07] with 20 ms steps the frame follows the clock: 50 steps (1 s) at 10 fps loop back to f4', () => {
        const trace = runTrace(singleLayer({ texture: sprite() }), { frames: 50, deltaMS: 20 })
        // The clock gives 10 advances over 1 s (born on step 1): 10 mod 6 = 4.
        expect(trace.last.particles[0].texture).toBe('f4')
    })

    test('[D07] three long steps of 300 ms run the non-looping sprite to its last frame and hold it', () => {
        // formerly: [undefined, 'f1', 'f2', 'f3'] (one frame per step)
        const trace = runTrace(singleLayer({ texture: sprite(false) }), { frames: 3, deltaMS: 300 })
        const sources = trace.frames.map((frame) => frame.particles[0]?.texture)
        expect(sources).toEqual([undefined, 'f3', 'f5', 'f5'])
    })
})
