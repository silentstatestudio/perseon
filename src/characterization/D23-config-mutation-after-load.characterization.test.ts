import { beforeEach, describe, expect, test } from 'vitest'
import type { ParticleAnimationOptions, ParticleLayerOptions } from '../core/types'
import { createStage, type Status } from './harness'
import { singleLayer } from './fixtures'
import { countParameterCompilations } from './surface'

export const status: Status = 'changed' // 'playback' and 'emitter' locals compile on load; the 'particle' one compiles 0 times at birth

/** The layer of the single-layer config, as the engine holds it (mutable). */
const layerOf = (config: ParticleAnimationOptions) => config.emitters[0].particles as ParticleLayerOptions

const knob = (value: number) => ({
    id: 'knob',
    type: 'continuous' as const,
    label: 'knob',
    domain: { min: 0, max: 1 },
    value,
})

const ranged = (id: string) => ({
    id,
    type: 'continuous' as const,
    label: id,
    domain: { min: 0, max: 10 },
    value: { min: 1, max: 2 },
})

/**
 * An emitter node that reads `id` and changes nothing: the repeat interval,
 * written every tick as 0, which is its default.
 */
const emitterReader = (id: string) => ({
    playback: {
        interval: {
            sourceParameterId: id,
            transferFunction: {
                points: [
                    { x: 0, y: 0 },
                    { x: 500, y: 0 },
                ],
                segmentBends: [0],
            },
        },
    },
})

/**
 * A layer node that reads `id` and changes nothing: the wind factor, held at 1
 * (its default) with no wind declared.
 */
const layerReader = (id: string) => ({
    externalForces: {
        windFactor: {
            sourceParameterId: id,
            transferFunction: {
                points: [
                    { x: 0, y: 1 },
                    { x: 500, y: 1 },
                ],
                segmentBends: [0],
            },
        },
    },
})

