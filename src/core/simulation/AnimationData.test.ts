import { beforeEach, describe, expect, test, vi } from 'vitest'
import { PerseonAnimation } from './PerseonAnimation'
import { PerseonPlayback } from './PerseonPlayback'
import { animation, emitter, layer, type ParameterSpec } from '../../characterization/fixtures'
import { setEmission, setParameter, setSpawning } from '../../characterization/surface'
import { FakeRenderer } from '../testing'
import type { ParticleAnimationOptions, ParticleLayerOptions } from '../types'
import type { AnimationData } from './AnimationData'

/**
 * `AnimationData` is the immutable half of an animation; an instance only reads it.
 *
 * Access names supposed here, all read-only:
 *  - `PerseonAnimation#data` and `PerseonPlayback#data`: the `AnimationData`
 *    that instance reads (for a playback built by hand, the one it built);
 *  - `data.options`, `data.emitters[i]`, `data.emitters[i].layers[j]` (the
 *    program of that emitter / layer) and `data.locals` (the declarations).
 */

const world = { name: 'world' }

const knob: ParameterSpec = {
    id: 'knob',
    type: 'continuous',
    label: 'knob',
    domain: { min: 0, max: 100 },
    value: 5,
}
const spread: ParameterSpec = {
    id: 'spread',
    type: 'continuous',
    label: 'spread',
    domain: { min: 0, max: 100 },
    value: { min: 0, max: 100 },
    sampleScope: 'particle',
}

/** Two emitters, the first with two layers and a global; short-lived so a session ends by itself. */
const twoEmitters = (): ParticleAnimationOptions =>
    animation({
        globalParameters: [knob],
        emitters: [
            emitter({
                id: 'a',
                emission: { count: 2 },
                particles: {
                    values: [{ value: layer({ lifetime: 0.1 }) }, { value: layer({ lifetime: 0.1 }) }],
                    selectionMode: 'ordered',
                },
            }),
            emitter({
                id: 'b',
                emission: { count: 1 },
                particles: layer({ lifetime: 0.1, localParameters: [spread] }),
            }),
        ],
    })

/** Frozen, and so is everything an object reachable by plain data holds. */
const isDeeplyFrozen = (value: unknown, seen = new Set<unknown>()): boolean => {
    if (value === null || typeof value !== 'object') return true
    if (seen.has(value)) return true
    seen.add(value)
    if (!Object.isFrozen(value)) return false
    return Object.values(value).every((child) => isDeeplyFrozen(child, seen))
}

/**
 * The arrays and maps the data reaches below its frozen first level (the
 * programs of each layer and emitter, their events), each with a copy of its
 * contents: what a write into them would show.
 */
const programContents = (data: AnimationData) => {
    const contents: { container: object; items: unknown[] }[] = []
    const add = (container: unknown[] | Map<unknown, unknown>) =>
        contents.push({ container, items: Array.isArray(container) ? [...container] : [...container.entries()] })
    const addEvents = (events: Record<string, unknown[]>) => Object.values(events).forEach(add)
    for (const emitterData of data.emitters) {
        add(emitterData.parameters.onStartSetters)
        add(emitterData.parameters.onEmitSetters)
        add(emitterData.parameters.onUpdateSetters)
        addEvents(emitterData.parameters.events as unknown as Record<string, unknown[]>)
        for (const layerProgram of emitterData.layers) {
            add(layerProgram.onSpawnSetters)
            add(layerProgram.onUpdateSetters)
            add(layerProgram.liveSetters)
            add(layerProgram.clockModulators)
            addEvents(layerProgram.events as unknown as Record<string, unknown[]>)
        }
    }
    return contents
}

const finish = (playback: { update: (ms: number) => void }) => {
    playback.update(1000)
    playback.update(500)
}

