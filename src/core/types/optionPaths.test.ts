import { describe, expect, test } from 'vitest'
import type {
    EmitterEventBindings,
    KillOptions,
    ModulatableNumber,
    ParticleEventBindings,
    ParticleBlendMode,
    ParticleLimitStrategy,
    ParticleSpawnStrategy,
    PointForceConfig,
    PointForceFalloff,
    PointForceMode,
    PointValue,
    RandomValueList,
    RandomnessSeedMode,
    RegionOptions,
    ShapeArea,
    SpawnColor,
    SpawnNumber,
    SpawnPoint,
    SpawnPosition,
    SpawnVector,
    TextureElement,
    VectorValue,
} from './index'
import type {
    EmitterOptionPath,
    EmitterOptionType,
    LayerOptionPath,
    LayerOptionType,
    PlaybackOptionPath,
    PlaybackOptionType,
} from './optionPaths'
import type { KineticsOptions, NumberOptions, ScaleOptions } from './particles'

/**
 * Vitest only transpiles (esbuild), so `expectTrue` does nothing at run
 * time and `@ts-expect-error` is never looked at: these types are checked by
 * `pnpm typecheck` (`tsc --noEmit`, whose `include` covers `src/**` and so
 * this file). A wrong type here fails `tsc`, not `vitest`. The `test` bodies exist
 * so the runner lists them and so a missing module still fails under vitest.
 *
 * Expected types are the ones of the current format: `PlaybackOptionType<P>` and friends give
 * the *type of the format* for each path, not a new one.
 */

/*
 * Local checks instead of vitest's `expectTypeOf`, whose own machinery cost the
 * library's `tsc` some 19 000 instantiations here. `Equal` is the strict identity check (`any`, unions and optional
 * keys included); `Extends` is plain assignability.
 */
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Extends<A, B> = [A] extends [B] ? true : false
type IsNever<T> = [T] extends [never] ? true : false
const expectTrue = <T extends true>() => undefined as unknown as T
const expectFalse = <T extends false>() => undefined as unknown as T

/** The paths of a union whose type collapsed to `never`: a hole in the map. */
type HolesOf<Path extends string, Resolve> = Path extends string ? ([Resolve] extends [never] ? Path : never) : never

type PlaybackHoles<P extends PlaybackOptionPath = PlaybackOptionPath> = P extends unknown
    ? HolesOf<P, PlaybackOptionType<P>>
    : never
type EmitterHoles<P extends EmitterOptionPath = EmitterOptionPath> = P extends unknown
    ? HolesOf<P, EmitterOptionType<P>>
    : never
type LayerHoles<P extends LayerOptionPath = LayerOptionPath> = P extends unknown
    ? HolesOf<P, LayerOptionType<P>>
    : never

describe('types/optionPaths module', () => {
    test('exists and is a types-only module (nothing to execute, so no cost in the bundle)', async () => {
        const module = await import('./optionPaths')
        expect(Object.keys(module)).toEqual([])
    })
})

