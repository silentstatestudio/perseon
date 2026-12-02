import { Modulator } from '../core/parameters/Modulator'
import { ParameterCompiler } from '../core/parameters/ParameterCompiler'
import { ParameterSampler } from '../core/parameters/ParameterSampler'
import type { Emitter } from '../core/simulation/Emitter'
import type { ParticleItem } from '../core/simulation/ParticleItem'
import type { PerseonAnimation } from '../core/simulation/PerseonAnimation'
import type { PerseonPlayback } from '../core/simulation/PerseonPlayback'
import type { IParticleVisualState } from '../core/rendering'
import { createDiagnostics } from '../core/utils/diagnostics'
import { prepareSet } from '../core/parameters/setValidation'
import type { ParticleAnimationOptions, PerseonEvent, PointValue } from '../core/types'

/**
 * Adapter over every API that has been retired or changed (the old
 * `eventHandler`, `emitter.x/y`, the emission setters, `updateGlobalParameter`…).
 *
 * A characterization test that needs one of these calls it HERE, never on the
 * engine directly. When an API is retired, the adapter is rewritten to the
 * replacement (`eventHandler` → `on`, `emitter.x/y` → the emission transform,
 * setters → `set`, `updateGlobalParameter` → `param().set`…) and the tests stay
 * as they are — unless the behavior is what changes, which is a deliberate edit
 * to the test (`status = 'changed'`).
 *
 * Emitters are addressed by declaration index or by `id`, since anonymous
 * emitters are a case of their own (D15).
 */

export type EmitterRef = number | string

/**
 * The emitter behind `ref`, or a throw that names it: the instance's, not
 * the view the playback hands out. Internal: tests never hold an `Emitter`.
 */
const emitterOf = (playback: PerseonPlayback, ref: EmitterRef): Emitter => {
    const { instance } = playback
    const emitter = typeof ref === 'number' ? instance.emitters[ref] : instance.getEmitter(ref)
    if (!emitter) throw new Error(`characterization - no emitter ${JSON.stringify(ref)} in this playback`)
    return emitter
}

// ── Playing (`play()` without a `seed` option, or with one) ─────────────────

export interface SurfacePlayOptions {
    /** The host container. The harness passes its stand-in when a test does not. */
    parent: unknown
    x?: number
    y?: number
    emit?: boolean
    /**
     * The playback's seed: the `seed` option of `play()`. Without it, the
     * playback takes the animation's `randomness.seed`. A new playback is built
     * with it and a pooled one is re-seeded with it, so new-versus-recycled (D15)
     * is the engine's own behavior.
     */
    seed?: number
}

/** Play an animation once. */
export const play = (animation: PerseonAnimation, options: SurfacePlayOptions): PerseonPlayback => {
    const { seed, ...placement } = options
    return animation.play(seed === undefined ? placement : { ...placement, seed })
}

// ── Particle velocity (today `ParticleItem.velocityX/Y`) ────────────────────

/**
 * The velocity the engine holds for a particle the renderer shows, in px/s. Not
 * derived from positions: the position advances by the mean of the velocities at
 * the start and at the end of the step, so a finite difference gives that mean,
 * not the velocity the engine holds at the end of the step (D04).
 */
export const particleVelocity = (particle: IParticleVisualState): { x: number; y: number } => {
    const item = particle as ParticleItem
    return { x: item.velocityX, y: item.velocityY }
}

// ── Events (`playback.on`; formerly `eventHandler`) ─────────────────────────

/**
 * Subscribe to an event by name on the playback. Returns the unsubscribe.
 * Formerly: `playback.eventHandler.on(name, listener)` and `off` by identity, with the payload
 * `PerseonEventPayload` (`eventName`, `playback`, the live `particle`).
 */
export const subscribe = (
    playback: PerseonPlayback,
    eventName: string,
    listener: (event: PerseonEvent) => void,
): (() => void) => playback.on(eventName, listener)

// ── Emitter emission origin (`emitter.transform`; formerly `emitter.x/y`, D27) ──

/**
 * Move one emitter's emission origin to (`x`, `y`) in the playback's space. This is the
 * emitter's `transform`: it only affects what is born afterwards (formerly it moved the emitter
 * node and with it every live particle).
 */