describe('AnimationData is shared by the instances of an animation', () => {
    beforeEach(() => expect.hasAssertions())

    test('two instances read the same data object', () => {
        const source = new PerseonAnimation(twoEmitters(), new FakeRenderer())
        const first = source.play({ parent: world })
        const second = source.play({ parent: world })

        expect(first.data).toBe(source.data)
        expect(second.data).toBe(source.data)
    })

    test('two instances share the program of every emitter and every layer, by reference', () => {
        const source = new PerseonAnimation(twoEmitters(), new FakeRenderer())
        const first = source.play({ parent: world })
        const second = source.play({ parent: world })

        expect(first).not.toBe(second)
        expect(first.data.emitters).toHaveLength(2)
        first.data.emitters.forEach((emitterData, index) => {
            expect(second.data.emitters[index]).toBe(emitterData)
            expect(emitterData.layers.length).toBeGreaterThan(0)
            emitterData.layers.forEach((layerProgram, layerIndex) => {
                expect(second.data.emitters[index].layers[layerIndex]).toBe(layerProgram)
            })
        })
        // The first emitter has two layers; they are two programs, not one.
        expect(first.data.emitters[0].layers[0]).not.toBe(first.data.emitters[0].layers[1])
    })

    test('two instances share the declarations of the locals, by reference', () => {
        const source = new PerseonAnimation(twoEmitters(), new FakeRenderer())
        const first = source.play({ parent: world })
        const second = source.play({ parent: world })

        expect(first.data.locals).toBe(second.data.locals)
        expect(first.data.locals).toBe(source.data.locals)
    })

    test('two instances read the emitter and layer programs the engine runs', () => {
        const source = new PerseonAnimation(twoEmitters(), new FakeRenderer())
        const first = source.play({ parent: world })

        // The same object the data holds for the layer: nothing was copied into the instance.
        expect(first.instance.emitters[0].layers[0].compiledParameters).toBe(source.data.emitters[0].layers[0])
    })
})

describe('an instance never writes into the data', () => {
    beforeEach(() => expect.hasAssertions())

    test('the data and its programs are frozen, and its config in depth, before any instance exists', () => {
        const source = new PerseonAnimation(twoEmitters(), new FakeRenderer())

        expect(Object.isFrozen(source.data)).toBe(true)
        expect(Object.isFrozen(source.data.emitters)).toBe(true)
        expect(isDeeplyFrozen(source.data.options)).toBe(true)
        source.data.emitters.forEach((emitterData) => {
            expect(Object.isFrozen(emitterData)).toBe(true)
            expect(Object.isFrozen(emitterData.layers)).toBe(true)
            emitterData.layers.forEach((layerProgram) => expect(Object.isFrozen(layerProgram)).toBe(true))
        })
    })

    test('after a whole session (start, births, setters, reset, back to the pool, reuse) the data is still frozen and its programs unchanged', () => {
        const source = new PerseonAnimation(twoEmitters(), new FakeRenderer())
        const data = source.data
        const contentsBefore = programContents(data)
        const emitters = [...data.emitters]
        const layers = data.emitters.map((emitterData) => [...emitterData.layers])

        const playback = source.play({ parent: world })
        playback.update(20)
        playback.update(20)
        expect(playback.numberOfParticles).toBeGreaterThan(0)
        setParameter(playback, 'knob', 50)
        setEmission(playback, 'a', 'emission.count', 7)
        setSpawning(playback, 'b', false)
        setSpawning(playback, 'b', true)
        playback.reset()
        playback.update(20)
        finish(playback)
        // Natural end: the instance went back to the pool; the next play reuses it.
        expect(source.idleCount).toBe(1)
        const reused = source.play({ parent: world })
        expect(reused.instance).toBe(playback.instance)
        reused.update(20)
        reused.update(20)
        expect(reused.numberOfParticles).toBeGreaterThan(0)

        expect(source.data).toBe(data)
        expect(Object.isFrozen(data)).toBe(true)
        expect(Object.isFrozen(data.emitters)).toBe(true)
        expect(isDeeplyFrozen(data.options)).toBe(true)
        data.emitters.forEach((emitterData, index) => {
            expect(emitterData).toBe(emitters[index])
            expect(Object.isFrozen(emitterData)).toBe(true)
            expect(Object.isFrozen(emitterData.layers)).toBe(true)
            emitterData.layers.forEach((layerProgram, layerIndex) => {
                expect(layerProgram).toBe(layers[index][layerIndex])
                expect(Object.isFrozen(layerProgram)).toBe(true)
            })
        })
        expect(source.data.locals).toBe(data.locals)
        // Below the frozen first level: the same arrays and maps, with the same contents.
        const contentsAfter = programContents(data)
        expect(contentsAfter).toHaveLength(contentsBefore.length)
        contentsAfter.forEach(({ container, items }, index) => {
            expect(container).toBe(contentsBefore[index].container)
            expect(items).toEqual(contentsBefore[index].items)
        })
    })

    test('the host mutating the object it passed in reaches neither the data nor an instance', () => {
        const config = twoEmitters()
        const source = new PerseonAnimation(config, new FakeRenderer())
        const playback = source.play({ parent: world })

        config.emitters[0].emission = { count: 99 }

        expect(source.data.options.emitters[0].emission).toEqual({ count: 2 })
        expect(playback.data.options.emitters[0].emission).toEqual({ count: 2 })
    })
})

