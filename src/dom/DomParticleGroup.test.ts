import { describe, expect, test, vi } from 'vitest'
import type { IParticleVisualState } from '../core/rendering'
import { EMPTY_TEXTURE_REF } from '../core/rendering'
import { DomParticleGroup } from './index'
import type { FrameTable } from './domTestSupport'
import {
    addGroup,
    decimalsOf,
    drawnXs,
    elementsOf,
    expectedMatrix,
    isDrawn,
    loadAtlas,
    makeWorld,
    matrixOf,
    opacityOf,
    particle,
    useDom,
    useStyleWrites,
    xsOf,
} from './domTestSupport'

/**
 * `DomParticleGroup`: the particles of one layer of an effect, in draw order, and the elements they become. Each
 * particle is one element of the page inside the element of its group, placed by one `matrix(...)` that keeps the
 * anchor point of the texture on (x, y) and scales and turns around it, in the order a PixiJS `Sprite` does it.
 * The order of the elements in the tree is the draw order, so adding at an index is putting an element there.
 *
 * Here the particles draw frames of an atlas. The elements that come from `defineElement`, the tint and the
 * blend modes have their own files. Each particle's x says which it is: `xsOf` reads them back in tree order.
 */
const env = useDom()
const writes = useStyleWrites()

/** An atlas on a 64 by 32 image: `spark` is 16 by 8 at (16, 8), `big` 32 by 16 at the corner, `other` 8 by 8 at (32, 16). */
const FRAMES: FrameTable = { spark: [16, 8, 16, 8], big: [0, 0, 32, 16], other: [32, 16, 8, 8] }

async function setup() {
    await loadAtlas(env, FRAMES, [64, 32])
    const world = makeWorld(env)
    const { group, div } = addGroup(world)
    const texture = (id: string) => world.renderer.resolveTexture(id)
    return { ...world, group, div, texture }
}

