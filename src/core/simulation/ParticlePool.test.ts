import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ParticlePool } from './ParticlePool'
import type { PoolItem } from '../types'

class Item implements PoolItem {
    inPool = false
    init(): void {}
    reset(): void {}
    destroy(): void {}
}

describe('ParticlePool prepopulation against maxPoolSize', () => {
    beforeEach(() => expect.hasAssertions())
    afterEach(() => vi.restoreAllMocks())

    it('creates only maxPoolSize items when initialSize is larger', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const pool = new ParticlePool(Item, 5, 2)
        expect(pool.totalSize).toBe(2)
        expect(pool.totalFree).toBe(2)
    })

    it('never hands out more than maxPoolSize items after a saturated prepopulation', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const pool = new ParticlePool(Item, 5, 2)
        expect(pool.get()).toBeDefined()
        expect(pool.get()).toBeDefined()
        expect(pool.get()).toBeUndefined()
    })

    it('warns exactly once, with the Perseon - prefix, when initialSize exceeds maxPoolSize', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        new ParticlePool(Item, 5, 2)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - /)
    })

    it('does not warn nor saturate when initialSize equals maxPoolSize', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const pool = new ParticlePool(Item, 2, 2)
        expect(pool.totalSize).toBe(2)
        expect(warn).not.toHaveBeenCalled()
    })

    it('does not warn nor saturate when maxPoolSize is unbounded', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const pool = new ParticlePool(Item, 5)
        expect(pool.totalSize).toBe(5)
        expect(warn).not.toHaveBeenCalled()
    })

    it('saturates an explicit prepopulate call too', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        const pool = new ParticlePool(Item, undefined, 3)
        pool.prepopulate(10)
        expect(pool.totalSize).toBe(3)
    })
})
