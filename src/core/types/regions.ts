import type { ShapeArea } from './geometry'

/**
 * How a particle assigned to a region is culled relative to that region's area:
 * - `killOutside`: the particle dies once it is fully outside the area (classic containment).
 * - `killInside`: the particle dies once it is fully inside the area (a "death zone").
 */
export type RegionBehavior = 'killInside' | 'killOutside'

/**
 * A named containment area declared at engine level. Regions are global to the
 * engine (siblings of `externalForces` / `globalParameters`); particles opt in to
 * one by referencing its `id` through `ParticleLayerOptions.region`.
 */
export interface RegionOptions {
    /** What a layer's `region.regionId` names it by. */
    id: string
    /** Its shape, in the space of the animation. */
    area: ShapeArea
}

/** Per-particle assignment to a single region plus the kill behavior to apply. */
export interface ParticleRegionRef {
    /** The `id` of one of the animation's `regions`. */
    regionId: string
    /** Whether the particles die inside the region or outside it. */
    behavior: RegionBehavior
}
