import type { ParticleItem } from '../simulation/ParticleItem'
import type { EmitterEventBindings } from './events'
import type { RandomValueList, SpawnNumber } from './parameters'
import type { ParticleLayerOptions } from './particles'

/**
 * What an emitter does with a spawn when `maxAlive` particles are already alive:
 * - `'preventNew'` (default): the new particle is not born.
 * - `'killOldest'`: the particle that has lived longest dies to make room.
 * - `'killRandom'`: a random live particle dies to make room.
 */
export type ParticleLimitStrategy = 'preventNew' | 'killOldest' | 'killRandom'

/** How many particles an emitter may have alive at once, and what happens when it reaches the limit. */
export interface CapacityOptions {
    /** Maximum number of particles that can exist simultaneously */
    maxAlive: number
    /** Strategy to apply when the pool is full */
    limitStrategy?: ParticleLimitStrategy
    /** Initial number of particles to create in the pool */
    initialPoolSize?: number
}

/**
 * Where a new particle is drawn among the live ones of its layer: `'front'` of
 * them, at the `'back'` (default) or at a `'random'` depth.
 */
export type ParticleSpawnStrategy = 'front' | 'back' | 'random'

/**
 * One emission cycle. Two shapes: a burst (`count` above 0) spawns `count`
 * particles at once and ends; a rate spawns `rate` particles per second for
 * `duration` seconds. Each number is drawn again when a cycle starts.
 */
export interface EmissionOptions {
    /** Seconds a rate cycle lasts. Absent or 0, it never ends by itself. Not read by a burst. */
    duration?: SpawnNumber
    /** Particles of a burst, all born in the same step. Above 0, the cycle is a burst and `rate` is not read. */
    count?: SpawnNumber
    /** Particles born per second. */
    rate?: SpawnNumber
    /** Where a new particle is drawn among the live ones of its layer. Defaults to `'back'`. */
    spawnStrategy?: ParticleSpawnStrategy
}

/** What an emitter has already done by the time it is first shown. */
export interface InitialStateOptions {
    /** Seconds simulated inside `start()`, before the first frame is shown: the warm-up. */
    simulateTime?: SpawnNumber
    /** Least number of live particles after the warm-up: what is missing is spawned at once, up to `maxAlive`. */
    ensureAliveCount?: SpawnNumber
}

/** When an emission cycle starts and how it repeats. Only a cycle that ends (a burst, or a rate with `duration`) repeats. */
export interface PlaybackOptions {
    /** Seconds the emitter waits, once started, before its first cycle. */
    startDelay?: SpawnNumber
    /** Seconds between the end of a cycle and the start of the next. */
    interval?: SpawnNumber
    /**
     * How many more times the cycle runs after the first. Absent or 0, once.
     * At the top of its domain (`EMITTER_OPTION_DOMAINS.repeat.max`), forever.
     */
    repeat?: SpawnNumber
}

/**
 * How an emitter seeds itself when it does not inherit from the animation.
 * - `'fixed'`: always the same `seed`; `reset()` returns to it, so the emitter
 *   replays even when the animation as a whole does not.
 * - `'auto'`: a fresh random seed per construction — deliberately unrepeatable,
 *   even inside a seeded animation.
 */
export type RandomnessSeedMode = 'fixed' | 'auto'

/** The random seed of an emitter. */
export interface RandomnessOptions {
    /**
     * Absent → inherit the animation's seeding: a seed derived from
     * `ParticleAnimationOptions.randomness.seed`, or none when the animation is
     * unseeded. Deriving (rather than reusing the animation seed) is what keeps two
     * emitters of the same animation from running identical streams.
     */
    seedMode?: RandomnessSeedMode
    /** Only read with `seedMode: 'fixed'`. */
    seed?: number
}

/** Limits on simulation work, for the whole animation (`ParticleAnimationOptions.performance`) or for one emitter, capped by the animation's. */
export interface PerformanceOptions {
    /**
     * Most simulation steps per second. The time of the frames in between
     * accumulates and is simulated in the next step. Defaults to 60.
     */
    maxUpdateRate?: number
    /** Most steps the warm-up (`initialState.simulateTime`) may take. */
    warmUpMaxTicks?: number
}

/**
 * Configuration for one emitter of a `PerseonPlayback`.
 *
 * An emitter owns its emission cycle, its particle pool and its Particle
 * Layers. Everything shared by the animation — regions, event names, point forces,
 * external forces, global parameters, the renderer and the clock — belongs to
 * the engine (`ParticleAnimationOptions`).
 *
 * Multi-layer: declare one or more particle parameter sets in `particles`. Each
 * one becomes a `ParticleLayer` with its own render group and blend mode, and on
 * spawn the `RandomValueList`'s `selectionMode` (`ordered` | `shuffle` |
 * `random` with optional weights) picks which layer the particle is born into.
 */
export interface EmitterOptions {
    /**
     * Stable identifier for this emitter, supplied by the host (e.g. the
     * editor's emitter id). Exposed via `Emitter.id`, and how
     * `PerseonPlayback.getEmitter` and `randomness.parentEmitterId` address it.
     */
    id?: string
    /**
     * Constructor of the particle class. Unique per emitter — its pool is
     * homogeneous in class.
     *
     * Optional, defaulting to `ParticleItem`. A constructor is a live object, so
     * it cannot travel in an animation file the way the rest of these options
     * can — it is the one member here a JSON payload never declares. A host
     * supplies it in code, and only when it extends `ParticleItem` with its own
     * per-particle state.
     */
    ParticleClass?: new () => ParticleItem
    /**
     * Whether this emitter is drawn when its playback is built or comes back
     * from its pool. Defaults to `true`. Hidden, it still spawns, simulates,
     * counts and fires its events. Live: `Emitter.visible`.
     */
    visible?: boolean
    /**
     * One or more Particle Layers. The pool, live list, and order strategy do
     * not differentiate between layers — they operate over the union.
     */
    particles: RandomValueList<ParticleLayerOptions> | ParticleLayerOptions
    /**
     * This emitter's bindings: registered event name → the emitter trigger that
     * fires it (`onEmitStart`, `onEmitStop` or `onFinished`). The names themselves are
     * registered on the engine (`ParticleAnimationOptions.events`).
     */
    eventBindings?: EmitterEventBindings
    /** Pool capacity for this emitter. Does not differentiate by layer. */
    capacity?: CapacityOptions
    /** How and when the emitter spawns particles: burst or rate, and how long it lasts. */
    emission?: EmissionOptions
    /** What the emitter has already simulated by the time it is first shown: warm-up time and a minimum live count. */
    initialState?: InitialStateOptions
    /** The emitter's cycle: the delay before it starts and how many times, and how often, it repeats. */
    playback?: PlaybackOptions
    /** The emitter's random seed. Absent, it inherits the animation's seeding. */
    randomness?: RandomnessOptions
    /** Limits on how much simulation work the emitter does per second and while warming up. */
    performance?: PerformanceOptions
}