describe('new PerseonPlayback(options, renderer) builds its own data', () => {
    beforeEach(() => expect.hasAssertions())

    test('the data is its own, frozen, and not that of an animation of the same config', () => {
        const config = twoEmitters()
        const source = new PerseonAnimation(config, new FakeRenderer())
        const direct = new PerseonPlayback(config, new FakeRenderer())

        expect(direct.data).toBeDefined()
        expect(direct.data).not.toBe(source.data)
        expect(Object.isFrozen(direct.data)).toBe(true)
        expect(isDeeplyFrozen(direct.data.options)).toBe(true)
        expect(direct.data.emitters).toHaveLength(2)
        expect(direct.data.emitters[0]).not.toBe(source.data.emitters[0])
        direct.destroy()
    })

    test('two hand-built playbacks of one config do not share data', () => {
        const config = twoEmitters()
        const first = new PerseonPlayback(config, new FakeRenderer())
        const second = new PerseonPlayback(config, new FakeRenderer())

        expect(first.data).not.toBe(second.data)
        first.destroy()
        second.destroy()
    })

    test('behaves like a playback prepared by the animation, frame by frame', () => {
        const config = animation({
            globalParameters: [knob],
            emitters: [
                emitter({
                    id: 'a',
                    emission: { count: 3, rate: 40 },
                    particles: layer({
                        lifetime: 1,
                        kinetics: { velocity: { angle: 0.5, magnitude: 100 } },
                    }),
                }),
            ],
        })
        const stateOf = (renderer: FakeRenderer) =>
            renderer.groups.map((group) =>
                group.particles.map((p) => [p.x, p.y, p.rotation, p.scaleX, p.scaleY, p.alpha, p.tint]),
            )

        const animatedRenderer = new FakeRenderer()
        const animated = new PerseonAnimation(config, animatedRenderer).play({ parent: world })
        const directRenderer = new FakeRenderer()
        const direct = new PerseonPlayback(config, directRenderer)
        direct.mount(world)
        direct.start(true)

        // Ticks with births and with deaths; the config draws nothing random.
        let mostAlive = 0
        for (let frame = 0; frame < 60; frame++) {
            animated.update(20)
            direct.update(20)
            expect(stateOf(directRenderer)).toEqual(stateOf(animatedRenderer))
            expect(direct.numberOfParticles).toBe(animated.numberOfParticles)
            mostAlive = Math.max(mostAlive, direct.numberOfParticles)
        }
        expect(mostAlive).toBeGreaterThan(0)
    })
})

describe('building is atomic: validation happens before anything is built', () => {
    beforeEach(() => expect.hasAssertions())

    /** A valid first emitter and a second one the validation rejects. */
    const invalidSecond = (): ParticleAnimationOptions => {
        const config = animation({
            emitters: [emitter({ id: 'ok' }), emitter({ id: 'bad' })],
        })
        // A layer that names an unknown region: caught by `assertEmitterOptions`, per emitter.
        ;(config.emitters[1].particles as ParticleLayerOptions).kill = { regionId: 'nowhere', behavior: 'inside' }
        return config
    }

    test('a hand-built playback with an invalid later emitter throws and builds no root node', () => {
        const renderer = new FakeRenderer()
        const createRootNode = vi.spyOn(renderer, 'createRootNode')

        expect(() => new PerseonPlayback(invalidSecond(), renderer)).toThrow(/region/i)

        expect(createRootNode).not.toHaveBeenCalled()
        expect(renderer.nodes).toHaveLength(0)
        expect(renderer.groups).toHaveLength(0)
    })

    test('the same config is rejected when the animation is created', () => {
        const renderer = new FakeRenderer()

        expect(() => new PerseonAnimation(invalidSecond(), renderer)).toThrow(/region/i)

        expect(renderer.nodes).toHaveLength(0)
    })
})
