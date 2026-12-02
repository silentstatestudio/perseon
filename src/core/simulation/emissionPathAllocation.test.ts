import { expect, test } from 'vitest'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { describeAllocation, settledGrowth } from '../../testSupport/allocation'
import { SimulationOnlyRenderer } from '../../testSupport/SimulationOnlyRenderer'
import { FakeTicker } from '../testing'
import type { ParticleAnimationOptions } from '../types'
import { PerseonAnimation } from './PerseonAnimation'

/**
 * How much the path of the emission origin allocates: several `traceTo` calls in every frame, at each of the
 * three levels, for thousands of frames. Only the first call of a path may reserve anything (its list of points).
 *
 * In a file of its own, so that the other tests compile as little as possible into the same process: how many
 * numbers the JavaScript engine boxes on these paths depends on what it has compiled, and when.
 */

const WORLD = { name: 'world' }
const FRAME_MS = 1000 / 60
const FRAMES = 3_000
/** Particles born (and dying) a frame: 600 a second at 60 steps a second. */
const PER_FRAME = 10

const churning = (): ParticleAnimationOptions =>
    animation({
        performance: { maxUpdateRate: 60 },
        randomness: { seed: 3 },
        emitters: [
            emitter({
                id: 'a',
                emission: { rate: PER_FRAME * 60 },
                capacity: { maxAlive: 200 },
                particles: layer({
                    id: 'main',
                    lifetime: 0.1,
                    kinetics: { position: { x: 5, y: 5 }, velocity: { angle: 1, magnitude: 50 } },
                    scale: { value: 1 },
                    rotation: { value: 1 },
                }),
            }),
        ],
    })

describeAllocation('traceTo in every frame', () => {
    // The floor of a step of the neighbouring tests: a step is a few boxed numbers across calls, and a notice,
    // however many a frame, must add nothing to that.
    const BOUND = 64
    /** Notices a frame at each level, in turn: one, a few, and more than a path holds. */
    const CALLS = [1, 8, 100]

    // One animation and one measurement: only the first measurement of a process reads the same as it does alone.
    test(`${FRAMES} frames of ${CALLS.join(', ')} notices at each level allocate nothing per notice`, () => {
        const anim = new PerseonAnimation(churning(), new SimulationOnlyRenderer(), new FakeTicker())
        const playback = anim.play({ parent: WORLD })
        const levels = [
            playback.transform,
            playback.getEmitter('a')!.transform,
            playback.getEmitter('a')!.getLayer('main')!.transform,
        ]
        const update = playback.instance.update.bind(playback.instance)
        // Whole numbers: a fractional one crossing a call that is not inlined is boxed whatever the callee does.
        let tick = 0
        const run = () => {
            for (let frame = 0; frame < FRAMES; frame++) {
                const calls = CALLS[frame % CALLS.length]
                for (let call = 0; call < calls; call++) {
                    for (let level = 0; level < 3; level++) levels[level].traceTo((tick + call) & 63, call & 15)
                }
                tick += 1
                update(FRAME_MS)
            }
        }
        const growth = settledGrowth(run, BOUND * FRAMES) / FRAMES
        const alive = playback.instance.emitters[0].numberOfParticles
        anim.destroy()
        expect(alive).toBeGreaterThan(20)
        expect(growth).toBeLessThan(BOUND)
    })
})
