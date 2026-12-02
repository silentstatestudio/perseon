// D07-sprite-long-step.characterization.test.ts — D07 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace, type Status } from './harness'
import { singleLayer } from './fixtures'

// formerly 'as-is' (a sprite advanced at most one frame per step)
export const status: Status = 'changed'

const sprite = (animationLoop?: boolean, animationFPS = 10) => ({
    textures: ['f0', 'f1', 'f2', 'f3', 'f4', 'f5'],
    animationFPS, // 10 fps: one frame per 100 ms
    ...(animationLoop === undefined ? {} : { animationLoop }),
})

// A step that comes in through the ticker is capped at 0.1 s (a slow frame is not played back at its full length),
// so a "long step" is at most 100 ms. The sprite shows `floor(age · fps)` frames, the age being how long the
// particle has lived at the end of the step; a particle born in a step has that step as its age (it is born at the
// opening instant, and nothing is born with an age of 0).
describe('[D07] a sprite advances every frame the step covers', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D07] a 300 ms step at 10 fps is capped at 100 ms and shows frame 1', () => {
        // formerly: frame 3 ('f3'): the whole 300 ms went into the sprite (0.3 s × 10 fps = 3).
        // Now the ticker hands the engine 0.1 s: 0.1 s × 10 fps = 1 → 'f1'.
        const trace = runTrace(singleLayer({ texture: sprite() }), { frames: 1, deltaMS: 300 })
        expect(trace.last.particles).toHaveLength(1)
        expect(trace.last.particles[0].texture).toBe('f1')
    })

    test('[D07] a 100 ms step at 30 fps advances three frames of the sprite at once: frame 3', () => {
        // The longest step the engine takes (0.1 s) × 30 fps = 3 frames: 'f3', not 'f1'.
        const trace = runTrace(singleLayer({ texture: sprite(undefined, 30) }), { frames: 1, deltaMS: 100 })
        expect(trace.last.particles).toHaveLength(1)
        expect(trace.last.particles[0].texture).toBe('f3')
    })

    test('[D07] with 20 ms steps the frame follows the clock: 50 steps (1 s) at 10 fps loop back to f4', () => {
        const trace = runTrace(singleLayer({ texture: sprite() }), { frames: 50, deltaMS: 20 })
        // The clock gives 10 advances over 1 s (born on step 1): 10 mod 6 = 4.
        expect(trace.last.particles[0].texture).toBe('f4')
    })

    test('[D07] three steps of 300 ms are capped at 100 ms each: the non-looping sprite gets to f3, one frame per step', () => {
        // formerly: [undefined, 'f3', 'f5', 'f5'] (the whole 300 ms of each step: ages 0.3, 0.6, 0.9 s at 10 fps
        // = 3, 6, 9, held at the last frame). Now each step is 0.1 s: ages 0.1, 0.2, 0.3 s × 10 fps = 1, 2, 3.
        const trace = runTrace(singleLayer({ texture: sprite(false) }), { frames: 3, deltaMS: 300 })
        const sources = trace.frames.map((frame) => frame.particles[0]?.texture)
        expect(sources).toEqual([undefined, 'f1', 'f2', 'f3'])
    })

    test('[D07] three long steps of 100 ms at 30 fps run the non-looping sprite to its last frame and hold it', () => {
        // Ages 0.1, 0.2, 0.3 s × 30 fps = 3, 6, 9 frames; the last one is f5 and it is held.
        const trace = runTrace(singleLayer({ texture: sprite(false, 30) }), { frames: 3, deltaMS: 100 })
        const sources = trace.frames.map((frame) => frame.particles[0]?.texture)
        expect(sources).toEqual([undefined, 'f3', 'f5', 'f5'])
    })
})
