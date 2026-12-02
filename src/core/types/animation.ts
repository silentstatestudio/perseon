import type { EmitterOptions, PerformanceOptions } from './emitter'
import type { ExternalForcesOptions, PointForceConfig } from './forces'
import type { CustomParameterOption, GlobalParameterOption } from './parameters'
import type { RegionOptions } from './regions'

/**
 * Randomness of the animation: the seed of its playbacks, which samples their
 * `'playback'` locals and which every emitter that inherits derives its own
 * seed from. An emitter can seed itself instead (`EmitterOptions.randomness`).
 */
export interface AnimationRandomnessOptions {
    /**
     * Fixed seed of every playback (`play({ seed })` gives one playback
     * another). With one, every play and every `reset()` is the same, except
     * for emitters in `'auto'` seed mode, which vary every session whatever
     * is declared; without one, each of them draws a new random seed and varies.
     * A whole number from 0 to 4294967295; any other value does not load.
     */
    seed?: number
}

/**
 * An animation: pure configuration, and the whole of it. This is what a
 * `.json` scene file holds and what `PerseonPlayback` is constructed from —
 * there is no parallel "serialized" schema to keep in sync, because nothing
 * here is a live object.
 *
 * The host's own infrastructure (its `IRenderer`, its `ITicker`) is *not*
 * configuration: the host builds it and passes it to the constructor
 * alongside these options, exactly as `Emitter` receives its playback and
 * render node.
 *
 * Textures travel as ids, not images. A `texture.source` names a resource the
 * host must have registered with its renderer beforehand (for the Pixi
 * adapters, anything `Assets.cache` resolves — typically the frames of a
 * particle atlas). The animation file therefore stays small and shares one
 * atlas across every particle that uses it.
 *
 * Each entry of `emitters` becomes one `Emitter` with its own emission cycle,
 * pool and Particle Layers; everything else is shared by all of them.
 */
export interface ParticleAnimationOptions {
    /** Format of this file: `ANIMATION_FORMAT_VERSION`. Mandatory. */
    formatVersion: number
    /** One or more emitters, rendered in declaration order. */
    emitters: EmitterOptions[]
    /**
     * Named areas, shared by every emitter. A particle layer uses one by
     * naming it in `ParticleLayerOptions.kill`, picking an `inside` /
     * `outside` behavior. Pass a single `RegionOptions` or an array. When
     * omitted (or when a layer declares no `kill`), only `lifetime` decides
     * when a particle dies.
     */
    regions?: RegionOptions | RegionOptions[]
    /**
     * Event names registered on this engine. Names are unique identities: both
     * `EmitterOptions.eventBindings` and `ParticleLayerOptions.events` reference
     * them, and the engine dispatches them to the listeners of `on`.
     *
     * Registration is what makes a name live — binding a name absent from this
     * list is inert. Manage the registry at runtime with `addEventName` /
     * `removeEventName` / `hasEvent`.
     */
    events?: string[]
    /**
     * Reusable positional external forces (attractors / repellers). Declared
     * once for the animation and offered to every particle: a particle is affected
     * by one only when it carries a matching
     * `externalForces.pointForceFactors[id]` sensitivity factor.
     */
    pointForces?: PointForceConfig[]
    /** Gravity / damping / wind, shared by every emitter. */
    externalForces?: ExternalForcesOptions
    /** Values the game sets (`setGlobalParameter`). Each one holds its `value` until then. */
    globalParameters?: GlobalParameterOption[]
    /**
     * The animation's locals, declared once for every emitter and layer. Their
     * `sampleScope` says when they are drawn; names are shared with the globals.
     */
    localParameters?: CustomParameterOption[]
    /** The seed of its playbacks: their `'playback'` locals, and every emitter that inherits. */
    randomness?: AnimationRandomnessOptions
    /** Frame-rate cap for the whole simulation. */
    performance?: PerformanceOptions
}
