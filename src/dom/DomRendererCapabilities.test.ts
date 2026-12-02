import { afterEach, describe, expect, test, vi } from 'vitest'
import { BLEND_MODE_CATALOG } from '../core/rendering'
import type { BlendModeSupport } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'

/**
 * What the adapter says about blend modes. Every mode of the browser is drawn with `mix-blend-mode` on each
 * particle, which is correct but costs a composition of its own, so it is `filter-pass`; `normal` is free.
 * `add` is `plus-lighter` and needs a browser that has it; `subtract` has no CSS equivalent and is drawn as
 * `normal`, so it is `unsupported`.
 *
 * Whether `plus-lighter` exists is asked of `CSS.supports` once, at the first question; without `CSS` (Node) the
 * answer is the one of a current browser. Each test makes the class again from a fresh module, so what one test
 * stubbed has not been remembered by the next.
 */
const FILTER_PASS: ParticleBlendMode[] = [
    'multiply',
    'screen',
    'overlay',
    'darken',
    'lighten',
    'color-dodge',
    'color-burn',
    'hard-light',
    'soft-light',
    'difference',
    'exclusion',
]

/** The capabilities of a page whose `CSS.supports` answers `supported`, or of a page with no `CSS` at all. */
async function capabilitiesOf(supported: boolean | undefined) {
    vi.resetModules()
    let supports: ReturnType<typeof vi.fn> | undefined
    if (supported === undefined) {
        vi.stubGlobal('CSS', undefined)
    } else {
        supports = vi.fn(() => supported)
        vi.stubGlobal('CSS', { supports })
    }
    const { DomRendererCapabilities } = await import('./index')
    return { capabilities: new DomRendererCapabilities(), supports }
}

afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
})

describe('DomRendererCapabilities where plus-lighter exists', () => {
    test('normal costs nothing', async () => {
        const { capabilities } = await capabilitiesOf(true)

        expect(capabilities.blendModeSupport('normal')).toBe('fixed-function')
    })

    test.each(FILTER_PASS)('says %s is filter-pass: correct, with a composition of its own', async (mode) => {
        const { capabilities } = await capabilitiesOf(true)

        expect(capabilities.blendModeSupport(mode)).toBe('filter-pass')
    })

    test('add is filter-pass, drawn as plus-lighter', async () => {
        const { capabilities } = await capabilitiesOf(true)

        expect(capabilities.blendModeSupport('add')).toBe('filter-pass')
    })

    test('subtract is unsupported: CSS has no subtraction', async () => {
        const { capabilities } = await capabilitiesOf(true)

        expect(capabilities.blendModeSupport('subtract')).toBe('unsupported')
    })

    test('answers for every mode of the catalog, and the lists above are all of it', async () => {
        const { capabilities } = await capabilitiesOf(true)

        const answered = BLEND_MODE_CATALOG.map((entry) => entry.id).sort()

        expect(['add', 'normal', 'subtract', ...FILTER_PASS].sort()).toEqual(answered)
        for (const id of answered) {
            const answer: BlendModeSupport = capabilities.blendModeSupport(id)
            expect(['fixed-function', 'filter-pass', 'unsupported']).toContain(answer)
        }
    })

    test('asks the browser about plus-lighter once, however many times it is asked, and by that name', async () => {
        const { capabilities, supports } = await capabilitiesOf(true)

        capabilities.blendModeSupport('add')
        capabilities.blendModeSupport('add')
        capabilities.blendModeSupport('multiply')

        expect(supports).toHaveBeenCalledTimes(1)
        expect(supports).toHaveBeenCalledWith('mix-blend-mode', 'plus-lighter')
    })
})

describe('DomRendererCapabilities where plus-lighter does not exist', () => {
    test('add is unsupported, and the rest is as before', async () => {
        const { capabilities } = await capabilitiesOf(false)

        expect(capabilities.blendModeSupport('add')).toBe('unsupported')
        expect(capabilities.blendModeSupport('normal')).toBe('fixed-function')
        expect(capabilities.blendModeSupport('subtract')).toBe('unsupported')
        for (const mode of FILTER_PASS) expect(capabilities.blendModeSupport(mode)).toBe('filter-pass')
    })
})

describe('DomRendererCapabilities with no CSS at all, as in Node', () => {
    test('answers with the table of a current browser, and does not throw', async () => {
        const { capabilities } = await capabilitiesOf(undefined)

        expect(capabilities.blendModeSupport('add')).toBe('filter-pass')
        expect(capabilities.blendModeSupport('normal')).toBe('fixed-function')
        expect(capabilities.blendModeSupport('subtract')).toBe('unsupported')
        expect(capabilities.blendModeSupport('multiply')).toBe('filter-pass')
    })

    test('needs no page to be made', async () => {
        vi.resetModules()
        vi.stubGlobal('CSS', undefined)
        const { DomRendererCapabilities } = await import('./index')

        expect(() => new DomRendererCapabilities()).not.toThrow()
    })
})
