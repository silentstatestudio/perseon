import { ParameterTypeChecker } from '../parameters/ParameterTypeChecker'
import {
    OPTION_PATH_CATALOG,
    findOptionPathEntry,
    wholeNumberDomainOf,
    type OptionNodeKind,
    type OptionPathEntry,
    type OptionScope,
    type OptionStage,
    type OptionStrategy,
} from '../parameters/optionPaths'
import { checkSetShape, preparePlainValue, prepareSet, reportClip } from '../parameters/setValidation'
import { withHolders, type InstanceOverlay, type OverlayHolder } from '../parameters/unitProgram'
import { assertWholeNumber } from '../parameters/parameterValidation'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { createDiagnostics } from '../utils/diagnostics'
import type {
    EmitterOptions,
    ParticleAnimationOptions,
    ParticleLayerOptions,
    RegionOptions,
    NumericDomain,
} from '../types'
import type { Emitter, EmitterNumberField, EmitterValues } from './Emitter'
import {
    copyOf,
    isRecord,
    keysOf,
    playbackDataOf,
    playbackRootOf,
    readPlaybackNode,
    REMOVED,
    startsWith,
    valueAt,
    withValueAt,
    withoutValueAt,
    type PlaybackRoot,
} from './instanceNodes'
import type { PlaybackInstance } from './PlaybackInstance'

/**
 * Who holds a node of an instance: the playback, one of its emitters, or a
 * layer of one, by declaration index.
 */
export interface OptionOwner {
    /** Whether the node belongs to the playback, to an emitter or to a layer. */
    readonly scope: OptionScope
    /** Declaration index of the emitter that holds the node, for an emitter or a layer. */
    readonly emitter?: number
    /** Declaration index of the layer (within its emitter) that holds the node, for a layer. */
    readonly layer?: number
}

/** What `describe()` tells of a node. */
export interface ParameterDescription {
    /** The node's path from its owner, as `option` was given it. */
    path: string
    /** The kind of node: a value, a composite, a record or a constant. */
    kind: OptionNodeKind
    /** When the engine reads the node with the strategy it has now. */
    stage: OptionStage
    /** A value's strategy, and a composite's when it is a single value. */
    strategy?: OptionStrategy
    /** A composite's mode: `'axes'`, `'polar'`, `'area'`, `'list'`, `'uniform'`, `'gradient'`. */
    mode?: string
    /** The range a number of the node is clipped to; not in a node without a single one (a record, the wind's pair). */
    domain?: NumericDomain
    /** Whether the instance sets this node, or a node that holds it or that it holds. */
    overridden: boolean
    /** Only a local is pinned (`param(id)`): never a node of `option()`. */
    pinned: boolean
    /** `false` while the node's parent is in a mode without it. */
    active: boolean
    /**
     * In a record, the stage of each field it holds, by the field's strategy:
     * a block (`kinetics`, `alpha`…) is read at birth, but its `maxVelocity`
     * is read in the tick, and so is a Linked or modulated value.
     */
    fields?: Record<string, OptionStage>
}

/**
 * An animation's data always carries its channel (`compileAnimation`); the
 * type also covers sources built outside one, which have none.
 */
const NO_ANIMATION_DIAGNOSTICS = createDiagnostics()

/**
 * The generation of a handle the instance builds for itself (its shortcuts,
 * `prepare`'s `params`): it answers in every generation. One a host is
 * handed carries the generation of the playback that handed it.
 */
export const UNGUARDED = -1

/** Tells the instances apart in the key of a clip warning, told once per node. */
const serials = new WeakMap<PlaybackInstance, number>()
let instanceCount = 0

const serialOf = (playback: PlaybackInstance): number => {
    let serial = serials.get(playback)
    if (serial === undefined) {
        serial = instanceCount++
        serials.set(playback, serial)
    }
    return serial
}

/**
 * The handle of one node of an instance: the pair (owner, path), which no
 * change of strategy or mode invalidates. It holds nothing of the node: two
 * handles of one path are two views of the same node, and what they read and
 * write is the instance's overlay: one holder per node set, the playback's
 * nodes and the emitter's fields included.
 *
 * `set` validates the whole config against what the instance runs, copies,
 * clips with a warning and freezes it, and takes effect the
 * next time the engine reads the node. Without a change of shape it
 * rebuilds only the unit that holds the node. Never in the tick.
 *
 * Built by `option(path)` of the playback, an emitter or a layer. It carries
 * the generation of the playback that handed it out: once
 * that playback is over, `set`, `reset` and the rest change nothing and say
 * so, by the animation's diagnostics policy, even if the instance has a new
 * owner by then. What it reads is the instance's, as it is.
 */
export class ParameterHandle<T> {
    /** The node's path from its owner, as `option` was given it. */
    public readonly path: string

