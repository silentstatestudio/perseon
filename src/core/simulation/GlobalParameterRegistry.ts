import { CUSTOM_PARAMETER_DOMAINS } from '../parameters/parametersDefinitions'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { Diagnostics } from '../utils/diagnostics'
import type { GlobalParameterOption } from '../types'

/**
 * The effective value of each global one animation declares: the game's, clipped to the domain THIS animation
 * declares, or its `value` while the game has not set it.
 *
 * One per animation, shared by every instance of it, and one per playback a
 * host built (`new PerseonPlayback`). Its slots follow the declaration order of
 * `globalParameters`, the one `compileLocalDeclarations` resolves a source to
 * (`globalSlotOf`), so a compiled read is `globalValues[k]`: no lookup by
 * name in the tick. `values` is never replaced: the instances and the
 * emitters keep the array.
 */
export class GlobalParameterTable {
    /** The effective value of each global, by slot; a label's index in a `'label'` one. */
    public readonly values: number[]
    /** Each global's id, by slot. */
    public readonly ids: readonly string[]

    protected readonly _defaults: readonly number[]
    protected readonly _min: readonly number[]
    protected readonly _max: readonly number[]
    /** The labels of a `'label'` global, `null` for the others. */
    protected readonly _labels: readonly (readonly string[] | null)[]
    /** The channel of the animation: what this animation cannot take of the game's value is told there. */
    protected readonly _diagnostics: Diagnostics | undefined
    /**
     * What each slot tells, and under which key, built here so that `write`
     * builds no string: a clip to the domain, a value of the other type, a
     * label it does not declare. One key per slot, so each is told once per
     * animation and global, whatever the value.
     */
    protected readonly _clipKeys: readonly string[]
    protected readonly _clipMessages: readonly string[]
    protected readonly _typeKeys: readonly string[]
    protected readonly _typeMessages: readonly string[]
    protected readonly _labelKeys: readonly string[]
    protected readonly _labelMessages: readonly string[]

    constructor(declarations: readonly GlobalParameterOption[], diagnostics?: Diagnostics) {
        this.ids = declarations.map((global) => global.id)
        this._defaults = declarations.map((global) => global.value)
        this._labels = declarations.map((global) => (Array.isArray(global.domain) ? global.domain : null))
        // A label is held by its index, bounded as a `'label'` local's (`localDomainOf`).
        this._min = declarations.map((global) =>
            Array.isArray(global.domain) ? CUSTOM_PARAMETER_DOMAINS.labelIndex.min : global.domain.min,
        )
        this._max = declarations.map((global) =>
            Array.isArray(global.domain)
                ? Math.max(CUSTOM_PARAMETER_DOMAINS.labelIndex.min, global.domain.length - 1)
                : global.domain.max,
        )
        this.values = this._defaults.slice()
        this._diagnostics = diagnostics
        this._clipKeys = this.ids.map((id) => `global-clip:${id}`)
        this._clipMessages = this.ids.map(
            (id) => `setGlobalParameter('${id}'): a number out of the domain this animation declares was clipped to it`,
        )
        this._typeKeys = this.ids.map((id) => `global-type:${id}`)
        this._typeMessages = this.ids.map((id, slot) =>
            this._labels[slot] === null
                ? `setGlobalParameter('${id}'): a label, and this animation declares '${id}' as a number: it keeps its value.`
                : `setGlobalParameter('${id}'): a number, and this animation declares '${id}' as a label: it keeps its value.`,
        )
        this._labelKeys = this.ids.map((id) => `global-label:${id}`)
        this._labelMessages = this.ids.map(
            (id, slot) =>
                `setGlobalParameter('${id}'): a label that is not one of its labels in this animation (${(this._labels[slot] ?? []).join(', ')}): it keeps its value.`,
        )
    }

