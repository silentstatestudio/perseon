import type { EmitterOptions, PerformanceOptions } from './emitter'
import type { ExternalForcesOptions, PointForceConfig } from './forces'
import type { CustomParameterOption, GlobalParameterOption } from './parameters'
import type { RegionOptions } from './regions'

/**
 * Randomness of the animation itself — what drives the sampling of its
 * `'playback'` locals.
 * Emitters seed themselves separately (`EmitterOptions.randomness`).
 */
export interface AnimationRandomnessOptions {
    /**
     * Fixed seed for animation-scope sampling. With one, the animation replays
     * identically and `reset()` returns to it; without one, a fresh random seed
     * is drawn when the engine is constructed and a reset keeps rolling forward.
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
     * Named containment areas, shared by every emitter. A particle opts in to
     * one via `ParticleLayerOptions.region`, picking a `killInside` /
     * `killOutside` behavior. Pass a single `RegionOptions` or an array. When
     * omitted (or when a particle declares no region), only `lifetime` decides
     * when it dies.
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
    /** Seeding of the animation's own RNG, which samples the `'playback'` locals. */
    randomness?: AnimationRandomnessOptions
    /** Frame-rate cap for the whole simulation. */
    performance?: PerformanceOptions
}