    /** @internal */
    protected readonly _playback: PlaybackInstance
    /** @internal The generation it answers for, or `UNGUARDED`. */
    protected readonly _generation: number
    /** @internal */
    protected readonly _owner: OptionOwner
    /** @internal */
    protected readonly _entry: OptionPathEntry
    /** @internal The keys the path goes through, the open segment (an id) as one. */
    protected readonly _keys: readonly string[]
    /** @internal How a `set` of a plain value can skip the rebuild (`_setPlain`), or `undefined` when it cannot. */
    protected readonly _plain: PlainNode | undefined
    /** @internal The name of a rate or budget that takes no 0 nor negative, or `undefined`. */
    protected readonly _positiveOnly: 'maxUpdateRate' | 'warmUpMaxTicks' | undefined
    /** @internal The node in the key of a clip warning of `_setPlain`, as `prepareSet` names it; built at its first use. */
    protected _clipKey: string | undefined
    /** @internal The overlay `_held` was found in: while it is the playback's, `_held` is this node's holder. */
    protected _heldIn: InstanceOverlay | null | undefined = undefined
    /** @internal */
    protected _held: OverlayHolder | undefined | false = undefined
    /** @internal Whether `_held` is the instance's to write into: made by a plain `set`, built into no program. */
    protected _heldIsOwn = false
    /** @internal The paths of the wind's two numbers, built once: a write every frame builds no string. */
    protected _angleLabel: string | undefined
    /** @internal */
    protected _magnitudeLabel: string | undefined

    /** Built by the engine; a host gets it from `option(path)` of a playback, an emitter or a layer. */
    // eslint-disable-next-line no-restricted-syntax -- the engine builds these; a private constructor keeps `new` out of the published declarations, where `create` is stripped
    private constructor(playback: PlaybackInstance, owner: OptionOwner, path: string, generation: number = UNGUARDED) {
        const entry = findOptionPathEntry(owner.scope, path)
        if (entry === undefined) {
            const paths = OPTION_PATH_CATALOG[owner.scope].map((candidate) => candidate.path)
            // The id of a region or a point force is one segment: say so, as a dotted one lands here.
            const hint = /^(pointForces|regions)\.[^.]+\./.test(path)
                ? ' The id of a region or a point force takes no dot.'
                : ''
            throw new PerseonConfigError(
                `option('${path}'): the ${owner.scope} has no such option.${hint} Its options: ${paths.join(', ')}`,
                path,
            )
        }
        this.path = path
        this._playback = playback
        this._generation = generation
        this._owner = owner
        this._entry = entry
        this._keys = keysOf(entry, path)
        this._plain = plainNodeOf(owner.scope, entry.path)
        this._positiveOnly =
            entry.path === 'performance.maxUpdateRate'
                ? 'maxUpdateRate'
                : entry.path === 'performance.warmUpMaxTicks'
                  ? 'warmUpMaxTicks'
                  : undefined
    }

    /** @internal Through `option(path)`. */
    public static create<T>(
        playback: PlaybackInstance,
        owner: OptionOwner,
        path: string,
        generation: number = UNGUARDED,
    ): ParameterHandle<T> {
        return new ParameterHandle<T>(playback, owner, path, generation)
    }

    /** The kind of node this handle points at: a value, a composite, a record or a constant. */
    public get kind(): OptionNodeKind {
        return this._entry.kind
    }

    /** false while its parent is in a mode without this node: then `get`, `set` and `current` throw. */
    public get active(): boolean {
        return this._absence() === undefined
    }

    /** Whether the instance sets this node, or a node that holds it or that it holds. */
    public get overridden(): boolean {
        // What the instance added a record with is that record's origin for the nodes under it, as the data is.
        const added = this._addedHolder()
        return this._holders().some((holder) => holder !== added && this._isRelated(holder.path as string))
    }

    /** Always `false`: only a local, through `param(id)`, is pinned. */
    public get pinned(): boolean {
        return false
    }

    /**
     * The value in force, in a node of the playback or an emitter: the number
     * or label of a Fixed or constant node, what a drawn or Linked value
     * holds now (`spawnRate`…). `undefined` in a layer, whose values are each
     * particle's, and in a node that is not a number nor a label.
     */
    public get current(): number | string | undefined {
        this._assertActive()
        const { scope } = this._owner
        if (scope === 'layer') return undefined
        const config = this._effective()
        if (scope === 'emitter') {
            const field = EMITTER_FIELDS[this._entry.path]
            if (field !== undefined && !(this._entry.kind === 'value' && typeof config === 'number')) {
                return this._emitter()[field]
            }
        }
        return typeof config === 'number' || typeof config === 'string' ? config : undefined
    }

    /** A copy of the config in force: the instance's, or the data's. */
    public get(): T {
        this._assertActive()
        return copyOf(this._effective()) as T
    }

