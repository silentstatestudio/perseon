import { describe, expect, test, vi } from 'vitest'
import type { IParticleVisualState } from '../core/rendering'
import {
    addGroup,
    elementsOf,
    expectedMatrix,
    loadAtlas,
    makeWorld,
    matrixOf,
    opacityOf,
    particle,
    rgb,
    useDom,
    useStyleWrites,
} from './domTestSupport'

/**
 * The particles that draw an element the page defined (`defineElement`): a character or an emoji, an element
 * cloned from a prototype (HTML or SVG), or one a function makes. They share the placed box of every particle
 * (one matrix, an opacity), carry `will-change: transform` (without it a glyph is rasterized again on every
 * frame, which is unusable), take the tint as the `color` of the element, and are kept in a pool of their own per
 * template. Only the properties the adapter owns are written; whatever else the page put on the element stays.
 */
const env = useDom()
const writes = useStyleWrites()

const SVG_NS = 'http://www.w3.org/2000/svg'

/** A world, a group, and the two text elements most tests use: `emoji` 28 by 20 and `other` 10 by 10. */
function setup() {
    const world = makeWorld(env)
    const { group, div } = addGroup(world)
    world.renderer.defineElement('emoji', '🎉', { width: 28, height: 20 })
    world.renderer.defineElement('other', 'x', { width: 10, height: 10 })
    const texture = (id: string) => world.renderer.resolveTexture(id)
    return { ...world, group, div, texture }
}

describe('an element made from a string', () => {
    test('is text, one element with the characters and no children', () => {
        const { group, div, texture } = setup()

        group.addParticle(particle(texture('emoji')), 0)

        const element = div.firstElementChild as HTMLElement
        expect(element.textContent).toBe('🎉')
        expect(element.childElementCount).toBe(0)
        expect(element.tagName).toBe('SPAN')
    })

    test('is text and never HTML: markup in the string is shown as it was written', () => {
        const world = setup()
        world.renderer.defineElement('markup', '<b onclick="x()">bold</b>', { width: 40, height: 12 })

        world.group.addParticle(particle(world.texture('markup')), 0)

        const element = world.div.firstElementChild as HTMLElement
        expect(element.textContent).toBe('<b onclick="x()">bold</b>')
        expect(element.querySelector('*')).toBeNull()
    })

    test('has the declared size, a font as tall as it, and is centered on one line', () => {
        const { group, div, texture } = setup()
        group.addParticle(particle(texture('emoji')), 0)
        const style = (div.firstElementChild as HTMLElement).style

        expect([style.width, style.height]).toEqual(['28px', '20px'])
        expect(style.fontSize).toBe('20px')
        expect(style.lineHeight).toBe('20px')
        expect(style.display).toBe('flex')
        expect(style.justifyContent).toBe('center')
        expect(style.alignItems).toBe('center')
        expect(style.whiteSpace).toBe('nowrap')
        expect(style.backgroundImage).toBe('')
    })

    test('is placed by the same matrix as an image, over the declared size', () => {
        const { group, div, texture } = setup()
        const p = particle(texture('emoji'), { x: 100, y: 50, rotation: 0.5, scaleX: 2, scaleY: 1.5 })

        group.addParticle(p, 0)

        expect(matrixOf(div.firstElementChild as Element)).toEqual(expectedMatrix(p))
    })

    test('has the fixed styles of a placed box, and the opacity of the particle', () => {
        const { group, div, texture } = setup()
        const p = particle(texture('emoji'), { alpha: 0.4 })
        group.addParticle(p, 0)
        const element = div.firstElementChild as HTMLElement

        expect(element.style.position).toBe('absolute')
        expect(element.style.boxSizing).toBe('border-box')
        expect(element.style.getPropertyValue('transform-origin')).toMatch(/^0(px)? 0(px)?$/)
        expect(opacityOf(element)).toBe(0.4)
    })
})