describe('PlaybackOptionPath / PlaybackOptionType', () => {
    test('each playback path resolves to the type of the format', () => {
        expectTrue<Equal<PlaybackOptionType<'externalForces.gravity'>, number>>()
        expectTrue<Equal<PlaybackOptionType<'externalForces.damping'>, number>>()
        expectTrue<Equal<PlaybackOptionType<'externalForces.wind'>, VectorValue>>()
        expectTrue<Equal<PlaybackOptionType<'performance.maxUpdateRate'>, number>>()
        expectTrue<Equal<PlaybackOptionType<'performance.warmUpMaxTicks'>, number>>()
    })

    test('a point force is addressed whole or by field, with the id in the path', () => {
        expectTrue<Equal<PlaybackOptionType<'pointForces.toCounter'>, PointForceConfig>>()
        expectTrue<Equal<PlaybackOptionType<'pointForces.toCounter.position'>, PointValue>>()
        expectTrue<Equal<PlaybackOptionType<'pointForces.toCounter.mode'>, PointForceMode>>()
        expectTrue<Equal<PlaybackOptionType<'pointForces.toCounter.strength'>, number>>()
        expectTrue<Equal<PlaybackOptionType<'pointForces.toCounter.radius'>, number>>()
        expectTrue<Equal<PlaybackOptionType<'pointForces.toCounter.falloff'>, PointForceFalloff>>()
        expectTrue<Equal<PlaybackOptionType<'pointForces.toCounter.enabled'>, boolean>>()
        expectTrue<Equal<PlaybackOptionType<'pointForces.toCounter.name'>, string>>()
    })

    test('a region is addressed whole or by its area, with the id in the path', () => {
        expectTrue<Equal<PlaybackOptionType<'regions.water'>, RegionOptions>>()
        expectTrue<Equal<PlaybackOptionType<'regions.water.area'>, ShapeArea>>()
    })

    test('the documented paths are in the union', () => {
        expectTrue<Extends<'externalForces.gravity', PlaybackOptionPath>>()
        expectTrue<Extends<'pointForces.toCounter.position', PlaybackOptionPath>>()
        expectTrue<Extends<'regions.water.area', PlaybackOptionPath>>()
    })

    test('only the point force, region and factor ids are open; the union is not just `string`', () => {
        expectFalse<Extends<string, PlaybackOptionPath>>()
        expectTrue<Extends<PlaybackOptionPath, string>>()
    })

    test('no path in the union maps to never', () => {
        expectTrue<IsNever<PlaybackHoles>>()
    })

    test('a path that does not exist, or belongs to another scope, does not compile', () => {
        // @ts-expect-error not a path of any scope
        const unknownPath: PlaybackOptionPath = 'externalForces.gravityy'
        // @ts-expect-error emitter path
        const emitterPath: PlaybackOptionPath = 'emission.rate'
        // @ts-expect-error layer path
        const layerPath: PlaybackOptionPath = 'alpha.value'
        // @ts-expect-error the list is changed with addPointForce / removePointForce, not with option()
        const wholeList: PlaybackOptionPath = 'pointForces'
        // @ts-expect-error locals are reached with param(), not option()
        const local: PlaybackOptionPath = 'localParameters'
        // @ts-expect-error the seed is a play option
        const seed: PlaybackOptionPath = 'randomness.seed'
        // @ts-expect-error the type map does not accept a path outside the scope either
        void (null as unknown as PlaybackOptionType<'emission.rate'>)
        void [unknownPath, emitterPath, layerPath, wholeList, local, seed]
    })

    // Before, the id was whatever lay between the fixed prefix and suffix, dots included.
    // A template literal cannot say "no dot", so the types still let it through; `findOptionPathEntry` refuses it.
    test('a field at the end is that field, of the force before it', () => {
        expectTrue<Equal<PlaybackOptionType<'pointForces.a.position'>, PointValue>>()
        expectTrue<Equal<PlaybackOptionType<'pointForces.toCounter'>, PointForceConfig>>()
    })
})