    /**
     * The node's whole config, in the shape of the format. Validated
     * against what the instance runs before anything changes: a rejected one
     * throws a `PerseonConfigError` and leaves the instance as it was. A
     * number out of its domain is clipped to it, with a warning; on a node that
     * counts whole things (a burst's `count`, `repeat`, `ensureAliveCount`,
     * `capacity.maxAlive`, the `performance` limits, a sprite's `animationFPS`
     * and `startFrame`), a number with decimals, fixed, a bound of a Range or a
     * value of a List, is rejected, as a file with it does not load.
     */
    public set(config: T | number | string): void {
        if (this._isOver('set')) return
        // Told and not applied, as the shortcuts do, instead of clipped to 1.
        if (this._positiveOnly !== undefined && typeof config === 'number' && !(config > 0)) {
            return this._playback.reportPerformanceRefused(this._positiveOnly, config)
        }
        if (this._playback.inTick) return this._deferSet(config)
        if (this._plain !== undefined && this._setPlain(config)) return
        this._assertActive()
        this._put(config, instanceView(this._playback))
    }

    /**
     * The number or label in force at this node, as `get()` reads it but
     * with no copy: the instance's, or the data's; `undefined` when it is
     * not one (a drawn or Linked value, an undeclared node).
     *
     * @internal For the getters of the shortcuts.
     */
    public get plainValue(): number | string | undefined {
        const sole = this._soleHolder()
        const config = sole === false ? this._effective() : sole !== undefined ? sole.config : this._dataValue()
        return typeof config === 'number' || typeof config === 'string' ? config : undefined
    }

    /**
     * What the instance set at this very node, with nothing set above nor
     * under it; `undefined` otherwise.
     *
     * @internal For the shortcuts.
     */
    public get heldConfig(): unknown {
        const sole = this._soleHolder()
        return sole === false ? undefined : sole?.config
    }

    /**
     * Register `config` as the point force or region of this record's path,
     * over the one the instance has if any: `addPointForce` and `addRegion`.
     * Validated as `set`, with the record already in the
     * instance; it lives in the overlay like a `set`, so `reset()` and
     * `overlay = null` take a record the data does not declare away again.
     *
     * @internal For the playback's shortcuts.
     */
    public add(config: T): void {
        if (this._isOver('add')) return
        const playback = this._playback
        if (!playback.inTick) return this._putPrepared(this._prepareAdded(config))
        // In the tick, at its end, validated as `_deferSet` validates.
        if (!playback.hasDeferred) {
            const prepared = this._prepareAdded(config)
            return this._defer('add', () => this._putPrepared(prepared))
        }
        const copy = checkSetShape({ scope: this._owner.scope, path: this.path }, config) as T
        this._defer('add', () => this._putPrepared(this._prepareAdded(copy)))
    }

    /** @internal Validate `config` as the record of this path, with it already in the instance. */
    protected _prepareAdded(config: T): unknown {
        const view = instanceView(this._playback)
        const id = this._keys[1]
        const added =
            this._entry.path === 'pointForces.<id>'
                ? { pointForces: [...(view.pointForces ?? []).filter((force) => force.id !== id), config] }
                : { regions: [...[view.regions ?? []].flat().filter((region) => region.id !== id), config] }
        return this._prepare(config, { ...view, ...added } as ParticleAnimationOptions)
    }

    /**
     * Take the record of this path out of the instance: `removePointForce`.
     * One the data declares stays out until `reset()` or
     * `overlay = null`; one the instance added goes with what it set at it.
     *
     * @internal For the playback's shortcuts.
     */
    public remove(): void {
        if (this._isOver('remove')) return
        if (this._playback.inTick) return this._defer('remove', () => this.remove())
        const playback = this._playback
        const holders = (playback.overlay?.holders ?? []).filter((holder) => !this._replaces(holder))
        if (playbackDataOf(playback, this._root()) !== undefined) holders.push({ path: this.path, config: REMOVED })
        playback.overlay = playback.overlayOf(holders)
    }

    /**
     * Take the node back to the data: drop what the instance set at
     * it and under it. A node it holds through a node above it (a field of a
     * block set whole) takes the data's value there. On a node never set, or
     * inactive, it does nothing.
     */
    public reset(): void {
        if (this._isOver('reset')) return
        if (this._playback.inTick) return this._defer('reset', () => this.reset())
        if (!this.overridden || !this.active) return
        const playback = this._playback
        const data = this._dataValue()
        const holders = (playback.overlay?.holders ?? [])
            .filter((holder) => !this._replaces(holder))
            .map((holder) => {
                // A node above it keeps its config, with the data's at this node, or without the field when the data has none.
                if (!this._isOwn(holder) || !this._isAbove(holder.path as string)) return holder
                const below = this._keys.slice(this._keysOf(holder.path as string).length)
                const config =
                    data === undefined ? withoutValueAt(holder.config, below) : withValueAt(holder.config, below, data)
                return { ...holder, config }
            })
        playback.overlay = playback.overlayOf(holders)
        this._applyTickValues()
    }