describe('the element of a particle', () => {
    test('is made when the particle is added, and already holds what the particle looks like', async () => {
        const { group, div, texture } = await setup()

        group.addParticle(particle(texture('spark'), { x: 10, y: 20 }), 0)

        expect(group).toBeInstanceOf(DomParticleGroup)
        expect(div.children).toHaveLength(1)
        const element = div.firstElementChild as HTMLElement
        expect(matrixOf(element)).toEqual([1, 0, 0, 1, 2, 16])
        expect(element.style.backgroundImage).toContain(env.objectUrls[0])
    })

    test('has the fixed styles of a placed box, written once, and nothing of a tint or a blend', async () => {
        const { group, div, texture } = await setup()
        group.addParticle(particle(texture('spark')), 0)
        const style = (div.firstElementChild as HTMLElement).style

        expect(style.position).toBe('absolute')
        expect(style.left).toMatch(/^0(px)?$/)
        expect(style.top).toMatch(/^0(px)?$/)
        expect(style.margin).toMatch(/^0(px)?$/)
        expect(style.boxSizing).toBe('border-box')
        expect(style.getPropertyValue('transform-origin')).toMatch(/^0(px)? 0(px)?$/)
        expect(style.getPropertyValue('background-repeat')).toBe('no-repeat')
        expect(style.getPropertyValue('mix-blend-mode')).toMatch(/^(normal)?$/)
        for (const property of ['will-change', 'color', 'background-color', 'mask-image', 'background-blend-mode']) {
            expect(style.getPropertyValue(property), property).toBe('')
        }
    })

    test('is the size of the frame, in CSS pixels, placed over the image by its offset in the atlas', async () => {
        const { group, div, texture } = await setup()
        group.addParticle(particle(texture('spark')), 0)
        const style = (div.firstElementChild as HTMLElement).style

        expect([style.width, style.height]).toEqual(['16px', '8px'])
        expect(style.backgroundSize).toBe('64px 32px')
        expect(style.backgroundPosition).toBe('-16px -8px')
    })

    test('at rest, the matrix puts the frame around the anchor at the position', async () => {
        const { group, div, texture } = await setup()
        group.addParticle(particle(texture('spark'), { x: 10, y: 20 }), 0)

        group.syncFrame()

        // 16 by 8, anchored at the center: the corner of the frame is at (2, 16).
        expect(matrixOf(div.firstElementChild as Element)).toEqual([1, 0, 0, 1, 2, 16])
    })

    test('scale, anchor and a quarter turn, worked out by hand', async () => {
        const { group, div, texture } = await setup()
        // 16 by 8 scaled to 32 by 24, anchored a quarter across and half down, turned 90 degrees around (100, 50).
        group.addParticle(
            particle(texture('spark'), {
                x: 100,
                y: 50,
                scaleX: 2,
                scaleY: 3,
                rotation: Math.PI / 2,
                anchorX: 0.25,
                anchorY: 0.5,
            }),
            0,
        )

        group.syncFrame()

        // The anchor, (4, 4) in the frame, lands on (100, 50): x runs down the page, y runs to the left.
        expect(matrixOf(div.firstElementChild as Element)).toEqual([0, 2, -3, 0, 112, 42])
    })

    test.each([
        ['a third of a turn, off center', { rotation: 2.1, anchorX: 0.1, anchorY: 0.9, x: -30, y: 15 }],
        ['a mirrored scale', { scaleX: -1.5, scaleY: 0.5, rotation: 0.3, x: 7, y: 8 }],
        ['a negative turn and a big scale', { rotation: -4.2, scaleX: 3, scaleY: 3, anchorX: 0, anchorY: 0 }],
        ['an anchor outside the texture', { anchorX: 1.5, anchorY: -0.5, rotation: 1, x: 1, y: 1 }],
        ['a position with many decimals', { x: 1 / 3, y: 2 / 3, rotation: 0.123456789 }],
    ])('%s: the matrix is the one of a Sprite', async (_name, overrides) => {
        const { group, div, texture } = await setup()
        const p = particle(texture('big'), overrides as Partial<IParticleVisualState>)
        group.addParticle(p, 0)

        group.syncFrame()

        expect(matrixOf(div.firstElementChild as Element)).toEqual(expectedMatrix(p))
    })

    test('is one matrix of six numbers rounded to three decimals, and not a chain of functions', async () => {
        const { group, div, texture } = await setup()
        group.addParticle(
            particle(texture('spark'), { x: 1 / 3, y: 2 / 3, rotation: 0.7, scaleX: 1.23456, scaleY: 0.98765 }),
            0,
        )
        const element = div.firstElementChild as HTMLElement

        expect(element.style.transform).toMatch(/^matrix\(/)
        expect(element.style.transform).not.toMatch(/translate|rotate|scale|3d/)
        expect(matrixOf(element)).toHaveLength(6)
        expect(Math.max(...decimalsOf(element))).toBeLessThanOrEqual(3)
        expect(element.style.getPropertyValue('translate')).toBe('')
        expect(element.style.getPropertyValue('rotate')).toBe('')
        expect(element.style.getPropertyValue('scale')).toBe('')
    })

    test('the size of the element is the size of the texture in CSS pixels, not in pixels of the image', async () => {
        await loadAtlas(env, { half: [0, 0, 32, 16] }, [64, 32], 2)
        const world = makeWorld(env)
        const { group, div } = addGroup(world)

        group.addParticle(particle(world.renderer.resolveTexture('half'), { anchorX: 0, anchorY: 0, x: 4, y: 6 }), 0)

        const element = div.firstElementChild as HTMLElement
        expect([element.style.width, element.style.height]).toEqual(['16px', '8px'])
        expect(matrixOf(element)).toEqual([1, 0, 0, 1, 4, 6])
    })

    test('the opacity is the alpha', async () => {
        const { group, div, texture } = await setup()
        const p = particle(texture('spark'), { alpha: 0.25 })
        group.addParticle(p, 0)
        const element = div.firstElementChild as HTMLElement
        expect(opacityOf(element)).toBe(0.25)

        p.alpha = 1
        group.syncFrame()
        expect(opacityOf(element)).toBe(1)

        p.alpha = 0
        group.syncFrame()
        expect(opacityOf(element)).toBe(0)
        expect(div.children).toHaveLength(1)
    })

    test('an image of the atlas is never tinted: no color, no background color, no mask, whatever the tint says', async () => {
        const { group, div, texture } = await setup()
        const p = particle(texture('spark'), { tint: 0xff8800 })
        group.addParticle(p, 0)
        p.tint = 0x336699
        group.syncFrame()
        const style = (div.firstElementChild as HTMLElement).style

        for (const property of [
            'color',
            'background-color',
            'background-blend-mode',
            'mask-image',
            'mask-position',
            '-webkit-mask-image',
            'filter',
        ]) {
            expect(style.getPropertyValue(property), property).toBe('')
        }
    })

    test('every property of every particle is written again at each syncFrame, whatever dynamicProperties says', async () => {
        const { root, renderer, rootDiv } = await setup()
        const group = root.createParticleGroup({
            dynamicProperties: { vertex: false, rotation: false, color: false, uvs: false },
        })
        const div = rootDiv.lastElementChild as HTMLElement
        const p = particle(renderer.resolveTexture('spark'), { x: 10, y: 10 })
        group.addParticle(p, 0)

        p.x = 50
        p.scaleX = 2
        p.rotation = 1
        p.alpha = 0.5
        p.texture = renderer.resolveTexture('other')
        group.syncFrame()

        const element = div.firstElementChild as HTMLElement
        expect(matrixOf(element)).toEqual(expectedMatrix(p))
        expect(opacityOf(element)).toBe(0.5)
        expect(element.style.backgroundPosition).toBe('-32px -16px')
    })

    test('a particle that changes between two frames shows its new values only after syncFrame', async () => {
        const { group, div, texture } = await setup()
        const p = particle(texture('spark'), { x: 10 })
        group.addParticle(p, 0)

        p.x = 99
        expect(xsOf(div)).toEqual([10])

        group.syncFrame()
        expect(xsOf(div)).toEqual([99])
    })
})

describe('what is not written again', () => {
    test('a syncFrame in which nothing changed writes nothing to any element', async () => {
        const { group, div, texture } = await setup()
        for (let x = 0; x < 3; x += 1)
            group.addParticle(particle(texture('spark'), { x, alpha: 0.5, rotation: 0.3 }), x)
        group.syncFrame()
        writes.clear()

        group.syncFrame()
        group.syncFrame()

        for (const element of elementsOf(div)) expect(writes.total(element)).toBe(0)
    })

    test('a particle that only fades writes its opacity and not its transform', async () => {
        const { group, div, texture } = await setup()
        const p = particle(texture('spark'), { x: 10, rotation: 0.4 })
        group.addParticle(p, 0)
        const element = div.firstElementChild as HTMLElement
        writes.clear()

        p.alpha = 0.5
        group.syncFrame()

        expect(writes.count(element, 'opacity')).toBeGreaterThan(0)
        expect(writes.count(element, 'transform')).toBe(0)
    })

    test('a particle that only moves writes its transform and not its opacity', async () => {
        const { group, div, texture } = await setup()
        const p = particle(texture('spark'), { alpha: 0.5 })
        group.addParticle(p, 0)
        const element = div.firstElementChild as HTMLElement
        writes.clear()

        p.x = 3
        group.syncFrame()

        expect(writes.count(element, 'transform')).toBeGreaterThan(0)
        expect(writes.count(element, 'opacity')).toBe(0)
    })

    test.each(['x', 'y', 'rotation', 'scaleX', 'scaleY', 'anchorX', 'anchorY'] as const)(
        'a change of %s writes the transform',
        async (field) => {
            const { group, div, texture } = await setup()
            const p = particle(texture('spark'), { x: 5, y: 5, rotation: 0.2, scaleX: 1.5, scaleY: 1.5 })
            group.addParticle(p, 0)
            const element = div.firstElementChild as HTMLElement
            writes.clear()

            p[field] = p[field] + 0.25
            group.syncFrame()

            expect(writes.count(element, 'transform')).toBeGreaterThan(0)
            expect(matrixOf(element)).toEqual(expectedMatrix(p))
        },
    )

    test('a change of frame inside the same image writes the offset, and not the image or its size', async () => {
        const { group, div, texture } = await setup()
        const p = particle(texture('spark'))
        group.addParticle(p, 0)
        const element = div.firstElementChild as HTMLElement
        writes.clear()

        p.texture = texture('other')
        group.syncFrame()

        expect(writes.count(element, 'background-position')).toBeGreaterThan(0)
        expect(writes.count(element, 'background-image')).toBe(0)
        expect(writes.count(element, 'background-size')).toBe(0)
        expect([element.style.width, element.style.height]).toEqual(['8px', '8px'])
        expect(element.style.backgroundPosition).toBe('-32px -16px')
        expect(matrixOf(element)).toEqual(expectedMatrix(p))
    })

    test('the element of a frame is kept when the particle changes to another frame', async () => {
        const { group, div, texture } = await setup()
        const p = particle(texture('spark'))
        group.addParticle(p, 0)
        const element = div.firstElementChild

        p.texture = texture('big')
        group.syncFrame()

        expect(div.firstElementChild).toBe(element)
        expect(div.children).toHaveLength(1)
    })

    test('a change to a frame of another image writes the image and its size too', async () => {
        const { group, div, texture } = await setup()
        await loadAtlas(env, { far: [0, 0, 4, 4] }, [16, 16])
        const p = particle(texture('spark'))
        group.addParticle(p, 0)
        const element = div.firstElementChild as HTMLElement
        const before = element.style.backgroundImage
        writes.clear()

        p.texture = texture('far')
        group.syncFrame()

        expect(writes.count(element, 'background-image')).toBeGreaterThan(0)
        expect(writes.count(element, 'background-size')).toBeGreaterThan(0)
        expect(element.style.backgroundImage).not.toBe(before)
        expect(element.style.backgroundImage).toContain(env.objectUrls[1])
        expect(element.style.backgroundSize).toBe('16px 16px')
        expect([element.style.width, element.style.height]).toEqual(['4px', '4px'])
    })
})

describe('the order of the particles', () => {
    test('is the index of addParticle: at the start, in the middle and at the end', async () => {
        const { group, div, texture } = await setup()
        const at = (x: number) => particle(texture('spark'), { x })
        group.addParticle(at(1), 0)
        group.addParticle(at(2), 1)
        group.addParticle(at(3), 0)
        group.addParticle(at(4), 2)
        group.addParticle(at(5), 4)

        expect(xsOf(div)).toEqual([3, 1, 4, 2, 5])
        expect(group.size).toBe(5)
        group.syncFrame()
        expect(xsOf(div)).toEqual([3, 1, 4, 2, 5])
    })

    test('an index past the end draws the particle last, and one below 0 draws it first, as PixiJS does', async () => {
        const { group, div, texture } = await setup()
        const at = (x: number) => particle(texture('spark'), { x })
        group.addParticle(at(1), 0)
        group.addParticle(at(2), 99)
        group.addParticle(at(3), -5)

        expect(xsOf(div)).toEqual([3, 1, 2])
    })

    test('adding a particle the group already holds moves it, and it is drawn once', async () => {
        const { group, div, texture } = await setup()
        const a = particle(texture('spark'), { x: 1 })
        group.addParticle(a, 0)
        group.addParticle(particle(texture('spark'), { x: 2 }), 1)

        group.addParticle(a, 2)
        group.syncFrame()

        expect(xsOf(div)).toEqual([2, 1])
        expect(group.size).toBe(2)
        group.removeParticle(a)
        expect(group.size).toBe(1)
    })

    test('a particle another group holds is not removed by this one', async () => {
        const world = await setup()
        const other = addGroup(world)
        const p = particle(world.texture('spark'))
        other.group.addParticle(p, 0)

        world.group.removeParticle(p)

        expect(other.group.size).toBe(1)
        expect(other.div.children).toHaveLength(1)
    })

    test('keeps the order of the rest when one leaves, in the middle, at the start and at the end', async () => {
        const { group, div, texture } = await setup()
        const ps = [1, 2, 3, 4, 5].map((x) => particle(texture('spark'), { x }))
        ps.forEach((p, index) => group.addParticle(p, index))

        group.removeParticle(ps[2])
        group.removeParticle(ps[0])
        group.removeParticle(ps[4])
        group.syncFrame()

        expect(xsOf(div)).toEqual([2, 4])
        expect(group.size).toBe(2)
    })

    test('a particle the group does not hold is ignored, and so is one that already left', async () => {
        const { group, div, texture } = await setup()
        const held = particle(texture('spark'), { x: 1 })
        const stranger = particle(texture('spark'), { x: 2 })
        group.addParticle(held, 0)

        expect(() => group.removeParticle(stranger)).not.toThrow()
        group.removeParticle(held)
        expect(() => group.removeParticle(held)).not.toThrow()

        expect(group.size).toBe(0)
        group.syncFrame()
        expect(div.children).toHaveLength(0)
    })

    test('removeAll empties the group, which stays usable', async () => {
        const { group, div, texture } = await setup()
        for (let x = 0; x < 5; x += 1) group.addParticle(particle(texture('spark'), { x }), x)
        group.syncFrame()

        group.removeAll()
        group.syncFrame()
        expect(group.size).toBe(0)
        expect(div.children).toHaveLength(0)

        group.addParticle(particle(texture('spark'), { x: 7 }), 0)
        group.syncFrame()
        expect(xsOf(div)).toEqual([7])
    })

    test('a particle that left can be added again, and is drawn once', async () => {
        const { group, div, texture } = await setup()
        const p = particle(texture('spark'), { x: 3 })
        group.addParticle(p, 0)
        group.removeParticle(p)

        group.addParticle(p, 0)
        group.syncFrame()

        expect(xsOf(div)).toEqual([3])
        expect(group.size).toBe(1)
    })

    test('draws what was added or removed even when no syncFrame came after, as the engine does when it recycles a playback', async () => {
        const { group, div, texture } = await setup()
        const a = particle(texture('spark'), { x: 1 })
        const b = particle(texture('spark'), { x: 2 })
        group.addParticle(a, 0)
        group.addParticle(b, 1)
        group.syncFrame()

        group.addParticle(particle(texture('spark'), { x: 3 }), 0)
        group.removeParticle(b)

        expect(xsOf(div)).toEqual([3, 1])
    })

    test('a particle that is removed leaves the page at once, not at the next syncFrame', async () => {
        const { group, div, texture } = await setup()
        const ps = [1, 2, 3].map((x) => particle(texture('spark'), { x }))
        ps.forEach((p, index) => group.addParticle(p, index))
        const [, middle] = elementsOf(div)

        group.removeParticle(ps[1])

        expect(middle.isConnected).toBe(false)
        expect(xsOf(div)).toEqual([1, 3])
        group.removeAll()
        expect(div.children).toHaveLength(0)
    })

    test('draws none of its particles while it is hidden, still keeps and syncs them, and draws the latest when shown', async () => {
        const { group, div, texture } = await setup()
        const p = particle(texture('spark'), { x: 1 })
        group.addParticle(p, 0)
        group.syncFrame()

        group.visible = false
        expect(div.style.display).toBe('none')
        p.x = 8
        group.syncFrame()
        expect(group.size).toBe(1)
        expect(xsOf(div)).toEqual([8])

        group.visible = true
        expect(div.style.display).not.toBe('none')
        expect(xsOf(div)).toEqual([8])
    })

    test('is created visible, and says what it holds', async () => {
        const { group, div } = await setup()

        expect(group.visible).toBe(true)
        expect(group.size).toBe(0)
        expect(div.style.display).not.toBe('none')
    })

    test('says on each particle which element draws it, and lets go of it when the particle leaves', async () => {
        const { group, texture } = await setup()
        const p = particle(texture('spark'))
        expect(p.renderHandle).toBeUndefined()

        group.addParticle(p, 0)
        expect(p.renderHandle).toBeDefined()

        group.removeParticle(p)
        expect(p.renderHandle).toBeUndefined()
    })
})

describe('a particle with no texture', () => {
    test('is not drawn, still counts, and the others are drawn in their order', async () => {
        const { group, div, texture } = await setup()
        group.addParticle(particle(texture('spark'), { x: 1 }), 0)
        group.addParticle(particle(EMPTY_TEXTURE_REF, { x: 2 }), 1)
        group.addParticle(particle(texture('spark'), { x: 3 }), 2)

        group.syncFrame()

        expect(drawnXs(div)).toEqual([1, 3])
        expect(group.size).toBe(3)
    })

    test('a particle that gets a texture later is drawn then', async () => {
        const { group, div, texture } = await setup()
        const p = particle(EMPTY_TEXTURE_REF, { x: 4 })
        group.addParticle(p, 0)
        expect(elementsOf(div).filter(isDrawn)).toHaveLength(0)

        p.texture = texture('spark')
        group.syncFrame()

        expect(elementsOf(div).filter(isDrawn)).toHaveLength(1)
        expect(drawnXs(div)).toEqual([4])
    })
})

describe('the group itself', () => {
    test('reads no layout from the page in any step of a frame', async () => {
        const { group, div, texture, root } = await setup()
        const reads = [
            vi.spyOn(window, 'getComputedStyle'),
            vi.spyOn(Element.prototype, 'getBoundingClientRect'),
            vi.spyOn(Element.prototype, 'getClientRects'),
        ]
        const p = particle(texture('spark'), { x: 1 })

        group.addParticle(p, 0)
        group.addParticle(particle(texture('other'), { x: 2 }), 1)
        p.x = 9
        p.texture = texture('big')
        group.syncFrame()
        root.x = 4
        group.removeParticle(p)
        group.syncFrame()
        group.removeAll()
        group.visible = false

        for (const spy of reads) expect(spy).not.toHaveBeenCalled()
        expect(div.children).toHaveLength(0)
    })

    test('destroy takes its element out of the page, lets go of every particle and leaves the node without it', async () => {
        const { group, div, rootDiv, texture } = await setup()
        const p = particle(texture('spark'))
        group.addParticle(p, 0)

        group.destroy()

        expect(div.isConnected).toBe(false)
        expect(div.children).toHaveLength(0)
        expect(group.size).toBe(0)
        expect(p.renderHandle).toBeUndefined()
        expect(rootDiv.contains(div)).toBe(false)
    })
})