export const moveEmitter = (playback: PerseonPlayback, ref: EmitterRef, x: number, y: number) => {
    const view = typeof ref === 'number' ? playback.emitters[ref] : playback.getEmitter(ref)
    if (!view) throw new Error(`characterization - no emitter ${JSON.stringify(ref)} in this playback`)
    view.transform.x = x
    view.transform.y = y
}

// ── Emission values at runtime (the emitter setters, shortcuts of `set`; D22) ──

/**
 * Emission values a host can change at runtime, named by their path in the
 * format — the name `set` takes them by.
 */
export type EmissionPath =
    | 'emission.rate'
    | 'emission.count'
    | 'emission.duration'
    | 'playback.startDelay'
    | 'playback.interval'
    | 'playback.repeat'
    | 'initialState.simulateTime'
    | 'initialState.ensureAliveCount'

/** Change one emission value of one emitter at runtime. */
export const setEmission = (playback: PerseonPlayback, ref: EmitterRef, path: EmissionPath, value: number) => {
    const emitter = emitterOf(playback, ref)
    switch (path) {
        case 'emission.rate':
            emitter.spawnRate = value
            return
        case 'emission.count':
            emitter.spawnCount = value
            return
        case 'emission.duration':
            emitter.spawnDuration = value
            return
        case 'playback.startDelay':
            emitter.startDelay = value
            return
        case 'playback.interval':
            emitter.repeatInterval = value
            return
        case 'playback.repeat':
            emitter.repeat = value
            return
        case 'initialState.simulateTime':
            emitter.simulateTime = value
            return
        case 'initialState.ensureAliveCount':
            emitter.ensureAliveCount = value
            return
    }
}

/** Open or close one emitter's emission (`emitter.spawn`). */
export const setSpawning = (playback: PerseonPlayback, ref: EmitterRef, spawning: boolean) => {
    emitterOf(playback, ref).spawn = spawning
}

// ── Parameters (formerly `updateGlobalParameter` / `getGlobalParameter`, D28) ──

/**
 * Set a local declared at the animation's root from the outside: `param(id).set`
 * pins its value whatever its strategy (D28). Formerly `updateGlobalParameter`,
 * which silently ignored anything that was not Fixed.
 */
export const setParameter = (playback: PerseonPlayback, name: string, value: number | string) => {
    playback.param(name).set(value)
}

/** Current value of a `'playback'` local (`param(id).current`; formerly `getGlobalParameter`). */
export const readParameter = (playback: PerseonPlayback, name: string): number | string | undefined =>
    playback.param(name).current

/**
 * Current value of a parameter as one emitter resolves it: its own `'emitter'`
 * locals first, the playback's after. An `'emitter'` local has a value per
 * emitter, which no public handle reads (`param(id).current` is `undefined`
 * unless it is pinned): this is the engine's own reader (formerly
 * `Emitter#getGlobalParameter`).
 */
export const readEmitterParameter = (
    playback: PerseonPlayback,
    ref: EmitterRef,
    name: string,
): number | string | undefined => emitterOf(playback, ref).readParameter(name)

/**
 * Set a parameter one emitter reads. A local is the instance's, not one
 * emitter's: `param(id).set` reaches every emitter that reads it (formerly
 * `Emitter#updateGlobalParameter`).
 */
export const setEmitterParameter = (
    playback: PerseonPlayback,
    ref: EmitterRef,
    name: string,
    value: number | string,
) => {
    emitterOf(playback, ref)
    playback.param(name).set(value)
}

// ── Patching options (the playback setters, shortcuts of `set`) ─────────────

/**
 * Patch the external forces of one playback. What the patch omits goes to zero:
 * the host sends the full force state every time.
 */
export const patchAnimation = (
    playback: PerseonPlayback,
    patch: { externalForces?: ParticleAnimationOptions['externalForces'] },
) => {
    const forces = patch.externalForces
    playback.gravity = forces?.gravity ?? 0
    playback.damping = forces?.damping ?? 0
    playback.windVector = forces?.wind ?? { angle: 0, magnitude: 0 }
}

// ── Forces read at runtime (DX3) ────────────────────────────────────────────

/** The wind a playback reports: `playback.wind`, a copy (formerly its own object). */
export const readWind = (playback: PerseonPlayback): PointValue => playback.wind

