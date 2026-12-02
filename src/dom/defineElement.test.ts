import { describe, expect, test, vi } from 'vitest'
import { EMPTY_TEXTURE_REF } from '../core/rendering'
import { DomTextureRef } from './index'
import { addGroup, loadAtlas, makeWorld, particle, trackRenderer, useDom } from './domTestSupport'

/**
 * `defineElement` / `undefineElement`: how a page says what an id of an animation looks like when it is not a
 * frame of an atlas. The content is a string (text, never HTML), an element to clone, or a function that makes
 * one; the size is the page's word, never measured. Definitions live in the renderer, so they die with it, and
 * one that shares an id with a frame of an atlas covers the frame until it is undefined.
 *
 * What the elements look like once they are drawn is in `DomParticleGroup.templates.test.ts`.
 */
const env = useDom()

const SIZE = { width: 28, height: 28 }

describe('defining an element', () => {
    test('makes the id resolve to a reference of the declared size, and no clearTextureCache is needed', () => {
        const renderer = trackRenderer()
        expect(renderer.resolveTexture('party')).toBe(EMPTY_TEXTURE_REF)

        renderer.defineElement('party', '🎉', { width: 20, height: 10 })

        const party = renderer.resolveTexture('party')
        expect(party).toBeInstanceOf(DomTextureRef)
        expect([party.width, party.height]).toEqual([20, 10])
        expect(renderer.resolveTexture('party')).toBe(party)
    })

    test('accepts a string, an element and a function', () => {
        const renderer = trackRenderer()

        expect(() => renderer.defineElement('text', '🎉', SIZE)).not.toThrow()
        expect(() => renderer.defineElement('proto', document.createElement('i'), SIZE)).not.toThrow()
        expect(() => renderer.defineElement('make', () => document.createElement('b'), SIZE)).not.toThrow()
    })

    test('does not call the function, and does not touch the element, until a particle needs one', () => {
        const renderer = trackRenderer()
        const make = vi.fn(() => document.createElement('b'))
        const proto = document.createElement('i')
        const before = proto.outerHTML

        renderer.defineElement('make', make, SIZE)
        renderer.defineElement('proto', proto, SIZE)

        expect(make).not.toHaveBeenCalled()
        expect(proto.outerHTML).toBe(before)
        expect(proto.parentNode).toBeNull()
    })

    test('defining the same id again replaces it: the next resolve is the new one', () => {
        const renderer = trackRenderer()
        renderer.defineElement('party', '🎉', SIZE)
        const first = renderer.resolveTexture('party')

        renderer.defineElement('party', '🎊', { width: 10, height: 12 })

        const second = renderer.resolveTexture('party')
        expect(second).not.toBe(first)
        expect([second.width, second.height]).toEqual([10, 12])
    })

    test('a definition belongs to the renderer it was made on', () => {
        const one = trackRenderer()
        const two = trackRenderer()

        one.defineElement('party', '🎉', SIZE)

        expect(one.resolveTexture('party')).toBeInstanceOf(DomTextureRef)
        expect(two.resolveTexture('party')).toBe(EMPTY_TEXTURE_REF)
    })

    test.each([
        ['an empty id', ''],
        ['an id that is not a string', 7],
        ['no id', undefined],
    ])('%s is refused', (_name, id) => {
        expect(() => trackRenderer().defineElement(id as never, '🎉', SIZE)).toThrow(/^Perseon - /)
    })

    test.each([
        ['no size', undefined],
        ['a width of zero', { width: 0, height: 10 }],
        ['a negative height', { width: 10, height: -1 }],
        ['a width that is not a number', { width: '10', height: 10 }],
        ['a width that is not finite', { width: Infinity, height: 10 }],
        ['a height that is NaN', { width: 10, height: Number.NaN }],
        ['a size with no height', { width: 10 }],
    ])('%s is refused, since the size is what the engine places the particle by', (_name, size) => {
        const renderer = trackRenderer()

        expect(() => renderer.defineElement('party', '🎉', size as never)).toThrow(/^Perseon - /)
        expect(renderer.resolveTexture('party')).toBe(EMPTY_TEXTURE_REF)
    })

    test.each([
        ['a number', 42],
        ['null', null],
        ['a plain object', { tag: 'span' }],
        ['undefined', undefined],
    ])('content that is %s is refused', (_name, content) => {
        const renderer = trackRenderer()

        expect(() => renderer.defineElement('party', content as never, SIZE)).toThrow(/^Perseon - /)
        expect(renderer.resolveTexture('party')).toBe(EMPTY_TEXTURE_REF)
    })

    test('a refused definition leaves the one that was there', () => {
        const renderer = trackRenderer()
        renderer.defineElement('party', '🎉', SIZE)
        const before = renderer.resolveTexture('party')

        expect(() => renderer.defineElement('party', '🎊', { width: 0, height: 0 })).toThrow()

        expect(renderer.resolveTexture('party')).toBe(before)
    })
})

