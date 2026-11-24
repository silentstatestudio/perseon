import type { TracedParticle } from '../characterization/harness'
import type { ParameterSpec } from '../characterization/fixtures'

/**
 * What the acceptance scenarios share: ways to declare the local
 * parameters an artist would name, and to read what the renderer shows.
 */

/** A Linked value that reads `sourceParameterId` on [0, max] and maps it onto [0, out] (unchanged by default). */
export const linkTo = (sourceParameterId: string, max = 1, out = max) => ({
    sourceParameterId,
    transferFunction: {
        points: [
            { x: 0, y: 0 },
            { x: max, y: out },
        ],
        segmentBends: [0],
    },
})

/** A continuous local on [0, max], drawn at `sampleScope` (once per playback unless said). */
export const continuous = (
    id: string,
    max: number,
    value: ParameterSpec['value'] = 0,
    sampleScope: 'playback' | 'emitter' | 'particle' = 'playback',
): ParameterSpec => ({ id, type: 'continuous', label: id, domain: { min: 0, max }, value, sampleScope })

export const lastIdOf = (particles: TracedParticle[]) => Math.max(-1, ...particles.map((particle) => particle.id))
export const bornAfter = (particles: TracedParticle[], id: number) => particles.filter((particle) => particle.id > id)
