import { particleTouchesShape } from './particleBounds'
import { shapeFromArea } from '../shapes'
import type { IParticleVisualState, IShape } from '../rendering'
import type { RegionOptions } from '../types'

/**
 * A named containment area of the engine. Particles opt in to one through
 * `ParticleLayerOptions.region`, picking a `killInside` / `killOutside` behavior.
 *
 * The area is compiled to an `IShape` once, at registration, so the hot loop
 * only runs containment tests.
 */
export class Region {
    public readonly id: string
    public readonly shape: IShape
    /** What it was built from, when it was built from a config: what an instance reads back. */
    public readonly options: RegionOptions | undefined

    constructor(id: string, shape: IShape, options?: RegionOptions) {
        this.id = id
        this.shape = shape
        this.options = options
    }

    /** Throws for an unsupported area kind, which validation rejects upstream. */
    public static fromOptions(options: RegionOptions): Region {
        return new Region(options.id, shapeFromArea(options.area), options)
    }

    public contains(x: number, y: number): boolean {
        return this.shape.contains(x, y)
    }

    /** Whether the particle's center or any AABB corner is inside this region. */
    public touches(particle: IParticleVisualState): boolean {
        return particleTouchesShape(particle, this.shape)
    }
}