describe('will-change', () => {
    test('is transform on every element the page defined: text, a prototype and a function alike', () => {
        const world = setup()
        world.renderer.defineElement('proto', document.createElement('div'), { width: 8, height: 8 })
        world.renderer.defineElement('made', () => document.createElement('i'), { width: 8, height: 8 })
        for (const id of ['emoji', 'proto', 'made']) world.group.addParticle(particle(world.texture(id)), 0)

        for (const element of elementsOf(world.div)) {
            expect(element.style.getPropertyValue('will-change')).toBe('transform')
        }
    })

    test('is on the element and nowhere else: the containers have none', () => {
        const { group, div, rootDiv, stageDiv, texture } = setup()
        group.addParticle(particle(texture('emoji')), 0)

        for (const container of [div, rootDiv, stageDiv])
            expect(container.style.getPropertyValue('will-change')).toBe('')
    })

    test('is written once, when the element is made, and not again at each frame', () => {
        const { group, div, texture } = setup()
        const p = particle(texture('emoji'))
        group.addParticle(p, 0)
        const element = div.firstElementChild as HTMLElement
        writes.clear()

        p.x = 5
        group.syncFrame()
        group.syncFrame()

        expect(writes.count(element, 'will-change')).toBe(0)
    })
})

describe('the tint of an element the page defined', () => {
    test('is its color, so text and an SVG with currentColor take it', () => {
        const { group, div, texture } = setup()
        const p = particle(texture('emoji'), { tint: 0xff8800 })

        group.addParticle(p, 0)

        expect((div.firstElementChild as HTMLElement).style.color).toBe(rgb(0xff8800))
    })

    test('a tint of white is no color at all, so the element takes the one of the page', () => {
        const { group, div, texture } = setup()
        const p = particle(texture('emoji'), { tint: 0xff8800 })
        group.addParticle(p, 0)
        const element = div.firstElementChild as HTMLElement

        p.tint = 0xffffff
        group.syncFrame()

        expect(element.style.color).toBe('')
        const white = particle(texture('emoji'))
        group.addParticle(white, 1)
        expect((div.lastElementChild as HTMLElement).style.color).toBe('')
    })

    test('follows the tint of the particle, and is written only when it changes', () => {
        const { group, div, texture } = setup()
        const p = particle(texture('emoji'), { tint: 0x336699 })
        group.addParticle(p, 0)
        const element = div.firstElementChild as HTMLElement
        writes.clear()

        group.syncFrame()
        expect(writes.count(element, 'color')).toBe(0)

        p.tint = 0x00ff00
        group.syncFrame()
        expect(element.style.color).toBe(rgb(0x00ff00))
        expect(writes.count(element, 'color')).toBeGreaterThan(0)
    })

    test('is not a multiplication: it sets the color of the element and does not reach into what the page put inside', () => {
        const world = setup()
        const proto = document.createElement('div')
        proto.innerHTML = '<i style="color: rgb(1, 2, 3)">x</i>'
        world.renderer.defineElement('proto', proto, { width: 8, height: 8 })

        world.group.addParticle(particle(world.texture('proto'), { tint: 0xff0000 }), 0)

        const inner = world.div.querySelector('i') as HTMLElement
        expect(inner.style.color).toBe('rgb(1, 2, 3)')
    })

    test('a tint of white gives a prototype back the color it had inline, which a tint replaced', () => {
        const world = setup()
        const proto = document.createElement('i')
        proto.style.color = 'rgb(10, 20, 30)'
        world.renderer.defineElement('proto', proto, { width: 8, height: 8 })
        const p = particle(world.texture('proto'))
        world.group.addParticle(p, 0)
        const element = world.div.firstElementChild as HTMLElement
        expect(element.style.color).toBe('rgb(10, 20, 30)')

        p.tint = 0xff0000
        world.group.syncFrame()
        expect(element.style.color).toBe(rgb(0xff0000))

        p.tint = 0xffffff
        world.group.syncFrame()
        expect(element.style.color).toBe('rgb(10, 20, 30)')
        expect(proto.style.color).toBe('rgb(10, 20, 30)')
    })

    test('an SVG takes the tint as its color too, for the fill that says currentColor', () => {
        const world = setup()
        const svg = document.createElementNS(SVG_NS, 'svg')
        svg.setAttribute('viewBox', '0 0 10 10')
        svg.innerHTML = '<circle cx="5" cy="5" r="5" fill="currentColor"/>'
        world.renderer.defineElement('dot', svg, { width: 10, height: 10 })

        world.group.addParticle(particle(world.texture('dot'), { tint: 0x336699 }), 0)

        const element = world.div.firstElementChild as SVGElement
        expect(element.namespaceURI).toBe(SVG_NS)
        expect(element.style.color).toBe(rgb(0x336699))
        expect(element.style.getPropertyValue('will-change')).toBe('transform')
        expect(element.querySelector('circle')?.getAttribute('fill')).toBe('currentColor')
    })
})

