import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, runTrace, type Status } from './harness'
import { emitter, singleLayer, type ParameterSpec } from './fixtures'
import { animation } from './fixtures'
import { subscribe } from './surface'

// D18 is closed at load, including `sampleScope`. Left out, and closed together with format 2:
//   - Linked sources that do not resolve: they depend on the format-2 locals.
// The scope rule (a local only reads sources of its own scope or wider) is closed as well.
export const status: Status = 'changed'

/** Plays `config` for `frames` frames; a config the engine rejects makes the test fail by throwing. */
const run = (config: Parameters<typeof runTrace>[0], frames = 3) => runTrace(config, { frames })

/** Which of `names` fire while a stage plays `config`, subscribed right after `play()`. */
const firedEvents = (config: Parameters<typeof createStage>[0], names: string[]) => {
    const stage = createStage(config)
    const playback = stage.play()
    const fired: string[] = []
    // Subscribing (DX4) to an undeclared name throws: only the declared ones are listened to.
    names.filter((name) => playback.hasEvent(name)).forEach((name) => subscribe(playback, name, () => fired.push(name)))
    stage.pump(20, 3)
    return { fired, registered: playback.getEventNames() }
}

const pointForce = {
    id: 'wind1',
    name: 'w',
    mode: 'attract' as const,
    falloff: 'linear' as const,
    strength: 1,
    radius: 1,
    position: { x: 0, y: 0 },
    enabled: true,
}

