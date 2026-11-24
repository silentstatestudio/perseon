import { PointForce } from './PointForce'
import type { CompiledPointForce, PointForceConfig } from '../types'

/**
 * The engine's point forces, keyed by id. Registering, patching or removing one
 * force never touches the others — each `PointForce` owns its own compilation.
 *
 * Each id also gets an index the first time it is registered, kept for the
 * registry's whole life (a removed force leaves its index empty, and the same
 * id registered again takes it back). The compiled particle operations read
 * their force by that index from `compiled`, with no lookup by id per tick.
 * Registering the animation's `pointForces` in order hands out the indices the
 * compiler expects (`pointForceIndexer`); a layer an instance rebuilds reads
 * them here (`indexOf`), those of the forces it added included.
 */
export class PointForceRegistry {
    // Built at the first registration: most animations declare no point force, and every playback has a registry.
    protected _forces: Map<string, PointForce> | null = null
    protected _indices: Map<string, number> | null = null
    protected _compiled: (CompiledPointForce | undefined)[] = []

    /**
     * Every force's compilation by index; `undefined` while it is disabled or
     * removed. The same array for the registry's whole life.
     */
    public get compiled(): readonly (CompiledPointForce | undefined)[] {
        return this._compiled
    }

    /** Register (or replace) a force. Config is sanitized by `PointForce`. */
    public add(config: PointForceConfig) {
        const force = new PointForce(config)
        ;(this._forces ??= new Map()).set(config.id, force)
        this._compiled[this.reserve(config.id)] = force.compiled
    }

    /**
     * The index of `id`, handed out now if it has none, with no force in it
     * until one is registered: what a layer compiled before the force is
     * registered reads it by (an overlay that brings the force and its factor).
     */
    public reserve(id: string): number {
        const indices = (this._indices ??= new Map())
        let index = indices.get(id)
        if (index === undefined) {
            index = this._compiled.length
            indices.set(id, index)
            this._compiled.push(undefined)
        }
        return index
    }

    /**
     * The index of `id` in `compiled`, which it keeps once registered (or
     * reserved), removed or not; -1 for an id that never was.
     */
    public indexOf(id: string): number {
        return this._indices?.get(id) ?? -1
    }

    /** Patch an existing force by id. No-op for unknown ids. */
    public update(id: string, patch: Partial<Omit<PointForceConfig, 'id'>>) {
        const force = this._forces?.get(id)
        if (!force) return
        force.update(patch)
        this._compiled[this._indices!.get(id)!] = force.compiled
    }

    /** @returns whether a force was registered under that id. */
    public remove(id: string): boolean {
        if (!this._forces?.delete(id)) return false
        this._compiled[this._indices!.get(id)!] = undefined
        return true
    }

    /**
     * Hot-path accessor used by the compiled per-particle updaters. `undefined`
     * when the force is missing or disabled — the particle then skips it, with
     * no recompilation involved.
     */
    public getCompiled(id: string): CompiledPointForce | undefined {
        return this._forces?.get(id)?.compiled
    }

    /** A single force config by id, or `undefined` when unknown. */
    public getConfig(id: string): PointForceConfig | undefined {
        return this._forces?.get(id)?.getConfig()
    }

    /** Snapshot of every registered force config (enabled and disabled). */
    public listConfigs(): PointForceConfig[] {
        return this._forces === null ? [] : Array.from(this._forces.values(), (force) => force.getConfig())
    }

    public clear() {
        this._forces?.clear()
        this._compiled.fill(undefined)
    }
}
