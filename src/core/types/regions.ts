import type { ShapeArea } from './geometry'

/**
 * Where a layer's particles die relative to the area of the region named in its `kill`:
 * - `inside`: the particle dies as soon as it touches the area, that is, as soon as its
 *   center or any corner of its bounding box is inside it (a "death zone").
 * - `outside`: the particle dies once it is fully outside the area, with neither its
 *   center nor any corner of its bounding box inside it (classic containment).
 */
export type KillBehavior = 'inside' | 'outside'

/**
 * A named area declared at engine level. Regions are global to the engine
 * (siblings of `externalForces` / `globalParameters`); a particle layer uses one
 * by naming its `id` in `ParticleLayerOptions.kill`.
 */
export interface RegionOptions {
    /** What a layer's `kill.regionId` names it by. */
    id: string
    /** Its shape, in the space of the animation. */
    area: ShapeArea
}

/** Which region kills a layer's particles, and whether they die inside it or outside it. */
export interface KillOptions {
    /** The `id` of one of the animation's `regions`. */
    regionId: string
    /** Whether the particles die inside the region or outside it. */
    behavior: KillBehavior
}
