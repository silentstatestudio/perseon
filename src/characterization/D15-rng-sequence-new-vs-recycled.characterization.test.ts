// D15-rng-sequence-new-vs-recycled.characterization.test.ts — D15 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Status, type Stage, type TraceFrame } from './harness'
import { animation, emitter, layer, singleLayer, type ParameterSpec } from './fixtures'
import type { ParticleAnimationOptions } from '../core/types'

export const status: Status = 'changed' // a single beginSession, and an anonymous emitter's key is fixed when it is built

/** A short life, so the playback ends by itself and the animation reclaims it. */
const SHORT_LIFE = 0.05

const randomRotation = () => ({ rotation: { value: { min: 0, max: 6 } } })

const rotations = (frame: TraceFrame) => frame.particles.map((particle) => particle.rotation)

/** Pump until the playback has been reclaimed into the pool. */
const untilIdle = (stage: Stage) => {
    for (let i = 0; i < 20 && stage.animation.idleCount === 0; i++) stage.pump()
    expect(stage.animation.idleCount).toBe(1)
}

/** First frame of a new playback with `seed`, then of a recycled one with the same `seed`. */
const newThenRecycled = (config: ParticleAnimationOptions, seed: number) => {
    const stage = createStage(config)
    stage.play({ seed })
    const fresh = stage.pump()
    untilIdle(stage)
    stage.play({ seed })
    const recycled = stage.pump()
    return { stage, fresh, recycled }
}

const identity = {
    points: [
        { x: 0, y: 0 },
        { x: 100, y: 6 },
    ],
    segmentBends: [0],
}

/** One emitter with an id whose particle rotation reads a playback-scope local declared with `value`. */
const playbackLocalRotation = (value: ParameterSpec['value']) =>
    animation({
        globalParameters: [{ id: 'p', type: 'continuous', label: 'p', domain: { min: 0, max: 100 }, value }],
        emitters: [
            emitter({
                id: 'a',
                particles: layer({
                    lifetime: SHORT_LIFE,
                    rotation: { value: { sourceParameterId: 'p', transferFunction: identity } },
                }),
            }),
        ],
    })

// formerly: new 3.434983621817082 (double draw), recycled 3.150948999915272
const PLAYBACK_RANGE_SEED_5 = 3.150948999915272

