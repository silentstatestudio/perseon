import { describe, expect, test, vi } from 'vitest'
import { EMPTY_TEXTURE_REF } from '../core/rendering'
import { DomStage } from './index'
import type { DomParticleRenderer } from './index'
import { addGroup, makeWorld, particle, trackRenderer, useDom } from './domTestSupport'

/**
 * `DomStage`: the one `div` a `Perseon` adds to an element of the page, which is where every effect mounted on
 * the stage is drawn. The element is the page's: the stage adds one child at the end, writes only inline styles
 * (no stylesheet, so it works inside a shadow tree), and, when the element needs it to be the origin of the
 * coordinates, sets `position: relative` on it, which `destroy` takes away. Nothing else of the page is touched.
 *
 * The `position` is read the first time an effect is mounted with the element in the page, not when the stage is
 * made: an element that is not in the page yet has no style to read.
 */
const env = useDom()

const host = (style = ''): HTMLElement => {
    const element = document.createElement('div')
    if (style) element.setAttribute('style', style)
    return document.body.appendChild(element)
}

/** A stage on `element` with an effect mounted on it, which is when the stage looks at the position of the element. */
const stageOn = (element: HTMLElement, renderer: DomParticleRenderer = trackRenderer()): DomStage => {
    const stage = renderer.createStage(element)
    renderer.createRootNode().mount(stage)
    return stage
}

describe('the element of a stage', () => {
    test('is one div at the end of the element, with the page’s own children where they were', () => {
        const element = host()
        const first = element.appendChild(document.createElement('p'))
        const second = element.appendChild(document.createElement('span'))

        const stage = trackRenderer().createStage(element)

        expect(stage).toBeInstanceOf(DomStage)
        expect(stage.element).toBe(element)
        expect(stage.isDestroyed).toBe(false)
        expect([...element.children].slice(0, 2)).toEqual([first, second])
        expect(element.children).toHaveLength(3)
        expect(element.lastElementChild?.tagName).toBe('DIV')
    })

    test('is a point at the corner that does not take the clicks and is not read out', () => {
        const element = host()

        trackRenderer().createStage(element)
        const div = element.lastElementChild as HTMLElement

        expect(div.style.position).toBe('absolute')
        expect(div.style.left).toMatch(/^0(px)?$/)
        expect(div.style.top).toMatch(/^0(px)?$/)
        expect(div.style.width).toMatch(/^0(px)?$/)
        expect(div.style.height).toMatch(/^0(px)?$/)
        expect(div.style.pointerEvents).toBe('none')
        expect(div.getAttribute('aria-hidden')).toBe('true')
    })

    test('makes nothing a container of the effects could bring with it: no context of stacking or of containment', () => {
        const element = host()

        trackRenderer().createStage(element)
        const div = element.lastElementChild as HTMLElement

        for (const property of ['transform', 'opacity', 'z-index', 'will-change', 'contain', 'isolation', 'filter']) {
            expect(div.style.getPropertyValue(property), property).toBe('')
        }
    })

    test('uses inline styles only: no stylesheet, no style element, nothing in the head', () => {
        const element = host()
        const head = document.head.innerHTML
        const sheets = document.styleSheets.length

        trackRenderer().createStage(element)

        expect(document.head.innerHTML).toBe(head)
        expect(document.styleSheets.length).toBe(sheets)
        expect(element.querySelector('style, link')).toBeNull()
    })

    test('is made by the document of the element, so an element of an iframe gets a div of its own document', () => {
        const frame = document.body.appendChild(document.createElement('iframe'))
        const inner = frame.contentDocument as Document
        const element = inner.body.appendChild(inner.createElement('div'))

        trackRenderer().createStage(element)

        expect((element.lastElementChild as HTMLElement).ownerDocument).toBe(inner)
    })
})