    /** Describe the node: its kind, the stage the engine reads it at, its strategy and mode, and whether the instance overrides it. */
    public describe(): ParameterDescription {
        const { path, _entry: entry } = this
        const active = this.active
        const config = active ? this._effective() : undefined
        const strategy =
            active && (entry.kind === 'value' || entry.kind === 'composite') ? strategyOf(config) : undefined
        const mode = active && entry.kind === 'composite' ? modeOf(config) : undefined
        const fields = active && entry.kind === 'record' ? this._fieldStages(config) : undefined
        return {
            path,
            kind: entry.kind,
            stage: stageOf(entry, strategy),
            ...(strategy !== undefined && { strategy }),
            ...(mode !== undefined && { mode }),
            ...(entry.numberDomain !== undefined && { domain: { ...entry.numberDomain } }),
            overridden: this.overridden,
            pinned: false,
            active,
            ...(fields !== undefined && { fields }),
        }
    }

    // ── Internals ───────────────────────────────────────────────────────────

    /**
     * Whether the playback that handed this handle out is over:
     * then `what` is reported and does nothing. One integer compared
     * on the way in: a game writes a node every frame.
     * @internal
     */
    protected _isOver(what: string): boolean {
        const generation = this._generation
        if (generation === UNGUARDED || generation === this._playback.generation) return false
        this._playback.reportStale(`option('${this.path}').${what}()`)
        return true
    }

    /**
     * Leave `what` for the end of the tick the instance is in: in the middle of it, a `set` would change what
     * the particles of the same tick read, or draw and migrate under the loop.
     * @internal
     */
    protected _defer(what: string, run: () => void) {
        this._playback.defer(`option('${this.path}').${what}()`, run)
    }

    /**
     * A `set` asked in the tick, applied at its end. A rejected one throws
     * where it was asked and leaves nothing in the queue: with nothing queued
     * before it, the instance it is checked against is the one it is applied
     * to, and it is validated whole now; behind other operations, which may
     * add or take away what it names, only its shape is checked now, and the
     * rest when it is applied (an error then is thrown at the end of the tick).
     * @internal
     */
    protected _deferSet(config: unknown) {
        const playback = this._playback
        if (!playback.hasDeferred) {
            this._assertActive()
            const prepared = this._prepare(config, instanceView(playback))
            this._defer('set', () => this._applySet(prepared))
            return
        }
        const copy = checkSetShape({ scope: this._owner.scope, path: this.path }, config)
        this._defer('set', () => {
            this._assertActive()
            this._applySet(this._prepare(copy, instanceView(playback)))
        })
    }

    /** @internal Apply a config `_prepare` validated: by the plain path when the node allows it. */
    protected _applySet(prepared: unknown) {
        if (this._plain !== undefined && this._setPlain(prepared)) return
        this._putPrepared(prepared)
    }

    /**
     * A `set` with no change of shape that rebuilds nothing:
     * a uniform force, an emitter value Fixed before and after, or an emitter
     * field no program reads. Validated and clipped as
     * `set`; its value goes in its holder of the overlay (written into, when
     * the instance made it here and no program was built with it) and where
     * the engine reads it. A number, or the wind, allocates nothing once that
     * holder exists: no view, no copy, no `prepareSet`.
     * @returns `false` when the node needs the whole `set`.
     * @internal
     */
    protected _setPlain(config: unknown): boolean {
        const kind = this._plain as PlainNode
        const sole = this._ownHolder()
        if (sole === false) return false
        if (kind === 'wind') return this._setWind(config, sole)
        if (typeof config !== 'number') {
            return typeof config === 'string' && kind === 'field' && this._setLabel(config, sole)
        }
        // A value of the emitter: its program has a Fixed value to put this one in the place of.
        if (kind === 'value' && typeof (sole !== undefined ? sole.config : this._dataValue()) !== 'number') return false
        const value = this._plainNumber(config, this._entry.numberDomain as NumericDomain, this.path)
        this._hold(sole, value)

        if (kind === 'force') {
            const forces = this._playback.externalForces
            if (this._entry.path === 'externalForces.gravity') forces.gravity = value
            else forces.damping = value
            return true
        }
        const emitter = this._emitter()
        const field = PLAIN_EMITTER_FIELDS[this._entry.path]
        if (kind === 'field') emitter.writeValue(field, value as never)
        else {
            emitter.setFixedValue(field as EmitterNumberField, value)
            // A Fixed `rate` or `duration` is read in the tick: in force now.
            if (TICK_FIELDS[this._entry.path] !== undefined) emitter.writeValue(field, value as never)
        }
        return true
    }

    /** @internal The wind, `{angle, magnitude}`: its two numbers, written into the holder's own record when it has one. */
    protected _setWind(config: unknown, sole: OverlayHolder | undefined): boolean {
        if (!isRecord(config)) return false
        // Read by name, so it never copies the config: the full path refuses an own `"__proto__"`.
        if (Object.hasOwn(config, '__proto__')) return false
        const { angle, magnitude } = config
        if (typeof angle !== 'number' || typeof magnitude !== 'number') return false
        const domains = this._entry.pairDomains as Readonly<Record<string, NumericDomain>>
        const a = this._plainNumber(angle, domains.angle, (this._angleLabel ??= `${this.path}.angle`))
        const m = this._plainNumber(magnitude, domains.magnitude, (this._magnitudeLabel ??= `${this.path}.magnitude`))
        if (sole !== undefined && this._heldIsOwn) {
            const held = sole.config as { angle: number; magnitude: number }
            held.angle = a
            held.magnitude = m
        } else this._hold(sole, { angle: a, magnitude: m })
        this._playback.externalForces.setWindVector(a, m)
        return true
    }

