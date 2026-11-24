import { describe, test, expect } from 'vitest'
import { BLEND_MODE_CATALOG, DEFAULT_BLEND_MODE, isParticleBlendMode } from './blendModeCatalog'

describe('BlendModeCatalog', () => {
    test('the default blend mode is part of the catalog', () => {
        expect(BLEND_MODE_CATALOG.some((entry) => entry.id === DEFAULT_BLEND_MODE)).toBe(true)
    })

    test('every catalog id is unique', () => {
        const ids = BLEND_MODE_CATALOG.map((entry) => entry.id)
        expect(new Set(ids).size).toBe(ids.length)
    })

    // The catalog is what an adapter's blend map must cover exhaustively, and
    // what a host offers. It classifies nothing: a renderer says what a mode
    // costs, because the answer is different on each of them.
    test('the catalog carries ids and nothing else', () => {
        for (const entry of BLEND_MODE_CATALOG) {
            expect(Object.keys(entry)).toEqual(['id'])
        }
    })

    test('isParticleBlendMode accepts every catalog id', () => {
        for (const entry of BLEND_MODE_CATALOG) {
            expect(isParticleBlendMode(entry.id)).toBe(true)
        }
    })

    test('isParticleBlendMode rejects unknown values', () => {
        expect(isParticleBlendMode('bogus')).toBe(false)
        expect(isParticleBlendMode(undefined)).toBe(false)
        expect(isParticleBlendMode(42)).toBe(false)
    })
})
