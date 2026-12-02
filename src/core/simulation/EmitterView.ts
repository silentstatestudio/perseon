import type { Emitter } from './Emitter'
import type { ParameterHandle } from './ParameterHandle'
import { ParticleLayerView } from './ParticleLayerView'
import type { PerseonPlayback } from './PerseonPlayback'
import { TransformFacade, type EmissionTransform } from './TransformFacade'
import type { ParticleLimitStrategy, ParticleSpawnStrategy } from '../types'
import type { EmitterOptionPath, EmitterOptionType } from '../types/optionPaths'

/**
 * One emitter of a playback, as the host sees it: the host's view
 * of one emitter of the playback, made by the playback the first time it is
 * asked and kept there. It answers for that playback's generation: once the
 * playback is over, what it is asked to change does nothing and says so, as
 * the playback does, and what it reads of the session answers for the
 * generation that ended (not emitting, finished, no particles). What it reads
 * of its shape and config is the emitter's, as it is.
 *
 * It only stands between the host and the emitter: the tick never goes
 * through it.
 */
export class EmitterView {
    /** Host-supplied id (`EmitterOptions.id`); `undefined` when not given. */
    public readonly id: string | undefined

    /** @internal */
    protected readonly _playback: PerseonPlayback
    /** @internal */
    protected readonly _emitter: Emitter
    /** @internal One view per layer, built the first time they are asked for. */
    protected _layers: readonly ParticleLayerView[] | null = null
    /** @internal Its `transform`, built the first time it is asked for. */
    protected _transform: TransformFacade | null = null

    /** Built by the engine; a host gets it from `PerseonPlayback.emitters` or `getEmitter(id)`. */
    // eslint-disable-next-line no-restricted-syntax -- the engine builds these; a private constructor keeps `new` out of the published declarations, where `create` is stripped
    private constructor(playback: PerseonPlayback, emitter: Emitter) {
        this.id = emitter.id
        this._playback = playback
        this._emitter = emitter
    }

    /** @internal Through `PerseonPlayback.emitters`. */
    public static create(playback: PerseonPlayback, emitter: Emitter): EmitterView {
        return new EmitterView(playback, emitter)
    }

    /** The playback this view belongs to. */
    public get playback(): PerseonPlayback {
        return this._playback
    }

    // ── Emission / timing ───────────────────────────────────────────────────
    //
    // Shortcuts of `option(path).set`, written into the
    // emitter once the generation is checked.

