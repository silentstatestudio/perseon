import { beforeEach, describe, expect, test } from 'vitest'
import { createAnimationData } from '../simulation/AnimationData'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { createDiagnostics } from '../utils/diagnostics'
import type { ParticleAnimationOptions } from '../types'
import { prepareSet, type SetContext } from './setValidation'

/**
 * Where a config that does not load says the problem is: the path of the field in the file, under the
 * emitter that holds it. Every case puts the bad field in the SECOND emitter, so that a path that forgets
 * which emitter (or names the field by an internal key) cannot pass by luck.
 */

const NOT_A_NUMBER = Number.NaN

const layer = (overrides: Record<string, unknown> = {}) => ({ texture: 't', lifetime: 1, ...overrides })

const pointForce = {
    id: 'p1',
    name: 'p',
    mode: 'attract',
    falloff: 'linear',
    strength: 1,
    radius: 1,
    position: { x: 0, y: 0 },
    enabled: true,
}

const identity = {
    points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
    ],
    segmentBends: [0],
}

/** A valid first emitter, and a second one with `emitter` laid over a valid base. */
const fileWith = (emitter: Record<string, unknown> = {}, root: Record<string, unknown> = {}) =>
    ({
        formatVersion: 3,
        events: ['hit'],
        pointForces: [pointForce],
        ...root,
        emitters: [
            { emission: { rate: 1 }, particles: layer() },
            { emission: { rate: 1 }, particles: layer(), ...emitter },
        ],
    }) as unknown as ParticleAnimationOptions

const secondLayer = (overrides: Record<string, unknown>) => fileWith({ particles: layer(overrides) })

const layerList = (entries: Record<string, unknown>[], weights: unknown[] = []) => ({
    selectionMode: 'ordered',
    values: entries.map((value, index) => ({ value, weight: weights[index] ?? 1 })),
})

const pathOf = (config: ParticleAnimationOptions): string => {
    try {
        createAnimationData(config, 'PerseonAnimation')
    } catch (error) {
        expect(error).toBeInstanceOf(PerseonConfigError)
        return (error as PerseonConfigError).path
    }
    throw new Error('expected a PerseonConfigError, and nothing was thrown')
}

const messageOf = (config: ParticleAnimationOptions): string => {
    try {
        createAnimationData(config, 'PerseonAnimation')
    } catch (error) {
        return (error as Error).message
    }
    throw new Error('expected a PerseonConfigError, and nothing was thrown')
}

const E = 'emitters[1]'
const P = `${E}.particles`

type Case = [name: string, config: ParticleAnimationOptions, path: string]

