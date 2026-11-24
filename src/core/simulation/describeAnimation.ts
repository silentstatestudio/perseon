import type { CustomParameterOption, CustomParameterSampleScope, GlobalParameterOption } from '../types'
import { copyOf } from './instanceNodes'
import type { AnimationData } from './AnimationData'
import type { LocalDefault } from './LocalDefaultHandle'

/** What an animation tells of itself; each list is a copy. */
export interface AnimationDescription {
    /** The global parameters the animation declares. */
    globalParameters: GlobalParameterOption[]
    /** The locals as declared, with the `sampleScope` resolved and the template's default as `value`. */
    localParameters: (CustomParameterOption & {
        /** Where the local is sampled; `'playback'` when the declaration leaves it out. */
        sampleScope: CustomParameterSampleScope
    })[]
    /** The event names the animation declares. */
    events: string[]
    /** The emitters in declaration order. */
    emitters: {
        /** Host-supplied id of the emitter; `undefined` when not given. */
        id: string | undefined
        /** The emitter's layers, in declaration order. */
        layers: {
            /** Host-supplied id of the layer; `undefined` when not given. */
            id: string | undefined
        }[]
    }[]
    /** The ids of the point forces the animation declares. */
    pointForces: string[]
    /** The ids of the regions the animation declares. */
    regions: string[]
}

/**
 * What an animation tells of itself: its data and the
 * defaults of its template, never what an instance does. Copies, so a host
 * that changes the answer changes nothing; a local's `sampleScope` comes
 * resolved (`'playback'` when the declaration leaves it out), and its
 * `value` is the template's default when it has one.
 * @param defaultOf the template's default of a local (`animation.param(id).set`).
 */
export const describeAnimation = (
    data: AnimationData,
    defaultOf: (id: string) => LocalDefault | undefined,
): AnimationDescription => {
    const { options } = data
    return {
        globalParameters: copyOf(options.globalParameters ?? []) as AnimationDescription['globalParameters'],
        localParameters: (options.localParameters ?? []).map((local) => {
            const given = defaultOf(local.id)
            return {
                ...(copyOf(local) as typeof local),
                ...(given !== undefined && { value: given.value }),
                sampleScope: local.sampleScope ?? 'playback',
            }
        }),
        events: [...(options.events ?? [])],
        emitters: data.emitters.map((emitter) => ({
            id: emitter.options.id,
            layers: emitter.particleOptions.map((layer) => ({ id: layer.id })),
        })),
        pointForces: (options.pointForces ?? []).map((force) => force.id),
        regions: [options.regions ?? []].flat().map((region) => region.id),
    }
}
