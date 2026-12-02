import {
    customValueBoundsOf,
    sanitizeCustomValue,
    type CustomValueBounds,
    type CustomValueResult,
} from '../parameters/customValues'
import {
    checkSetShape,
    localDeclarationOf,
    localDomainOf,
    localClipReport,
    prepareSet,
} from '../parameters/setValidation'
import type { OverlayHolder } from '../parameters/unitProgram'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { createDiagnostics, type Diagnostics } from '../utils/diagnostics'
import type { CustomParameterOption, CustomParameterValue, NumericDomain } from '../types'
import { copyOf } from './instanceNodes'
import { instanceView, strategyOf, UNGUARDED, type ParameterDescription } from './ParameterHandle'
import type { PlaybackInstance } from './PlaybackInstance'

/** How an instance pins one of its locals: no draw or evaluation overwrites it. */
export interface LocalPin {
    /** The value, made one the local holds (`localValueOf`); for a `'label'` local, the index of its label. */
    value: number
    /** Whether the instance's `set` pinned it; if not, it is the template's default the instance copied. */
    bySet: boolean
}

/** An animation's data always carries its channel; the type also covers data built outside one. */
const NO_ANIMATION_DIAGNOSTICS = createDiagnostics()

/** Where `localValueOf` sanitizes: the calls are synchronous, so one object serves them all and none allocates. */
const LOCAL_RESULT: CustomValueResult = { value: 0, outcome: 'taken' }

/**
 * What a local tells, built once per declaration so that a misuse met on
 * every frame builds no string: the key and message of a clip and of a value
 * of the other type. The message of a label it does not declare names that
 * label, so it is built at its first report, and again only under `'throw'`.
 */
interface LocalReports {
    readonly clipKey: string
    readonly clipMessage: string
    readonly typeKey: string
    readonly typeMessage: string
    readonly labelKey: string
    /** The channel the unknown label was told to under `'warn'`, which tells each key once. */
    labelToldTo: Diagnostics | null
}

const LOCAL_REPORTS = new WeakMap<CustomParameterOption, LocalReports>()

const reportsOf = (declaration: CustomParameterOption, bounds: CustomValueBounds): LocalReports => {
    let reports = LOCAL_REPORTS.get(declaration)
    if (reports !== undefined) return reports
    const { id } = declaration
    const clip = localClipReport(id)
    reports = {
        clipKey: clip.key,
        clipMessage: clip.message,
        typeKey: `local-type:${id}`,
        typeMessage:
            bounds.labels === null
                ? `param('${id}'): a label, and '${id}' is a '${bounds.type}' local, which takes a number: it keeps the value it had.`
                : `param('${id}'): a number, and '${id}' is a 'label' local, which is set by the name of one of its labels (${bounds.labels.join(', ')}): it keeps the value it had.`,
        labelKey: `local-label:${id}`,
        labelToldTo: null,
    }
    LOCAL_REPORTS.set(declaration, reports)
    return reports
}

/**
 * The value a number or a label pins the local `declaration` at, as
 * `sanitizeCustomValue` makes it, the same as a global's: a
 * `'continuous'` number clipped to its domain; a `'discrete'` one rounded to
 * the nearest whole number, then clipped; for a `'label'` local, the index of
 * the label named. A clip is told once per local; a rounding is not.
 *
 * A value the local cannot take is told once per local and kind, and gives
 * `undefined`: the caller leaves the local as it was, so it keeps the value
 * it had (the last one set, or what its strategy gives). That is a number for a `'label'`
 * local, a label for a number one, or a label it does not declare (the
 * message names the label given and the ones it declares). A number that is
 * not finite, or a value that is neither a number nor a string, throws a
 * `PerseonConfigError`. Allocates nothing once each report was built, what
 * is told included.
 * @param bounds the local's (`customValueBoundsOf`), worked out once by the caller.
 */