    /** Whether the emission is open. Setting it opens or closes it; set from inside an update, it applies when that tick ends. */
    public get spawn(): boolean {
        return this._emitter.spawn
    }
    /** Open or close the emission. Called from inside an update, it takes effect when that tick ends. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set spawn(value: boolean) {
        if (!this._playback.checkAlive('emitter.spawn')) return
        // Opening or closing the emission is a lifecycle operation: in the instance's tick, at its end.
        const instance = this._playback.instance
        if (!instance.inTick) this._emitter.spawn = value
        else
            instance.defer('emitter.spawn', () => {
                this.spawn = value
            })
    }

    /** Particles of a burst, born in one frame. 0 when the emitter emits at a rate instead. Read at the next cycle. */
    public get spawnCount(): number {
        return this._emitter.spawnCount
    }
    /** Set the number of particles of a burst. Read at the next cycle. A value that is not a whole number throws a `PerseonConfigError`; one out of its domain is clipped, with a warning. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set spawnCount(value: number) {
        if (this._playback.checkAlive('emitter.spawnCount')) this._emitter.spawnCount = value
    }

    /** Particles per second while a rate emission runs. 0 means no rate emission. */
    public get spawnRate(): number {
        return this._emitter.spawnRate
    }
    /** Set the particles per second of a rate emission; 0 means no rate emission. A value that is not a finite number throws a `PerseonConfigError`; one out of its domain is clipped, with a warning. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set spawnRate(value: number) {
        if (this._playback.checkAlive('emitter.spawnRate')) this._emitter.spawnRate = value
    }

    /** Seconds a rate emission lasts per cycle; 0 means it never ends. */
    public get spawnDuration(): number {
        return this._emitter.spawnDuration
    }
    /** Set the seconds a rate emission lasts per cycle; 0 means it never ends. A value that is not a finite number throws a `PerseonConfigError`; one out of its domain is clipped, with a warning. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set spawnDuration(value: number) {
        if (this._playback.checkAlive('emitter.spawnDuration')) this._emitter.spawnDuration = value
    }

    /** Seconds the emitter waits after a session starts before it begins to emit. */
    public get startDelay(): number {
        return this._emitter.startDelay
    }
    /** Set the seconds the emitter waits after a session starts before it begins to emit. Read when the next session starts. A value that is not a finite number throws a `PerseonConfigError`; one out of its domain is clipped, with a warning. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set startDelay(value: number) {
        if (this._playback.checkAlive('emitter.startDelay')) this._emitter.startDelay = value
    }

    /** How many times the emission cycle repeats after the first. The highest value allowed means forever. */
    public get repeat(): number {
        return this._emitter.repeat
    }
    /** Set how many times the emission cycle repeats after the first; the highest value allowed means forever. Read when the next session starts. A value that is not a whole number throws a `PerseonConfigError`; one out of its domain is clipped, with a warning. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set repeat(value: number) {
        if (this._playback.checkAlive('emitter.repeat')) this._emitter.repeat = value
    }

    /** Seconds between the end of one emission cycle and the start of the next. */
    public get repeatInterval(): number {
        return this._emitter.repeatInterval
    }
    /** Set the seconds between the end of one emission cycle and the start of the next. Read when the next cycle is armed. A value that is not a finite number throws a `PerseonConfigError`; one out of its domain is clipped, with a warning. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set repeatInterval(value: number) {
        if (this._playback.checkAlive('emitter.repeatInterval')) this._emitter.repeatInterval = value
    }

    /** Seconds of simulation run when a session starts (warm-up), so the emitter begins already populated. Capped by `effectiveWarmUpMaxTicks`. */
    public get simulateTime(): number {
        return this._emitter.simulateTime
    }
    /** Set the seconds of simulation run as warm-up when a session starts. Read when the next session starts. A value that is not a finite number throws a `PerseonConfigError`; one out of its domain is clipped, with a warning. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set simulateTime(value: number) {
        if (this._playback.checkAlive('emitter.simulateTime')) this._emitter.simulateTime = value
    }

    /** Minimum number of live particles to have once the warm-up ends; the emitter spawns up to it, within `maxPoolSize`. */
    public get ensureAliveCount(): number {
        return this._emitter.ensureAliveCount
    }
    /** Set the minimum number of live particles the emitter spawns up to once the warm-up ends. Read when the next session starts. A value that is not a whole number throws a `PerseonConfigError`; one out of its domain is clipped, with a warning. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set ensureAliveCount(value: number) {
        if (this._playback.checkAlive('emitter.ensureAliveCount')) this._emitter.ensureAliveCount = value
    }

    /** Shortcut of `option('capacity.maxAlive')`, read at the next birth. */
    public get maxPoolSize(): number {
        return this._emitter.maxPoolSize
    }
    /** Set the maximum number of live particles of the emitter; read at the next birth. A value that is not a whole number throws a `PerseonConfigError`; one out of its domain is clipped, with a warning. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set maxPoolSize(value: number) {
        if (this._playback.checkAlive('emitter.maxPoolSize')) this._emitter.maxPoolSize = value
    }

    /** Shortcut of `option('capacity.limitStrategy')`, read at the next birth. */
    public get particleLimitStrategy(): ParticleLimitStrategy {
        return this._emitter.particleLimitStrategy
    }
    /** Set what happens when the emitter is at its particle limit; read at the next birth. A value that is not one of the strategies throws a `PerseonConfigError`. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set particleLimitStrategy(value: ParticleLimitStrategy) {
        if (this._playback.checkAlive('emitter.particleLimitStrategy')) this._emitter.particleLimitStrategy = value
    }

    /** Shortcut of `option('emission.spawnStrategy')`, read at the next birth. */
    public get particleSpawnStrategy(): ParticleSpawnStrategy {
        return this._emitter.particleSpawnStrategy
    }
    /** Set where a new particle is drawn among the live ones of its layer; read at the next birth. A value that is not one of the strategies throws a `PerseonConfigError`. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set particleSpawnStrategy(value: ParticleSpawnStrategy) {
        if (this._playback.checkAlive('emitter.particleSpawnStrategy')) this._emitter.particleSpawnStrategy = value
    }

    /**
     * Warm-up tick budget: the animation's is the default and the ceiling.
     * Only `undefined` inherits it; the getter gives what was assigned, or
     * `undefined` when inheriting.
     */
    public get warmUpMaxTicks(): number | undefined {
        return this._emitter.warmUpMaxTicks
    }

