import { expect, test } from 'vitest'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { describeAllocation, settledGrowth } from '../../testSupport/allocation'
import { SimulationOnlyRenderer } from '../../testSupport/SimulationOnlyRenderer'
import { FakeTicker } from '../testing'
import { PerseonAnimation } from './PerseonAnimation'

/**
 * How much a step allocates per live particle when its values change along its life: scale, alpha and color
 * read from curves of the particle's life, a rotation integrated from a velocity and an acceleration under a
 * maximum velocity, and a velocity integrated under gravity and damping. Every one of those is an operation of
 * the layer's program, run on every particle in every step.
 *
 * In a file of its own, so that the other tests compile as little as possible into the same process: how many
 * numbers the JavaScript engine boxes on these paths depends on what it has compiled, and when.
 */

const WORLD = { name: 'world' }
const COUNT = 500
const FRAMES = 20
const TAU = 2 * Math.PI

/** A value that goes from `from` through a peak to `to` over the particle's life, along a bent curve. */
const overLife = (from: number, peak: number, to: number) => ({
    sourceParameterId: 'lifeProgress',
    transferFunction: {
        points: [
            { x: 0, y: from },
            { x: 0.3, y: peak },
            { x: 1, y: to },
        ],
        segmentBends: [0.4, -0.2],
    },
})

describeAllocation('values along the life of a particle', () => {
    /**
     * Bytes a particle may allocate in a step. A fractional number that crosses a call the JavaScript engine does
     * not inline is boxed (16 B), and the operations of a layer's program are such calls. Measured on the
     * calibrated Node: nothing per particle, only the step's own few bytes, shared by all of them. The bound is
     * half a box, so a single number boxed per particle and step fails it.
     */
    const BOUND = 8

    // One animation and one measurement: only the first measurement of a process reads the same as it does alone.
    test(`a step of ${COUNT} particles allocates less than ${BOUND} B per particle`, () => {
        const anim = new PerseonAnimation(
            animation({
                randomness: { seed: 3 },
                externalForces: { gravity: 300, damping: 0.4 },
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { count: COUNT },
                        capacity: { maxAlive: 1000 },
                        particles: layer({
                            lifetime: 1e6,
                            kinetics: { velocity: { angle: { min: 0, max: TAU }, magnitude: { min: 100, max: 400 } } },
                            scale: { value: overLife(0.5, 1.5, 0.2) },
                            alpha: { value: overLife(0, 1, 0) },
                            color: {
                                value: {
                                    stops: [
                                        [0, 0xff0000],
                                        [0.5, 0x00ff00],
                                        [1, 0x0000ff],
                                    ],
                                    sourceParameterId: 'lifeProgress',
                                },
                            },
                            rotation: { value: 0, velocity: 1, acceleration: 2, maxVelocity: 3 },
                            externalForces: { gravityFactor: 1, dampingFactor: 1 },
                        }),
                    }),
                ],
            }),
            new SimulationOnlyRenderer(),
            new FakeTicker(),
        )
        const playback = anim.play({ parent: WORLD })
        // Straight to the instance: the playback's own frame bookkeeping is not what is measured.
        const update = playback.instance.update.bind(playback.instance)
        // A step of 1/50 s: the particles' lives advance by a fractional number every step.
        const step = () => {
            for (let i = 0; i < FRAMES; i++) update(20)
        }
        const perParticle = settledGrowth(step, BOUND * COUNT * FRAMES) / FRAMES / COUNT
        const alive = playback.instance.emitters[0].numberOfParticles
        anim.destroy()
        expect(alive).toBe(COUNT)
        expect(perParticle).toBeLessThan(BOUND)
    })
})