export const localValueOf = (
    declaration: CustomParameterOption,
    bounds: CustomValueBounds,
    value: number | string,
    diagnostics: Diagnostics,
): number | undefined => {
    const result = sanitizeCustomValue(bounds, value, LOCAL_RESULT)
    switch (result.outcome) {
        case 'taken':
        case 'rounded':
            return result.value
        case 'clipped': {
            const reports = reportsOf(declaration, bounds)
            diagnostics.warnOnce(reports.clipKey, reports.clipMessage, declaration.id)
            return result.value
        }
        case 'notFinite':
            throw new PerseonConfigError(
                `param('${declaration.id}'): a value is a finite number or a label, not ${String(value)}`,
                declaration.id,
            )
        case 'wrongType': {
            const reports = reportsOf(declaration, bounds)
            diagnostics.warnOnce(reports.typeKey, reports.typeMessage, declaration.id)
            return undefined
        }
        case 'unknownLabel':
            reportUnknownLabel(declaration, bounds, value as string, diagnostics)
            return undefined
    }
}

/** A label the `'label'` local does not declare: the message names it and the ones it does. */
const reportUnknownLabel = (
    declaration: CustomParameterOption,
    bounds: CustomValueBounds,
    label: string,
    diagnostics: Diagnostics,
) => {
    if (diagnostics.policy === 'silent') return
    const reports = reportsOf(declaration, bounds)
    if (diagnostics.policy === 'warn' && reports.labelToldTo === diagnostics) return
    reports.labelToldTo = diagnostics
    const { id } = declaration
    diagnostics.warnOnce(
        reports.labelKey,
        `param('${id}'): '${label}' is not one of its labels (${(bounds.labels ?? []).join(', ')}): it keeps the value it had.`,
        id,
    )
}

/** When a local that is neither pinned nor Linked is drawn, by its `sampleScope`. */
const SCOPE_STAGES = { playback: 'session', emitter: 'cycle', particle: 'birth' } as const

/**
 * The handle of one of the animation's locals in one instance: the pair
 * (instance, id), which holds nothing of the local. Two handles of one id are
 * two views of it; what they read and write is the instance's: its pins and
 * its overlay.
 *
 * - `set(number | label)` pins the value in every store of the local's
 *   scope, and drops a substituted strategy. What it takes depends on the
 *   local's type: a `'continuous'` one, a number, clipped to its declared
 *   domain; a `'discrete'` one, a number rounded to the nearest whole number,
 *   then clipped; a `'label'` one, the name of one of its labels, and never a
 *   number. A value it cannot take is told once and changes nothing. No
 *   draw or Linked evaluation overwrites it, and each node that reads it
 *   notices it at its stage: a Linked of the tick at once, what
 *   is read at birth in the particles born after. A `'particle'` local is
 *   the particle's own: those alive keep theirs. Nothing is
 *   built nor allocated: it is the game loop's call.
 * - `set(config)` substitutes the local's strategy, in this instance only,
 *   with copy-on-write units, and unpins it. It takes effect at the scope's
 *   next draw: the next session, the next cycle, or the particles born after;
 *   until then the local keeps its value. A unit that starts reading a local through it draws that local in
 *   the act, unless it is pinned.
 * - The last call wins. `reset()` drops both and goes back to the value the
 *   instance started from: the template's default it copied, or the data.
 *
 * Built by `PerseonPlayback.param(id)`, with the generation of that playback:
 * once it is over, `set` and `reset` change nothing and say so, as a node's handle does.
 */
export class LocalParameterHandle {
    /** The local's id, as `param` was given it. */
    public readonly path: string
    /** Always `'value'`: a local is a single value, whatever strategy it holds. */
    public readonly kind = 'value'

    /** @internal */
    protected readonly _playback: PlaybackInstance
    /** @internal The generation it answers for, or `UNGUARDED`. */
    protected readonly _generation: number
    /** @internal */
    protected readonly _declaration: CustomParameterOption
    /** @internal */
    protected readonly _domain: NumericDomain
    /** @internal What the local holds and its bounds, worked out once. */
    protected readonly _bounds: CustomValueBounds

    /** Built by the engine; a host gets it from `PerseonPlayback.param(id)`. */
    // eslint-disable-next-line no-restricted-syntax -- the engine builds these; a private constructor keeps `new` out of the published declarations, where `create` is stripped
    private constructor(playback: PlaybackInstance, id: string, generation: number = UNGUARDED) {
        this._declaration = localDeclarationOf(id, playback.data.options)
        this._domain = localDomainOf(this._declaration)
        this._bounds = customValueBoundsOf(this._declaration)
        this._playback = playback
        this._generation = generation
        this.path = id
    }

