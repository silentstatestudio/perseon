import { describe, expect, test } from 'vitest'
import { EMPTY_TEXTURE_REF } from '../core/rendering'
import { DomTextureRef } from './index'
import { loadAtlas, trackRenderer, useDom } from './domTestSupport'

/**
 * `DomTextureRef`: what `resolveTexture` hands the engine. It is a frame of an atlas of the page or an element
 * the page defined, and tells the engine its size in CSS pixels, which is all the engine reads of it. It is made
 * by the renderer, not directly.
 */
const env = useDom()

describe('the reference to a frame of an atlas', () => {
    test('is of kind frame, with the size of the frame in CSS pixels', async () => {
        await loadAtlas(env, { spark: [0, 0, 32, 16] }, [64, 32], 2)

        const spark = trackRenderer().resolveTexture('spark')

        expect(spark).toBeInstanceOf(DomTextureRef)
        expect((spark as DomTextureRef).kind).toBe('frame')
        expect([spark.width, spark.height]).toEqual([16, 8])
    })
})

describe('the reference to an element the page defined', () => {
    test('is of kind element, with the size the page declared and not a measured one', () => {
        const renderer = trackRenderer()
        renderer.defineElement('party', '🎉', { width: 28, height: 20 })

        const party = renderer.resolveTexture('party')

        expect(party).toBeInstanceOf(DomTextureRef)
        expect((party as DomTextureRef).kind).toBe('element')
        expect([party.width, party.height]).toEqual([28, 20])
    })

    test('a size that is not a whole number of pixels is kept as it is', () => {
        const renderer = trackRenderer()
        renderer.defineElement('half', 'x', { width: 10.5, height: 7.25 })

        const half = renderer.resolveTexture('half')

        expect([half.width, half.height]).toEqual([10.5, 7.25])
    })
})

describe('the empty reference', () => {
    test('is the core one, which is not a DomTextureRef and has no size, so nothing is drawn for it', () => {
        const unknown = trackRenderer().resolveTexture('nowhere')

        expect(unknown).toBe(EMPTY_TEXTURE_REF)
        expect(unknown).not.toBeInstanceOf(DomTextureRef)
        expect([unknown.width, unknown.height]).toEqual([0, 0])
    })
})

describe('a frame and an element are different references', () => {
    test('two definitions are two references, and a frame of an atlas is another one', async () => {
        await loadAtlas(env, { spark: [0, 0, 8, 8] }, [16, 16])
        const renderer = trackRenderer()
        renderer.defineElement('a', 'a', { width: 8, height: 8 })
        renderer.defineElement('b', 'b', { width: 8, height: 8 })

        const refs = [renderer.resolveTexture('a'), renderer.resolveTexture('b'), renderer.resolveTexture('spark')]

        expect(new Set(refs).size).toBe(3)
    })
})