describe('an element cloned from a prototype', () => {
    function prototypeOf() {
        const proto = document.createElement('div')
        proto.className = 'confetti heavy'
        proto.setAttribute('data-kind', 'paper')
        proto.innerHTML = '<i>one</i><b>two</b>'
        proto.style.pointerEvents = 'auto'
        proto.style.borderRadius = '4px'
        proto.style.backgroundColor = 'rgb(255, 0, 0)'
        return proto
    }

    test('is a deep copy of it: the same tag, classes, attributes and children', () => {
        const world = setup()
        const proto = prototypeOf()
        world.renderer.defineElement('proto', proto, { width: 12, height: 6 })

        world.group.addParticle(particle(world.texture('proto')), 0)

        const element = world.div.firstElementChild as HTMLElement
        expect(element).not.toBe(proto)
        expect(element.tagName).toBe('DIV')
        expect(element.className).toBe('confetti heavy')
        expect(element.getAttribute('data-kind')).toBe('paper')
        expect(element.innerHTML).toBe('<i>one</i><b>two</b>')
    })

    test('never touches the prototype: it is not inserted, not written to, not changed by what happens to the clones', () => {
        const world = setup()
        const proto = prototypeOf()
        const before = proto.outerHTML
        world.renderer.defineElement('proto', proto, { width: 12, height: 6 })
        const p = particle(world.texture('proto'), { x: 4, alpha: 0.5, tint: 0x336699, rotation: 1 })

        world.group.addParticle(p, 0)
        p.x = 9
        world.group.syncFrame()
        world.group.removeParticle(p)
        world.group.syncFrame()
        world.group.destroy()

        expect(proto.outerHTML).toBe(before)
        expect(proto.parentNode).toBeNull()
        expect(proto.isConnected).toBe(false)
    })

    test('each particle gets a clone of its own', () => {
        const world = setup()
        world.renderer.defineElement('proto', prototypeOf(), { width: 12, height: 6 })

        for (let x = 0; x < 3; x += 1) world.group.addParticle(particle(world.texture('proto'), { x }), x)

        expect(new Set(elementsOf(world.div)).size).toBe(3)
    })

    test('keeps what the page put on it: its own styles are not overwritten and not removed', () => {
        const world = setup()
        world.renderer.defineElement('proto', prototypeOf(), { width: 12, height: 6 })
        const p = particle(world.texture('proto'), { x: 3, alpha: 0.5, tint: 0x336699 })
        world.group.addParticle(p, 0)

        p.x = 8
        p.alpha = 1
        p.tint = 0xffffff
        world.group.syncFrame()

        const style = (world.div.firstElementChild as HTMLElement).style
        expect(style.pointerEvents).toBe('auto')
        expect(style.borderRadius).toBe('4px')
        expect(style.backgroundColor).toBe('rgb(255, 0, 0)')
        expect(style.getPropertyValue('will-change')).toBe('transform')
    })

    test('writes what it owns over the size the page declared, not the size the prototype has', () => {
        const world = setup()
        const proto = prototypeOf()
        proto.style.width = '100px'
        proto.style.height = '100px'
        world.renderer.defineElement('proto', proto, { width: 12, height: 6 })

        world.group.addParticle(particle(world.texture('proto')), 0)

        const style = (world.div.firstElementChild as HTMLElement).style
        expect([style.width, style.height]).toEqual(['12px', '6px'])
        expect(proto.style.width).toBe('100px')
    })

    test('does not set pointer-events on its own: the particles take no clicks unless the page says so', () => {
        const world = setup()
        world.renderer.defineElement('plain', document.createElement('div'), { width: 4, height: 4 })

        world.group.addParticle(particle(world.texture('plain')), 0)

        expect((world.div.firstElementChild as HTMLElement).style.pointerEvents).toBe('')
    })
})

