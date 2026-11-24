import type {
    CapacityOptions,
    EmissionOptions,
    EmitterOptions,
    InitialStateOptions,
    PerformanceOptions,
    PlaybackOptions,
    RandomnessOptions,
} from './emitter'
import type { ExternalForcesFactorOptions, ExternalForcesOptions, PointForceConfig } from './forces'
import type { ModulatableNumber } from './parameters'
import type { ColorOptions, KineticsOptions, NumberOptions, ParticleLayerOptions, ScaleOptions } from './particles'
import type { RegionOptions } from './regions'

/**
 * The paths `option(path)` takes, per scope, and the type of the format at each.
 * Each type is read off the format's own types, so a path gives exactly what the
 * JSON holds there.
 *
 * The maps are written out path by path, not derived from the option types: a
 * recursive path type over the whole format is what makes `tsc` slow, and the
 * addressable paths are not all the format's paths anyway.
 *
 * `${string}` stands only for an id: a point force's, a region's or a point
 * force factor's, and it is a single segment: those ids take no dot. A path that
 * ends in a field name is that field (`'pointForces.a.position'`, the force
 * `'a'`); any other is the whole force (`'pointForces.a'`). A template literal cannot say "no dot", so the types
 * still let a dotted path through; `findOptionPathEntry` refuses it at run
 * time, and whether the id exists is for the runtime to find.
 */

type PlaybackOptionTypes = {
    'externalForces.gravity': NonNullable<ExternalForcesOptions['gravity']>
    'externalForces.damping': NonNullable<ExternalForcesOptions['damping']>
    'externalForces.wind': NonNullable<ExternalForcesOptions['wind']>
    'performance.maxUpdateRate': NonNullable<PerformanceOptions['maxUpdateRate']>
    'performance.warmUpMaxTicks': NonNullable<PerformanceOptions['warmUpMaxTicks']>
}

/** A point force's fields as nodes; its id is the path. */
type PointForceField = Exclude<keyof PointForceConfig, 'id'>

/** The field a point force path ends in, or `never` for the whole force. */
type PointForceFieldOf<P extends string> = {
    [F in PointForceField]: P extends `pointForces.${string}.${F}` ? F : never
}[PointForceField]

/** The option paths a playback takes: its external forces and performance limits, and its point forces and regions by id (`'pointForces.<id>'`, `'regions.<id>'`) and their fields. */
export type PlaybackOptionPath =
    | keyof PlaybackOptionTypes
    | `pointForces.${string}`
    | `pointForces.${string}.${PointForceField}`
    | `regions.${string}`
    | `regions.${string}.area`

/** The type of the value at the playback option path `P`. */
export type PlaybackOptionType<P extends PlaybackOptionPath> = P extends keyof PlaybackOptionTypes
    ? PlaybackOptionTypes[P]
    : P extends `pointForces.${string}`
      ? [PointForceFieldOf<P>] extends [never]
          ? PointForceConfig
          : PointForceConfig[PointForceFieldOf<P>]
      : P extends `regions.${string}.area`
        ? RegionOptions['area']
        : RegionOptions

type EmitterOptionTypes = {
    'emission.rate': NonNullable<EmissionOptions['rate']>
    'emission.duration': NonNullable<EmissionOptions['duration']>
    'emission.count': NonNullable<EmissionOptions['count']>
    'emission.spawnStrategy': NonNullable<EmissionOptions['spawnStrategy']>
    'playback.startDelay': NonNullable<PlaybackOptions['startDelay']>
    'playback.interval': NonNullable<PlaybackOptions['interval']>
    'playback.repeat': NonNullable<PlaybackOptions['repeat']>
    'initialState.simulateTime': NonNullable<InitialStateOptions['simulateTime']>
    'initialState.ensureAliveCount': NonNullable<InitialStateOptions['ensureAliveCount']>
    'capacity.maxAlive': CapacityOptions['maxAlive']
    'capacity.limitStrategy': NonNullable<CapacityOptions['limitStrategy']>
    'capacity.initialPoolSize': NonNullable<CapacityOptions['initialPoolSize']>
    'randomness.seedMode': NonNullable<RandomnessOptions['seedMode']>
    'randomness.seed': NonNullable<RandomnessOptions['seed']>
    'performance.maxUpdateRate': NonNullable<PerformanceOptions['maxUpdateRate']>
    'performance.warmUpMaxTicks': NonNullable<PerformanceOptions['warmUpMaxTicks']>
    eventBindings: NonNullable<EmitterOptions['eventBindings']>
}

