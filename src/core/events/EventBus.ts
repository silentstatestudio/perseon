import { isValidEventName } from './eventTriggers'
import type { PerseonEvent } from '../types'

/**
 * One listener registered on one name. Its `Unsubscribe` takes out this
 * registration and no other: the same function registered twice is two
 * registrations, and a late `off()` never reaches the one a later owner made.
 */
export interface EventRegistration {
    readonly name: string
    readonly listener: (event: PerseonEvent) => void
}

/**
 * The listeners of one level: a playback's, an animation's or
 * `Perseon`'s, by name, each name in the order they were registered.
 *
 * A list is replaced, never written: a listener that subscribes or
 * unsubscribes while an event is dispatched does not shift the list under the
 * loop, and the dispatch allocates nothing. `size` is what the hot path reads
 * first: a level nobody listens to costs one integer.
 */
export class EventListeners {
    /** How many registrations it holds, across every name. */
    public size: number = 0

    /** Built at the first registration; a name with no listener has no entry. */
    protected _byName: Map<string, readonly EventRegistration[]> | null = null

    /** Whether some listener waits for `eventName`. */
    public hears(eventName: string): boolean {
        return this.size > 0 && (this._byName as Map<string, readonly EventRegistration[]>).has(eventName)
    }

    /** Register `listener` on `eventName`, after the ones it already has. */
    public add(eventName: string, listener: (event: PerseonEvent) => void): EventRegistration {
        const registration: EventRegistration = { name: eventName, listener }
        const byName = (this._byName ??= new Map())
        const registrations = byName.get(eventName)
        byName.set(eventName, registrations === undefined ? [registration] : [...registrations, registration])
        this.size += 1
        return registration
    }

    /**
     * Take out `registration`, and only it.
     * @returns whether it was still registered.
     */
    public delete(registration: EventRegistration): boolean {
        const registrations = this._byName?.get(registration.name)
        const index = registrations?.indexOf(registration) ?? -1
        if (registrations === undefined || index < 0) return false
        if (registrations.length === 1) this._byName?.delete(registration.name)
        else
            this._byName?.set(
                registration.name,
                registrations.filter((other) => other !== registration),
            )
        this.size -= 1
        return true
    }

    /** Hand `event` to every listener of `eventName`, in the order they were registered. */
    public dispatch(eventName: string, event: PerseonEvent) {
        if (this.size === 0) return
        const registrations = (this._byName as Map<string, readonly EventRegistration[]>).get(eventName)
        if (registrations === undefined) return
        for (let i = 0; i < registrations.length; i++) registrations[i].listener(event)
    }

    /** Drop the listeners of `eventName`, or every listener when no name is given. */
    public clear(eventName?: string) {
        if (this._byName === null) return
        if (eventName === undefined) {
            this._byName.clear()
            this.size = 0
            return
        }
        const registrations = this._byName.get(eventName)
        if (registrations === undefined) return
        this._byName.delete(eventName)
        this.size -= registrations.length
    }
}

/**
 * The engine's event registry and the listeners of the playback. Names are
 * identities: only a registered name can fire, which is what lets `remove`
 * silence an event at runtime without recompiling the particles that bind it.
 *
 * Hosts subscribe through the playback (`pb.on(name, listener)`); the bus never
 * assigns meaning to a name, it only routes it.
 */
export class EventBus {
    /** The listeners of the playback level (`pb.on`). */
    public readonly listeners: EventListeners = new EventListeners()

    /** Built at the first name: an animation that declares no event carries none of it. */
    protected _names: Set<string> | null = null

    /** Whether `eventName` is registered and can therefore fire. */
    public has(eventName: string): boolean {
        return this._names?.has(eventName) ?? false
    }

    /**
     * Register an event name. Idempotent; blank names are ignored, since a name
     * is an identity and every blank one would be the same identity.
     */
    public add(eventName: string) {
        if (!isValidEventName(eventName)) return
        ;(this._names ??= new Set()).add(eventName)
    }

    /**
     * Unregister an event name and drop its listeners. Bindings referencing it
     * stay compiled but go inert — no recompilation needed.
     * @returns whether the name was registered.
     */
    public remove(eventName: string): boolean {
        if (!this._names?.delete(eventName)) return false
        this.listeners.clear(eventName)
        return true
    }

    /** Registered event names. */
    public names(): string[] {
        return this._names === null ? [] : [...this._names]
    }

    /**
     * Drop every listener and keep the names: what the data declares is not
     * the host's.
     */
    public clearListeners() {
        this.listeners.clear()
    }

    /**
     * Register `names` and no other: back to the ones the data declares.
     * Keeps the listeners of the names that stay.
     */
    public restoreNames(names: readonly string[] | undefined) {
        if (this._names !== null) {
            for (const name of this._names) if (!names?.includes(name)) this.remove(name)
        }
        names?.forEach((name) => this.add(name))
    }

    /**
     * Drop every name and every listener. Listeners are host closures: without
     * this a destroyed engine keeps them (and whatever they capture) alive.
     */
    public destroy() {
        this._names?.clear()
        this.listeners.clear()
    }
}
