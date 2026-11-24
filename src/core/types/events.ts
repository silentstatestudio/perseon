import type { PerseonAnimation } from '../simulation/PerseonAnimation'
import type { PerseonPlayback } from '../simulation/PerseonPlayback'
import type { EmitterEventTrigger, ParticleEventTrigger } from '../events'

/** A particle's binding of one registered event name to one of its triggers. */
export interface ParticleEventBinding {
    /** The particle lifecycle moment that fires the event. */
    particleTrigger: ParticleEventTrigger
}

/** An emitter's binding of one registered event name to one of its triggers. */
export interface EmitterEventBinding {
    /** The emitter lifecycle moment that fires the event: `'onEmitStart'`, `'onEmitStop'` or `'onFinished'`. */
    emitterTrigger: EmitterEventTrigger
}

/** `ParticleLayerOptions.events` — registered event name → the trigger that fires it. */
export type ParticleEventBindings = Record<string, ParticleEventBinding>

/** `EmitterOptions.eventBindings` — registered event name → the trigger that fires it. */
export type EmitterEventBindings = Record<string, EmitterEventBinding>

/**
 * What every listener of an event is handed, at every
 * level: the playback's (`pb.on`), the animation's (`animation.on`) and
 * `Perseon`'s (`perseon.on`). One object per event, the same for the three
 * levels; it holds nothing of the pool: `target` is the handle of the
 * generation that fired it, and the particle is a copy.
 */
export interface PerseonEvent {
    /** The registered name that fired. */
    readonly name: string
    /** The trigger the name is bound to. */
    readonly trigger: ParticleEventTrigger | EmitterEventTrigger
    /** The playback that fired it: the handle of its generation, over once that generation is. */
    readonly target: PerseonPlayback
    /**
     * The animation the playback is of. `undefined` only for a playback a
     * host built with `new PerseonPlayback`, which is of none.
     */
    readonly animation: PerseonAnimation | undefined
    /** The emitter, by its id and its declaration index. */
    readonly emitter: {
        /** The emitter's `id`; `undefined` if it declares none. */
        readonly id: string | undefined
        /** Position of the emitter in the playback's declaration order, from 0. */
        readonly index: number
    }
    /** The layer of the particle, by its id and its index in the emitter, in a particle trigger; `undefined` in an emitter trigger. */
    readonly layer:
        | {
              /** The layer's `id`; `undefined` if it declares none. */
              readonly id: string | undefined
              /** Position of the layer in its emitter, from 0. */
              readonly index: number
          }
        | undefined
    /** The region crossed, in `onRegionEnter` / `onRegionExit`; `undefined` otherwise. */
    readonly regionId: string | undefined
    /** A copy of the particle taken at the trigger, in a particle trigger; `undefined` in an emitter trigger. */
    readonly particle: ParticleSnapshot | undefined
}

/**
 * A copy of a particle taken at the trigger: numbers
 * only, so a listener can keep it without holding the pooled particle, which
 * is another particle's by the next birth.
 *
 * One per event, the same object for all its listeners, and read-only for
 * real: its fields are getters of a class, with no setter, so
 * assigning one throws a `TypeError` in strict mode. Being getters, they are
 * not own properties: `{ ...particle }` and `Object.keys` see none of them.
 * To copy the data, `event.particle.toObject()`; `JSON.stringify` works too
 * (`toJSON`). Either builds its object only when called: nothing per event.
 */
export interface ParticleSnapshot {
    /** Position in the space of the animation. */
    readonly x: number
    /** Vertical position, in the same space as `x`. */
    readonly y: number
    /** Position in the space of the playback's parent: `x + pb.x`, `y + pb.y`. */
    readonly parentX: number
    /** Vertical position in the space of the playback's parent. */
    readonly parentY: number
    /** Horizontal velocity, in pixels per second. */
    readonly velocityX: number
    /** Vertical velocity, in pixels per second. */
    readonly velocityY: number
    /** Rotation, in radians. */
    readonly rotation: number
    /** Horizontal scale factor: 1 draws the texture at its own width. */
    readonly scaleX: number
    /** Vertical scale factor: 1 draws the texture at its own height. */
    readonly scaleY: number
    /** Opacity, from 0 (invisible) to 1 (opaque). */
    readonly alpha: number
    /** Color multiplied over the texture, as a `0xRRGGBB` number. */
    readonly tint: number
    /** How long the particle lives, in seconds. `Infinity` when none was set. */
    readonly lifetime: number
    /** Seconds elapsed since the particle was born. */
    readonly currentLife: number
    /** A new plain object with every field: a mutable copy, the caller's. */
    toObject(): ParticleSnapshotObject
    /** The same as `toObject()`, so that `JSON.stringify` writes the fields. */
    toJSON(): ParticleSnapshotObject
}

/** The fields of a `ParticleSnapshot` as a plain, mutable object (`toObject()`). */
export type ParticleSnapshotObject = {
    -readonly [K in Exclude<keyof ParticleSnapshot, 'toObject' | 'toJSON'>]: ParticleSnapshot[K]
}

/** Takes out the registration it was handed for, and no other. */
export type Unsubscribe = () => void

/**
 * Event names grouped by the trigger that fires them. Produced at compile time
 * so the hot loop tests `array.length` instead of walking a `Record` and
 * branching on a trigger string.
 */
export type ParticleEventsByTrigger = Record<ParticleEventTrigger, string[]>

/** Event names grouped by the emitter trigger that fires them, as `ParticleEventsByTrigger` does for particles. */
export type EmitterEventsByTrigger = Record<EmitterEventTrigger, string[]>
