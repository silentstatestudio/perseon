import { ParameterCompiler } from '../parameters/ParameterCompiler'
import { sanitizePointForce } from '../parameters/parameterValidation'
import type { CompiledPointForce, PointForceConfig } from '../types'

/**
 * A positional external force (attractor / repeller) declared at engine level.
 * Owns its sanitized config and the closure the hot loop applies, so a change to
 * one force recompiles only that force.
 *
 * A disabled force keeps its config but compiles to nothing: `compiled` is
 * `undefined`, and the per-particle updater that looks it up simply skips it.
 */
export class PointForce {
    public readonly id: string

    protected _config: PointForceConfig
    protected _compiled: CompiledPointForce | undefined

    constructor(config: PointForceConfig) {
        this._config = sanitizePointForce(config)
        this.id = this._config.id
        this._compile()
    }

    public get enabled(): boolean {
        return this._config.enabled
    }

    /** The compiled hot-loop closure, or `undefined` while the force is disabled. */
    public get compiled(): CompiledPointForce | undefined {
        return this._compiled
    }

    /** Copy of the config. Deep enough that callers can't mutate `position` through it. */
    public getConfig(): PointForceConfig {
        return { ...this._config, position: { ...this._config.position } }
    }

    /** Merge a partial config and recompile. The `id` is immutable. */
    public update(patch: Partial<Omit<PointForceConfig, 'id'>>) {
        this._config = sanitizePointForce({ ...this._config, ...patch, id: this.id })
        this._compile()
    }

    protected _compile() {
        this._compiled = this._config.enabled ? ParameterCompiler.compilePointForce(this._config) : undefined
    }
}