describe('the path of a load error is the field in the file, under its emitter', () => {
    beforeEach(() => expect.hasAssertions())

    const emitterFields: Case[] = [
        ['emission.rate', fileWith({ emission: { rate: NOT_A_NUMBER } }), `${E}.emission.rate`],
        ['emission.count', fileWith({ emission: { count: NOT_A_NUMBER } }), `${E}.emission.count`],
        ['emission.duration', fileWith({ emission: { duration: NOT_A_NUMBER } }), `${E}.emission.duration`],
        [
            'emission.spawnStrategy',
            fileWith({ emission: { spawnStrategy: 'sideways' } }),
            `${E}.emission.spawnStrategy`,
        ],
        ['playback.startDelay', fileWith({ playback: { startDelay: NOT_A_NUMBER } }), `${E}.playback.startDelay`],
        ['playback.interval', fileWith({ playback: { interval: NOT_A_NUMBER } }), `${E}.playback.interval`],
        ['playback.repeat', fileWith({ playback: { repeat: NOT_A_NUMBER } }), `${E}.playback.repeat`],
        [
            'initialState.simulateTime',
            fileWith({ initialState: { simulateTime: NOT_A_NUMBER } }),
            `${E}.initialState.simulateTime`,
        ],
        [
            'initialState.ensureAliveCount',
            fileWith({ initialState: { ensureAliveCount: NOT_A_NUMBER } }),
            `${E}.initialState.ensureAliveCount`,
        ],
        ['capacity.maxAlive', fileWith({ capacity: { maxAlive: NOT_A_NUMBER } }), `${E}.capacity.maxAlive`],
        [
            'capacity.initialPoolSize',
            fileWith({ capacity: { maxAlive: 5, initialPoolSize: NOT_A_NUMBER } }),
            `${E}.capacity.initialPoolSize`,
        ],
        [
            'capacity.limitStrategy',
            fileWith({ capacity: { maxAlive: 5, limitStrategy: 'bogus' } }),
            `${E}.capacity.limitStrategy`,
        ],
        [
            'randomness.seed',
            fileWith({ randomness: { seedMode: 'fixed', seed: NOT_A_NUMBER } }),
            `${E}.randomness.seed`,
        ],
        ['randomness.seed without a fixed mode', fileWith({ randomness: { seed: 4 } }), `${E}.randomness.seed`],
        ['randomness.seedMode', fileWith({ randomness: { seedMode: 'bogus' } }), `${E}.randomness.seedMode`],
        [
            'performance.maxUpdateRate',
            fileWith({ performance: { maxUpdateRate: NOT_A_NUMBER } }),
            `${E}.performance.maxUpdateRate`,
        ],
        [
            'performance.warmUpMaxTicks',
            fileWith({ performance: { warmUpMaxTicks: NOT_A_NUMBER } }),
            `${E}.performance.warmUpMaxTicks`,
        ],
        ['an emitter id with a dot', fileWith({ id: 'a.b' }), `${E}.id`],
        ['visible', fileWith({ visible: 'no' }), `${E}.visible`],
        [
            'eventBindings, an undeclared event',
            fileWith({ eventBindings: { ghost: { emitterTrigger: 'onEmitStart' } } }),
            `${E}.eventBindings['ghost']`,
        ],
        [
            'eventBindings, an unknown trigger',
            fileWith({ eventBindings: { hit: { emitterTrigger: 'onNothing' } } }),
            `${E}.eventBindings['hit'].emitterTrigger`,
        ],
        [
            'an emission.rate that reads a field of the particle',
            fileWith({ emission: { rate: { sourceParameterId: 'lifeProgress', transferFunction: identity } } }),
            `${E}.emission.rate`,
        ],
        [
            'a Modulated emission.rate',
            fileWith({ emission: { rate: { base: 1, modifiers: [] } } }),
            `${E}.emission.rate`,
        ],
        ['a nested localParameters', fileWith({ localParameters: [] }), `${E}.localParameters`],
    ]

    test.each(emitterFields)('%s', (_name, config, path) => {
        expect(pathOf(config)).toBe(path)
    })

    const animationFields: Case[] = [
        [
            'performance.maxUpdateRate, at the root',
            fileWith({}, { performance: { maxUpdateRate: NOT_A_NUMBER } }),
            'performance.maxUpdateRate',
        ],
        [
            'performance.warmUpMaxTicks, at the root',
            fileWith({}, { performance: { warmUpMaxTicks: NOT_A_NUMBER } }),
            'performance.warmUpMaxTicks',
        ],
        ['randomness.seed, at the root', fileWith({}, { randomness: { seed: NOT_A_NUMBER } }), 'randomness.seed'],
        [
            'externalForces.damping',
            fileWith({}, { externalForces: { damping: NOT_A_NUMBER } }),
            'externalForces.damping',
        ],
        [
            'externalForces.gravity',
            fileWith({}, { externalForces: { gravity: NOT_A_NUMBER } }),
            'externalForces.gravity',
        ],
        [
            'externalForces.wind.magnitude',
            fileWith({}, { externalForces: { wind: { magnitude: NOT_A_NUMBER, angle: 0 } } }),
            'externalForces.wind.magnitude',
        ],
        [
            'externalForces.wind.angle',
            fileWith({}, { externalForces: { wind: { magnitude: 0, angle: NOT_A_NUMBER } } }),
            'externalForces.wind.angle',
        ],
        [
            'a region',
            fileWith({}, { regions: [{ id: 'r', area: { center: { x: 0, y: 0 }, radius: NOT_A_NUMBER } }] }),
            "ParticleAnimationOptions.regions['r'].area.radius",
        ],
        [
            'a point force',
            fileWith({}, { pointForces: [{ ...pointForce, strength: NOT_A_NUMBER }] }),
            "ParticleAnimationOptions.pointForces['p1'].strength",
        ],
        [
            'a point force position',
            fileWith({}, { pointForces: [{ ...pointForce, position: { x: NOT_A_NUMBER, y: 0 } }] }),
            "ParticleAnimationOptions.pointForces['p1'].position.x",
        ],
        [
            'a global',
            fileWith(
                {},
                {
                    globalParameters: [
                        { id: 'g', type: 'continuous', label: 'g', domain: { min: 0, max: 1 }, value: NOT_A_NUMBER },
                    ],
                },
            ),
            "ParticleAnimationOptions.globalParameters['g']",
        ],
        [
            'a local',
            fileWith(
                {},
                {
                    localParameters: [
                        { id: 'l', type: 'continuous', label: 'l', domain: { min: 0, max: 1 }, value: NOT_A_NUMBER },
                    ],
                },
            ),
            "ParticleAnimationOptions.localParameters['l']",
        ],
    ]

    test.each(animationFields)('%s', (_name, config, path) => {
        expect(pathOf(config)).toBe(path)
    })

    const layerFields: Case[] = [
        ['a single layer: lifetime', secondLayer({ lifetime: NOT_A_NUMBER }), `${P}.lifetime`],
        [
            'texture, a sprite sheet fps',
            secondLayer({ texture: { textures: ['a'], animationFPS: NOT_A_NUMBER } }),
            `${P}.texture.animationFPS`,
        ],
        ['texture, a sprite sheet without frames', secondLayer({ texture: { textures: [] } }), `${P}.texture`],
        ['blendMode', secondLayer({ blendMode: 'bogus' }), `${P}.blendMode`],
        ['visible', secondLayer({ visible: 'no' }), `${P}.visible`],
        [
            'kill, an undeclared region',
            secondLayer({ kill: { regionId: 'nowhere', behavior: 'inside' } }),
            `${P}.kill.regionId`,
        ],
        [
            'kill, a behavior of an earlier format',
            secondLayer({ kill: { regionId: 'nowhere', behavior: 'killInside' } }),
            `${P}.kill.behavior`,
        ],
        ['kill, present but not an object', secondLayer({ kill: null }), `${P}.kill`],
        ['region, present with no value', secondLayer({ region: null }), `${P}.region`],
        [
            'region, the key of an earlier format',
            secondLayer({ region: { regionId: 'nowhere', behavior: 'killInside' } }),
            `${P}.region`,
        ],
        [
            'kinetics.position',
            secondLayer({ kinetics: { position: { x: NOT_A_NUMBER, y: 0 } } }),
            `${P}.kinetics.position.x`,
        ],
        [
            'kinetics.velocity',
            secondLayer({ kinetics: { velocity: { angle: 0, magnitude: NOT_A_NUMBER } } }),
            `${P}.kinetics.velocity.magnitude`,
        ],
        ['kinetics.maxVelocity', secondLayer({ kinetics: { maxVelocity: NOT_A_NUMBER } }), `${P}.kinetics.maxVelocity`],
        ['color.value', secondLayer({ color: { value: NOT_A_NUMBER } }), `${P}.color.value`],
        ['alpha.value', secondLayer({ alpha: { value: NOT_A_NUMBER } }), `${P}.alpha.value`],
        ['scale.value', secondLayer({ scale: { value: NOT_A_NUMBER } }), `${P}.scale.value`],
        ['rotation.velocity', secondLayer({ rotation: { velocity: NOT_A_NUMBER } }), `${P}.rotation.velocity`],
        [
            'externalForces.dampingFactor',
            secondLayer({ externalForces: { dampingFactor: NOT_A_NUMBER } }),
            `${P}.externalForces.dampingFactor`,
        ],
        [
            'externalForces.gravityFactor',
            secondLayer({ externalForces: { gravityFactor: NOT_A_NUMBER } }),
            `${P}.externalForces.gravityFactor`,
        ],
        [
            'externalForces.windFactor',
            secondLayer({ externalForces: { windFactor: NOT_A_NUMBER } }),
            `${P}.externalForces.windFactor`,
        ],
        [
            'externalForces.pointForceFactors, a factor',
            secondLayer({ externalForces: { pointForceFactors: { p1: NOT_A_NUMBER } } }),
            `${P}.externalForces.pointForceFactors['p1']`,
        ],
        [
            'externalForces.pointForceFactors, an undeclared force',
            secondLayer({ externalForces: { pointForceFactors: { ghost: 1 } } }),
            `${P}.externalForces.pointForceFactors['ghost']`,
        ],
        [
            'events, an undeclared event',
            secondLayer({ events: { ghost: { particleTrigger: 'onSpawn' } } }),
            `${P}.events['ghost']`,
        ],
        [
            'events, an unknown trigger',
            secondLayer({ events: { hit: { particleTrigger: 'onNothing' } } }),
            `${P}.events['hit'].particleTrigger`,
        ],
    ]

    test.each(layerFields)('%s', (_name, config, path) => {
        expect(pathOf(config)).toBe(path)
    })

    const lists: Case[] = [
        [
            'a list of layers: the bad field of the second one',
            fileWith({ particles: layerList([layer(), layer({ alpha: { value: NOT_A_NUMBER } })]) }),
            `${P}.values[1].value.alpha.value`,
        ],
        [
            'a list of layers: the first one',
            fileWith({ particles: layerList([layer({ blendMode: 'bogus' }), layer()]) }),
            `${P}.values[0].value.blendMode`,
        ],
        [
            'a list of layers: a weight',
            fileWith({ particles: layerList([layer(), layer()], [1, NOT_A_NUMBER]) }),
            `${P}.values[1].weight`,
        ],
        [
            'a list of layers: its selection mode',
            fileWith({ particles: { ...layerList([layer()]), selectionMode: 'bogus' } }),
            `${P}.selectionMode`,
        ],
        ['a list of layers: empty', fileWith({ particles: layerList([]) }), P],
        [
            'a list in a value: an entry',
            secondLayer({
                alpha: { value: { selectionMode: 'ordered', values: [{ value: 1 }, { value: NOT_A_NUMBER }] } },
            }),
            `${P}.alpha.value.values[1].value`,
        ],
        [
            'a list in a value: a weight',
            secondLayer({
                alpha: {
                    value: { selectionMode: 'ordered', values: [{ value: 1 }, { value: 1, weight: NOT_A_NUMBER }] },
                },
            }),
            `${P}.alpha.value.values[1].weight`,
        ],
        [
            'a list in a position: a coordinate of an entry',
            secondLayer({
                kinetics: {
                    position: {
                        selectionMode: 'ordered',
                        values: [{ value: { x: 0, y: 0 } }, { value: { x: 0, y: NOT_A_NUMBER } }],
                    },
                },
            }),
            `${P}.kinetics.position.values[1].value.y`,
        ],
        [
            'a list of colors: an entry',
            secondLayer({
                color: { value: { selectionMode: 'ordered', values: [{ value: 0 }, { value: 0x1000000 }] } },
            }),
            `${P}.color.value.values[1].value`,
        ],
        [
            'a list of textures: a sprite sheet of an entry',
            secondLayer({
                texture: {
                    selectionMode: 'ordered',
                    values: [{ value: 'a' }, { value: { textures: ['a'], animationFPS: NOT_A_NUMBER } }],
                },
            }),
            `${P}.texture.values[1].value.animationFPS`,
        ],
        [
            'a list of layers, then a list in one of its values',
            fileWith({
                particles: layerList([
                    layer(),
                    layer({ alpha: { value: { selectionMode: 'ordered', values: [{ value: NOT_A_NUMBER }] } } }),
                ]),
            }),
            `${P}.values[1].value.alpha.value.values[0].value`,
        ],
    ]

    test.each(lists)('%s', (_name, config, path) => {
        expect(pathOf(config)).toBe(path)
    })

    const nodes: Case[] = [
        [
            'a curve: a point of a range distribution',
            secondLayer({
                alpha: {
                    value: {
                        min: 0,
                        max: 1,
                        distribution: {
                            points: [
                                { x: NOT_A_NUMBER, y: 0 },
                                { x: 1, y: 1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
            }),
            `${P}.alpha.value.distribution.points[0].x`,
        ],
        [
            'a Range with min over max',
            secondLayer({ rotation: { value: { min: 2, max: 1 } } }),
            `${P}.rotation.value.min`,
        ],
        [
            'a modifier: its blend',
            secondLayer({
                alpha: {
                    value: {
                        base: 1,
                        modifiers: [
                            { blend: 'bogus', strength: 1, source: { type: 'paramRef', sourceParameterId: 'x' } },
                        ],
                    },
                },
            }),
            `${P}.alpha.value.modifiers[0].blend`,
        ],
        [
            'a modifier: the second one, a modulator inside it',
            secondLayer({
                alpha: {
                    value: {
                        base: 1,
                        modifiers: [
                            { blend: 'add', strength: 1, source: { type: 'paramRef', sourceParameterId: 'x' } },
                            {
                                blend: 'add',
                                strength: 1,
                                source: {
                                    type: 'modulator',
                                    modulator: {
                                        shape: 'sine',
                                        frequency: NOT_A_NUMBER,
                                        amplitude: 1,
                                        offset: 0,
                                        phase: 0,
                                    },
                                },
                            },
                        ],
                    },
                },
            }),
            `${P}.alpha.value.modifiers[1].source.modulator.frequency`,
        ],
        [
            'a gradient stop',
            secondLayer({
                color: {
                    value: {
                        sourceParameterId: 'lifeProgress',
                        stops: [
                            [0, 0xff0000],
                            [1, 0x1000000],
                        ],
                    },
                },
            }),
            `${P}.color.value.stops[1].color`,
        ],
        [
            'a ring area',
            secondLayer({
                kinetics: { position: { center: { x: 0, y: 0 }, innerRadius: 9, outerRadius: 1 } },
            }),
            `${P}.kinetics.position.innerRadius`,
        ],
    ]

    test.each(nodes)('%s', (_name, config, path) => {
        expect(pathOf(config)).toBe(path)
    })

    test('the message starts with the path, and says what was expected', () => {
        expect(messageOf(fileWith({ emission: { rate: NOT_A_NUMBER } }))).toMatch(
            /^Parameter emitters\[1\]\.emission\.rate: Value must be a finite number/,
        )
        expect(messageOf(fileWith({ capacity: { maxAlive: 5, limitStrategy: 'bogus' } }))).toMatch(
            /^Parameter emitters\[1\]\.capacity\.limitStrategy must be one of preventNew, killOldest, killRandom/,
        )
        expect(messageOf(secondLayer({ externalForces: { dampingFactor: NOT_A_NUMBER } }))).toMatch(
            /^Parameter emitters\[1\]\.particles\.externalForces\.dampingFactor: Value must be a finite number/,
        )
    })

    test('the first emitter is named by its own index', () => {
        const config = fileWith()
        const first = config.emitters[0] as unknown as { emission: { rate: number } }
        first.emission.rate = NOT_A_NUMBER
        expect(pathOf(config)).toBe('emitters[0].emission.rate')
    })
})

describe('set keeps naming the option by its own path', () => {
    const context = (): SetContext => ({
        options: fileWith(),
        diagnostics: createDiagnostics('warn'),
    })

    test.each(['emission.rate', 'emission.count', 'playback.interval', 'initialState.simulateTime'])('%s', (path) => {
        try {
            prepareSet({ scope: 'emitter', path }, NOT_A_NUMBER, context())
        } catch (error) {
            expect(error).toBeInstanceOf(PerseonConfigError)
            expect((error as PerseonConfigError).path).toBe(path)
            return
        }
        throw new Error('expected a PerseonConfigError, and nothing was thrown')
    })
})