    /** @internal A label of an emitter field (a strategy), validated as `set` does. */
    protected _setLabel(config: string, sole: OverlayHolder | undefined): boolean {
        const playback = this._playback
        const value = preparePlainValue(
            this._entry,
            this.path,
            config,
            this._clipKeyOf(),
            playback.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS,
        )
        this._hold(sole, value)
        this._emitter().writeValue(PLAIN_EMITTER_FIELDS[this._entry.path], value as never)
        return true
    }

    /**
     * A finite number clipped to `domain`, as `prepareSet` takes it: a
     * `PerseonConfigError` for one that is not finite, or with decimals on a
     * node that counts whole things, a warning once per node for one it clips.
     * @internal
     */
    protected _plainNumber(value: number, domain: NumericDomain, path: string): number {
        if (!Number.isFinite(value)) {
            throw new PerseonConfigError(`Parameter ${path}: Value must be a finite number (got ${value})`, path)
        }
        // A node that counts whole things refuses decimals, as `validate` does, before any clipping.
        const whole = wholeNumberDomainOf(this._entry)
        if (whole !== undefined) assertWholeNumber(path, value, whole)
        const clipped = value < domain.min ? domain.min : value > domain.max ? domain.max : value
        if (clipped !== value) {
            reportClip(
                this._clipKeyOf(),
                this.path,
                this.path,
                this._playback.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS,
            )
        }
        return clipped
    }

    /** @internal The node in the key of a clip warning, as `prepareSet` names it; built at its first use. */
    protected _clipKeyOf(): string {
        return (this._clipKey ??= `${this._owner.scope}:${ownerKeyOf(serialOf(this._playback), this._owner)}:${this.path}`)
    }

    /**
     * Put `value` in this node's holder: into it, when the instance made it
     * here and no program was built with it, or in a new one in its place.
     * @internal
     */
    protected _hold(sole: OverlayHolder | undefined, value: unknown) {
        if (sole !== undefined && this._heldIsOwn) {
            sole.config = value
            return
        }
        const { emitter, layer } = this._owner
        const holder: OverlayHolder = { emitter, layer, path: this.path, config: value }
        this._playback.putHolder(sole, holder)
        this._heldIn = this._playback.overlay
        this._held = holder
        this._heldIsOwn = true
    }

    /**
     * This node's holder, as `_soleHolder`, kept while the overlay is the
     * same object: a `set` that writes into its holder leaves it so, and any
     * other change of the overlay replaces it.
     * @internal
     */
    protected _ownHolder(): OverlayHolder | undefined | false {
        const overlay = this._playback.overlay
        if (overlay !== this._heldIn) {
            const sole = this._soleHolder()
            this._heldIn = overlay
            this._held = sole
            this._heldIsOwn = sole !== undefined && sole !== false && !this._playback.isCompiledHolder(sole)
        }
        return this._held
    }

    /**
     * The holder of this very node, `undefined` when it has none, or `false`
     * when the instance set a node above or under it. Allocates nothing.
     * @internal
     */
    protected _soleHolder(): OverlayHolder | undefined | false {
        const holders = this._playback.overlay?.holders
        if (holders === undefined) return undefined
        const path = this.path
        let sole: OverlayHolder | undefined
        for (let i = 0; i < holders.length; i++) {
            const holder = holders[i]
            if (!this._isOwn(holder)) continue
            const other = holder.path as string
            if (other === path) sole = holder
            else if (isBelow(other, path) || isBelow(path, other)) return false
        }
        return sole
    }

    /** @internal Validate `config` against `options` and put it in the overlay over what it replaces. */
    protected _put(config: unknown, options: ParticleAnimationOptions) {
        this._putPrepared(this._prepare(config, options))
    }

    /** @internal Validate `config` against `options`: copied, clipped with a warning and frozen (`prepareSet`). */
    protected _prepare(config: unknown, options: ParticleAnimationOptions): unknown {
        const { path, _entry: entry, _owner: owner, _playback: playback } = this
        if (entry.stage === 'construction') {
            throw new PerseonConfigError(
                `${path}: read when the instance is built, a set on an instance cannot change it. ` +
                    CONSTRUCTION_HINTS[entry.path],
                path,
            )
        }
        return prepareSet({ scope: owner.scope, path, owner: ownerKeyOf(serialOf(playback), owner) }, config, {
            options,
            diagnostics: playback.data.sources.diagnostics ?? NO_ANIMATION_DIAGNOSTICS,
            ...(owner.scope === 'layer' && { layer: this._layerOptions() }),
        })
    }