// ── Recycling (`reseed`, internal) ──────────────────────────────────────────

/** Re-seed a playback the way the pool does before handing it out again: its instance. */
export const reseed = (playback: PerseonPlayback, seed: number | undefined) => {
    playback.instance.reseed(seed)
}

// ── Parameter compilations (`compileGlobalParameterValue` and `randomValueFromRange`, D23) ──

/**
 * How many times the engine compiles a custom parameter's value while `run`
 * executes. A `'playback'` or `'emitter'` local compiles through
 * `ParameterCompiler.compileGlobalParameterValue`; a `'particle'` one, in each
 * layer that reads it. There a `'discrete'` Range builds its sampler with
 * `ParameterSampler.randomValueFromRange`, and a `'continuous'` one builds its
 * draw from `ParameterSampler.densityOf`, the table of its distribution (which
 * `randomValueFromRange` builds too). All three are counted, so one compilation
 * may count more than once: the count says whether anything compiled, not how
 * many values did. A `'continuous'` Range with nothing between its bounds
 * compiles to its number, with no table: it counts 0. A Random list compiles
 * with `compileRandomValueList`, a module function no spy reaches from here.
 * The engine compiles only on load: building an instance or a birth counts 0.
 */
export const countParameterCompilations = (run: () => void): number => {
    const compiler = ParameterCompiler as unknown as {
        compileGlobalParameterValue: (...args: unknown[]) => unknown
    }
    const sampler = ParameterSampler as unknown as {
        randomValueFromRange: (...args: unknown[]) => unknown
        densityOf: (...args: unknown[]) => unknown
    }
    const originalValue = compiler.compileGlobalParameterValue
    const originalRange = sampler.randomValueFromRange
    const originalDensity = sampler.densityOf
    let calls = 0
    compiler.compileGlobalParameterValue = function (this: unknown, ...args: unknown[]) {
        calls++
        return originalValue.apply(this, args)
    }
    sampler.randomValueFromRange = function (this: unknown, ...args: unknown[]) {
        calls++
        return originalRange.apply(this, args)
    }
    sampler.densityOf = function (this: unknown, ...args: unknown[]) {
        calls++
        return originalDensity.apply(this, args)
    }
    try {
        run()
    } finally {
        compiler.compileGlobalParameterValue = originalValue
        sampler.randomValueFromRange = originalRange
        sampler.densityOf = originalDensity
    }
    return calls
}

// ── Modulator evaluations (`Modulator.prototype.evaluate`, DX5) ──────────────

/**
 * How many times a modulator's waveform is evaluated while `run` executes.
 * DX5 (each playback evaluates a clock modulator once per tick, into its own
 * layers, instead of sharing one memo with the other playbacks) is only
 * observable from the inside: no public surface tells how often the waveform is
 * computed. This internal spy is deliberate; `Modulator` is not exported, so if
 * it is retired this adapter has to be rewritten.
 */
export const countModulatorEvaluations = (run: () => void): number => {
    const prototype = Modulator.prototype as unknown as { evaluate: (...args: unknown[]) => unknown }
    const original = prototype.evaluate
    let calls = 0
    prototype.evaluate = function (this: unknown, ...args: unknown[]) {
        calls++
        return original.apply(this, args)
    }
    try {
        run()
    } finally {
        prototype.evaluate = original
    }
    return calls
}

// ── Setting a whole node config (`option(path).set(config)`) ──────────────────

/** Where a `set` lands: a node of a scope by its concrete path, or a root local by its id. */
export interface SetNodeTarget {
    scope: 'playback' | 'emitter' | 'layer' | 'local'
    path: string
}

/**
 * Validate the config a `set` would store for `target`, against the animation
 * `config` it belongs to, and return the copy it keeps. Throws what `set` throws,
 * as a rejected promise. The validation is `prepareSet`; this is what
 * `playback.option(path).set(value)` runs underneath.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- what a node keeps, and what a rejection carries, depend on the node set
export const setNode = async (config: ParticleAnimationOptions, target: SetNodeTarget, value: unknown): Promise<any> =>
    prepareSet(target, value, { options: config, diagnostics: createDiagnostics('warn') })