describe('[D23] mutating the config after createAnimation', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D23] Fixed values are copied: animation.options keeps 1 and 0.2, the run executes 1 and 0.2', () => {
        const config = singleLayer({ lifetime: 0.2 }, { emission: { count: 1 } })
        const stage = createStage(config)
        config.emitters[0].emission = { count: 7 }
        layerOf(config).lifetime = 5

        // formerly: animation.options was the input object and reported 7 and 5.
        expect(stage.animation.options).not.toBe(stage.config)
        expect(stage.animation.options.emitters[0].emission?.count).toBe(1)
        expect((stage.animation.options.emitters[0].particles as ParticleLayerOptions).lifetime).toBe(0.2)

        stage.play()
        const early = stage.pump(20, 5) // 0.1 s: inside 0.2 s
        expect(early.particles).toHaveLength(1)
        const late = stage.pump(20, 10) // 0.3 s: past 0.2 s, far inside 5 s
        expect(late.particles).toHaveLength(0)
    })

    test('[D23] animation.options is a frozen copy, all the way down', () => {
        const config = singleLayer({ kinetics: { position: { center: { x: 0, y: 0 }, width: 0, height: 0 } } })
        const stage = createStage(config)
        const options = stage.animation.options
        const area = (options.emitters[0].particles as ParticleLayerOptions).kinetics?.position as {
            center: { x: number; y: number }
        }

        expect(Object.isFrozen(options)).toBe(true)
        expect(Object.isFrozen(options.emitters)).toBe(true)
        expect(Object.isFrozen(options.emitters[0])).toBe(true)
        expect(Object.isFrozen(options.emitters[0].particles)).toBe(true)
        expect(Object.isFrozen(area)).toBe(true)
        expect(Object.isFrozen(area.center)).toBe(true)
        // The copy shares nothing with the input.
        expect(area.center).not.toBe((layerOf(config).kinetics?.position as { center: object }).center)
    })

    test('[D23] a rectangle area: neither the center nor the width mutated afterwards reach the run', () => {
        const config = singleLayer({ kinetics: { position: { center: { x: 0, y: 0 }, width: 0, height: 0 } } })
        const stage = createStage(config)
        const area = layerOf(config).kinetics?.position as { center: { x: number; y: number }; width: number }
        area.center.x = 100 // formerly it reached the run (x = 100)
        area.width = 500

        stage.play()
        const particle = stage.pump(20, 1).particles[0]
        expect(particle.x).toBe(0)
        expect(particle.y).toBe(0)
    })

    test('[D23] a circle area: neither the center nor the radius mutated afterwards reach the run', () => {
        const config = singleLayer({ kinetics: { position: { center: { x: 0, y: 0 }, radius: 0 } } })
        const stage = createStage(config)
        const area = layerOf(config).kinetics?.position as { center: { x: number }; radius: number }
        area.center.x = 1000 // formerly it reached the run (x between 995 and 1005)
        area.radius = 5

        stage.play()
        const particle = stage.pump(20, 1).particles[0]
        expect(particle.x).toBe(0)
        expect(particle.y).toBe(0)
    })

    test('[D23] a list of values: the value of an entry mutated afterwards does not reach the run', () => {
        const config = singleLayer({
            rotation: { value: { values: [{ value: 1, weight: 1 }], selectionMode: 'random' } },
        })
        const stage = createStage(config)
        const list = layerOf(config).rotation?.value as { values: { value: number }[] }
        list.values[0].value = 42 // formerly it reached the run (rotation 42)

        stage.play()
        expect(stage.pump(20, 1).particles[0].rotation).toBe(1)
    })

    test('[D23] a Linked curve: the points mutated afterwards do not reach the curve that runs', () => {
        const curve = {
            points: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
            ],
            segmentBends: [0],
        }
        const config = singleLayer(
            { alpha: { value: { sourceParameterId: 'knob', transferFunction: curve } } },
            {},
            { globalParameters: [knob(1)] },
        )
        const stage = createStage(config)
        curve.points[1].y = 0.001 // formerly it reached the run (alpha 0.001)

        stage.play()
        expect(stage.pump(20, 1).particles[0].alpha).toBeCloseTo(1, 10)
    })
})

describe('[D23] compilations outside the load', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D23] a particle-scope parameter compiles on load only: 10 births compile nothing', () => {
        // The reader makes the local register (format 2, D16); it does not change what is measured
        const config = singleLayer({ ...layerReader('p'), localParameters: [ranged('p')] }, { emission: { count: 10 } })
        let stage!: ReturnType<typeof createStage>

        // The Range local compiles on load, in the layer that reads it (the reader itself is Linked).
        // formerly: 0 on load.
        expect(countParameterCompilations(() => (stage = createStage(config)))).toBeGreaterThan(0)
        expect(countParameterCompilations(() => stage.play())).toBe(0)
        // The 10 particles are born on the first pump. formerly: 10 compilations (one per birth).
        expect(countParameterCompilations(() => stage.pump(20, 1))).toBe(0)
        expect(stage.snapshot().particles).toHaveLength(10)
    })

    test('[D23] a playback and an emitter local compile only on load: building an instance compiles nothing', () => {
        // Locals are compiled once, in createAnimation.
        // formerly: 2 compilations per playback built (one per local); the load, 0.
        // The reader makes the local register (format 2, D16); it does not change what is measured
        const config = singleLayer(
            {},
            { ...emitterReader('local'), localParameters: [ranged('local')] },
            { globalParameters: [ranged('global')] },
        )
        // The compilation happens in createAnimation, which `createStage` runs; only what follows is measured.
        const stage = createStage(config)

        // The first playback is still in flight, so the second play builds another one.
        expect(countParameterCompilations(() => stage.play())).toBe(0)
        expect(countParameterCompilations(() => stage.play())).toBe(0)
        expect(countParameterCompilations(() => stage.pump(20, 5))).toBe(0)
    })
})
