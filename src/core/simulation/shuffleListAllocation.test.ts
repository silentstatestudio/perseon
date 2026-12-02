import { expect, test } from 'vitest'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { describeAllocation, settledGrowth } from '../../testSupport/allocation'
import { SimulationOnlyRenderer } from '../../testSupport/SimulationOnlyRenderer'
import { FakeTicker } from '../testing'
import { PerseonAnimation } from './PerseonAnimation'

/**
 * How much a birth allocates when it draws from `shuffle` lists: a texture from a short list, refilled every
 * three births, and a lifetime from a weighted one. A refill draws a key for every item of the list and sorts
 * the bag by them.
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

describeAllocation('shuffle lists drawn at a birth', () => {
    /**
     * Bytes a birth may allocate. Measured on the calibrated Node: nothing per birth, only the step's own few
     * bytes, shared by all the births of the frame; sorting a bag with `Array.prototype.sort` reserved some
     * hundreds of bytes on every refill. The bound is half a box (16 B), so a single number boxed per birth fails it.
     */
    const BOUND = 8

    // One animation and one measurement: only the first measurement of a process reads the same as it does alone.
    test(`${PER_FRAME} births a frame drawing from two shuffle lists allocate less than ${BOUND} B per birth`, () => {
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
                            texture: {
                                values: [{ value: 'a' }, { value: 'b' }, { value: 'c' }],
                                selectionMode: 'shuffle',
                            },
                            lifetime: {
                                values: [
                                    { value: 0.08, weight: 1 },
                                    { value: 0.1, weight: 3 },
                                    { value: 0.12, weight: 2 },
                                    { value: 0.09, weight: 5 },
                                    { value: 0.11, weight: 1 },
                                ],
                                selectionMode: 'shuffle',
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
