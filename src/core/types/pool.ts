/**
 * Constructor type for pool items that implement the PoolItem interface.
 * Pool items are constructed with no args and initialized via `init(data)`.
 */
export type PoolItemConstructor<T extends PoolItem> = new () => T

/**
 * Interface for pool items. Objects implementing this interface can be managed by the ParticlePool.
 */
export interface PoolItem {
    inPool: boolean
    /**
     * Initialise a recycled item. The payload is whatever the pool's owner
     * passes to `get`; an implementation narrows it to its own shape (method
     * parameters are bivariant, which is exactly the flexibility a pool of
     * "some item class" needs).
     */
    init(data: unknown): void
    reset(): void
    destroy(): void
}
