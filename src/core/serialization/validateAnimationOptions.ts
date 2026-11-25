import { createAnimationData } from '../simulation/AnimationData'
import { ParameterTypeChecker } from '../parameters/ParameterTypeChecker'
import type { Diagnostics } from '../utils/diagnostics'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { ParticleAnimationOptions, ParticleLayerOptions, RandomValueList } from '../types'
import { collectLayerTextureSources, collectTextureSources } from './collectTextureSources'
import { parseAnimationOptions } from './parseAnimationOptions'

/** One problem found in an animation file: where it is and what is wrong. */
export interface AnimationValidationIssue {
    /** Where, in the engine's own notation (`emitters[1].particles.lifetime`, `ParticleAnimationOptions.regions['water'].area`). Meant to be read, not parsed: its exact text may change between versions. */
    readonly path: string
    /** What is wrong and what was expected, in English. */
    readonly message: string
}

/** Options of {@link validateAnimationOptions}. */
export interface ValidateAnimationOptions {
    /** The texture ids the host can resolve (for instance the frame names of its atlases). When given, an id the animation names and this list lacks is reported as a warning: the animation loads and draws nothing for it. A single string is read as one id. */
    readonly textures?: Iterable<string>
}

/** What {@link validateAnimationOptions} found. */
export type AnimationValidationResult =
    | {
          /** The file loads. */
          readonly ok: true
          /** The parsed animation, as the engine reads it: a copy, frozen. */
          readonly animation: ParticleAnimationOptions
          /** Problems that do not stop it from loading (a linked source that resolves to nothing, a missing texture). */
          readonly warnings: readonly AnimationValidationIssue[]
          /** Every texture id the animation names, which the host has to provide. */
          readonly textures: readonly string[]
      }
    | {
          /** The file does not load. */
          readonly ok: false
          /** Today the first problem found: fix it and validate again. */
          readonly errors: readonly AnimationValidationIssue[]
          /** Warnings gathered before the error. */
          readonly warnings: readonly AnimationValidationIssue[]
      }

/** Where a problem is reported when the engine cannot point at a part of the file. */
const WHOLE_ANIMATION = 'ParticleAnimationOptions'

/** The owner the engine's messages name for this check. */
const OWNER = 'validateAnimationOptions'

/**
 * Checks an animation file the way the engine checks it when it loads it, without a renderer, a browser or Pixi.
 * Takes the JSON text or the parsed object, and never throws because of what the file contains.
 * Everything the JSON Schema cannot say is checked here too: number ranges, ids that must be unique, and
 * references between parts (regions named by `kill`, events, linked sources, parameter ids).
 * It checks a file, not options built in code: a particle class of its own (`ParticleClass`) is refused, as
 * `parseAnimationOptions` refuses it. A key the format does not have is not reported: the engine ignores it.
 */
export function validateAnimationOptions(
    input: unknown,
    options?: ValidateAnimationOptions,
): AnimationValidationResult {
    // The host's list, read before the file: a list that is not iterable is a mistake of the caller, not of the file.
    const textures = options?.textures
    const available = textures === undefined ? undefined : new Set(typeof textures === 'string' ? [textures] : textures)
    const warnings: AnimationValidationIssue[] = []

    try {
        // A copy is taken before anything is checked, so the input is never mutated nor frozen.
        const data = createAnimationData(parseAnimationOptions(input), OWNER, collectingDiagnostics(warnings))
        const animation = data.options
        if (available !== undefined) warnings.push(...missingTextures(animation, available))
        return { ok: true, animation, warnings, textures: collectTextureSources(animation) }
    } catch (error) {
        return { ok: false, errors: [issueOf(error)], warnings }
    }
}

/**
 * A diagnostics channel that keeps what the compiler reports instead of printing it,
 * once per key, as the default channel tells it.
 */
const collectingDiagnostics = (into: AnimationValidationIssue[]): Diagnostics => {
    const told = new Set<string>()
    return {
        policy: 'warn',
        warnOnce(key: string, message: string, path?: string) {
            if (told.has(key)) return
            told.add(key)
            into.push({ path: path ?? WHOLE_ANIMATION, message })
        },
    }
}

const issueOf = (error: unknown): AnimationValidationIssue => {
    if (error instanceof PerseonConfigError) return { path: error.path, message: error.message }
    return { path: WHOLE_ANIMATION, message: `${OWNER} - ${describeError(error)}` }
}

const describeError = (error: unknown): string => {
    if (error instanceof Error) return error.message
    try {
        return String(error)
    } catch {
        return 'the configuration could not be read'
    }
}

/**
 * One warning per texture id the host lacks, at the first layer that names it, in declaration order.
 * Runs on the validated copy, so every layer and texture has the shape the format gives it.
 */
const missingTextures = (
    animation: ParticleAnimationOptions,
    available: ReadonlySet<string>,
): AnimationValidationIssue[] => {
    const reported = new Set<string>()
    const issues: AnimationValidationIssue[] = []
    animation.emitters.forEach((emitter, index) => {
        for (const [path, layer] of layersOf(emitter.particles, `emitters[${index}].particles`)) {
            for (const id of collectLayerTextureSources(layer)) {
                if (available.has(id) || reported.has(id)) continue
                reported.add(id)
                issues.push({
                    path: `${path}.texture`,
                    message: `the texture '${id}' is not among the textures given: the animation loads and draws nothing for it`,
                })
            }
        }
    })
    return issues
}

/** Each layer of an emitter's `particles` with its path, as the load names it. */
const layersOf = (
    particles: ParticleLayerOptions | RandomValueList<ParticleLayerOptions>,
    path: string,
): [string, ParticleLayerOptions][] =>
    ParameterTypeChecker.isRandomValueList(particles)
        ? (particles as RandomValueList<ParticleLayerOptions>).values.map(
              (entry, index) => [`${path}.values[${index}].value`, entry.value] as [string, ParticleLayerOptions],
          )
        : [[path, particles as ParticleLayerOptions]]