describe('[D18] what the load validation rejects and accepts', () => {
    beforeEach(() => expect.hasAssertions())

    // Finite numbers. formerly: NaN reached the renderer.
    test('[D18] NaN is rejected at load, with the path of the field', () => {
        expect(() => run(singleLayer({ alpha: { value: NaN } }))).toThrow(/emitters\[0\]\.particles\.alpha\.value/)
        expect(() => run(singleLayer({ kinetics: { position: { x: NaN, y: 0 } } }))).toThrow(
            /emitters\[0\]\.particles\.kinetics\.position\.x/,
        )
    })

    // Finite numbers. formerly: the string went through as it was ('0.5' and '1').
    test('[D18] a string where a number goes is rejected at load, with the path of the field', () => {
        expect(() => run(singleLayer({ alpha: { value: '0.5' as unknown as number } }))).toThrow(
            /emitters\[0\]\.particles\.alpha\.value/,
        )
        expect(() => run(singleLayer({ rotation: { value: '1' as unknown as number } }))).toThrow(
            /emitters\[0\]\.particles\.rotation\.value/,
        )
    })

    // min <= max. formerly: a Range with min > max loaded and sampled between the two.
    test('[D18] a Range with min > max is rejected at load, with the path of the field', () => {
        expect(() =>
            run(singleLayer({ rotation: { value: { min: 2, max: 1 } } }, { emission: { count: 20 } }), 1),
        ).toThrow(/emitters\[0\]\.particles\.rotation\.value.*min/)
    })

    test('[D18] a Range with min == max still loads and samples that value', () => {
        const trace = run(singleLayer({ rotation: { value: { min: 1, max: 1 } } }, { emission: { count: 5 } }), 1)
        expect(trace.last.particles.map((particle) => particle.rotation)).toEqual([1, 1, 1, 1, 1])
    })

    // innerRadius <= outerRadius. formerly: a ring with inner > outer loaded and spawned between the radii.
    test('[D18] a ring with innerRadius > outerRadius is rejected at load, with the path of the field', () => {
        expect(() =>
            run(
                singleLayer(
                    { kinetics: { position: { center: { x: 0, y: 0 }, innerRadius: 50, outerRadius: 10 } } },
                    { emission: { count: 30 } },
                ),
                1,
            ),
        ).toThrow(/emitters\[0\]\.particles\.kinetics\.position.*innerRadius/)
    })

    test('[D18] a ring with innerRadius == outerRadius still loads and spawns on that radius', () => {
        const trace = run(
            singleLayer(
                { kinetics: { position: { center: { x: 0, y: 0 }, innerRadius: 20, outerRadius: 20 } } },
                { emission: { count: 10 } },
            ),
            1,
        )
        expect(trace.last.particles).toHaveLength(10)
        trace.last.particles.forEach((particle) => {
            expect(Math.hypot(particle.x, particle.y)).toBeCloseTo(20, 6)
        })
    })

    // Enums. formerly: blendMode, selectionMode, limitStrategy, spawnStrategy and seedMode
    // outside their enum loaded (1 particle each).
    test('[D18] a value outside an enum is rejected at load, with the path of the field', () => {
        expect(() => run(singleLayer({ blendMode: 'bogus' as never }))).toThrow(
            /emitters\[0\]\.particles\.blendMode.*must be one of/,
        )
        const list = { values: [{ value: 1, weight: 1 }], selectionMode: 'bogus' as never }
        expect(() => run(singleLayer({ rotation: { value: list } }))).toThrow(
            /emitters\[0\]\.particles\.rotation\.value.*selectionMode.*must be one of/,
        )
        expect(() => run(singleLayer({}, { capacity: { maxAlive: 5, limitStrategy: 'bogus' as never } }))).toThrow(
            /capacity\.limitStrategy.*must be one of/,
        )
        expect(() => run(singleLayer({}, { emission: { count: 1, spawnStrategy: 'bogus' as never } }))).toThrow(
            /emission\.spawnStrategy.*must be one of/,
        )
        expect(() => run(singleLayer({}, { randomness: { seedMode: 'bogus' as never } }))).toThrow(
            /randomness\.seedMode.*must be one of/,
        )
    })

    test('[D18] ...and every value the enums do define still loads', () => {
        ;(['normal', 'add', 'screen', 'multiply'] as const).forEach((blendMode) => {
            expect(run(singleLayer({ blendMode })).last.particles).toHaveLength(1)
        })
        ;(['ordered', 'shuffle', 'random'] as const).forEach((selectionMode) => {
            const list = { values: [{ value: 1, weight: 1 }], selectionMode }
            expect(run(singleLayer({ rotation: { value: list } })).last.particles[0].rotation).toBe(1)
        })
        ;(['preventNew', 'killOldest', 'killRandom'] as const).forEach((limitStrategy) => {
            expect(run(singleLayer({}, { capacity: { maxAlive: 5, limitStrategy } })).last.particles).toHaveLength(1)
        })
        ;(['front', 'back', 'random'] as const).forEach((spawnStrategy) => {
            expect(run(singleLayer({}, { emission: { count: 1, spawnStrategy } })).last.particles).toHaveLength(1)
        })
        expect(run(singleLayer({}, { randomness: { seedMode: 'auto' } })).last.particles).toHaveLength(1)
        expect(run(singleLayer({}, { randomness: { seedMode: 'fixed', seed: 3 } })).last.particles).toHaveLength(1)
    })

    test('[D18] ...but a point force with an unknown mode is rejected (some enums are checked today)', () => {
        const bogus = {
            id: 'a',
            name: 'a',
            mode: 'bogus',
            falloff: 'linear',
            strength: 1,
            radius: 1,
            position: { x: 0, y: 0 },
        }
        expect(() => run(singleLayer({}, {}, { pointForces: [bogus as never] }))).toThrow(
            /pointForces\['a'\]\.mode must be one of attract, repel/,
        )
    })

    // Binding references. formerly: a binding to an undeclared event loaded and never fired.
    test('[D18] a binding to a declared event loads and fires; one to an undeclared event is rejected at load', () => {
        const declared = singleLayer({ events: { real: { particleTrigger: 'onSpawn' } } }, {}, { events: ['real'] })
        expect(firedEvents(declared, ['real', 'ghost']).fired).toEqual(['real'])

        const undeclared = singleLayer({ events: { ghost: { particleTrigger: 'onSpawn' } } }, {}, { events: ['real'] })
        expect(() => run(undeclared)).toThrow(/emitters\[0\]\.particles\.events.*ghost/)

        const emitterSide = singleLayer({}, { eventBindings: { ghost: { emitterTrigger: 'onEmitStart' } } })
        expect(() => run(emitterSide)).toThrow(/eventBindings.*ghost/)

        // `onEmitStop`, not `onEmitStart`: the start fires inside `play()`, before `firedEvents` subscribes.
        const emitterDeclared = singleLayer(
            {},
            { eventBindings: { real: { emitterTrigger: 'onEmitStop' } } },
            { events: ['real'] },
        )
        expect(firedEvents(emitterDeclared, ['real']).fired).toEqual(['real'])
    })

    // Malformed bindings. formerly: an unknown trigger or an entry that is not an object was silently dropped.
    test('[D18] a malformed binding (unknown trigger, not an object) is rejected at load, with its path', () => {
        const unknownTrigger = singleLayer(
            { events: { real: { particleTrigger: 'onNothing' as never } } },
            {},
            { events: ['real'] },
        )
        expect(() => run(unknownTrigger)).toThrow(/emitters\[0\]\.particles\.events.*real.*particleTrigger/)

        const notAnObject = singleLayer({ events: { real: 5 as never } }, {}, { events: ['real'] })
        expect(() => run(notAnObject)).toThrow(/emitters\[0\]\.particles\.events.*real/)

        const emitterTrigger = singleLayer(
            {},
            { eventBindings: { real: { emitterTrigger: 'onSpawn' as never } } },
            { events: ['real'] },
        )
        expect(() => run(emitterTrigger)).toThrow(/eventBindings.*real.*emitterTrigger/)
    })

    // Point-force factor references. formerly: a key that does not exist was ignored.
    test('[D18] a pointForceFactors key that is not a declared point force is rejected at load', () => {
        const ghost = { externalForces: { pointForceFactors: { ghost: 1 } } }
        expect(() => run(singleLayer(ghost, {}, { pointForces: [pointForce] }))).toThrow(/pointForceFactors.*ghost/)
        expect(() => run(singleLayer(ghost))).toThrow(/pointForceFactors.*ghost/)

        const declared = { externalForces: { pointForceFactors: { wind1: 1 } } }
        expect(run(singleLayer(declared, {}, { pointForces: [pointForce] })).last.particles).toHaveLength(1)
    })

    // Region references were already validated before; pinned here with their control.
    test('[D18] a layer region that is not declared is rejected at load; a declared one loads', () => {
        const region = { id: 'zone', area: { center: { x: 0, y: 0 }, radius: 10 } }
        // formerly: the layer named it in `region`, behavior 'killOutside'
        const ref = (regionId: string) => ({ kill: { regionId, behavior: 'outside' as const } })
        expect(() => run(singleLayer(ref('ghost'), {}, { regions: [region] }))).toThrow(/regionId 'ghost'/)
        expect(run(singleLayer(ref('zone'), {}, { regions: [region] })).last.particles).toHaveLength(1)
    })

    // Color in 0..0xFFFFFF. formerly: any finite number passed.
    test('[D18] a color outside 0..0xFFFFFF is rejected at load, with the path of the field', () => {
        expect(() => run(singleLayer({ color: { value: 0x1000000 } }))).toThrow(
            /emitters\[0\]\.particles\.color\.value/,
        )
        expect(() => run(singleLayer({ color: { value: -1 } }))).toThrow(/emitters\[0\]\.particles\.color\.value/)
        expect(run(singleLayer({ color: { value: 0xffffff } })).last.particles).toHaveLength(1)
        expect(run(singleLayer({ color: { value: 0 } })).last.particles).toHaveLength(1)
    })

    // Presence by `!== undefined`. formerly: maxUpdateRate 0 loaded and meant "no limit".
    test('[D18] presence is `!== undefined`: maxUpdateRate 0 is now a domain error, like -1', () => {
        expect(() => run(singleLayer({}, {}, { performance: { maxUpdateRate: 0 } }))).toThrow(
            /maxUpdateRate: Value 0 is out of bounds/,
        )
        expect(() => run(singleLayer({}, {}, { performance: { maxUpdateRate: -1 } }))).toThrow(
            /maxUpdateRate: Value -1 is out of bounds/,
        )
    })

    // Same on the emitter. formerly: warmUpMaxTicks 0 loaded (1 particle).
    test('[D18] the same presence check on the emitter: warmUpMaxTicks 0 and -1 are rejected', () => {
        expect(() => run(singleLayer({}, { performance: { warmUpMaxTicks: 0 } }))).toThrow(
            /warmUpMaxTicks: Value 0 is out of bounds/,
        )
        expect(() => run(singleLayer({}, { performance: { warmUpMaxTicks: -1 } }))).toThrow(
            /warmUpMaxTicks: Value -1 is out of bounds/,
        )
    })

    // Finite numbers. formerly: the string was coerced ('500' was 500, wind '100' was 100).
    test('[D18] a string in externalForces is rejected at load, with the name of the field', () => {
        expect(() => run(singleLayer({}, {}, { externalForces: { gravity: '500' as unknown as number } }))).toThrow(
            /gravity/,
        )
        expect(() =>
            run(singleLayer({}, {}, { externalForces: { wind: { magnitude: '100', angle: 0 } as never } })),
        ).toThrow(/externalForces\.wind\.magnitude/)
    })

    // The type says number. formerly: a Range object loaded and was ignored
    // (gravity {min:100,max:100} did not accelerate: vy stayed at 0).
    test('[D18] externalForces of the wrong type are rejected at load: a Range object, with the name of the field', () => {
        expect(() =>
            run(singleLayer({}, {}, { externalForces: { gravity: { min: 100, max: 100 } as unknown as number } })),
        ).toThrow(/gravity/)
        expect(() =>
            run(singleLayer({}, {}, { externalForces: { damping: { min: 0, max: 0.5 } as unknown as number } })),
        ).toThrow(/damping/)
        expect(() =>
            run(
                singleLayer({}, {}, { externalForces: { wind: { magnitude: { min: 1, max: 2 }, angle: 0 } as never } }),
            ),
        ).toThrow(/externalForces\.wind\.magnitude/)
    })

    // NaN no longer slips past the truthy guard. formerly: damping NaN loaded.
    test('[D18] damping NaN is rejected at load, with the name of the field', () => {
        const velocity = { kinetics: { velocity: { angle: 0, magnitude: 100 } } }
        expect(() => run(singleLayer(velocity, {}, { externalForces: { damping: NaN } }), 5)).toThrow(/damping/)
    })

    // `sampleScope` in the enum. formerly: any value loaded.
    test('[D18] a sampleScope outside the enum is rejected at load, with the path of the field', () => {
        const bogus = (): ParameterSpec => ({
            id: 'p',
            type: 'continuous',
            label: 'p',
            domain: { min: 0, max: 10 },
            value: 1,
            sampleScope: 'bogus' as never,
        })
        expect(() => run(singleLayer({ localParameters: [bogus()] }))).toThrow(/sampleScope.*must be one of/)
        expect(() => run(singleLayer({}, { localParameters: [bogus()] }))).toThrow(/sampleScope.*must be one of/)
        expect(() => run(singleLayer({}, {}, { globalParameters: [bogus()] }))).toThrow(/sampleScope.*must be one of/)
    })

    // Scope rule. formerly: a 'playback' local that read an emitter or particle field loaded.
    describe('[D18] the scope rule: a local reads sources of its own scope or wider', () => {
        const identity = {
            points: [
                { x: 0, y: 0 },
                { x: 100, y: 100 },
            ],
            segmentBends: [0],
        }
        const linkedLocal = (id: string, source: string, sampleScope: 'playback' | 'emitter' | 'particle') => ({
            id,
            type: 'continuous' as const,
            label: id,
            domain: { min: 0, max: 100 },
            value: { sourceParameterId: source, transferFunction: identity },
            sampleScope,
        })
        /** An emitter node that reads `id`: the repeat interval, so that its local is registered. */
        const reader = (id: string) => ({
            playback: {
                interval: {
                    sourceParameterId: id,
                    transferFunction: {
                        points: [
                            { x: 0, y: 0 },
                            { x: 100, y: 0 },
                        ],
                        segmentBends: [0],
                    },
                },
            },
        })
        const withPlayback = (source: string) =>
            animation({ globalParameters: [linkedLocal('p', source, 'playback')], emitters: [emitter()] })
        const withEmitter = (source: string) =>
            animation({
                emitters: [emitter({ ...reader('e'), localParameters: [linkedLocal('e', source, 'emitter')] })],
            })

        test('[D18] a playback local that reads an emitter field is rejected at load, with its path', () => {
            expect(() => run(withPlayback('spawnRate'))).toThrow(/localParameters\['p'\].*spawnRate/)
        })

        test('[D18] a playback local with a blank source reads spawnRate, so it is rejected at load too', () => {
            // A blank source falls back to the emitter's spawnRate (compileScopeLinkedParameter).
            expect(() => run(withPlayback(''))).toThrow(/localParameters\['p'\].*spawnRate/)
        })

        test('[D18] a playback local that reads a particle field is rejected at load, with its path', () => {
            expect(() => run(withPlayback('lifeProgress'))).toThrow(/localParameters\['p'\].*lifeProgress/)
        })

        test('[D18] an emitter local that reads a particle field is rejected at load, with its path', () => {
            expect(() => run(withEmitter('positionX'))).toThrow(/localParameters\['e'\].*positionX/)
        })

        test('[D18] a playback local that reads an emitter local is rejected at load, with its path', () => {
            const config = animation({
                globalParameters: [linkedLocal('p', 'e', 'playback')],
                emitters: [
                    emitter({
                        ...reader('e'),
                        localParameters: [{ ...linkedLocal('e', 'gravity', 'emitter'), value: 5 }],
                    }),
                ],
            })
            expect(() => run(config)).toThrow(/localParameters\['p'\].*'e'/)
        })

        test('[D18] ...while the allowed directions load: playback reads gravity, emitter reads spawnRate and a playback local', () => {
            expect(run(withPlayback('gravity')).last.particles).toHaveLength(1)
            expect(run(withEmitter('spawnRate')).last.particles).toHaveLength(1)
            const config = animation({
                globalParameters: [{ ...linkedLocal('p', 'gravity', 'playback') }],
                emitters: [emitter({ ...reader('e'), localParameters: [linkedLocal('e', 'p', 'emitter')] })],
            })
            expect(run(config).last.particles).toHaveLength(1)
        })
    })
})
