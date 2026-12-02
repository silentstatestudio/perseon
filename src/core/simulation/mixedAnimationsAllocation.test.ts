import { expect, test } from 'vitest'
import { animation, emitter, layer, type LayerSpec } from '../../characterization/fixtures'
import { describeAllocation, settledGrowth } from '../../testSupport/allocation'
import { SimulationOnlyRenderer } from '../../testSupport/SimulationOnlyRenderer'
import { FakeTicker } from '../testing'
import { PerseonAnimation } from './PerseonAnimation'

/**
 * How much four different animations allocate when they play at once, each with its own kinds of value: what
 * one draws or evaluates the JavaScript engine compiles once for all of them, and a call that is inlined while
 * a single kind reaches it stops being so when several do. Uniform ranges and ranges with a distribution, lists
 * of the three modes, color ranges of both kinds, a drawn local of the particle, and values along the life.
 *
 * Every Linked value here reads the particle's life. Linked values that read different kinds of source (the life
 * in one animation, a local in another) still box their number on every particle and step once both run in the
 * same process: what the source gives crosses calls that are no longer inlined. This test does not cover that.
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
const TAU = 2 * Math.PI

const distribution = {
    points: [
        { x: 0, y: 0.2 },
        { x: 0.5, y: 1 },
        { x: 1, y: 0.2 },
    ],
    segmentBends: [0.3, -0.3],
}
const overLife = (from: number, to: number) => ({
    sourceParameterId: 'lifeProgress',
    transferFunction: {
        points: [
            { x: 0, y: from },
            { x: 1, y: to },
        ],
        segmentBends: [0.3],
    },
})
const list = (values: number[], selectionMode: 'random' | 'ordered' | 'shuffle') => ({
    values: values.map((value) => ({ value })),
    selectionMode,
})

const LAYERS: LayerSpec[] = [
    layer({
        lifetime: { min: 0.08, max: 0.12 },
        kinetics: {
            position: { x: { min: 0, max: 500 }, y: { min: 0, max: 500, distribution } },
            velocity: { angle: { min: 0, max: TAU }, magnitude: { min: 10, max: 100, distribution } },
        },
        color: {
            value: {
                stops: [
                    [0, 0xff0000],
                    [1, 0x0000ff],
                ],
            },
        },
    }),
    layer({
        lifetime: { min: 0.08, max: 0.12, distribution },
        scale: { value: list([0.5, 1, 1.5], 'shuffle') },
        rotation: { value: list([0.25, 0.5], 'ordered'), velocity: list([-1.5, 1.5], 'random') },
        color: {
            value: {
                stops: [
                    [0, 0x00ff00],
                    [1, 0xff00ff],
                ],
                distribution,
            },
        },
    }),
    layer({
        lifetime: 0.1,
        localParameters: [
            {
                id: 'spark',
                type: 'continuous',
                label: 'Spark',
                domain: { min: 0, max: 10 },
                value: { min: 1, max: 5, distribution },
                sampleScope: 'particle',
            },
        ],
        scale: { value: overLife(0.5, 1.5) },
        alpha: { value: { min: 0.2, max: 1 } },
    }),
    layer({
        lifetime: { min: 0.08, max: 0.12 },
        scale: { value: overLife(0.5, 1.5) },
        alpha: { value: overLife(1, 0) },
        rotation: { value: 0, velocity: 1, acceleration: 2, maxVelocity: 3 },
        color: {
            value: {
                stops: [
                    [0, 0xff0000],
                    [1, 0x0000ff],
                ],
                sourceParameterId: 'lifeProgress',
            },
        },
    }),
]

describeAllocation('four different animations at once', () => {
    /**
     * Bytes a birth may allocate, the four animations together, counting the steps of their live particles in.
     * Measured on the calibrated Node: nothing per birth or per particle, only each step's own few bytes, shared
     * by all the births of the frame. The bound is half a box (16 B), so a single number boxed per birth fails it.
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
