import type { PointValue, VectorValue } from './geometry'
import type { ModulatableNumber } from './parameters'

/**
 * The uniform forces of a playback: gravity, damping and wind. A particle feels
 * each one only through the matching factor of its layer
 * (`ExternalForcesFactorOptions`).
 */
export interface ExternalForcesOptions {
    /** Global gravitational acceleration */
    gravity?: number
    /** Global movement damping coefficient (opposes movement) */
    damping?: number
    /** Global wind force applied to particles */
    wind?: VectorValue
}

/** What a point force does to a particle in reach: `'attract'` pulls it toward the force, `'repel'` pushes it away. */
export type PointForceMode = 'attract' | 'repel'

/**
 * How a point force's strength changes with distance inside its radius:
 * `'none'` keeps it constant, `'linear'` fades it from full at the center to
 * zero at the edge, `'smooth'` does the same along a smoothstep curve.
 */
export type PointForceFalloff = 'none' | 'linear' | 'smooth'

/**
 * A reusable positional external force (attractor / repeller). Declared at
 * engine level (sibling of `regions` / `globalParameters`). The force owns its own
 * behavior (`mode`); each particle only opts in to it through a
 * `pointForceFactors[id]` sensitivity factor.
 *
 *   - `mode`: `attract` pulls particles toward `position`; `repel` pushes them away.
 *   - `strength`: acceleration magnitude at full influence (>= 0).
 *   - `radius`: influence radius in pixels (>= 0). Outside it the contribution is 0.
 *   - `falloff`: how strength decays with distance inside the radius.
 *   - `enabled`: when false the force is inert.
 */
export interface PointForceConfig {
    /** What a layer's `externalForces.pointForceFactors` names it by. */
    id: string
    /** The name a tool shows for it. */
    name: string
    /** Where it is, in the space of the animation. */
    position: PointValue
    /** `'attract'` pulls particles toward `position`; `'repel'` pushes them away. */
    mode: PointForceMode
    /** Acceleration at full influence. */
    strength: number
    /** Reach, in pixels. Beyond it the force does nothing. */
    radius: number
    /**
     * How the strength fades from `position` to the edge of `radius`:
     * `'none'` (the same everywhere inside), `'linear'` or `'smooth'`.
     */
    falloff: PointForceFalloff
    /** `false` switches the force off. */
    enabled: boolean
}

/**
 * How strongly the particles of a layer feel each external force: a multiplier
 * per force, each in the value system of any other numeric parameter.
 */
export interface ExternalForcesFactorOptions {
    /** Global gravitational acceleration factor. Without it, 0: the gravity does not reach the particle */
    gravityFactor?: ModulatableNumber
    /** Global movement damping coefficient factor (opposes movement). Without it, 0: no damping */
    dampingFactor?: ModulatableNumber
    /** Global wind force factor applied to particles. Without it, 0: the wind does not reach the particle */
    windFactor?: ModulatableNumber
    /**
     * Per-particle sensitivity to each global point force, keyed by the point
     * force's `id`. A particle is affected by a point force only when it carries
     * a factor entry for it. Uses the same value system as the other factors
     * (Fixed / Range / List / Linked / Modifiers).
     */
    pointForceFactors?: Record<string, ModulatableNumber>
}

/** The names of the uniform forces: `'gravity'`, `'damping'` and `'wind'`. */
export type ExternalForcesTypes = keyof ExternalForcesOptions
