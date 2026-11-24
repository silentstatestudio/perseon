import type { IParticleGroup, IParticleGroupOptions, IParticleVisualState } from '../rendering'

/**
 * In-memory IParticleGroup for tests. Counts every call the engine makes so
 * assertions can cover grouped particle count, `syncFrame` invocations, etc.
 */
export class FakeParticleGroup implements IParticleGroup {
    /** The options the group was created with. */
    public options: IParticleGroupOptions
    /** The particles currently held, in the order `addParticle` placed them (index 0 would be drawn first). */
    public particles: IParticleVisualState[] = []
    /** How many times `addParticle` has been called. */
    public addCalls = 0
    /** How many times `removeParticle` has been called, whether or not the particle was held. */
    public removeCalls = 0
    /** How many times `removeAll` has been called. */
    public removeAllCalls = 0
    /** How many times `syncFrame` has been called. */
    public syncFrameCalls = 0
    /** Whether `destroy` has been called. */
    public destroyed = false
    public visible = true

    /** Creates an empty, visible group that records `options`. */
    constructor(options: IParticleGroupOptions) {
        this.options = options
    }

    get size(): number {
        return this.particles.length
    }

    addParticle(particle: IParticleVisualState, index: number): void {
        this.addCalls += 1
        this.particles.splice(index, 0, particle)
    }

    removeParticle(particle: IParticleVisualState): void {
        this.removeCalls += 1
        const index = this.particles.indexOf(particle)
        if (index >= 0) this.particles.splice(index, 1)
    }

    removeAll(): void {
        this.removeAllCalls += 1
        this.particles.length = 0
    }

    syncFrame(): void {
        this.syncFrameCalls += 1
    }

    destroy(): void {
        this.destroyed = true
        this.particles.length = 0
    }
}