    /** @internal Put a config `_prepare` validated in the overlay over what it replaces. */
    protected _putPrepared(prepared: unknown) {
        const { path, _owner: owner, _playback: playback } = this
        const holder: OverlayHolder = { emitter: owner.emitter, layer: owner.layer, path, config: prepared }
        const holders = (playback.overlay?.holders ?? []).filter((other) => !this._replaces(other))
        playback.overlay = { holders: [...holders, holder] }
        this._applyTickValues()
    }

    /**
     * Why the node does not exist now, as its parent's mode, or `undefined`
     * when it does. Only a child of a composite depends on a mode: an axis of
     * `{x, y}` or of `{angle, magnitude}`.
     * @internal
     */
    protected _absence(): { parent: string; mode: string } | undefined {
        const keys = this._keys
        if (keys.length < 2) return undefined
        const parentKeys = keys.slice(0, -1)
        const parentPath = parentKeys.join('.')
        if (findOptionPathEntry(this._owner.scope, parentPath)?.kind !== 'composite') return undefined
        const parent = valueAt(this._ownerOptions(), parentKeys)
        const key = keys[keys.length - 1]
        if (isRecord(parent) && !ParameterTypeChecker.isRandomValueList(parent) && key in parent) return undefined
        return { parent: parentPath, mode: modeOf(parent) ?? 'undeclared' }
    }

    /** @internal */
    protected _assertActive() {
        const absence = this._absence()
        if (absence === undefined) return
        const why =
            absence.mode === 'undeclared'
                ? `${absence.parent} is not declared`
                : `${absence.parent} is in the '${absence.mode}' mode, which has no '${this._keys[this._keys.length - 1]}'`
        throw new PerseonConfigError(`${this.path}: the node does not exist now: ${why}`, this.path)
    }

    /** @internal The config in force at this node. */
    protected _effective(): unknown {
        if (this._owner.scope === 'playback') return readPlaybackNode(this._playback, this._entry, this.path)
        return valueAt(this._ownerOptions(), this._keys)
    }

    /** @internal The owner's config as the instance runs it: the data's with what the instance set. */
    protected _ownerOptions(): object | undefined {
        const { scope } = this._owner
        if (scope === 'playback') return undefined
        if (scope === 'layer') return this._layerOptions()
        return withHolders(this._dataOptions() as EmitterOptions, this._holders())
    }

    /** @internal */
    protected _layerOptions(): ParticleLayerOptions {
        return withHolders(this._dataOptions() as ParticleLayerOptions, this._holders())
    }

    /** @internal What the data has at this node: for a record the instance added, what it added. */
    protected _dataValue(): unknown {
        if (this._owner.scope !== 'playback') return valueAt(this._dataOptions(), this._keys)
        const root = this._root()
        const data = playbackDataOf(this._playback, root) ?? this._addedOf(root)
        return valueAt(data, this._keys.slice(root.keys.length))
    }

    /** @internal The config the instance added a record the data does not declare with (`add`), if any. */
    protected _addedOf(root: PlaybackRoot): unknown {
        return this._holders().find((holder) => holder.path === root.path)?.config
    }

    /** @internal The holder that added the record this node is under, when the data does not declare it. */
    protected _addedHolder(): OverlayHolder | undefined {
        if (this._owner.scope !== 'playback') return undefined
        const root = this._root()
        if (root.keys.length === this._keys.length || playbackDataOf(this._playback, root) !== undefined)
            return undefined
        return this._holders().find((holder) => holder.path === root.path)
    }

    /** @internal The owner's config in the data. */
    protected _dataOptions(): EmitterOptions | ParticleLayerOptions | undefined {
        const { scope, emitter, layer } = this._owner
        if (scope === 'playback') return undefined
        const data = this._playback.data.emitters[emitter as number]
        return scope === 'emitter' ? data.options : data.particleOptions[layer as number]
    }

    /** @internal The holders of this node's owner in the overlay. */
    protected _holders(): OverlayHolder[] {
        return (this._playback.overlay?.holders ?? []).filter((holder) => this._isOwn(holder))
    }

    /** @internal */
    protected _emitter(): Emitter {
        return this._playback.emitters[this._owner.emitter as number]
    }

    /** @internal A node of this owner, not a local. */
    protected _isOwn(holder: OverlayHolder): boolean {
        return (
            holder.local === undefined && holder.emitter === this._owner.emitter && holder.layer === this._owner.layer
        )
    }

    /** @internal A holder this node's `set` or `reset` replaces: its own, or one under it. */
    protected _replaces(holder: OverlayHolder): boolean {
        return this._isOwn(holder) && this._holds(holder.path as string)
    }

    /** @internal Whether `path` is this node or one under it. */
    protected _holds(path: string): boolean {
        return startsWith(this._keysOf(path), this._keys)
    }

    /** @internal Whether `path` is a node strictly above this one. */
    protected _isAbove(path: string): boolean {
        const keys = this._keysOf(path)
        return keys.length < this._keys.length && startsWith(this._keys, keys)
    }

