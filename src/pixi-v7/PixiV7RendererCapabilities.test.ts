import { describe, expect, test } from 'vitest'
import { BLEND_MODE_CATALOG } from '../core/rendering'
import { PixiV7RendererCapabilities } from './PixiV7RendererCapabilities'

/**
 * The v7 half of the same contract. What the v8 adapter proves by watching
 * PixiJS route a filter pass cannot be proven here, because there is nothing to
 * watch: v7 has no advanced blend pipeline behind a `ParticleContainer` at all,
 * and that absence is the answer this adapter reports.
 */
describe('PixiV7RendererCapabilities', () => {
    const capabilities = new PixiV7RendererCapabilities()

    test('nothing is a filter pass — this backend has no such path', () => {
        for (const entry of BLEND_MODE_CATALOG) {
            expect(capabilities.blendModeSupport(entry.id)).not.toBe('filter-pass')
        }
    })

    // The two adapters disagree about this one in both directions, which is the
    // reason capability is asked of a renderer rather than tagged onto the mode:
    // `subtract` is real fixed-function blending here (`FUNC_REVERSE_SUBTRACT`)
    // and a shader pass on v8, while `overlay` is the other way around.
    test('subtract blends on the GPU here, and overlay does not blend at all', () => {
        expect(capabilities.blendModeSupport('subtract')).toBe('fixed-function')
        expect(capabilities.blendModeSupport('overlay')).toBe('unsupported')
    })
})
