import { ParameterCompiler } from '../parameters/ParameterCompiler'
import {
    assertEmitterOptions,
    assertParticleAnimationOptions,
    declaredReferencesOf,
} from '../parameters/parameterValidation'
import { dataProgramsOf, programOf, type UnitRef } from '../parameters/unitProgram'
import { snapshotAnimationOptions } from '../utils/configSnapshot'
import type { LocalDeclarations } from '../parameters/localDeclarations'
import type { LinkedSources } from '../parameters/sourceAccessors'
import type { Diagnostics } from '../utils/diagnostics'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type {
    CompiledEmitter,
    CompiledEmitterParameters,
    CompiledParticleParameters,
    ParticleAnimationOptions,
    ParticleLayerOptions,
} from '../types'

/**
 * One emitter's share of an `AnimationData`: its options, the program of each
 * of its layers and its own parameters, as `compileEmitter` left them, frozen.
 */
export type EmitterData = Readonly<Omit<CompiledEmitter, 'particleOptions' | 'layers' | 'parameters'>> & {
    /** One entry per Particle Layer, in declaration order. */
    readonly particleOptions: readonly ParticleLayerOptions[]
    /** The program of each layer, in the order of `particleOptions`. */
    readonly layers: readonly CompiledParticleParameters[]
    readonly parameters: CompiledEmitterParameters
}

/**
 * The immutable half of an animation: the frozen copy of its config, the program of every emitter and
 * layer, and the compiled declarations of its locals.
 *
 * Built once, by `createAnimationData`, and only read afterwards: every
 * instance of the animation reads the same objects, and nothing an instance
 * does writes into them. What changes as one runs (RNG, list
 * memory, locals, clock modulator values, particles) lives in the instance.
 *
 * `options`, `emitters`, each emitter, its `layers` and each layer program are
 * frozen. The declarations are frozen as an object; what they built at compile
 * time sits behind their methods and is only read.
 */
export interface AnimationData {
    /** The animation as it was declared: a deep, frozen copy of the host's config. */
    readonly options: ParticleAnimationOptions
    /** One per entry of `options.emitters`, in declaration order. */
    readonly emitters: readonly EmitterData[]
    /** The root locals, compiled once: each playback and emitter builds its store from them. */
    readonly locals: LocalDeclarations
    /** The declared names every source resolves against, and the animation's diagnostics channel. */
    readonly sources: LinkedSources
    /**
     * The data's program of one copy-on-write unit (`unitProgram`): what every
     * instance without a program of its own for it runs.
     *
     * @internal For the tests of the overlay.
     */
    programOf(unit: UnitRef): object
}

/**
 * Runs a step of the load validation. A `PerseonConfigError` goes through as it
 * is; whatever else it throws (a property read off a value of the wrong type, a
 * stack that ran out on a config nested too deep) is a shape the format does
 * not have, and so a `PerseonConfigError` too, with the original as its cause.
 * Only the validation runs through it: an error of the compiler is a bug of
 * the engine and leaves as it is.
 */
const loading = <T>(path: string, owner: string, run: () => T): T => {
    try {
        return run()
    } catch (error) {
        if (error instanceof PerseonConfigError) throw error
        const reason = error instanceof Error ? error.message : String(error)
        throw new PerseonConfigError(
            `${owner} - ${path}: the configuration has a shape the format does not take (${reason})`,
            path,
            { cause: error },
        )
    }
}

/** An emitter's id is optional; when it is there, it is a non-empty string no other emitter uses. */
const assertEmitterId = (id: unknown, index: number, seen: Set<string>) => {
    if (id === undefined) return
    const path = `emitters[${index}].id`
    if (typeof id !== 'string' || id.length === 0) {
        throw new PerseonConfigError(`${path} must be a non-empty string when it is given`, path)
    }
    if (seen.has(id)) {
        throw new PerseonConfigError(`${path}: the id '${id}' is used by another emitter`, path)
    }
    seen.add(id)
}

/**
 * Copy, validate and compile a config into its `AnimationData`.
 *
 * The whole validation runs before anything is compiled, and nothing of a
 * host (a node, a group) is built here: a config rejected at its last emitter
 * leaves nothing behind. The copy is taken first, so what is validated is what
 * runs, and mutating the host's object afterwards reaches no instance.
 *
 * Load-time work: it walks the option tree and builds every closure. Never
 * called per playback of an animation; a playback built by hand calls it once.
 * @param owner the class building it, for the error messages.
 * @param diagnostics the animation's channel (`PerseonOptions.diagnostics`);
 * by default, one with the `'warn'` policy.
 */
export function createAnimationData(
    config: ParticleAnimationOptions,
    owner: string,
    diagnostics?: Diagnostics,
): AnimationData {
    const options = loading('ParticleAnimationOptions', owner, () => {
        const copy = snapshotAnimationOptions(config)
        const declaredRegionIds = assertParticleAnimationOptions(copy)
        if (!Array.isArray(copy.emitters) || copy.emitters.length === 0) {
            throw new PerseonConfigError(
                `${owner} - \`emitters\` must declare at least one EmitterOptions entry`,
                'ParticleAnimationOptions.emitters',
            )
        }
        // The emitters and their particles too: this walk covers every particle
        // parameter, paid once per animation and not once per playback.
        const declared = declaredReferencesOf(copy)
        const emitterIds = new Set<string>()
        copy.emitters.forEach((emitter, index) =>
            loading(`emitters[${index}]`, owner, () => {
                assertEmitterId(emitter.id, index, emitterIds)
                assertEmitterOptions(emitter, declaredRegionIds, declared, `emitters[${index}]`)
            }),
        )
        return copy
    })

    const compiled = ParameterCompiler.compileAnimation(options, diagnostics)

    // Shallow freezes over what the compiler built: the setter arrays and the
    // maps inside a program are left as they are, so the objects the hot path
    // reads keep their shape.
    const data: AnimationData = Object.freeze({
        options: compiled.options,
        emitters: Object.freeze(compiled.emitters.map(freezeEmitter)),
        locals: Object.freeze(compiled.locals),
        sources: compiled.sources,
        programOf: (unit: UnitRef) => programOf(dataProgramsOf(data), unit),
    })
    return data
}

const freezeEmitter = (emitter: CompiledEmitter): EmitterData => {
    // The programs of the units too: an instance shares the ones it does not rebuild.
    emitter.layers.forEach((layer) => Object.freeze(layer))
    if (emitter.localLayout) Object.freeze(emitter.localLayout)
    Object.freeze(emitter.layers)
    Object.freeze(emitter.particleOptions)
    Object.freeze(emitter.parameters)
    return Object.freeze(emitter)
}
