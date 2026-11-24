import type { SeededRNG } from '../utils/SeededRNG'
import type { CompiledLocal } from './localDeclarations'
import type { LinkedSourceScope, RandomListState } from '../types'

/**
 * What every store of one scope (and, for an emitter, of one set of held
 * locals) shares, built once at compile time: a store only adds its values,
 * its list memory and its pins.
 */
export interface StoreLayout {
    /** The scope's compiled locals, by slot. */
    locals: readonly CompiledLocal[]
    /** The slot of each id. */
    slots: ReadonlyMap<string, number>
    /** The value each slot starts with: the Fixed value, 0 for the other modes. */
    initialValues: readonly number[]
    /** Whether a store holds each slot: one it does not read is neither drawn nor reported. */
    held: readonly boolean[]
    /** The Range / Random list slots a store draws, in topological order. */
    drawn: readonly number[]
    /** For each entry of `drawn`, its index in the store's list memories; -1 for a Range. */
    listIndexOf: readonly number[]
    /** How many list memories a store keeps: one per Random list it draws. */
    listCount: number
    /** The Linked slots a store evaluates, in topological order. */
    linked: readonly number[]
}

/**
 * The layout of a store holding `held` of `locals` (every one when omitted).
 * @param slots the slot of each id; `locals` is in slot order.
 * @param order the slots in the order they are drawn and evaluated, when it is
 * not the slot order: an instance that substitutes a local's strategy keeps
 * every slot where it was, and only the order changes (`unitProgram`).
 */
export const buildStoreLayout = (
    locals: readonly CompiledLocal[],
    slots: ReadonlyMap<string, number>,
    held?: ReadonlySet<string>,
    order?: readonly number[],
): StoreLayout => {
    const layout = {
        locals,
        slots,
        initialValues: locals.map((local) => local.fixed),
        held: locals.map((local) => held === undefined || held.has(local.id)),
        drawn: [] as number[],
        listIndexOf: [] as number[],
        listCount: 0,
        linked: [] as number[],
    }
    const count = order?.length ?? locals.length
    for (let i = 0; i < count; i++) {
        const slot = order === undefined ? i : order[i]
        if (!layout.held[slot]) continue
        const local = locals[slot]
        if (local.draw !== null) {
            layout.drawn.push(slot)
            layout.listIndexOf.push(local.keepsListState ? layout.listCount++ : -1)
        }
        if (local.linked !== null) layout.linked.push(slot)
    }
    return layout
}

/** What a destroyed store is left with, and an emitter compiled outside an animation starts with. */
const EMPTY_LAYOUT: StoreLayout = buildStoreLayout([], new Map())
/** Handed to a Range's sampler, which keeps no list memory and never writes it. */
const NO_LIST_STATE: RandomListState = []

/**
 * Runtime store for the locals of one instance scope: the playback's
 * `'playback'` ones, or one emitter's `'emitter'` ones. The locals were
 * compiled once, by
 * `compileLocalDeclarations`, and the layout built with them; a store only
 * holds what one instance draws: a value per slot, the memory of its lists,
 * and its pins.
 *
 * Its layout is its program, a copy-on-write unit: the
 * data's, shared with every instance, or one of the instance's own with the
 * data's declarations and the strategies it substitutes (`useLayout`). The
 * slots are the same in both, so what reads them is never rebuilt.
 *
 * Slots follow the topological order of the scope, so a
 * single pass in slot order draws, or evaluates, every local after the ones
 * it reads. The compiled reads index `values` directly.
 *
 * Sampling timing:
 *   - Range / Random list draw at the scope's moment (`'playback'` → session
 *     start / reset, `'emitter'` → arming each emission cycle).
 *   - Linked relations evaluate per frame, at the top of the scope's tick,
 *     and once more right after each draw.
 *   - Fixed values are written once, when the store is created.
 *   - A local whose strategy an instance substitutes keeps its value until
 *     the scope's next draw, which puts the new strategy in force:
 *     a Fixed one is written then, a Linked one evaluated
 *     from then on. One the store did not hold takes it now.
 */
export class ParameterStore {
    /** The value of each local, by slot. What the compiled reads index. */
    public readonly values: number[]

    protected _layout: StoreLayout
    /** One memory per Random list drawn, in the order of `listIndexOf`. */
    protected _listStates: RandomListState[]
    /**
     * Whether a slot holds a value set from outside (`param(id).set`), which
     * no draw or evaluation overwrites; `null` until the first pin.
     */
    protected _pinned: boolean[] | null = null
    /**
     * Whether a slot waits for the next draw to run the strategy its layout
     * gives it (`useLayout`): until then it is neither written nor
     * evaluated. `null` until the first substitution.
     */
    protected _waiting: boolean[] | null = null

    constructor(layout: StoreLayout = EMPTY_LAYOUT) {
        this._layout = layout
        this.values = layout.initialValues.slice()
        this._listStates = []
        for (let i = 0; i < layout.listCount; i++) this._listStates.push([])
    }

    /** The program in force: the data's layout, or one of this instance's own. */
    public get layout(): StoreLayout {
        return this._layout
    }