describe('undefining an element', () => {
    test('makes the id resolve to nothing again, without clearTextureCache', () => {
        const renderer = trackRenderer()
        renderer.defineElement('party', '🎉', SIZE)
        renderer.resolveTexture('party')

        renderer.undefineElement('party')

        expect(renderer.resolveTexture('party')).toBe(EMPTY_TEXTURE_REF)
    })

    test('an id that was never defined is not an error', () => {
        expect(() => trackRenderer().undefineElement('nowhere')).not.toThrow()
    })

    test('does not stop a particle that already has the reference from being drawn', () => {
        const world = makeWorld(env)
        const { group, div } = addGroup(world)
        world.renderer.defineElement('party', '🎉', SIZE)
        group.addParticle(particle(world.renderer.resolveTexture('party')), 0)

        world.renderer.undefineElement('party')
        group.syncFrame()

        expect(div.children).toHaveLength(1)
        expect(div.firstElementChild?.textContent).toBe('🎉')
    })
})

describe('an element and a frame of an atlas with the same id', () => {
    test('the element covers the frame, and undefining it uncovers it, with no clearTextureCache in between', async () => {
        await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
        const renderer = trackRenderer()
        const frame = renderer.resolveTexture('spark')
        expect((frame as DomTextureRef).kind).toBe('frame')

        renderer.defineElement('spark', '✨', SIZE)
        const covered = renderer.resolveTexture('spark')
        expect((covered as DomTextureRef).kind).toBe('element')
        expect([covered.width, covered.height]).toEqual([28, 28])

        renderer.undefineElement('spark')
        const uncovered = renderer.resolveTexture('spark')
        expect((uncovered as DomTextureRef).kind).toBe('frame')
        expect([uncovered.width, uncovered.height]).toEqual([16, 8])
    })

    test('the frames of an atlas that load after the definition do not take the id from it', async () => {
        const renderer = trackRenderer()
        renderer.defineElement('spark', '✨', SIZE)

        await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
        renderer.clearTextureCache()

        expect((renderer.resolveTexture('spark') as DomTextureRef).kind).toBe('element')
    })

    test('frames and elements mix in one group, each drawn as what it is', async () => {
        await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
        const world = makeWorld(env)
        const { group, div } = addGroup(world)
        world.renderer.defineElement('party', '🎉', SIZE)
        group.addParticle(particle(world.renderer.resolveTexture('spark'), { x: 1 }), 0)
        group.addParticle(particle(world.renderer.resolveTexture('party'), { x: 2 }), 1)

        const [frame, element] = [...div.children] as HTMLElement[]

        expect(frame.style.backgroundImage).not.toBe('')
        expect(frame.textContent).toBe('')
        expect(element.textContent).toBe('🎉')
        expect(element.style.backgroundImage).toBe('')
    })
})