describe('an element a function makes', () => {
    test('is not called until a particle needs an element, and then once for each element it makes', () => {
        const world = setup()
        const make = vi.fn(() => document.createElement('i'))
        world.renderer.defineElement('made', make, { width: 8, height: 8 })
        expect(make).not.toHaveBeenCalled()

        world.group.addParticle(particle(world.texture('made'), { x: 1 }), 0)
        world.group.addParticle(particle(world.texture('made'), { x: 2 }), 1)

        expect(make).toHaveBeenCalledTimes(2)
        expect(elementsOf(world.div).map((element) => element.tagName)).toEqual(['I', 'I'])
    })

    test('is not called again for an element that comes back from the pool, and it keeps what the page hung on it', () => {
        const world = setup()
        let clicks = 0
        const make = vi.fn(() => {
            const element = document.createElement('button')
            element.addEventListener('click', () => (clicks += 1))
            return element
        })
        world.renderer.defineElement('made', make, { width: 8, height: 8 })
        const first = particle(world.texture('made'))
        world.group.addParticle(first, 0)
        const element = world.div.firstElementChild as HTMLElement
        element.click()

        world.group.removeParticle(first)
        world.group.syncFrame()
        world.group.addParticle(particle(world.texture('made')), 0)

        expect(world.div.firstElementChild).toBe(element)
        expect(make).toHaveBeenCalledTimes(1)
        element.click()
        expect(clicks).toBe(2)
    })

    /** A group whose function of `made` fails as `make` does, and the warnings of the console. */
    function failing(make: () => unknown) {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const world = setup()
        world.renderer.defineElement('made', make as () => Element, { width: 8, height: 8 })
        return { ...world, warn }
    }

    /** What a failing function leaves: the particle counts, its element is in its place and shows nothing. */
    function expectDrawnEmpty(world: ReturnType<typeof failing>) {
        const p = particle(world.texture('made'), { x: 2 })
        world.group.addParticle(particle(world.texture('emoji'), { x: 1 }), 0)

        expect(() => world.group.addParticle(p, 1)).not.toThrow()
        expect(() => world.group.syncFrame()).not.toThrow()

        expect(world.group.size).toBe(2)
        expect(p.renderHandle).toBeDefined()
        const [emoji, empty] = elementsOf(world.div)
        expect(emoji.textContent).toBe('🎉')
        expect(empty.tagName).toBe('DIV')
        expect([empty.textContent, empty.childElementCount, empty.style.backgroundImage]).toEqual(['', 0, ''])
        expect(empty.style.getPropertyValue('will-change')).toBe('')
        expect(world.warn).toHaveBeenCalledTimes(1)
        expect(String(world.warn.mock.calls[0][0])).toMatch(/^Perseon - the function of the element "made" /)
    }

    test('an element that already has a parent: the particle is drawn empty, the page keeps its element, and it is said once', () => {
        const taken = document.body.appendChild(document.createElement('i'))
        const world = failing(() => taken)

        expectDrawnEmpty(world)

        expect(taken.parentElement).toBe(document.body)
    })

    test('something that is not an element: the particle is drawn empty, and it is said once', () => {
        expectDrawnEmpty(failing(() => 'text'))
    })

    test('a function that throws: neither addParticle nor syncFrame throws, the particle is drawn empty, and it is said once', () => {
        expectDrawnEmpty(
            failing(() => {
                throw new Error('broken')
            }),
        )
    })

    test('an element the adapter already uses, free in a pool or drawing a particle, here or in another group, is not taken twice', () => {
        let last: Element | null = null
        const world = failing(() => last ?? (last = document.createElement('b')))
        const other = addGroup(world)
        const first = particle(world.texture('made'), { x: 1 })
        world.group.addParticle(first, 0)
        expect(world.div.firstElementChild).toBe(last)

        other.group.addParticle(particle(world.texture('made')), 0)
        world.group.removeParticle(first)
        world.group.syncFrame()
        world.group.addParticle(particle(world.texture('made')), 0)
        other.group.addParticle(particle(world.texture('made')), 1)

        const drawing = [...elementsOf(world.div), ...elementsOf(other.div)]
        expect(drawing.filter((element) => element === last)).toHaveLength(1)
        expect(world.warn).toHaveBeenCalledTimes(1)
        expect(String(world.warn.mock.calls[0][0])).toMatch(/already uses/)
    })

    test('says it once for each definition, however many particles fail, and again for a definition made anew', () => {
        const world = failing(() => null)

        for (let x = 0; x < 3; x += 1) world.group.addParticle(particle(world.texture('made'), { x }), x)
        world.group.syncFrame()
        expect(world.warn).toHaveBeenCalledTimes(1)

        world.renderer.defineElement('made', (() => null) as never, { width: 8, height: 8 })
        world.group.addParticle(particle(world.texture('made')), 0)
        expect(world.warn).toHaveBeenCalledTimes(2)
    })
})

