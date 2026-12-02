import type { ParticleItem } from '../simulation/ParticleItem'
import type { ParticleEventBindings } from './events'
import type { SpawnColor } from './colors'
import type { ExternalForcesFactorOptions } from './forces'
import type { ModulatableNumber, RandomValueList, SpawnPoint, SpawnPosition, SpawnVector } from './parameters'
import type { KillOptions } from './regions'
import type { LocalParameterHandle } from '../simulation/LocalParameterHandle'
import type { ITextureRef } from '../rendering'
import type { ParticleBlendMode } from './rendering'

/**
 * Texture source identifier. Strings reference renderer-preloaded resources.
 * The renderer's `resolveTexture(source)` turns this into an `ITextureRef`.
 */
export type SingleTextureOption = string

/** A texture that changes while the particle lives: a list of frames shown one after another. */
export interface SpriteAnimationOptions {
    /** The frames, in order, each a texture id. */
    textures: SingleTextureOption[]
    /** Frames per second: a whole number. Defaults to 12. */
    animationFPS?: number
    /** Whether it starts again after the last frame. Defaults to `true`. */
    animationLoop?: boolean
    /**
     * Starting frame for the animation. Undefined means it will start from the first frame.
     * Can be set to a random frame by using value of -1. A whole number.
     */
    startFrame?: number
}

/** The same fields as `SpriteAnimationOptions`, with `textures` declared as `string[]`. */
export interface SpriteAnimationTexturesOptions extends Omit<SpriteAnimationOptions, 'textures'> {
    /** The frames, in order, each a texture id. */
    textures: string[]
}

/** What a particle draws: a single texture id, or a sprite animation. */
export type TextureElement = SingleTextureOption | SpriteAnimationOptions

/**
 * Runtime state of a sprite-sheet animation on a live particle. Textures are
 * pre-resolved to renderer-opaque `ITextureRef` so the hot update loop doesn't
 * touch any string-keyed cache.
 */
export interface ParticleSpriteAnimationParameters {
    /** The frames, in order, as resolved textures. */
    textures: ITextureRef[]
    /** Seconds accumulated toward the next frame change. */
    elapsedTime: number
    /** Seconds each frame is shown: 1 divided by the frames per second. */
    intervalSec: number
    /** Index of the frame shown now. */
    currentIndex: number
    /** Whether the animation starts again after the last frame. If not, it stops on the last frame. */
    loop: boolean
}

/** Where a particle is born and how it moves. Distances are pixels in the space of the animation; angles are radians. */
export interface KineticsOptions {
    /** Where the particle is born: a point, a point of a list, or anywhere inside an area. */
    position?: SpawnPosition
    /** Its velocity, as an angle and a magnitude in pixels per second. */
    velocity?: SpawnVector
    /** Its acceleration, as an angle and a magnitude in pixels per second squared. */
    acceleration?: SpawnVector
    /** Cap on the speed along each axis, in pixels per second. Absent, no cap. */
    maxVelocity?: number
}

/**
 * The size of a particle, as a factor of its texture: 1 draws it at its own
 * size. A single number scales both axes; `{ x, y }` scales each one.
 */
export interface ScaleOptions {
    /** The scale. */
    value: ModulatableNumber | SpawnPoint
    /** Its rate of change, per second. */
    velocity?: ModulatableNumber | SpawnPoint
    /** The rate of change of `velocity`, per second. */
    acceleration?: ModulatableNumber | SpawnPoint
    /** Maximum speed cap applied equally to both X and Y scale velocity components. */
    maxVelocity?: number
}

/**
 * A number that moves: `rotation` (radians) and `alpha` (0 transparent, 1
 * opaque) are both written this way.
 */
export interface NumberOptions {
    /** The value. */
    value: ModulatableNumber
    /** Its rate of change, per second. */
    velocity?: ModulatableNumber
    /** The rate of change of `velocity`, per second. */
    acceleration?: ModulatableNumber
    /** Cap on `velocity`, in either direction. Absent, no cap. */
    maxVelocity?: number
}

/** The color of a particle. */
export interface ColorOptions {
    /**
     * The tint, multiplied with the texture: a `0xRRGGBB` number, one of a
     * list, a random color of a gradient frozen at birth, or a gradient that
     * follows a parameter such as `lifeProgress`.
     */
    value: SpawnColor
}

/**
 * Configuration options for individual particle spawn behavior.
 * Defines all the visual and physical properties a particle can have when created.
 */
