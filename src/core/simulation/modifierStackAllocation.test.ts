import { expect, test } from 'vitest'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { describeAllocation, settledGrowth } from '../../testSupport/allocation'
import { FakeRenderer } from '../testing'
import { PerseonAnimation } from './PerseonAnimation'

/**
 * How much a step of values with a modifier stack allocates per particle, when the stacks of one layer read
 * sources of different kinds: a clock oscillator over a drawn base, and the particle's life over a fixed one.
 * Each modifier of a stack is an operation of its own that hands its result on to the next, and a number that
 * crosses a call that is not inlined is boxed (16 B): these calls stay inlined while one animation runs them.
 *
 * In a file of its own, so that the other tests compile as little as possible into the same process: how many
 * numbers the JavaScript engine boxes on these paths depends on what it has compiled, and when.
 */

const COUNT = 500
const FRAMES = 20

describeAllocation('a step of values with modifier stacks allocates nothing per particle', () => {
    /**
     * Bytes a particle may allocate in a step. Measured on the calibrated Node, about 1 B a particle and step:
     * the step's own few bytes, shared by all the particles. The bound is half a box, so a single number boxed
     * per particle and step fails it.
     */
    const BOUND = 8

    test('two stacks with sources of different kinds', () => {
        const anim = new PerseonAnimation(
            animation({
                randomness: { seed: 3 },
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { count: COUNT },
                        capacity: { maxAlive: 1000 },
                        particles: layer({
                            lifetime: 1e6,
                            scale: {
                                value: {
                                    base: { min: 0.5, max: 1 },
                                    modifiers: [
                                        {
                                            source: {
                                                type: 'modulator',
                                                modulator: {
                                                    shape: 'sine',
                                                    frequency: 1.3,
                                                    amplitude: 1,
                                                    offset: 0,
                                                    phase: 0.1,
                                                },
                                            },
                                            blend: 'add',
                                            strength: 0.3,
                                        },
                                    ],
                                },
                            },
                            alpha: {
                                value: {
                                    base: 0.8,
                                    modifiers: [
                                        {
                                            source: { type: 'paramRef', sourceParameterId: 'lifeProgress' },
                                            blend: 'multiply',
                                            strength: 0.5,
                                        },
                                    ],
                                },
                            },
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