    /**
     * Run `layout` from now on: the data's, or one of this instance's own over
     * the same slots. A local whose compilation changes keeps its value until
     * the next `draw`, when a Fixed one takes its value and a
     * Linked one is evaluated again; one this store did not hold takes it now,
     * the Fixed value unless pinned. A Random list
     * keeps its memory while its compilation does.
     */
    public useLayout(layout: StoreLayout) {
        const previous = this._layout
        if (layout === previous) return
        const listStates: RandomListState[] = []
        for (let i = 0; i < layout.drawn.length; i++) {
            if (layout.listIndexOf[i] < 0) continue
            const slot = layout.drawn[i]
            const before = previous.drawn.indexOf(slot)
            const kept =
                before >= 0 && previous.locals[slot] === layout.locals[slot] ? previous.listIndexOf[before] : -1
            listStates.push(kept >= 0 ? this._listStates[kept] : [])
        }
        this._listStates = listStates
        const pinned = this._pinned
        for (let slot = 0; slot < layout.locals.length; slot++) {
            const local = layout.locals[slot]
            if (local === previous.locals[slot]) continue
            if (previous.held[slot] === true && layout.held[slot]) {
                this._waiting ??= this.values.map(() => false)
                this._waiting[slot] = true
                continue
            }
            if (local.draw !== null || local.linked !== null) continue
            if (pinned === null || !pinned[slot]) this.values[slot] = local.fixed
        }
        this._layout = layout
    }

    public has(name: string): boolean {
        const slot = this._layout.slots.get(name)
        return slot !== undefined && this._layout.held[slot] === true
    }

    /**
     * Resolved scalar for a held local. Always up-to-date regardless of value
     * mode: the Fixed scalar, the most recent draw for Range / Random list, and
     * the current frame's value for Linked.
     */
    public get(name: string): number | string | undefined {
        return this.has(name) ? this.values[this._layout.slots.get(name) as number] : undefined
    }

    /**
     * Draw the Range / Random list locals, in topological order, with the
     * strategies of the layout in force: a substituted Fixed one takes its
     * value. Pinned ones keep their value.
     */
    public draw(rng: SeededRNG) {
        const { drawn, listIndexOf, locals } = this._layout
        const pinned = this._pinned
        if (this._waiting !== null) this._endWaiting()
        for (let i = 0; i < drawn.length; i++) {
            const slot = drawn[i]
            if (pinned !== null && pinned[slot]) continue
            const listIndex = listIndexOf[i]
            this.values[slot] = (locals[slot].draw as NonNullable<CompiledLocal['draw']>)(
                rng,
                listIndex < 0 ? NO_LIST_STATE : this._listStates[listIndex],
            )
        }
    }

    /**
     * Draw, in topological order, the Range / Random list locals this store
     * holds and `previous` did not: those a new reader made it read
     * (a new reader on an instance). The others keep what
     * they drew. Pinned ones keep their value.
     */
    public drawNewlyHeld(previous: StoreLayout, rng: SeededRNG) {
        const { drawn, listIndexOf, locals } = this._layout
        const pinned = this._pinned
        for (let i = 0; i < drawn.length; i++) {
            const slot = drawn[i]
            if (previous.held[slot] === true || (pinned !== null && pinned[slot])) continue
            const listIndex = listIndexOf[i]
            this.values[slot] = (locals[slot].draw as NonNullable<CompiledLocal['draw']>)(
                rng,
                listIndex < 0 ? NO_LIST_STATE : this._listStates[listIndex],
            )
        }
    }

    /**
     * Evaluate the Linked locals against the scope that owns this store, in
     * topological order: each one sees this frame's value of the locals it
     * reads. Called near the top of the tick so anything reading later in the
     * frame sees this frame's value. One that waits for the next draw keeps
     * its value.
     */
    public updateLinked(scope: LinkedSourceScope) {
        const { linked, locals } = this._layout
        const values = this.values
        const pinned = this._pinned
        const waiting = this._waiting
        for (let i = 0; i < linked.length; i++) {
            const slot = linked[i]
            if ((pinned !== null && pinned[slot]) || (waiting !== null && waiting[slot])) continue
            values[slot] = (locals[slot].linked as NonNullable<CompiledLocal['linked']>)(scope, values)
        }
    }

    /**
     * Set the local at `slot` from outside and keep it there
     * (`param(id).set`): no draw or evaluation overwrites it until `unpin`. A
     * slot the store does not hold now keeps the pin too, so a reader that
     * comes later finds it fixed. Allocates nothing after the first pin.
     */
    public pin(slot: number, value: number) {
        if (slot >= this.values.length) return
        this.values[slot] = value
        this._pinned ??= this.values.map(() => false)
        this._pinned[slot] = true
    }

    /**
     * Hand the local at `slot` back to its strategy. A Fixed one takes its
     * value in the act, unless it waits for the next draw; the other modes,
     * at their next draw or evaluation.
     */
    public unpin(slot: number) {
        if (this._pinned === null || this._pinned[slot] !== true) return
        this._pinned[slot] = false
        if (this._waiting !== null && this._waiting[slot]) return
        const local = this._layout.locals[slot]
        if (local !== undefined && local.draw === null && local.linked === null) this.values[slot] = local.fixed
    }

    /**
     * Rewind every local's list memory. Part of a reset: a seeded replay has
     * to serve the same items in the same order it did the first time.
     */
    public resetState() {
        for (const state of this._listStates) state.length = 0
    }

    /** Put in force the strategies the substituted locals waited with: a Fixed one takes its value, unless pinned. */
    protected _endWaiting() {
        const waiting = this._waiting as boolean[]
        const pinned = this._pinned
        const { locals } = this._layout
        for (let slot = 0; slot < waiting.length; slot++) {
            if (!waiting[slot]) continue
            const local = locals[slot]
            if (local.draw !== null || local.linked !== null || (pinned !== null && pinned[slot])) continue
            this.values[slot] = local.fixed
        }
        this._waiting = null
    }

    /** Hold nothing more: what a destroyed instance leaves behind. */
    public clear() {
        this._layout = EMPTY_LAYOUT
        this._waiting = null
    }
}