export interface ParticleLayerOptions {
    /**
     * Stable identifier for this particle type, supplied by the host (e.g. the
     * editor's particle id). Optional; when present it is stamped onto every
     * spawned particle (`ParticleItem.sourceParticleId`) so the engine can report
     * alive counts per type via `getParticlesAliveById`.
     */
    id?: string
    /**
     * Whether this layer is drawn when its playback is built or comes back
     * from its pool. Defaults to `true`. Hidden, it still spawns, simulates,
     * counts and fires its events. Drawn only while its emitter is drawn too.
     * Live: `ParticleLayer.visible`.
     */
    visible?: boolean
    /**
     * What the particle draws: a texture id, a sprite animation, or a list of
     * either from which each particle takes one. Mandatory.
     */
    texture: TextureElement | RandomValueList<TextureElement>
    /** Particle lifetime in seconds */
    lifetime?: ModulatableNumber
    /** Kinetics configuration with physics properties for the particle */
    kinetics?: KineticsOptions
    /** Scale configuration options for the particle */
    scale?: ScaleOptions
    /** Rotation configuration with physics properties for the particle */
    rotation?: NumberOptions
    /** Alpha transparency options for the particle */
    alpha?: NumberOptions
    /** Color tint options for the particle */
    color?: ColorOptions
    /**
     * Fixed compositing/blend mode for this particle. Defaults to `'normal'`.
     * This is a static rendering setting, not a dynamic parameter — it does not
     * support randomness, curves, modifiers, or animation. Applied at the
     * render-group container level by the renderer adapter.
     */
    blendMode?: ParticleBlendMode
    /** External forces factors for particle */
    externalForces?: ExternalForcesFactorOptions
    /**
     * The engine-level region that kills this layer's particles, and whether they
     * die inside it or outside it. Without `kill`, only `lifetime` decides when a
     * particle dies.
     */
    kill?: KillOptions
    /**
     * This particle type's bindings: registered event name (see
     * `ParticleAnimationOptions.events`) → the particle trigger that fires it.
     *
     * `onRegionEnter` / `onRegionExit` evaluate the region named in `kill`
     * above; without one they never fire, since there is nothing to cross.
     */
    events?: ParticleEventBindings
    /**
     * Called once for each particle of this layer when it is born, after the
     * engine has set it up from this config. When the emitter's `ParticleClass`
     * overrides `ParticleItem.onInit` too, both run: this one first.
     */
    onInit?: (options: ParameterInitOptions) => void
    /**
     * Called for each live particle of this layer on every tick, after the
     * engine has stepped it. Before `ParticleItem.onUpdate`, as `onInit`.
     */
    onUpdate?: (options: ParameterUpdateOptions) => void
}

/**
 * The random generator a particle hook draws from: the one the engine draws
 * the particle's own values from. In an `onInit` it goes on with the sequence
 * of the particle being born, which is seeded from its emitter's seed and its
 * birth number, so it does not depend on what other particles drew. An
 * `onUpdate` draws from the playback's shared generator, wherever the last
 * birth left it: what it draws repeats only with the same sequence of steps
 * and depends on which other particles drew before, but it never changes the
 * birth values of any particle. Drawing from it, rather than from
 * `Math.random`, keeps a seeded animation the same on every replay, hooks
 * included.
 */
export interface ParticleHookRandom {
    /** The next number of the sequence, from 0 (inclusive) to 1 (exclusive). */
    next(): number
}

/**
 * The playback a particle hook's emitter belongs to: the very `PerseonPlayback`
 * the host was given for it, seen through the three calls a hook needs. A
 * `stop()` or `start()` asked from a hook takes effect at the end of the tick,
 * so every particle of this tick is stepped the same way.
 *
 * It answers for that playback only. Kept after the playback is over (back in
 * its animation's pool, maybe already playing for someone else), it is over
 * too: what is asked of it does nothing and is reported by the animation's
 * diagnostics policy, as on any `PerseonPlayback` that is over.
 */
export interface ParticleHookPlayback {
    /** Start the playback again, as `PerseonPlayback.start`: `emit` (default `true`) opens every emitter. */
    start(emit?: boolean): void
    /** Stop the playback, as `PerseonPlayback.stop`. */
    stop(): void
    /** One of the animation's locals in this playback, as `PerseonPlayback.param`. */
    param(id: string): LocalParameterHandle
}

/**
 * The emitter that spawned the particle a hook is called for. The same object
 * for every hook of the same playback; kept past that playback, its `playback`
 * is over as `ParticleHookPlayback` says.
 */
export interface ParticleHookEmitter {
    /** Its `EmitterOptions.id`, or `undefined` when the config gave it none. */
    readonly id: string | undefined
    /** The playback it belongs to. */
    readonly playback: ParticleHookPlayback
}

/**
 * What an `onInit` receives: the `onInit` of a layer's config
 * (`ParticleLayerOptions.onInit`) and the one a `ParticleClass` overrides
 * (`ParticleItem.onInit`). A new object on every call.
 *
 * `particle` is the particle only until it dies: the engine pools particles,
 * and the same object is born again later as another one. Keep what a hook
 * needs from it, not the particle.
 */
export interface ParameterInitOptions {
    /** The particle being born. */
    particle: ParticleItem
    /** The emitter that spawned it. */
    emitter: ParticleHookEmitter
    /** The particle's random generator (`ParticleHookRandom`). */
    rng: ParticleHookRandom
}

/** What an `onUpdate` receives: the same as `onInit`, and the step of the tick. */
export interface ParameterUpdateOptions extends ParameterInitOptions {
    /** The simulated time of this step, in seconds. */
    elapsedSec: number
}