describe('the position of the element', () => {
    test('an element that is static becomes the origin of the coordinates: position relative, written inline', () => {
        const element = host()

        stageOn(element)

        expect(element.style.position).toBe('relative')
    })

    test('nothing is written when the stage is made, only when an effect is first mounted on it', () => {
        const element = host()
        const renderer = trackRenderer()
        const stage = renderer.createStage(element)
        expect(element.style.position).toBe('')

        renderer.createRootNode().mount(stage)

        expect(element.style.position).toBe('relative')
    })

    test('an element out of the page with a fixed position of its own keeps it once it is inserted and plays', () => {
        const element = document.createElement('div')
        element.style.position = 'fixed'
        const renderer = trackRenderer()
        const stage = renderer.createStage(element)
        document.body.appendChild(element)

        renderer.createRootNode().mount(stage)

        expect(element.style.position).toBe('fixed')
        stage.destroy()
        expect(element.style.position).toBe('fixed')
    })

    test('an element out of the page is not looked at while it is out: a mount there writes nothing, and the next one in the page does', () => {
        const element = document.createElement('div')
        const renderer = trackRenderer()
        const stage = renderer.createStage(element)
        const read = vi.spyOn(window, 'getComputedStyle')

        renderer.createRootNode().mount(stage)
        expect(read).not.toHaveBeenCalled()
        expect(element.style.position).toBe('')

        document.body.appendChild(element)
        renderer.createRootNode().mount(stage)
        expect(element.style.position).toBe('relative')
        expect(read).toHaveBeenCalledTimes(1)

        stage.destroy()
        expect(element.style.position).toBe('')
        expect(element.hasAttribute('style')).toBe(false)
    })

    test.each(['relative', 'absolute', 'fixed', 'sticky'])(
        'an element that is already %s is left as it is',
        (position) => {
            const element = host(`position: ${position}`)

            stageOn(element)

            expect(element.style.position).toBe(position)
        },
    )

    test('an element a stylesheet positions is left as it is, and nothing is written on it', () => {
        const sheet = document.head.appendChild(document.createElement('style'))
        sheet.textContent = '.placed { position: absolute }'
        const element = host()
        element.className = 'placed'

        stageOn(element)

        expect(element.style.position).toBe('')
    })

    test('the position is read once, when the stage is made, and never after', () => {
        const read = vi.spyOn(window, 'getComputedStyle')
        const world = makeWorld(env)
        const { group } = addGroup(world)
        expect(read).toHaveBeenCalledTimes(1)

        group.addParticle(particle(EMPTY_TEXTURE_REF), 0)
        group.syncFrame()
        world.root.x = 10
        group.removeAll()

        expect(read).toHaveBeenCalledTimes(1)
    })

    test('destroy takes away the position it set', () => {
        const element = host()
        const stage = stageOn(element)
        expect(element.style.position).toBe('relative')

        stage.destroy()

        expect(element.style.position).toBe('')
    })

    test('two stages on one element that was static: the position goes back only when the last one is destroyed', () => {
        const element = host()
        const first = stageOn(element)
        const second = stageOn(element)

        first.destroy()
        expect(element.style.position).toBe('relative')

        second.destroy()
        expect(element.style.position).toBe('')
        expect(element.hasAttribute('style')).toBe(false)
    })

    test('destroy leaves a position the page set itself since: it is no longer the one the stage put', () => {
        const element = host()
        const stage = stageOn(element)
        element.style.position = 'absolute'

        stage.destroy()

        expect(element.style.position).toBe('absolute')
    })

    test('destroy leaves an element that was positioned by the page exactly as it was', () => {
        const element = host('position: fixed')
        const before = element.getAttribute('style')
        const stage = stageOn(element)

        stage.destroy()

        expect(element.getAttribute('style')).toBe(before)
    })
})

describe('destroying a stage', () => {
    test('takes its div and what is under it out of the page, and leaves the page’s children and styles as they were', () => {
        const element = host('color: red')
        const child = element.appendChild(document.createElement('p'))
        const renderer = trackRenderer()
        const stage = renderer.createStage(element)
        const root = renderer.createRootNode()
        root.mount(stage)
        root.createParticleGroup({ dynamicProperties: { vertex: true, rotation: true, color: true, uvs: true } })

        stage.destroy()

        expect(stage.isDestroyed).toBe(true)
        expect([...element.children]).toEqual([child])
        expect(element.style.color).toBe('red')
        expect(element.style.position).toBe('')
    })

    test('a child the page added to the element after the stage was made stays', () => {
        const element = host()
        const stage = trackRenderer().createStage(element)
        const later = element.appendChild(document.createElement('p'))

        stage.destroy()

        expect([...element.children]).toEqual([later])
    })

    test('is idempotent', () => {
        const element = host()
        const stage = trackRenderer().createStage(element)

        stage.destroy()

        expect(() => stage.destroy()).not.toThrow()
        expect(element.children).toHaveLength(0)
    })

    test('tells the roots mounted on it, for good, and a root that was not on it hears nothing', () => {
        const world = makeWorld(env)
        const unmounted = world.renderer.createRootNode()
        expect(world.root.hostDestroyed).toBe(false)

        world.stage.destroy()

        expect(world.root.hostDestroyed).toBe(true)
        expect(unmounted.hostDestroyed).toBe(false)
        world.root.unmount()
        expect(world.root.hostDestroyed).toBe(true)
    })

    test('a stage made again on the same element after it was destroyed leaves no remains of the first: a page that strict mode mounts twice', () => {
        const element = host()
        const renderer = trackRenderer()

        const first = stageOn(element, renderer)
        first.destroy()
        const second = stageOn(element, renderer)
        second.destroy()
        const third = stageOn(element, renderer)

        expect(element.children).toHaveLength(1)
        expect(element.style.position).toBe('relative')
        third.destroy()
        expect(element.children).toHaveLength(0)
        expect(element.style.position).toBe('')
    })
})
