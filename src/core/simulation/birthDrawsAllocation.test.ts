import { expect, test } from 'vitest'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { describeAllocation, settledGrowth } from '../../testSupport/allocation'
import { SimulationOnlyRenderer } from '../../testSupport/SimulationOnlyRenderer'
import { FakeTicker } from '../testing'
import { PerseonAnimation } from './PerseonAnimation'

/**
 * How much a birth allocates when its values are drawn: ranges, a range with a distribution and lists, for
 * the lifetime, the position, the polar velocity, the scale, the rotation and the alpha. Each is a number drawn
 * once, when the particle is born.
 *
 * In a file of its own, so that the other tests compile as little as possible into the same process: how many
 * numbers the JavaScript engine boxes on these paths depends on what it has compiled, and when.
 */

const WORLD = { name: 'world' }
const FRAME_MS = 1000 / 60
/**
 * Frames a round: few enough that a round allocating hundreds of bytes a birth stays far under a collection of
 * the young generation, which would take the heap back down inside the round and hide what it allocated.
 */
const FRAMES = 100
/** Particles born (and dying) a frame: 3 000 a second at 60 steps a second. */
const PER_FRAME = 50
const TAU = 2 * Math.PI

const distribution = {
    points: [
        { x: 0, y: 0.2 },
        { x: 0.5, y: 1 },
        { x: 1, y: 0.2 },
    ],
    segmentBends: [0.3, -0.3],
}

describeAllocation('values drawn at a birth', () => {
    /**
     * Bytes a birth may allocate. A drawn number that crosses a call the JavaScript engine does not inline is
     * boxed (16 B), and a birth's operations are such calls. Measured on the calibrated Node: nothing per birth,
     * only the step's own few bytes, shared by all the births of the frame. The bound is half a box, so a single
     * number boxed per birth fails it.
     */
    const BOUND = 8

    // One animation and one measurement: only the first measurement of a process reads the same as it does alone.
    test(`${PER_FRAME} births a frame with eight drawn values allocate less than ${BOUND} B per birth`, () => {
        const anim = new PerseonAnimation(
            animation({
                performance: { maxUpdateRate: 60 },
                randomness: { seed: 3 },
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: PER_FRAME * 60 },
                        capacity: { maxAlive: 1000 },
                        particles: layer({
                            lifetime: { min: 0.08, max: 0.12, distribution },
                            kinetics: {
                                position: { x: { min: 0, max: 500 }, y: { min: 0, max: 500 } },
                                velocity: { angle: { min: 0, max: TAU }, magnitude: { min: 10, max: 100 } },
                            },
                            scale: { value: { min: 0.5, max: 1.5 } },
                            rotation: { value: { min: 0, max: 6 }, velocity: { min: -2, max: 2 } },
                            alpha: {
                                value: {
                                    values: [{ value: 0.25 }, { value: 0.5 }, { value: 0.75 }],
                                    selectionMode: 'random',
                                },
                            },
                        }),
                    }),
                ],
            }),
            new SimulationOnlyRenderer(),
            new FakeTicker(),
        )
        const playback = anim.play({ parent: WORLD })
        const update = playback.instance.update.bind(playback.instance)
        const run = () => {
            for (let frame = 0; frame < FRAMES; frame++) update(FRAME_MS)
        }
        const perBirth = settledGrowth(run, BOUND * PER_FRAME * FRAMES) / FRAMES / PER_FRAME
        const alive = playback.instance.emitters[0].numberOfParticles
        anim.destroy()
        expect(alive).toBeGreaterThan(PER_FRAME * 4)
        expect(perBirth).toBeLessThan(BOUND)
    })
})
