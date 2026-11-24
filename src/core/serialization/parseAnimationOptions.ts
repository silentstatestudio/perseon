import { assertFormatVersion } from '../parameters/parameterValidation'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { ParticleAnimationOptions } from '../types'

/**
 * Turn the contents of an animation file into a typed `ParticleAnimationOptions`.
 *
 * Scope is deliberately narrow: this covers the mistakes that belong to *file
 * loading* — the payload is not an object, it is of another format version
 * (checked before anything else), it declares no emitters, or it
 * smuggles in live objects that cannot survive a round-trip through JSON. It
 * does NOT re-validate the animation's contents, because creating the
 * animation (or a playback built by hand) already validates the whole tree,
 * each emitter included, with precise, path-qualified messages. Duplicating that here would mean two error surfaces drifting apart.
 *
 * So the contract is: parse tells you whether you have an animation file at all, and
 * construction tells you whether the animation is valid.
 *
 * Throws `PerseonConfigError` on a malformed payload, with the `path` of the
 * offending part of the file (`'parseAnimationOptions'` when it is the file as a
 * whole). It extends `Error`, so a caller that catches `Error` keeps working.
 */
export const parseAnimationOptions = (input: unknown): ParticleAnimationOptions => {
    const payload = typeof input === 'string' ? parseJsonPayload(input) : input

    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
        throw new PerseonConfigError(
            'parseAnimationOptions - the animation file must contain a JSON object',
            'parseAnimationOptions',
        )
    }

    const candidate = payload as Record<string, unknown>

    // A file of another version is read by no other rule: the version decides
    // what every other field means.
    assertFormatVersion(candidate)

    // `renderer` / `ticker` are no longer part of the options type at all, so a
    // file carrying them is not merely wrong — it came from an exporter built
    // against the old shape. Naming that beats ignoring the keys in silence.
    for (const hostMember of ['renderer', 'ticker'] as const) {
        if (candidate[hostMember] !== undefined) {
            throw new PerseonConfigError(
                `parseAnimationOptions - the animation file must not contain \`${hostMember}\`; the host passes it to the constructor`,
                hostMember,
            )
        }
    }

    if (!Array.isArray(candidate.emitters) || candidate.emitters.length === 0) {
        throw new PerseonConfigError(
            'parseAnimationOptions - the animation file must declare at least one entry in `emitters`',
            'emitters',
        )
    }

    // `ParticleClass` is the one live object left in the options tree: a class,
    // which no JSON payload can carry. What survives a round-trip is a plain
    // object that only fails at the first spawn, as `is not a constructor`,
    // far from the file that caused it — exactly what this guard exists for.
    candidate.emitters.forEach((emitter, index) => {
        // `!== undefined`, matching the host-member guard above: an explicitly
        // undefined key carries nothing, and a spread-with-override that omits
        // the field conditionally produces exactly that.
        if (
            typeof emitter === 'object' &&
            emitter !== null &&
            (emitter as Record<string, unknown>).ParticleClass !== undefined
        ) {
            throw new PerseonConfigError(
                `parseAnimationOptions - the animation file must not contain \`emitters[${index}].ParticleClass\`; a host supplies it in code`,
                `emitters[${index}].ParticleClass`,
            )
        }
    })

    // Double cast: `emitters` was just checked, and the rest is the engine's to
    // validate at construction — see the contract above.
    return candidate as unknown as ParticleAnimationOptions
}

const parseJsonPayload = (input: string): unknown => {
    try {
        return JSON.parse(input)
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        throw new PerseonConfigError(
            `parseAnimationOptions - the animation file is not valid JSON: ${detail}`,
            'parseAnimationOptions',
            { cause: error },
        )
    }
}