describe('[D15] RNG sequence of a new playback and of a recycled one', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D15] a new anonymous playback and a recycled one with the same seed draw the same sequence', () => {
        const config = singleLayer({ lifetime: SHORT_LIFE, ...randomRotation() })

        const { fresh, recycled } = newThenRecycled(config, 5)
        const [newRotation] = rotations(fresh)
        const [recycledRotation] = rotations(recycled)

        // The derivation key of an emitter without id is its declaration index, fixed
        // when it is built: '0' on both paths.
        // formerly: the recycled one gave 5.169850043 (the key `String(emitters.length)` was '1' after `reseed`).
        expect(newRotation).toBeCloseTo(1.6005555578, 6)
        expect(recycledRotation).toBeCloseTo(1.6005555578, 6)
    })

    test('[D15] each path is repeatable on its own: new matches new, recycled matches recycled', () => {
        const config = () => singleLayer({ lifetime: SHORT_LIFE, ...randomRotation() })

        const first = newThenRecycled(config(), 5)
        const second = newThenRecycled(config(), 5)
        expect(rotations(second.fresh)).toEqual(rotations(first.fresh))
        expect(rotations(second.recycled)).toEqual(rotations(first.recycled))

        // A second recycling with the same seed repeats the first one.
        untilIdle(first.stage)
        first.stage.play({ seed: 5 })
        expect(rotations(first.stage.pump())).toEqual(rotations(first.recycled))
    })

    test('[D15] two anonymous emitters draw different sequences, new and recycled, the same ones on both paths', () => {
        const config = () =>
            animation({
                // No ids: the derivation key is the declaration index, '0' and '1'.
                emitters: [
                    emitter({ particles: layer({ lifetime: SHORT_LIFE, ...randomRotation() }) }),
                    emitter({ particles: layer({ lifetime: SHORT_LIFE, ...randomRotation() }) }),
                ],
            })

        const { fresh, recycled } = newThenRecycled(config(), 5)
        const [freshA, freshB] = rotations(fresh)
        const [recycledA, recycledB] = rotations(recycled)

        expect(freshA).toBeCloseTo(1.6005555578, 6)
        expect(freshB).toBeCloseTo(5.169850043, 6)
        expect(freshA).not.toBeCloseTo(freshB, 3)

        // formerly: after `reseed` both derived their stream from the same key and both gave
        // 5.6566963973 (`expect(recycledA).toBeCloseTo(recycledB, 12)`).
        expect(recycledA).toBeCloseTo(1.6005555578, 6)
        expect(recycledB).toBeCloseTo(5.169850043, 6)
        expect(recycledA).not.toBeCloseTo(recycledB, 3)
    })

    test('[D15] a recycled playback with two anonymous emitters does not repeat a sequence between them, play after play', () => {
        const config = animation({
            emitters: [0, 1].map(() => emitter({ particles: layer({ lifetime: SHORT_LIFE, ...randomRotation() }) })),
        })
        const stage = createStage(config)
        stage.play({ seed: 5 })
        stage.pump()
        for (const seed of [6, 7]) {
            untilIdle(stage)
            stage.play({ seed })
            const [a, b] = rotations(stage.pump())
            expect(a).not.toBeCloseTo(b, 3)
        }
    })

    test('[D15] emitters with an id draw the same sequence new and recycled, one per id', () => {
        const config = animation({
            emitters: ['a', 'b'].map((id) =>
                emitter({ id, particles: layer({ lifetime: SHORT_LIFE, ...randomRotation() }) }),
            ),
        })

        const { fresh, recycled } = newThenRecycled(config, 5)
        const [a, b] = rotations(recycled)
        expect(a).toBeCloseTo(4.6637425809, 6)
        expect(b).toBeCloseTo(2.1761404588, 6)
        // The key is the id, so the new path and the recycled one agree here.
        // formerly: they agreed even though the new one sampled once more in the constructor.
        expect(rotations(fresh)).toEqual(rotations(recycled))
    })

    test('[D15] a playback-scope Range read by a node gives a new playback and a recycled one the same value', () => {
        const config = playbackLocalRotation({ min: 0, max: 100 })

        const { fresh, recycled } = newThenRecycled(config, 5)
        // formerly: the new path drew the local in the constructor and again on start.
        expect(rotations(recycled)).toEqual(rotations(fresh))
        expect(rotations(fresh)[0]).toBeGreaterThanOrEqual(0)
        expect(rotations(fresh)[0]).toBeLessThanOrEqual(100)
    })

    test('[D15] a playback-scope random List read by a node gives a new playback and a recycled one the same pick', () => {
        const config = playbackLocalRotation({
            values: [{ value: 10 }, { value: 20 }, { value: 30 }, { value: 40 }],
            selectionMode: 'random',
        })

        const { fresh, recycled } = newThenRecycled(config, 5)
        // formerly: the new path drew the list twice.
        expect(rotations(recycled)).toEqual(rotations(fresh))
        // 10, 20, 30 and 40 on a 0..100 domain mapped to 0..6 radians; the draw of seed 5 is the 30.
        expect(rotations(fresh)[0]).toBeCloseTo(1.8, 9)
    })

    test('[D15] a playback-scope Range keeps the value its own seed gives, once per play, whichever path', () => {
        const config = () => playbackLocalRotation({ min: 0, max: 100 })

        const first = newThenRecycled(config(), 5)
        const second = newThenRecycled(config(), 5)
        expect(rotations(second.fresh)).toEqual(rotations(first.fresh))
        // One draw, the first one of the RNG just seeded.
        expect(rotations(first.fresh)[0]).toBeCloseTo(PLAYBACK_RANGE_SEED_5, 6)
        expect(rotations(first.recycled)[0]).toBeCloseTo(PLAYBACK_RANGE_SEED_5, 6)
    })
})