describe('the elements kept for a definition that is gone', () => {
    test.each([
        [
            'defined again',
            (world: ReturnType<typeof setup>) => world.renderer.defineElement('made', 'y', { width: 8, height: 8 }),
        ],
        ['undefined', (world: ReturnType<typeof setup>) => world.renderer.undefineElement('made')],
    ])(
        'are let go of at the next frame when the id is %s, and the old reference makes new elements',
        (_name, change) => {
            const world = setup()
            const make = vi.fn(() => document.createElement('i'))
            world.renderer.defineElement('made', make, { width: 8, height: 8 })
            const old = world.texture('made')
            const first = particle(old)
            world.group.addParticle(first, 0)
            const pooled = world.div.firstElementChild
            world.group.removeParticle(first)
            world.group.syncFrame()

            change(world)
            world.group.syncFrame()
            world.group.addParticle(particle(old), 0)

            expect(world.div.firstElementChild).not.toBe(pooled)
            expect(make).toHaveBeenCalledTimes(2)
        },
    )

    test('an element of a definition that is gone is not kept when its particle leaves', () => {
        const world = setup()
        const make = vi.fn(() => document.createElement('i'))
        world.renderer.defineElement('made', make, { width: 8, height: 8 })
        const old = world.texture('made')
        const first = particle(old)
        world.group.addParticle(first, 0)
        const drawing = world.div.firstElementChild

        world.renderer.undefineElement('made')
        world.group.syncFrame()
        world.group.removeParticle(first)
        world.group.syncFrame()
        world.group.addParticle(particle(old), 0)

        expect(world.div.firstElementChild).not.toBe(drawing)
        expect(make).toHaveBeenCalledTimes(2)
    })

    test('a definition that stays keeps its elements when another one changes', () => {
        const world = setup()
        const p = particle(world.texture('emoji'))
        world.group.addParticle(p, 0)
        const element = world.div.firstElementChild
        world.group.removeParticle(p)
        world.group.syncFrame()

        world.renderer.undefineElement('other')
        world.group.syncFrame()
        world.group.addParticle(particle(world.texture('emoji')), 0)

        expect(world.div.firstElementChild).toBe(element)
    })
})

describe('the pool of each template', () => {
    const idsOf = (elements: HTMLElement[]) => elements.map((element) => element.textContent)

    test('gives back the elements of a template to that template and to no other', () => {
        const world = setup()
        const a = [1, 2].map((x) => particle(world.texture('emoji'), { x }))
        a.forEach((p, index) => world.group.addParticle(p, index))
        const made = elementsOf(world.div)

        world.group.removeAll()
        world.group.syncFrame()
        world.group.addParticle(particle(world.texture('other')), 0)
        const other = world.div.firstElementChild as HTMLElement
        a.forEach((p, index) => world.group.addParticle(p, index + 1))

        const rest = elementsOf(world.div).slice(1)
        expect(made).not.toContain(other)
        expect(idsOf(elementsOf(world.div))).toEqual(['x', '🎉', '🎉'])
        expect(made.every((element) => rest.includes(element))).toBe(true)
    })

    test('a recycled element is written in full for its new particle: nothing of the old one stays', () => {
        const world = setup()
        const old = particle(world.texture('emoji'), { x: 40, y: 7, alpha: 0.3, rotation: 0.9, tint: 0xff0000 })
        world.group.addParticle(old, 0)
        const element = world.div.firstElementChild as HTMLElement
        world.group.removeParticle(old)
        world.group.syncFrame()

        const next = particle(world.texture('emoji'), { x: 3, y: 4 })
        world.group.addParticle(next, 0)

        expect(world.div.firstElementChild).toBe(element)
        expect(matrixOf(element)).toEqual(expectedMatrix(next))
        expect(opacityOf(element)).toBe(1)
        expect(element.style.color).toBe('')
    })

    test('a recycled element for a particle that looks the same stays as it is, without being written again', () => {
        const world = setup()
        const old = particle(world.texture('emoji'), { x: 40, y: 7, alpha: 0.3, tint: 0xff0000 })
        world.group.addParticle(old, 0)
        const element = world.div.firstElementChild as HTMLElement
        world.group.removeParticle(old)
        world.group.syncFrame()
        writes.clear()

        const twin = particle(world.texture('emoji'), { x: 40, y: 7, alpha: 0.3, tint: 0xff0000 })
        world.group.addParticle(twin, 0)

        expect(matrixOf(element)).toEqual(expectedMatrix(twin))
        expect(opacityOf(element)).toBe(0.3)
        expect(element.style.color).toBe(rgb(0xff0000))
        expect(writes.count(element, 'transform')).toBe(0)
        expect(writes.count(element, 'opacity')).toBe(0)
    })
})