/** The option paths an emitter takes: its emission, playback, initial state, capacity, randomness and performance fields, and its event bindings. */
export type EmitterOptionPath = keyof EmitterOptionTypes

/** The type of the value at the emitter option path `P`. */
export type EmitterOptionType<P extends EmitterOptionPath> = EmitterOptionTypes[P]

/** One axis of a composite in its split mode: `{x, y}` or `{angle, magnitude}`. */
type Axis = ModulatableNumber

type LayerOptionTypes = {
    lifetime: NonNullable<ParticleLayerOptions['lifetime']>
    texture: ParticleLayerOptions['texture']
    region: NonNullable<ParticleLayerOptions['region']>
    events: NonNullable<ParticleLayerOptions['events']>
    blendMode: NonNullable<ParticleLayerOptions['blendMode']>
    kinetics: KineticsOptions
    'kinetics.position': NonNullable<KineticsOptions['position']>
    'kinetics.position.x': Axis
    'kinetics.position.y': Axis
    'kinetics.velocity': NonNullable<KineticsOptions['velocity']>
    'kinetics.velocity.angle': Axis
    'kinetics.velocity.magnitude': Axis
    'kinetics.acceleration': NonNullable<KineticsOptions['acceleration']>
    'kinetics.acceleration.angle': Axis
    'kinetics.acceleration.magnitude': Axis
    'kinetics.maxVelocity': NonNullable<KineticsOptions['maxVelocity']>
    scale: ScaleOptions
    'scale.value': ScaleOptions['value']
    'scale.value.x': Axis
    'scale.value.y': Axis
    'scale.velocity': NonNullable<ScaleOptions['velocity']>
    'scale.velocity.x': Axis
    'scale.velocity.y': Axis
    'scale.acceleration': NonNullable<ScaleOptions['acceleration']>
    'scale.acceleration.x': Axis
    'scale.acceleration.y': Axis
    'scale.maxVelocity': NonNullable<ScaleOptions['maxVelocity']>
    rotation: NumberOptions
    'rotation.value': NumberOptions['value']
    'rotation.velocity': NonNullable<NumberOptions['velocity']>
    'rotation.acceleration': NonNullable<NumberOptions['acceleration']>
    'rotation.maxVelocity': NonNullable<NumberOptions['maxVelocity']>
    alpha: NumberOptions
    'alpha.value': NumberOptions['value']
    'alpha.velocity': NonNullable<NumberOptions['velocity']>
    'alpha.acceleration': NonNullable<NumberOptions['acceleration']>
    'alpha.maxVelocity': NonNullable<NumberOptions['maxVelocity']>
    'color.value': ColorOptions['value']
    'externalForces.gravityFactor': NonNullable<ExternalForcesFactorOptions['gravityFactor']>
    'externalForces.dampingFactor': NonNullable<ExternalForcesFactorOptions['dampingFactor']>
    'externalForces.windFactor': NonNullable<ExternalForcesFactorOptions['windFactor']>
    'externalForces.pointForceFactors': NonNullable<ExternalForcesFactorOptions['pointForceFactors']>
}

type PointForceFactors = NonNullable<ExternalForcesFactorOptions['pointForceFactors']>

/** The option paths a particle layer takes: its lifetime, texture, region, events, blend mode, kinetics, scale, rotation, alpha, color and external-force factor fields, including each axis of a split position, velocity, acceleration or scale. */
export type LayerOptionPath = keyof LayerOptionTypes | `externalForces.pointForceFactors.${string}`

/** The type of the value at the layer option path `P`. */
export type LayerOptionType<P extends LayerOptionPath> = P extends keyof LayerOptionTypes
    ? LayerOptionTypes[P]
    : PointForceFactors[string]