    /** @internal */
    protected _isRelated(path: string): boolean {
        return this._holds(path) || this._isAbove(path)
    }

    /** @internal */
    protected _keysOf(path: string): readonly string[] {
        const entry = findOptionPathEntry(this._owner.scope, path)
        return entry === undefined ? path.split('.') : keysOf(entry, path)
    }

    /** @internal The record of a playback node (a point force, a region), or the node itself. */
    protected _root(): PlaybackRoot {
        return playbackRootOf(this._entry, this._keys)
    }

    /** @internal What is read in the tick and the units take at another moment, written now. */
    protected _applyTickValues() {
        const { scope } = this._owner
        if (scope === 'emitter') {
            // A Fixed `rate` or `duration` is read in the tick, and its program writes it when a cycle is armed.
            const field = TICK_FIELDS[this._entry.path]
            const config = this._effective()
            if (field !== undefined && typeof config === 'number') this._emitter().writeValue(field, config)
            return
        }
        if (scope !== 'layer') return
        const [block] = this._keys
        const last = this._keys[this._keys.length - 1]
        if (!CAPPED_BLOCKS.has(block) || (this._keys.length > 1 && last !== 'maxVelocity')) return
        const emitter = this._emitter()
        emitter.applyLiveCaps(emitter.layers[this._owner.layer as number], this._layerOptions())
    }

    /** @internal */
    protected _fieldStages(config: unknown): Record<string, OptionStage> | undefined {
        if (!isRecord(config)) return undefined
        const stages: Record<string, OptionStage> = {}
        for (const [key, value] of Object.entries(config)) {
            const entry = findOptionPathEntry(this._owner.scope, `${this.path}.${key}`)
            if (entry === undefined) continue
            const strategy = entry.kind === 'value' || entry.kind === 'composite' ? strategyOf(value) : undefined
            stages[key] = stageOf(entry, strategy)
        }
        return Object.keys(stages).length > 0 ? stages : undefined
    }
}

// ─── Nodes outside the units ─────────────────────────────────────────────────

/** Why a node of the construction cannot be set on an instance, and what does it instead. */
const CONSTRUCTION_HINTS: Readonly<Record<string, string>> = {
    blendMode:
        'The render group of the layer is built with it: another blend mode is another animation (createAnimation).',
    'capacity.initialPoolSize': 'The pool is built with it: another size is another animation (createAnimation).',
    'randomness.seed':
        'The RNG is reseeded when each session begins: a seed for one reproduction is the seed option of play, ' +
        'and another seed for all of them, another animation (createAnimation).',
    'randomness.seedMode':
        'The RNG is reseeded when each session begins: a seed for one reproduction is the seed option of play, ' +
        'and another mode for all of them, another animation (createAnimation).',
}

type EmitterField =
    | 'spawnRate'
    | 'spawnDuration'
    | 'spawnCount'
    | 'repeatInterval'
    | 'startDelay'
    | 'repeat'
    | 'simulateTime'
    | 'ensureAliveCount'
    | 'particleSpawnStrategy'
    | 'maxPoolSize'
    | 'particleLimitStrategy'
    | 'effectiveMaxUpdateRate'
    | 'effectiveWarmUpMaxTicks'

/** Where the emitter holds the value in force of each node: what `current` reads. */
const EMITTER_FIELDS: Readonly<Record<string, EmitterField>> = {
    'emission.rate': 'spawnRate',
    'emission.duration': 'spawnDuration',
    'emission.count': 'spawnCount',
    'emission.spawnStrategy': 'particleSpawnStrategy',
    'playback.interval': 'repeatInterval',
    'playback.startDelay': 'startDelay',
    'playback.repeat': 'repeat',
    'initialState.simulateTime': 'simulateTime',
    'initialState.ensureAliveCount': 'ensureAliveCount',
    'capacity.maxAlive': 'maxPoolSize',
    'capacity.limitStrategy': 'particleLimitStrategy',
    'performance.maxUpdateRate': 'effectiveMaxUpdateRate',
    'performance.warmUpMaxTicks': 'effectiveWarmUpMaxTicks',
}

/** The emitter nodes read in the tick when Fixed, by the field they write. */
const TICK_FIELDS: Readonly<Record<string, 'spawnRate' | 'spawnDuration'>> = {
    'emission.rate': 'spawnRate',
    'emission.duration': 'spawnDuration',
}

/** How a `set` of a plain value of a node skips the rebuild (`ParameterHandle._setPlain`). */
type PlainNode = 'force' | 'wind' | 'value' | 'field'

/** The emitter nodes a plain `set` writes, by the field it writes. */
const PLAIN_EMITTER_FIELDS: Readonly<Record<string, keyof EmitterValues>> = {
    'emission.rate': 'spawnRate',
    'emission.duration': 'spawnDuration',
    'emission.count': 'spawnCount',
    'playback.interval': 'repeatInterval',
    'playback.startDelay': 'startDelay',
    'playback.repeat': 'repeat',
    'initialState.simulateTime': 'simulateTime',
    'initialState.ensureAliveCount': 'ensureAliveCount',
    'capacity.maxAlive': 'maxPoolSize',
    'capacity.limitStrategy': 'particleLimitStrategy',
    'emission.spawnStrategy': 'particleSpawnStrategy',
}