describe('EmitterOptionPath / EmitterOptionType', () => {
    test('each emitter path resolves to the type of the format', () => {
        expectTrue<Equal<EmitterOptionType<'emission.rate'>, SpawnNumber>>()
        expectTrue<Equal<EmitterOptionType<'emission.duration'>, SpawnNumber>>()
        expectTrue<Equal<EmitterOptionType<'emission.count'>, SpawnNumber>>()
        expectTrue<Equal<EmitterOptionType<'emission.spawnStrategy'>, ParticleSpawnStrategy>>()
        expectTrue<Equal<EmitterOptionType<'initialState.simulateTime'>, SpawnNumber>>()
        expectTrue<Equal<EmitterOptionType<'initialState.ensureAliveCount'>, SpawnNumber>>()
        expectTrue<Equal<EmitterOptionType<'playback.startDelay'>, SpawnNumber>>()
        expectTrue<Equal<EmitterOptionType<'playback.interval'>, SpawnNumber>>()
        expectTrue<Equal<EmitterOptionType<'playback.repeat'>, SpawnNumber>>()
        expectTrue<Equal<EmitterOptionType<'capacity.maxAlive'>, number>>()
        expectTrue<Equal<EmitterOptionType<'capacity.limitStrategy'>, ParticleLimitStrategy>>()
        expectTrue<Equal<EmitterOptionType<'capacity.initialPoolSize'>, number>>()
        expectTrue<Equal<EmitterOptionType<'randomness.seedMode'>, RandomnessSeedMode>>()
        expectTrue<Equal<EmitterOptionType<'randomness.seed'>, number>>()
        expectTrue<Equal<EmitterOptionType<'performance.maxUpdateRate'>, number>>()
        expectTrue<Equal<EmitterOptionType<'performance.warmUpMaxTicks'>, number>>()
        expectTrue<Equal<EmitterOptionType<'eventBindings'>, EmitterEventBindings>>()
    })

    test('the documented paths are in the union', () => {
        expectTrue<Extends<'emission.rate', EmitterOptionPath>>()
        expectTrue<Extends<'playback.startDelay', EmitterOptionPath>>()
        expectTrue<Extends<'capacity.maxAlive', EmitterOptionPath>>()
    })

    test('the union is finite: `string` is not assignable', () => {
        expectFalse<Extends<string, EmitterOptionPath>>()
    })

    test('no path in the union maps to never', () => {
        expectTrue<IsNever<EmitterHoles>>()
    })

    test('a path that does not exist, or belongs to another scope, does not compile', () => {
        // @ts-expect-error not a path of any scope
        const unknownPath: EmitterOptionPath = 'emission.rates'
        // @ts-expect-error playback path
        const playbackPath: EmitterOptionPath = 'externalForces.gravity'
        // @ts-expect-error layer path
        const layerPath: EmitterOptionPath = 'lifetime'
        // @ts-expect-error structure is rebuilt, not edited
        const particles: EmitterOptionPath = 'particles'
        // @ts-expect-error the emitter id is its identity
        const identity: EmitterOptionPath = 'id'
        // @ts-expect-error a class, not JSON
        const particleClass: EmitterOptionPath = 'ParticleClass'
        // @ts-expect-error locals live in the root
        const local: EmitterOptionPath = 'localParameters'
        // @ts-expect-error the block is not a node; its fields are
        const block: EmitterOptionPath = 'capacity'
        // @ts-expect-error the type map does not accept a path outside the scope either
        void (null as unknown as EmitterOptionType<'alpha.value'>)
        void [unknownPath, playbackPath, layerPath, particles, identity, particleClass, local, block]
    })
})

