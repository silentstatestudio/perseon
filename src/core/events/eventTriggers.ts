/**
 * Events — named hooks the host declares once on the engine and binds to
 * lifecycle moments of emitters and particles.
 *
 * An event is just a unique name. Emitters and particles bind that name to a
 * trigger; when the trigger fires, the engine hands a `PerseonEvent` describing
 * who fired it to the listeners of `on`, in three levels: the playback, its
 * animation and `Perseon`. The engine never interprets an
 * event — it only routes it — so hosts are free to give names any meaning they
 * want (spawn a sound, chain another emitter, score a hit).
 *
 * Names are the identity: `ParticleAnimationOptions.events` registers them and both
 * binding maps are keyed by them. A name that is not registered does not fire.
 */

import type {
    EmitterEventBindings,
    EmitterEventsByTrigger,
    ParticleEventBindings,
    ParticleEventsByTrigger,
} from '../types'

/** Lifecycle moments a particle can bind an event to. */
export const PARTICLE_EVENT_TRIGGERS = ['onSpawn', 'onDeath', 'onRegionEnter', 'onRegionExit'] as const

/**
 * Lifecycle moments an emitter can bind an event to.
 *
 * `onFinished` is the one that describes the emitter rather than its emission:
 * it has run its cycles out **and** the last particle it spawned has died. The
 * other two straddle that moment — emission stops while the particles it made
 * are still on screen — so neither of them says "this emitter is done".
 */
export const EMITTER_EVENT_TRIGGERS = ['onEmitStart', 'onEmitStop', 'onFinished'] as const

/** A lifecycle moment a particle can bind an event to: one of `PARTICLE_EVENT_TRIGGERS`. */
export type ParticleEventTrigger = (typeof PARTICLE_EVENT_TRIGGERS)[number]

/** A lifecycle moment an emitter can bind an event to: one of `EMITTER_EVENT_TRIGGERS`. */
export type EmitterEventTrigger = (typeof EMITTER_EVENT_TRIGGERS)[number]

/** Any lifecycle moment an event can be bound to, on a particle or on an emitter. */
export type EventTrigger = ParticleEventTrigger | EmitterEventTrigger

/** Whether `value` can be an event name: a string with at least one non-whitespace character. */
export function isValidEventName(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0
}

/** Whether `value` is one of the particle triggers in `PARTICLE_EVENT_TRIGGERS`. */
export function isParticleEventTrigger(value: unknown): value is ParticleEventTrigger {
    return typeof value === 'string' && (PARTICLE_EVENT_TRIGGERS as readonly string[]).includes(value)
}

/** Whether `value` is one of the emitter triggers in `EMITTER_EVENT_TRIGGERS`. */
export function isEmitterEventTrigger(value: unknown): value is EmitterEventTrigger {
    return typeof value === 'string' && (EMITTER_EVENT_TRIGGERS as readonly string[]).includes(value)
}

/** Whether `value` is a particle trigger or an emitter trigger. */
export function isEventTrigger(value: unknown): value is EventTrigger {
    return isParticleEventTrigger(value) || isEmitterEventTrigger(value)
}

/** An empty group — every trigger present, every list empty. */
export function createEmptyParticleEventsByTrigger(): ParticleEventsByTrigger {
    return { onSpawn: [], onDeath: [], onRegionEnter: [], onRegionExit: [] }
}

/**
 * The shared "this particle binds no events" group, for `ParticleItem`'s default
 * and its `reset()`.
 *
 * A pooled particle resets on every death, so building a fresh group there would
 * allocate an object plus four arrays per kill — garbage in the hot path of the
 * very pool that exists to avoid it — only to be overwritten by the next
 * `init()`. Nothing ever mutates a particle's `events` (the compiler builds the
 * group once per particle type; the engine only reads it), so one frozen
 * instance is safe to share, and the freeze keeps it that way.
 */
export const EMPTY_PARTICLE_EVENTS: ParticleEventsByTrigger = Object.freeze({
    onSpawn: Object.freeze([]) as unknown as string[],
    onDeath: Object.freeze([]) as unknown as string[],
    onRegionEnter: Object.freeze([]) as unknown as string[],
    onRegionExit: Object.freeze([]) as unknown as string[],
})

/** An empty group — every trigger present, every list empty. */
export function createEmptyEmitterEventsByTrigger(): EmitterEventsByTrigger {
    return { onEmitStart: [], onEmitStop: [], onFinished: [] }
}

/**
 * Invert a particle binding map into per-trigger name lists. Entries with an
 * invalid name or an unknown trigger are dropped — a malformed binding stays
 * silent rather than throwing inside the spawn path.
 */
export function groupParticleEventNamesByTrigger(bindings: ParticleEventBindings | undefined): ParticleEventsByTrigger {
    const grouped = createEmptyParticleEventsByTrigger()
    if (bindings === undefined) return grouped

    for (const eventName of Object.keys(bindings)) {
        const trigger = bindings[eventName]?.particleTrigger
        if (!isValidEventName(eventName) || !isParticleEventTrigger(trigger)) continue
        if (grouped[trigger].includes(eventName)) continue
        grouped[trigger].push(eventName)
    }

    return grouped
}

/**
 * Invert an emitter binding map into per-trigger name lists. Same tolerance for
 * malformed entries as `groupParticleEventNamesByTrigger`.
 */
export function groupEmitterEventNamesByTrigger(bindings: EmitterEventBindings | undefined): EmitterEventsByTrigger {
    const grouped = createEmptyEmitterEventsByTrigger()
    if (bindings === undefined) return grouped

    for (const eventName of Object.keys(bindings)) {
        const trigger = bindings[eventName]?.emitterTrigger
        if (!isValidEventName(eventName) || !isEmitterEventTrigger(trigger)) continue
        if (grouped[trigger].includes(eventName)) continue
        grouped[trigger].push(eventName)
    }

    return grouped
}