describe('a particle that changes to another template', () => {
    test('has its element replaced where it is, and the old one goes to the pool of its template', () => {
        const world = setup()
        const ps = [1, 2, 3].map((x) => particle(world.texture('emoji'), { x }))
        ps.forEach((p, index) => world.group.addParticle(p, index))
        const [first, middle, last] = elementsOf(world.div)

        ps[1].texture = world.texture('other')
        world.group.syncFrame()

        const now = elementsOf(world.div)
        expect(now).toHaveLength(3)
        expect(now[0]).toBe(first)
        expect(now[2]).toBe(last)
        expect(now[1]).not.toBe(middle)
        expect(now[1].textContent).toBe('x')
        expect(middle.isConnected).toBe(false)
        expect(matrixOf(now[1])).toEqual(expectedMatrix(ps[1]))
        // The old element is the next one a particle of its template gets.
        world.group.addParticle(particle(world.texture('emoji'), { x: 9 }), 3)
        expect(world.div.lastElementChild).toBe(middle)
    })

    test('keeps its element when it changes to the same template again', () => {
        const world = setup()
        const p = particle(world.texture('emoji'))
        world.group.addParticle(p, 0)
        const element = world.div.firstElementChild

        p.texture = world.texture('emoji')
        world.group.syncFrame()

        expect(world.div.firstElementChild).toBe(element)
    })

    test('from a frame of an atlas to a template, and back, replaces the element each time', async () => {
        await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
        const world = setup()
        const p = particle(world.texture('spark'))
        world.group.addParticle(p, 0)
        const frame = world.div.firstElementChild as HTMLElement
        expect(frame.style.backgroundImage).not.toBe('')

        p.texture = world.texture('emoji')
        world.group.syncFrame()
        const emoji = world.div.firstElementChild as HTMLElement
        expect(emoji).not.toBe(frame)
        expect(emoji.textContent).toBe('🎉')
        expect(emoji.style.backgroundImage).toBe('')
        expect(frame.isConnected).toBe(false)

        p.texture = world.texture('spark')
        world.group.syncFrame()
        const back = world.div.firstElementChild as HTMLElement
        expect(back.style.backgroundImage).not.toBe('')
        expect(back.textContent).toBe('')
        expect(world.div.children).toHaveLength(1)
        expect(emoji.isConnected).toBe(false)
    })

    test('a particle changed in place keeps the order of the others when more than one changes in a frame', () => {
        const world = setup()
        const ps: IParticleVisualState[] = [1, 2, 3, 4].map((x) => particle(world.texture('emoji'), { x }))
        ps.forEach((p, index) => world.group.addParticle(p, index))

        ps[0].texture = world.texture('other')
        ps[2].texture = world.texture('other')
        world.group.syncFrame()

        expect(elementsOf(world.div).map((element) => element.textContent)).toEqual(['x', '🎉', 'x', '🎉'])
        expect(elementsOf(world.div).map((element) => (matrixOf(element) as number[])[4])).toEqual(
            ps.map((p) => expectedMatrix(p)[4]),
        )
    })
})