/** The emitter nodes no program reads: the emitter holds each in a field of its own (`EMITTER_FIELD_PATHS`). */
const OWN_FIELD_PATHS: ReadonlySet<string> = new Set([
    'capacity.maxAlive',
    'capacity.limitStrategy',
    'emission.spawnStrategy',
])

const plainNodeOf = (scope: OptionScope, path: string): PlainNode | undefined => {
    if (scope === 'playback') {
        if (path === 'externalForces.wind') return 'wind'
        return path === 'externalForces.gravity' || path === 'externalForces.damping' ? 'force' : undefined
    }
    if (scope !== 'emitter' || PLAIN_EMITTER_FIELDS[path] === undefined) return undefined
    return OWN_FIELD_PATHS.has(path) ? 'field' : 'value'
}

/** Whether the node at `path` is under the one at `above`. */
const isBelow = (path: string, above: string) =>
    path.length > above.length && path.charCodeAt(above.length) === 46 && path.startsWith(above)

/** The layer blocks with a `maxVelocity`, which the particles alive take in the act. */
const CAPPED_BLOCKS: ReadonlySet<string> = new Set(['kinetics', 'scale', 'rotation', 'alpha'])

// ─── The view of the instance ────────────────────────────────────────────────

/**
 * The config a `set` is checked against: the data's, with the
 * regions, point forces and events the instance has, and the locals it
 * substitutes. Its emitters and layers are the data's: a node of a layer is
 * checked against its layer as the instance runs it (`SetContext.layer`).
 */
export const instanceView = (playback: PlaybackInstance): ParticleAnimationOptions => {
    const options = playback.data.options
    const substituted = new Map<string, unknown>()
    for (const holder of playback.overlay?.holders ?? []) {
        if (holder.local !== undefined) substituted.set(holder.local, holder.config)
    }
    return {
        ...options,
        events: playback.getEventNames(),
        pointForces: playback.getPointForces(),
        regions: [...playback.regionIds].map((id) => playback.getRegion(id) as RegionOptions),
        ...(options.localParameters !== undefined && {
            localParameters: options.localParameters.map((local) =>
                substituted.has(local.id)
                    ? { ...local, value: substituted.get(local.id) as typeof local.value }
                    : local,
            ),
        }),
    }
}

/** The owner in the key of a clip warning: the instance, and in it the emitter and the layer. */
const ownerKeyOf = (serial: number, owner: OptionOwner): string =>
    [serial, owner.emitter, owner.layer].filter((index) => index !== undefined).join('/')

// ─── Configs ─────────────────────────────────────────────────────────────────

/** A value's strategy, detected as the compilation does; `undefined` for what is not one. */
export const strategyOf = (config: unknown): OptionStrategy | undefined => {
    if (typeof config === 'number') return 'fixed'
    if (ParameterTypeChecker.isModulatedValue(config)) return 'modulated'
    if (ParameterTypeChecker.isParameterLinkRelation(config)) return 'linked'
    // A gradient with a source samples it in every tick, as a Linked; without, it is drawn once.
    if (ParameterTypeChecker.isColorGradientDefinition(config)) {
        return ParameterTypeChecker.isColorRandomRange(config) ? 'range' : 'linked'
    }
    if (ParameterTypeChecker.isRandomValueList(config)) return 'list'
    if (ParameterTypeChecker.isRandomValueRange(config)) return 'range'
    return undefined
}

const isArea = (config: unknown) =>
    ParameterTypeChecker.isRectangleArea(config) ||
    ParameterTypeChecker.isCircleArea(config) ||
    ParameterTypeChecker.isRingArea(config) ||
    ParameterTypeChecker.isCapsuleArea(config) ||
    ParameterTypeChecker.isPolygonArea(config)

/** A composite's mode, detected by the keys it has; `undefined` for one with none. */
const modeOf = (config: unknown): string | undefined => {
    if (config === undefined) return undefined
    if (ParameterTypeChecker.isRandomValueList(config)) return 'list'
    if (ParameterTypeChecker.isColorGradientDefinition(config)) return 'gradient'
    if (ParameterTypeChecker.isSpawnNumber(config)) return 'uniform'
    if (isRecord(config) && 'angle' in config && 'magnitude' in config) return 'polar'
    if (isRecord(config) && 'x' in config && 'y' in config) return 'axes'
    if (isArea(config)) return 'area'
    return undefined
}

/** When the engine reads a node with `strategy`. */
const stageOf = (entry: OptionPathEntry, strategy: OptionStrategy | undefined): OptionStage =>
    (strategy !== undefined ? entry.stageByStrategy?.[strategy] : undefined) ?? entry.stage
