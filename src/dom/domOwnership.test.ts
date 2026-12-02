import { describe, expect, test } from 'vitest'
import { DYNAMIC, loadAtlas, makeWorld, particle, trackRenderer, useDom } from './domTestSupport'

/**
 * What belongs to the page. The adapter puts elements in the page of someone else's game or app, so it has to
 * leave alone everything it did not make: the children of the element it is given, the styles the page wrote on
 * it, the stylesheets, the elements of the page that are siblings, and the prototypes and elements it was given.
 * Whatever it makes, it takes away when it is destroyed.
 */
const env = useDom()

/** A page with a game in it: a host with children of its own, a sibling, and a stylesheet. */
function gamePage() {
    const sheet = document.head.appendChild(document.createElement('style'))
    sheet.textContent = '.hud { color: red }'
    const sibling = document.body.appendChild(document.createElement('section'))
    sibling.textContent = 'score'
    const host = document.body.appendChild(document.createElement('div'))
    host.setAttribute('style', 'color: blue;')
    host.innerHTML = '<canvas id="game"></canvas><p class="hud">lives</p>'
    return { sheet, sibling, host }
}

describe('what the page has', () => {
    test('a whole life of an effect leaves the page exactly as it was found', async () => {
        await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
        const { host } = gamePage()
        const before = document.documentElement.outerHTML
        const renderer = trackRenderer()
        renderer.defineElement('party', '🎉', { width: 10, height: 10 })
        renderer.defineElement('proto', document.createElement('b'), { width: 10, height: 10 })

        const stage = renderer.createStage(host)
        const root = renderer.createRootNode()
        root.mount(stage)
        root.x = 40
        const child = root.createChildNode()
        const group = child.createParticleGroup({ ...DYNAMIC, blendMode: 'screen' })
        const kinds = ['spark', 'party', 'proto']
        const ps = kinds.map((id, x) => particle(renderer.resolveTexture(id), { x, alpha: 0.5, tint: 0x336699 }))
        ps.forEach((p, index) => group.addParticle(p, index))
        group.syncFrame()
        group.removeParticle(ps[0])
        group.syncFrame()
        child.visible = false
        root.unmount()
        root.mount(stage)
        stage.destroy()

        expect(document.documentElement.outerHTML).toBe(before)
    })

    test('the children of the element stay where they were, the same elements, in the same order', () => {
        const { host } = gamePage()
        const children = [...host.children]
        const stage = trackRenderer().createStage(host)

        expect([...host.children].slice(0, 2)).toEqual(children)
        stage.destroy()
        expect([...host.children]).toEqual(children)
    })

    test('the styles of the page on the element are not changed, and its stylesheet is not touched', () => {
        const { host, sheet } = gamePage()
        const css = sheet.textContent
        // Counted here: the pages of the tests before this one left their stylesheets in the head.
        const sheets = document.styleSheets.length
        const stage = trackRenderer().createStage(host)

        expect(host.style.color).toBe('blue')
        stage.destroy()

        expect(host.style.color).toBe('blue')
        expect(sheet.textContent).toBe(css)
        expect(document.styleSheets).toHaveLength(sheets)
    })

    test('an element of the page beside the host is not touched, whatever happens to the stage', () => {
        const { host, sibling } = gamePage()
        const renderer = trackRenderer()
        const stage = renderer.createStage(host)
        const root = renderer.createRootNode()
        root.mount(stage)
        const html = sibling.outerHTML

        root.destroy()
        stage.destroy()

        expect(sibling.outerHTML).toBe(html)
        expect(sibling.parentElement).toBe(document.body)
    })

    test('destroying a renderer does not take elements it did not make out of the page', () => {
        const { host, sibling } = gamePage()
        const renderer = trackRenderer()
        renderer.createStage(host)

        renderer.destroy()

        expect(sibling.isConnected).toBe(true)
        expect(host.querySelector('#game')).not.toBeNull()
        expect(host.querySelector('.hud')).not.toBeNull()
    })

    test('an element of the page given as a prototype is still the page’s, with no parent and no styles of the adapter', () => {
        const world = makeWorld(env)
        const proto = document.createElement('span')
        proto.textContent = 'x'
        world.renderer.defineElement('proto', proto, { width: 5, height: 5 })
        const group = world.root.createParticleGroup(DYNAMIC)

        group.addParticle(particle(world.renderer.resolveTexture('proto')), 0)
        group.destroy()
        world.renderer.destroy()

        expect(proto.parentNode).toBeNull()
        expect(proto.getAttribute('style')).toBeNull()
        expect(proto.textContent).toBe('x')
    })
})

describe('a page of its own: an iframe', () => {
    test('the elements of an effect mounted in the stage of an iframe belong to its document', () => {
        const frame = document.body.appendChild(document.createElement('iframe'))
        const inner = frame.contentDocument as Document
        const host = inner.body.appendChild(inner.createElement('div'))
        const renderer = trackRenderer()
        renderer.defineElement('party', '🎉', { width: 10, height: 10 })
        const stage = renderer.createStage(host)
        const root = renderer.createRootNode()
        root.mount(stage)
        const group = root.createParticleGroup(DYNAMIC)

        group.addParticle(particle(renderer.resolveTexture('party')), 0)

        const element = host.querySelector('span') as HTMLElement
        expect(element.ownerDocument).toBe(inner)
        expect(element.parentElement?.ownerDocument).toBe(inner)
        expect(document.querySelector('span')).toBeNull()
        stage.destroy()
        expect(host.children).toHaveLength(0)
    })
})
