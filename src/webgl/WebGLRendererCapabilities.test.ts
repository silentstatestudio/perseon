import { describe, expect, test } from 'vitest'
import { BLEND_MODE_CATALOG } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'
import { WebGLRendererCapabilities } from './index'

/**
 * What the adapter says about blend modes. The six it blends with a fixed GPU state are exact; the other eight
 * cannot be done that way (`darken` and `lighten` ignore the blend factors, and the six that read the backdrop
 * need a composition pass the adapter does not have), so they are `unsupported` and draw as `normal`. It never
 * says `filter-pass`: it has no filters.
 */
const FIXED: ParticleBlendMode[] = ['normal', 'add', 'multiply', 'screen', 'subtract', 'exclusion']
const UNSUPPORTED: ParticleBlendMode[] = [
    'overlay',
    'darken',
    'lighten',
    'color-dodge',
    'color-burn',
    'hard-light',
    'soft-light',
    'difference',
]

describe('WebGLRendererCapabilities', () => {
    const capabilities = new WebGLRendererCapabilities()

    test.each(FIXED)('says %s is fixed-function', (mode) => {
        expect(capabilities.blendModeSupport(mode)).toBe('fixed-function')
    })

    test.each(UNSUPPORTED)('says %s is unsupported', (mode) => {
        expect(capabilities.blendModeSupport(mode)).toBe('unsupported')
    })

    test('answers for every mode of the catalog, and the two lists above are all of it', () => {
        const catalog = BLEND_MODE_CATALOG.map((entry) => entry.id).sort()

        expect([...FIXED, ...UNSUPPORTED].sort()).toEqual(catalog)
    })

    test('never says filter-pass: it has no filters', () => {
        for (const { id } of BLEND_MODE_CATALOG) {
            expect(capabilities.blendModeSupport(id)).not.toBe('filter-pass')
        }
    })

    test('needs nothing to be made: what it says does not depend on a page, a canvas or an extension', () => {
        expect(new WebGLRendererCapabilities().blendModeSupport('add')).toBe('fixed-function')
    })
})
