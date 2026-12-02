import { expect, test } from 'vitest'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { describeAllocation, settledGrowth } from '../../testSupport/allocation'
import { FakeRenderer } from '../testing'
import type { ParticleLayerOptions } from '../types'
import { PerseonAnimation } from './PerseonAnimation'

/**
 * How much a step of the two integration paths that compose over what integrates into them allocates per
 * particle: a position with a composed axis, and a composed velocity under a maximum velocity.
 *
 * In a file of its own, so that the other tests compile as little as possible into the same process: how many
 * numbers the JavaScript engine boxes on these paths depends on what it has compiled, and when.
 */

const COUNT = 500
const FRAMES = 20
const TAU = 2 * Math.PI

/** A value that goes from `from` to `to` over the particle's life. */
const overLife = (from: number, to: number) => ({
    sourceParameterId: 'lifeProgress',
    transferFunction: {
        points: [
            { x: 0, y: from },
            { x: 1, y: to },
        ],
        segmentBends: [0],
    },
})

const RADIAL = { angle: { min: 0, max: TAU }, magnitude: { min: 100, max: 400 } }

const PATHS: [string, ParticleLayerOptions['kinetics']][] = [
    ['a composed position', { position: { x: overLife(0, 100), y: 0 }, velocity: RADIAL }],
    [
        'a composed velocity under a maximum velocity',
        {
            position: { x: { min: 100, max: 900 }, y: { min: 0, max: 500 } },
            velocity: { angle: RADIAL.angle, magnitude: overLife(400, 0) },
            maxVelocity: 300,
        },
    ],
]

describeAllocation('a step of a composed position or a composed velocity allocates no more per particle', () => {
    /**
     * Bytes a particle may allocate in a step. A number that crosses a call that is not inlined is boxed (16 B):
     * the step hands the integration its velocity and the forces their step through the context and buffers, not
     * as arguments, for that. Measured on the calibrated Node, about 1 B a particle and step on both paths: the
     * step's own few bytes, shared by all the particles. The bound is half a box, so a single number boxed per
     * particle and step fails it.
     */
    const BOUND = 8

    test.each(PATHS)('%s', (_name, kinetics) => {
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
                            kinetics,
                            externalForces: { gravityFactor: 1, dampingFactor: 1 },
                        }),
                    }),
                ],
            }),
            new FakeRenderer(),
        )
        const playback = anim.play({ parent: { name: 'world' } })
        // Straight to the instance: the playback's own frame bookkeeping is not what is measured.
        const update = playback.instance.update.bind(playback.instance)
        const step = () => {
            for (let i = 0; i < FRAMES; i++) update(16)
        }
        const perParticle = settledGrowth(step, BOUND * COUNT * FRAMES) / FRAMES / COUNT
        expect(playback.instance.emitters[0].numberOfParticles).toBe(COUNT)
        expect(perParticle).toBeLessThan(BOUND)
        anim.destroy()
    })
})