describe('LayerOptionPath / LayerOptionType', () => {
    test('each value path gives ModulatableNumber', () => {
        expectTrue<Equal<LayerOptionType<'lifetime'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'alpha.value'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'alpha.velocity'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'alpha.acceleration'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'rotation.value'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'rotation.velocity'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'rotation.acceleration'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'externalForces.gravityFactor'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'externalForces.dampingFactor'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'externalForces.windFactor'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'externalForces.pointForceFactors.toCounter'>, ModulatableNumber>>()
    })

    test('each composite path gives the union of its modes', () => {
        expectTrue<Equal<LayerOptionType<'kinetics.position'>, SpawnPosition>>()
        expectTrue<Equal<LayerOptionType<'kinetics.velocity'>, SpawnVector>>()
        expectTrue<Equal<LayerOptionType<'kinetics.acceleration'>, SpawnVector>>()
        expectTrue<Equal<LayerOptionType<'scale.value'>, ModulatableNumber | SpawnPoint>>()
        expectTrue<Equal<LayerOptionType<'scale.velocity'>, ModulatableNumber | SpawnPoint>>()
        expectTrue<Equal<LayerOptionType<'scale.acceleration'>, ModulatableNumber | SpawnPoint>>()
        expectTrue<Equal<LayerOptionType<'color.value'>, SpawnColor>>()
        expectTrue<Equal<LayerOptionType<'texture'>, TextureElement | RandomValueList<TextureElement>>>()
    })

    test('the children of a composite give the axis type, and exist only in the split mode', () => {
        expectTrue<Equal<LayerOptionType<'kinetics.position.x'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'kinetics.position.y'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'kinetics.velocity.angle'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'kinetics.velocity.magnitude'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'kinetics.acceleration.angle'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'kinetics.acceleration.magnitude'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'scale.value.x'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'scale.value.y'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'scale.velocity.x'>, ModulatableNumber>>()
        expectTrue<Equal<LayerOptionType<'scale.acceleration.y'>, ModulatableNumber>>()
    })

    test('each block is a record of its options', () => {
        expectTrue<Equal<LayerOptionType<'kinetics'>, KineticsOptions>>()
        expectTrue<Equal<LayerOptionType<'scale'>, ScaleOptions>>()
        expectTrue<Equal<LayerOptionType<'rotation'>, NumberOptions>>()
        expectTrue<Equal<LayerOptionType<'alpha'>, NumberOptions>>()
        expectTrue<Equal<LayerOptionType<'externalForces.pointForceFactors'>, Record<string, ModulatableNumber>>>()
    })

    test('each constant path gives its plain type', () => {
        expectTrue<Equal<LayerOptionType<'kinetics.maxVelocity'>, number>>()
        expectTrue<Equal<LayerOptionType<'scale.maxVelocity'>, number>>()
        expectTrue<Equal<LayerOptionType<'rotation.maxVelocity'>, number>>()
        expectTrue<Equal<LayerOptionType<'alpha.maxVelocity'>, number>>()
    })

    test('kill and event bindings give their records', () => {
        expectTrue<Equal<LayerOptionType<'kill'>, KillOptions>>()
        expectTrue<Equal<LayerOptionType<'events'>, ParticleEventBindings>>()
    })

    test('the region that kills is `kill`: `region` is no longer a layer path', () => {
        expectTrue<Extends<'kill', LayerOptionPath>>()
        expectFalse<Extends<'region', LayerOptionPath>>()
    })

    test('the documented paths are in the union', () => {
        expectTrue<Extends<'alpha.value', LayerOptionPath>>()
        expectTrue<Extends<'kinetics.position', LayerOptionPath>>()
        expectTrue<Extends<'kinetics.velocity.angle', LayerOptionPath>>()
        expectTrue<Extends<'externalForces.pointForceFactors.toCounter', LayerOptionPath>>()
    })

    test('the union is finite: `string` is not assignable', () => {
        expectFalse<Extends<string, LayerOptionPath>>()
    })

    test('no path in the union maps to never', () => {
        expectTrue<IsNever<LayerHoles>>()
    })

    test('blendMode is a constant node; a set on an instance is the error, not the path', () => {
        expectTrue<Extends<'blendMode', LayerOptionPath>>()
        expectTrue<Equal<LayerOptionType<'blendMode'>, ParticleBlendMode>>()
    })

    test('a path that does not exist, or belongs to another scope, does not compile', () => {
        // @ts-expect-error not a path of any scope
        const unknownPath: LayerOptionPath = 'alpha.valu'
        // @ts-expect-error playback path
        const playbackPath: LayerOptionPath = 'externalForces.gravity'
        // @ts-expect-error emitter path
        const emitterPath: LayerOptionPath = 'emission.rate'
        // @ts-expect-error the layer id is its identity
        const identity: LayerOptionPath = 'id'
        // @ts-expect-error callbacks are not JSON
        const callback: LayerOptionPath = 'onUpdate'
        // @ts-expect-error locals live in the root
        const local: LayerOptionPath = 'localParameters'
        // @ts-expect-error an axis the polar vector does not have
        const wrongAxis: LayerOptionPath = 'kinetics.velocity.x'
        // @ts-expect-error alpha is not a composite: it has no axes
        const noAxes: LayerOptionPath = 'alpha.value.x'
        // @ts-expect-error the type map does not accept a path outside the scope either
        void (null as unknown as LayerOptionType<'emission.rate'>)
        void [unknownPath, playbackPath, emitterPath, identity, callback, local, wrongAxis, noAxes]
    })
})