    /** @internal Through `param(id)`. */
    public static create(playback: PlaybackInstance, id: string, generation: number = UNGUARDED): LocalParameterHandle {
        return new LocalParameterHandle(playback, id, generation)
    }

    /** A local is always there: it has no parent whose mode could leave it out. */
    public get active(): boolean {
        return true
    }

    /** Whether the instance set the local: a pin of its own or a strategy it substituted, not a default it copied. */
    public get overridden(): boolean {
        return this._holder() !== undefined || this._playback.localPinOf(this.path)?.bySet === true
    }

    /** Whether no draw or evaluation overwrites the local: the instance set a number, or copied a default. */
    public get pinned(): boolean {
        return this._playback.localPinOf(this.path) !== undefined
    }

    /**
     * The local's value in this instance: always the name of its label in a
     * `'label'` local (`undefined` if it declares no label), a whole number in
     * a `'discrete'` one. A
     * `'playback'` one has one value, whatever its strategy. An `'emitter'` or
     * `'particle'` one has a value per emitter or per particle, so it has none
     * of its own unless it is pinned: then `undefined`.
     */
    public get current(): number | string | undefined {
        const pin = this._playback.localPinOf(this.path)
        if (pin !== undefined) return this._shown(pin.value)
        if ((this._declaration.sampleScope ?? 'playback') !== 'playback') return undefined
        const value = this._playback.readParameter(this.path)
        return typeof value === 'number' ? this._shown(value) : value
    }

    /**
     * A copy of the local's config in this instance: the number it is pinned
     * to (a label's index, as the format holds it), the strategy it
     * substituted, or the data's.
     */
    public get(): CustomParameterValue {
        const pin = this._playback.localPinOf(this.path)
        if (pin !== undefined) return pin.value
        const holder = this._holder()
        return copyOf(holder === undefined ? this._declaration.value : holder.config) as CustomParameterValue
    }

    /**
     * A number or a label pins the local; a config (Fixed, Range, List,
     * Linked) substitutes its strategy.
     *
     * A `'continuous'` local takes a number, clipped to its domain; a
     * `'discrete'` one a number, rounded to the nearest whole number and then
     * clipped; a `'label'` one the name of one of its labels. A clip is told
     * once, a rounding is not. A number for a `'label'` local, a label for a
     * number one, or a label the local does not declare is told once (naming
     * the label given and the ones declared) and changes nothing: the local
     * keeps the value it had, the last one set or what its strategy gives. A
     * number that is not finite throws a `PerseonConfigError`.
     *
     * In a config of a `'discrete'` or `'label'` local, a Fixed value, List
     * values or Range ends with decimals are rounded, told once; what a Range
     * or a Linked computes is rounded and clipped too. A rejected config
     * throws a `PerseonConfigError` and leaves the instance as it was.
     */
    public set(value: CustomParameterValue | string): void {
        if (this._isOver('set')) return
        const playback = this._playback
        // Validated now; in the instance's tick, applied at its end.
        if (typeof value === 'number' || typeof value === 'string') {
            const diagnostics = playback.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS
            const pinned = localValueOf(this._declaration, this._bounds, value, diagnostics)
            if (pinned === undefined) return
            if (playback.inTick) return playback.defer(`param('${this.path}').set()`, () => this._pin(pinned))
            this._pin(pinned)
            return
        }
        if (!playback.inTick) return this._substitute(this._prepare(value))
        // Behind other operations, which may change what it is checked against: its shape now, the rest when applied.
        if (!playback.hasDeferred) {
            const prepared = this._prepare(value)
            return playback.defer(`param('${this.path}').set()`, () => this._substitute(prepared))
        }
        const copy = checkSetShape({ scope: 'local', path: this.path }, value, this._domain)
        playback.defer(`param('${this.path}').set()`, () => this._substitute(this._prepare(copy)))
    }

