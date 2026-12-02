import { expect, test } from 'vitest'
import { animation, emitter, layer, type LayerSpec } from '../../characterization/fixtures'
import { describeAllocation, settledGrowth } from '../../testSupport/allocation'
import { SimulationOnlyRenderer } from '../../testSupport/SimulationOnlyRenderer'
import { FakeTicker } from '../testing'
import { PerseonAnimation } from './PerseonAnimation'

/**
 * How much a birth allocates when a local of the particle is drawn in a Range, with two animations playing at
 * once: one draws its local uniformly, the other through a distribution. Each kind of range draws in a function
 * of its own; a draw that handed its number back would box it (16 B a birth) as soon as one process drew from
 * both kinds.
 *
 * In a file of its own, so that the other tests compile as little as possible into the same process: how many
 * numbers the JavaScript engine boxes on these paths depends on what it has compiled, and when.
 */

const WORLD = { name: 'world' }
const FRAME_MS = 1000 / 60
/** Few enough that a round allocating hundreds of bytes a birth stays far under a collection of the young generation. */
const FRAMES = 100
/** Particles born (and dying) a frame in each animation: 1 500 a second at 60 steps a second. */
const PER_FRAME = 25

const distribution = {
    points: [
        { x: 0, y: 0.2 },
        { x: 0.5, y: 1 },
        { x: 1, y: 0.2 },
    ],
    segmentBends: [0.3, -0.3],
}

/** A layer whose scale reads the particle's local `spark`, drawn at birth in `value`. */
const sparkLayer = (value: { min: number; max: number; distribution?: typeof distribution }): LayerSpec =>
    layer({
        lifetime: 0.1,
        localParameters: [
            {
                id: 'spark',
                type: 'continuous',
                label: 'Spark',
                domain: { min: 0, max: 10 },
                value,
                sampleScope: 'particle',
            },
        ],
        scale: {
            value: {
                sourceParameterId: 'spark',
                transferFunction: {
                    points: [
                        { x: 0, y: 0.5 },
                        { x: 10, y: 1.5 },
                    ],
                    segmentBends: [0],
                },
            },
        },
    })

const LAYERS: LayerSpec[] = [sparkLayer({ min: 1, max: 5 }), sparkLayer({ min: 1, max: 5, distribution })]

describeAllocation('a local of the particle drawn in a Range, two kinds at once', () => {
    /**
     * Bytes a birth may allocate, the two animations together, counting the steps of their live particles in.
     * Measured on the calibrated Node: nothing per birth, only each step's own few bytes, shared by all the births
     * of the frame. The bound is half a box (16 B), so a single number boxed per birth fails it.
     */
    const BOUND = 8

    // One measurement: only the first measurement of a process reads the same as it does alone.
    test(`${LAYERS.length} animations of ${PER_FRAME} births a frame allocate less than ${BOUND} B per birth`, () => {
        const ticker = new FakeTicker()
        const anims = LAYERS.map(
            (particles, index) =>
                new PerseonAnimation(
                    animation({
                        performance: { maxUpdateRate: 60 },
                        randomness: { seed: 3 + index },
                        emitters: [
                            emitter({
                                id: 'a',
                                emission: { rate: PER_FRAME * 60 },
                                capacity: { maxAlive: 500 },
                                particles,
                            }),
                        ],
                    }),
                    new SimulationOnlyRenderer(),
                    ticker,
                ),
        )
        const instances = anims.map((anim) => anim.play({ parent: WORLD }).instance)
        const updates = instances.map((instance) => instance.update.bind(instance))
        const run = () => {
            for (let frame = 0; frame < FRAMES; frame++) {
                for (let i = 0; i < updates.length; i++) updates[i](FRAME_MS)
            }
        }
        const births = PER_FRAME * LAYERS.length
        const perBirth = settledGrowth(run, BOUND * births * FRAMES) / FRAMES / births
        const alive = instances.map((instance) => instance.emitters[0].numberOfParticles)
        anims.forEach((anim) => anim.destroy())
        for (const count of alive) expect(count).toBeGreaterThan(PER_FRAME * 4)
        expect(perBirth).toBeLessThan(BOUND)
    })
})
