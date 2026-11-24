import { Region } from './Region'
import type { IShape } from '../rendering'
import type { RegionOptions } from '../types'

/** The engine's named regions, keyed by region id. */
export class RegionRegistry {
    /** Built at the first region: most animations declare none, and every playback has a registry. */
    protected _regions: Map<string, Region> | null = null

    /**
     * Compile an area into a region. An unsupported area kind throws — the
     * engine's validation rejects it before it ever gets here, and an animation that
     * silently dropped a region would cull nothing and look like a physics bug.
     */
    public add(options: RegionOptions) {
        const region = Region.fromOptions(options)
        ;(this._regions ??= new Map()).set(region.id, region)
    }

    /** What the region was registered with, or `undefined` when unknown. Not a copy: read it, never write it. */
    public getOptions(id: string): RegionOptions | undefined {
        return this._regions?.get(id)?.options
    }

    public get(id: string): Region | undefined {
        return this._regions?.get(id)
    }

    /**
     * The region's shape, or `null` when unknown. Read at spawn so each particle
     * carries a direct shape reference instead of a per-frame map lookup.
     */
    public getShape(id: string): IShape | null {
        return this._regions?.get(id)?.shape ?? null
    }

    /** Ids of every declared region. */
    public ids(): Set<string> {
        return new Set(this._regions?.keys())
    }

    /** @returns whether a region was registered under that id. */
    public remove(id: string): boolean {
        return this._regions?.delete(id) ?? false
    }

    public clear() {
        this._regions?.clear()
    }
}