    /**
     * Take the game's `value` at `slot`: a number clipped to the domain this
     * animation declares; a label, its index here. A value of
     * the other type (a label for a number global, a number for a `'label'`
     * one) or a label this animation does not declare leaves the global at
     * its `value`, as if the game had not set it. Each of the
     * three is told through its channel once per animation and global.
     * Allocates nothing on the way through, what is told included.
     */
    public write(slot: number, value: number | string) {
        const labels = this._labels[slot]
        if (typeof value === 'number' ? labels !== null : labels === null) {
            this.values[slot] = this._defaults[slot]
            this._diagnostics?.warnOnce(this._typeKeys[slot], this._typeMessages[slot], this.ids[slot])
            return
        }
        if (typeof value === 'number') {
            const min = this._min[slot]
            const max = this._max[slot]
            const clipped = value < min ? min : value > max ? max : value
            this.values[slot] = clipped
            if (clipped !== value)
                this._diagnostics?.warnOnce(this._clipKeys[slot], this._clipMessages[slot], this.ids[slot])
            return
        }
        // A label global, past the check of the type above.
        const index = (labels as readonly string[]).indexOf(value)
        if (index >= 0) {
            this.values[slot] = index
            return
        }
        this.values[slot] = this._defaults[slot]
        this._diagnostics?.warnOnce(this._labelKeys[slot], this._labelMessages[slot], this.ids[slot])
    }
}

/** One global the game addresses: what it set, and the tables of the animations that declare it. */
interface GlobalEntry {
    /** What the game set, as it set it; `undefined` until it does. */
    value: number | string | undefined
    /** The tables that declare it, and its slot in each (parallel arrays). */
    tables: GlobalParameterTable[]
    slots: number[]
}

/**
 * The globals of one `Perseon`: what the
 * game set, by id, and the tables of every live animation (and every host
 * playback built with `{ globals }`) that reads them.
 *
 * `set` is the game's, every frame: one lookup by id and one write per table
 * that declares it, with nothing allocated once the id was seen. A table
 * attached later takes what was already set, so setting before or after an
 * animation is created gives the same.
 */
export class GlobalParameterRegistry {
    protected readonly _entries: Map<string, GlobalEntry> = new Map()
    /** The tables attached. */
    protected readonly _tables: Set<GlobalParameterTable> = new Set()

    /**
     * The game's value for `id`, for every animation that declares it. A
     * number that is not finite throws a `PerseonConfigError`. An id no live
     * animation declares is kept for the animations that come, and not told:
     * the game sets its state, and who reads it is not its business.
     * What an animation cannot take of it, that animation
     * tells (`GlobalParameterTable.write`).
     */
    public set(id: string, value: number | string) {
        if (typeof value === 'number' ? !Number.isFinite(value) : typeof value !== 'string') {
            throw new PerseonConfigError(
                `setGlobalParameter('${id}'): a value is a finite number or a label, not ${String(value)}`,
                id,
            )
        }
        let entry = this._entries.get(id)
        if (entry === undefined) {
            entry = { value, tables: [], slots: [] }
            this._entries.set(id, entry)
        } else entry.value = value
        const { tables, slots } = entry
        for (let i = 0; i < tables.length; i++) tables[i].write(slots[i], value)
    }

    /** What the game set for `id`, as it set it (not clipped: each animation clips to its own), or `undefined`. */
    public get(id: string): number | string | undefined {
        return this._entries.get(id)?.value
    }

    /** Read the globals of `table` from here: it takes what the game already set. */
    public attach(table: GlobalParameterTable) {
        if (this._tables.has(table)) return
        this._tables.add(table)
        const ids = table.ids
        for (let slot = 0; slot < ids.length; slot++) {
            let entry = this._entries.get(ids[slot])
            if (entry === undefined) {
                entry = { value: undefined, tables: [], slots: [] }
                this._entries.set(ids[slot], entry)
            }
            entry.tables.push(table)
            entry.slots.push(slot)
            if (entry.value !== undefined) table.write(slot, entry.value)
        }
    }

    /** Stop writing into `table`: its animation or playback was destroyed. */
    public detach(table: GlobalParameterTable) {
        if (!this._tables.delete(table)) return
        for (const [id, entry] of this._entries) {
            const index = entry.tables.indexOf(table)
            if (index < 0) continue
            entry.tables.splice(index, 1)
            entry.slots.splice(index, 1)
            if (entry.tables.length === 0 && entry.value === undefined) this._entries.delete(id)
        }
    }

    /** Forget every table and every value: the integration is destroyed. */
    public clear() {
        this._entries.clear()
        this._tables.clear()
    }
}