    /** The warm-up tick budget in force: the lower of this emitter's and the animation's. */
    public get effectiveWarmUpMaxTicks(): number {
        return this._emitter.effectiveWarmUpMaxTicks
    }
    /** Set this emitter's warm-up tick budget, capped by the animation's. `undefined` inherits the animation's; any other value that is not a positive whole number (or `Infinity`) is not applied and is reported by the diagnostics policy. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set warmUpMaxTicks(value: number | undefined) {
        if (this._playback.checkAlive('emitter.warmUpMaxTicks')) this._emitter.warmUpMaxTicks = value
    }

    /** Simulation rate, like `warmUpMaxTicks`: the animation's is the default and the ceiling. */
    public get maxUpdateRate(): number | undefined {
        return this._emitter.maxUpdateRate
    }

    /** The simulation rate in force: the lower of this emitter's and the animation's. */
    public get effectiveMaxUpdateRate(): number {
        return this._emitter.effectiveMaxUpdateRate
    }
    /** Set this emitter's simulation rate in steps per second, capped by the animation's. `undefined` inherits the animation's; any other value that is not a positive whole number (or `Infinity`) is not applied and is reported by the diagnostics policy. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set maxUpdateRate(value: number | undefined) {
        if (this._playback.checkAlive('emitter.maxUpdateRate')) this._emitter.maxUpdateRate = value
    }

    // ── State ───────────────────────────────────────────────────────────────

    /** Whether the emission is open (`spawn`) while the playback is running; false once the playback is over. */
    public get isEmitting(): boolean {
        return this._playback.alive && this._emitter.isEmitting
    }

    /** Whether this emitter can never spawn again before a reset. */
    public get isExhausted(): boolean {
        return !this._playback.alive || this._emitter.isExhausted
    }

    /** Whether it can never spawn again and nothing it spawned is alive. */
    public get isFinished(): boolean {
        return !this._playback.alive || this._emitter.isFinished
    }

    /** Live particles of this emitter, across all its layers; 0 once its playback is over. */
    public get numberOfParticles(): number {
        return this._playback.alive ? this._emitter.numberOfParticles : 0
    }

    /** Live particles spawned from the given particle-type id. 0 for unknown ids. */
    public getParticlesAliveById(particleId: string): number {
        return this._playback.alive ? this._emitter.getParticlesAliveById(particleId) : 0
    }

    // ── Layers ──────────────────────────────────────────────────────────────

    /** Its layers, in compiled order: views of this playback, the same objects every time. */
    public get layers(): readonly ParticleLayerView[] {
        return (this._layers ??= this._emitter.layers.map((layer) => ParticleLayerView.create(this._playback, layer)))
    }

    /** A layer by its host-supplied id (`ParticleLayerOptions.id`), or `undefined` when unknown. */
    public getLayer(id: string): ParticleLayerView | undefined {
        return this.layers.find((layer) => layer.id === id)
    }

    /**
     * Re-sequence the draw order of this emitter's layers, bottom to top;
     * layers left out keep their relative order after the listed ones.
     */
    public setLayerOrder(layerIndices: number[]) {
        if (this._playback.checkAlive('emitter.setLayerOrder()')) this._emitter.setLayerOrder(layerIndices)
    }

    /**
     * The handle of one of this emitter's nodes, by its
     * path from the emitter: `'emission.rate'`, `'playback.startDelay'`. It
     * answers for this view's playback.
     */
    public option<P extends EmitterOptionPath>(path: P): ParameterHandle<EmitterOptionType<P>> {
        return this._emitter.option(path, this._playback.generation)
    }

    // ── Scene ───────────────────────────────────────────────────────────────

    /** Whether this emitter (and its layers) are drawn. */
    public get visible(): boolean {
        return this._emitter.visible
    }
    /** Show or hide this emitter and its layers. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set visible(value: boolean) {
        if (this._playback.checkAlive('emitter.visible')) this._emitter.visible = value
    }

    /**
     * This emitter's emission transform: added, with its layer's and the
     * playback's, to where each of its particles is born. It moves no node and
     * no live particle. The same object every time it is asked.
     */
    public get transform(): EmissionTransform {
        return (this._transform ??= new TransformFacade(this._playback, this._emitter, 'emitter.transform'))
    }
}