    /**
     * Drop the pin and the substitution: the local goes back to the default
     * the instance copied from the template, if any, and if not to the data.
     * On a local the instance never touched it does nothing.
     */
    public reset(): void {
        if (this._isOver('reset')) return
        if (this._playback.inTick) return this._playback.defer(`param('${this.path}').reset()`, () => this.reset())
        const playback = this._playback
        if (this._holder() !== undefined) playback.overlay = this._overlayWithout()
        playback.unpinLocal(this.path)
        const copied = playback.localDefaults?.get(this.path)
        if (copied !== undefined) playback.pinLocal(this.path, copied, false)
    }

    /**
     * What the local is in this instance: a pinned one takes
     * effect at once; a Linked one is read in each tick; any other, at its
     * scope's draw. A read of shape, allowed in a dead handle.
     */
    public describe(): ParameterDescription {
        const pin = this._playback.localPinOf(this.path)
        const strategy = strategyOf(pin !== undefined ? pin.value : (this._holder()?.config ?? this._declaration.value))
        const stage =
            pin !== undefined
                ? 'immediate'
                : strategy === 'linked'
                  ? 'tick'
                  : SCOPE_STAGES[this._declaration.sampleScope ?? 'playback']
        return {
            path: this.path,
            kind: 'value',
            stage,
            ...(strategy !== undefined && { strategy }),
            domain: { ...this._domain },
            overridden: this.overridden,
            pinned: pin !== undefined,
            active: true,
        }
    }

    // ── Internals ───────────────────────────────────────────────────────────

    /** @internal Whether the playback that handed this handle out is over: then `what` is reported and does nothing. */
    protected _isOver(what: string): boolean {
        const generation = this._generation
        if (generation === UNGUARDED || generation === this._playback.generation) return false
        this._playback.reportStale(`param('${this.path}').${what}()`)
        return true
    }

    /** @internal Pin `value`: a substitution goes first, so the last call wins. */
    protected _pin(value: number) {
        const playback = this._playback
        if (this._holder() !== undefined) playback.overlay = this._overlayWithout()
        playback.pinLocal(this.path, value, true)
    }

    /** @internal Validate `config` against the instance: copied, clipped with a warning and frozen (`prepareSet`). */
    protected _prepare(config: unknown): unknown {
        const playback = this._playback
        return prepareSet({ scope: 'local', path: this.path }, config, {
            options: instanceView(playback),
            diagnostics: playback.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS,
        })
    }

    /** @internal Unpin the local and run a strategy `_prepare` validated in this instance. */
    protected _substitute(prepared: unknown) {
        const playback = this._playback
        const pin = playback.localPinOf(this.path)
        const restore = pin === undefined ? undefined : { ...pin }
        // Unpinned first: a unit that starts reading the local draws it in the act.
        playback.unpinLocal(this.path)
        try {
            playback.overlay = { holders: [...this._others(), { local: this.path, config: prepared }] }
        } catch (error) {
            if (restore !== undefined) playback.pinLocal(this.path, restore.value, restore.bySet)
            throw error
        }
    }

    /** @internal The holder of this local in the overlay, if the instance substitutes its strategy. Allocates nothing. */
    protected _holder(): OverlayHolder | undefined {
        const holders = this._playback.overlay?.holders
        if (holders === undefined) return undefined
        for (let i = holders.length - 1; i >= 0; i--) {
            if (holders[i].local === this.path) return holders[i]
        }
        return undefined
    }

    /** @internal The holders of the overlay that are not this local's. */
    protected _others(): OverlayHolder[] {
        return (this._playback.overlay?.holders ?? []).filter((holder) => holder.local !== this.path)
    }

    /** @internal */
    protected _overlayWithout() {
        const holders = this._others()
        return this._playback.overlayOf(holders)
    }

    /** @internal What a value of the local shows: the name of its label in a `'label'` local, `undefined` without labels. */
    protected _shown(value: number): number | string | undefined {
        const labels = this._bounds.labels
        if (labels === null) return value
        const index = Math.round(value)
        return labels[index < 0 ? 0 : index >= labels.length ? labels.length - 1 : index]
    }
}
