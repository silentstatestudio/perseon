import { describe, expect, test } from 'vitest'
import type { IRenderNode } from '../core/rendering'
import { DomRenderNode } from './index'
import { DYNAMIC, makeWorld, matrixOf, particle, trackRenderer, useDom, useStyleWrites } from './domTestSupport'

/**
 * `DomRenderNode`: the root of one playback and one child per emitter. Each is a `div` of the page: a node is a
 * position (`left` and `top`, never a transform, which would make a stacking context and shut the blending of its
 * particles in), a visibility (`display: none`) and one ordered list of what it draws, where child nodes and
 * particle groups share the order, as the children of a `Container` do. The order of the list is the order of the
 * elements in the tree, which is the order they are drawn in.
 *
 * Each group here holds one particle whose x says which it is: `drawn` reads those back in the order of the tree.
 */
const env = useDom()
const writes = useStyleWrites()

function setup() {
    const world = makeWorld(env)
    world.renderer.defineElement('dot', '•', { width: 16, height: 8 })
    const dot = world.renderer.resolveTexture('dot')
    /** A group of `node` with one particle at `x`. */
    const groupAt = (node: Pick<IRenderNode, 'createParticleGroup'>, x: number) => {
        const group = node.createParticleGroup(DYNAMIC)
        group.addParticle(particle(dot, { x }), 0)
        group.syncFrame()
        return group
    }
    /** The x of every particle under `element`, in the order of the tree. */
    const drawn = (element: Element = world.stageDiv): number[] =>
        [...element.querySelectorAll('*')]
            .filter((found) => matrixOf(found) !== null)
            .map((found) => (matrixOf(found) as number[])[4] + 8)
    const visible = (element: Element) => (element as HTMLElement).style.display !== 'none'
    return { ...world, groupAt, drawn, visible }
}

describe('the nodes of a playback', () => {
    test('a root is made apart: visible, at the origin, mounted nowhere and not destroyed by its host', () => {
        const root = trackRenderer().createRootNode()

        expect(root).toBeInstanceOf(DomRenderNode)
        expect([root.visible, root.x, root.y, root.hostDestroyed]).toEqual([true, 0, 0, false])
    })

    test('a child node has the same shape, and is not the root', () => {
        const { root } = setup()

        const child = root.createChildNode()

        expect([child.visible, child.x, child.y]).toEqual([true, 0, 0])
        expect(child).not.toBe(root)
    })

    test('a node makes groups, one per layer', () => {
        const { root } = setup()

        const group = root.createParticleGroup(DYNAMIC)

        expect(group.size).toBe(0)
        expect(root.createParticleGroup(DYNAMIC)).not.toBe(group)
    })

    test('the elements nest as the nodes do: stage, root, node of an emitter, group', () => {
        const { root, rootDiv, stageDiv, groupAt } = setup()
        const child = root.createChildNode()
        const childDiv = rootDiv.lastElementChild as HTMLElement
        groupAt(child, 1)

        expect(stageDiv.children).toHaveLength(1)
        expect(stageDiv.firstElementChild).toBe(rootDiv)
        expect(rootDiv.children).toHaveLength(1)
        expect(childDiv.children).toHaveLength(1)
        expect(childDiv.firstElementChild?.children).toHaveLength(1)
    })

    test('the containers carry nothing that would make a stacking context or hide what blends under them', () => {
        const { root, rootDiv, groupAt } = setup()
        const child = root.createChildNode()
        groupAt(child, 1)
        root.x = 30
        root.visible = false
        root.visible = true
        const containers = [rootDiv, ...rootDiv.querySelectorAll<HTMLElement>('div')]

        for (const container of containers) {
            for (const property of [
                'transform',
                'opacity',
                'z-index',
                'will-change',
                'contain',
                'isolation',
                'filter',
            ]) {
                expect(container.style.getPropertyValue(property), property).toBe('')
            }
            expect(container.style.position).toBe('absolute')
        }
    })
})

describe('where a node puts what it draws', () => {
    test('the position of a node is its left and top, in CSS pixels from its parent', () => {
        const { root, rootDiv } = setup()
        const child = root.createChildNode()
        const childDiv = rootDiv.lastElementChild as HTMLElement

        root.x = 100
        root.y = 50
        child.x = 7
        child.y = -3

        expect([root.x, root.y, child.x, child.y]).toEqual([100, 50, 7, -3])
        expect([rootDiv.style.left, rootDiv.style.top]).toEqual(['100px', '50px'])
        expect([childDiv.style.left, childDiv.style.top]).toEqual(['7px', '-3px'])
    })

    test('moving a node moves what it draws and rewrites no particle', () => {
        const { root, rootDiv, groupAt } = setup()
        const child = root.createChildNode()
        groupAt(child, 10)
        const particleElement = rootDiv.querySelector('span') as HTMLElement
        const before = particleElement.style.transform
        writes.clear()

        root.x = 30
        child.y = 5

        expect(particleElement.style.transform).toBe(before)
        expect(writes.total(particleElement)).toBe(0)
    })

    test('a position that did not change is not written again', () => {
        const { root, rootDiv } = setup()
        root.x = 100
        writes.clear()

        root.x = 100
        root.y = 0

        expect(writes.count(rootDiv, 'left')).toBe(0)
        expect(writes.count(rootDiv, 'top')).toBe(0)
    })

    test('the position is never a transform', () => {
        const { root, rootDiv } = setup()

        root.x = 12.5
        root.y = -4

        expect(rootDiv.style.transform).toBe('')
        expect(rootDiv.style.getPropertyValue('translate')).toBe('')
    })
})

describe('visibility', () => {
    test('a hidden root is display: none, keeps everything under it, and shows it again', () => {
        const { root, rootDiv, groupAt, drawn, visible } = setup()
        groupAt(root, 1)
        groupAt(root.createChildNode(), 2)

        root.visible = false

        expect(visible(rootDiv)).toBe(false)
        expect(rootDiv.style.visibility).toBe('')
        expect(drawn()).toEqual([1, 2])
        root.visible = true
        expect(visible(rootDiv)).toBe(true)
    })

    test('a hidden child hides its own groups and not its siblings', () => {
        const { root, rootDiv, groupAt } = setup()
        const hidden = root.createChildNode()
        const hiddenDiv = rootDiv.lastElementChild as HTMLElement
        const shown = root.createChildNode()
        const shownDiv = rootDiv.lastElementChild as HTMLElement
        groupAt(hidden, 1)
        groupAt(shown, 2)

        hidden.visible = false

        expect(hiddenDiv.style.display).toBe('none')
        expect(shownDiv.style.display).not.toBe('none')
        expect(rootDiv.style.display).not.toBe('none')
    })

    test('a hidden group hides itself and not its neighbors', () => {
        const { root, rootDiv, groupAt } = setup()
        groupAt(root, 1).visible = false
        groupAt(root, 2)

        const [first, second] = [...rootDiv.children] as HTMLElement[]

        expect(first.style.display).toBe('none')
        expect(second.style.display).not.toBe('none')
    })

    test('a root that is hidden does not hide the others of its stage', () => {
        const { renderer, stage, root, stageDiv, groupAt } = setup()
        const other = renderer.createRootNode()
        other.mount(stage)
        groupAt(root, 1)
        groupAt(other, 2)

        root.visible = false

        const [first, second] = [...stageDiv.children] as HTMLElement[]
        expect(first.style.display).toBe('none')
        expect(second.style.display).not.toBe('none')
    })

    test('a visibility that did not change is not written again', () => {
        const { root, rootDiv } = setup()
        root.visible = false
        writes.clear()

        root.visible = false

        expect(writes.count(rootDiv, 'display')).toBe(0)
    })
})

describe('the draw order', () => {
    test('groups and child nodes share one list, in the order they were made', () => {
        const { root, groupAt, drawn } = setup()
        groupAt(root, 1)
        groupAt(root.createChildNode(), 2)
        groupAt(root, 3)

        expect(drawn()).toEqual([1, 2, 3])
    })

    test('the groups of a child are drawn together, where the child is in the list', () => {
        const { root, groupAt, drawn } = setup()
        const child = root.createChildNode()
        groupAt(child, 1)
        groupAt(root, 2)
        groupAt(child, 3)

        expect(drawn()).toEqual([1, 3, 2])
    })

    test('setGroupIndex moves the element of a group among its siblings', () => {
        const { root, groupAt, drawn } = setup()
        const a = groupAt(root, 1)
        const b = groupAt(root, 2)
        const c = groupAt(root, 3)

        root.setGroupIndex(c, 0)
        expect(drawn()).toEqual([3, 1, 2])

        root.setGroupIndex(a, 2)
        expect(drawn()).toEqual([3, 2, 1])

        root.setGroupIndex(b, 1)
        expect(drawn()).toEqual([3, 2, 1])
    })

    test('moves the group and what it holds, and leaves the particles as they were', () => {
        const { root, rootDiv, groupAt } = setup()
        const a = groupAt(root, 1)
        groupAt(root, 2)
        const element = rootDiv.querySelector('span') as HTMLElement

        root.setGroupIndex(a, 1)

        expect(element.parentElement).toBe(rootDiv.lastElementChild)
        expect(a.size).toBe(1)
    })

    test('the index counts the child nodes too, since they are in the same list', () => {
        const { root, groupAt, drawn } = setup()
        groupAt(root.createChildNode(), 1)
        const group = groupAt(root, 2)

        root.setGroupIndex(group, 0)

        expect(drawn()).toEqual([2, 1])
    })

    test('an index outside the list is a RangeError that names the range, and nothing moves', () => {
        const { root, groupAt, drawn } = setup()
        const a = groupAt(root, 1)
        groupAt(root, 2)

        expect(() => root.setGroupIndex(a, 2)).toThrow(RangeError)
        expect(() => root.setGroupIndex(a, -1)).toThrow(RangeError)
        expect(() => root.setGroupIndex(a, 0.5)).toThrow(/^Perseon - group index 0\.5 is out of the range 0 to 1$/)

        expect(drawn()).toEqual([1, 2])
    })

    test('a group of another node is ignored by setGroupIndex', () => {
        const { root, groupAt, drawn } = setup()
        groupAt(root, 1)
        groupAt(root, 2)
        const foreign = groupAt(root.createChildNode(), 3)

        expect(() => root.setGroupIndex(foreign, 0)).not.toThrow()

        expect(drawn()).toEqual([1, 2, 3])
    })

    test('the roots of a stage are drawn in the order they were mounted, and mounting again puts a root on top', () => {
        const { renderer, stage, root, groupAt, drawn } = setup()
        const second = renderer.createRootNode()
        const third = renderer.createRootNode()
        second.mount(stage)
        third.mount(stage)
        groupAt(root, 1)
        groupAt(second, 2)
        groupAt(third, 3)
        expect(drawn()).toEqual([1, 2, 3])

        root.mount(stage)

        expect(drawn()).toEqual([2, 3, 1])
    })
})

describe('taking groups and nodes away', () => {
    test('destroyParticleGroup takes the element of the group out of the page, and frees its place in the list', () => {
        const { root, rootDiv, groupAt, drawn } = setup()
        const a = groupAt(root, 1)
        groupAt(root, 2)
        const c = groupAt(root, 3)

        root.destroyParticleGroup(a)

        expect(drawn()).toEqual([2, 3])
        expect(rootDiv.children).toHaveLength(2)
        // Two groups are left, so index 2 is now out of range.
        expect(() => root.setGroupIndex(c, 2)).toThrow(RangeError)
        root.setGroupIndex(c, 0)
        expect(drawn()).toEqual([3, 2])
    })

    test('destroyParticleGroup leaves alone a group that belongs to another node', () => {
        const { root, groupAt, drawn } = setup()
        const own = groupAt(root, 1)
        const foreign = groupAt(root.createChildNode(), 2)

        expect(() => root.destroyParticleGroup(foreign)).not.toThrow()

        expect(drawn()).toEqual([1, 2])
        expect(foreign.size).toBe(1)
        expect(own.size).toBe(1)
    })

    test('destroying a node destroys its child nodes and groups and takes their elements out, and is idempotent', () => {
        const { root, rootDiv, groupAt, drawn } = setup()
        const child = root.createChildNode()
        groupAt(child, 1)
        groupAt(root, 2)
        const survivor = root.createChildNode()
        groupAt(survivor, 3)

        child.destroy()

        expect(drawn()).toEqual([2, 3])
        // The group and the surviving child: the div of the destroyed child is gone.
        expect(rootDiv.children).toHaveLength(2)
        expect(() => child.destroy()).not.toThrow()
        root.destroy()
        expect(() => root.destroy()).not.toThrow()
        expect(drawn()).toEqual([])
    })

    test('destroying a child leaves the order of the rest', () => {
        const { root, groupAt, drawn } = setup()
        groupAt(root, 1)
        const middle = root.createChildNode()
        groupAt(middle, 2)
        groupAt(root, 3)

        middle.destroy()

        expect(drawn()).toEqual([1, 3])
    })

    test('destroying a mounted root takes its element off the stage, and the stage stays', () => {
        const { root, stage, stageDiv, host, groupAt } = setup()
        groupAt(root, 1)

        root.destroy()

        expect(stageDiv.children).toHaveLength(0)
        expect(stage.isDestroyed).toBe(false)
        expect(host.lastElementChild).toBe(stageDiv)
    })
})

describe('mounting', () => {
    test('a root is mounted at the end of the element of the stage, and moves to another stage when mounted on it', () => {
        const { renderer, root, rootDiv, stageDiv, groupAt, drawn } = setup()
        groupAt(root, 1)
        const otherHost = document.body.appendChild(document.createElement('div'))
        const other = renderer.createStage(otherHost)
        const otherDiv = otherHost.lastElementChild as HTMLElement
        expect(rootDiv.parentElement).toBe(stageDiv)

        root.mount(other)

        expect(stageDiv.children).toHaveLength(0)
        expect(otherDiv.children).toHaveLength(1)
        expect(rootDiv.parentElement).toBe(otherDiv)
        expect(drawn(otherDiv)).toEqual([1])
    })

    test('mounting on the stage it is on does not put it there twice', () => {
        const { root, stage, stageDiv, groupAt, drawn } = setup()
        groupAt(root, 1)

        root.mount(stage)
        root.mount(stage)

        expect(stageDiv.children).toHaveLength(1)
        expect(drawn()).toEqual([1])
    })

    test('unmounting takes the element out without destroying: the root keeps what it has, and mounts again to show it', () => {
        const { root, rootDiv, stage, stageDiv, groupAt, drawn } = setup()
        groupAt(root, 1)

        root.unmount()

        expect(stageDiv.children).toHaveLength(0)
        expect(rootDiv.isConnected).toBe(false)
        expect(drawn(rootDiv)).toEqual([1])
        expect(root.hostDestroyed).toBe(false)
        root.mount(stage)
        expect(drawn()).toEqual([1])
    })

    test('unmounting a root that is not mounted does nothing', () => {
        const { renderer } = setup()

        expect(() => renderer.createRootNode().unmount()).not.toThrow()
    })

    test('the stage of another renderer, a destroyed stage and anything that is not a stage are errors', () => {
        const { renderer, root, stage } = setup()
        const foreignHost = document.body.appendChild(document.createElement('div'))
        const foreign = trackRenderer().createStage(foreignHost)
        stage.destroy()
        const live = renderer.createStage(document.body.appendChild(document.createElement('div')))

        expect(() => root.mount(foreign)).toThrow(/^Perseon - /)
        expect(() => root.mount(stage)).toThrow(/^Perseon - /)
        expect(() => root.mount({} as never)).toThrow(/^Perseon - /)
        expect(() => root.mount(live)).not.toThrow()
    })

    test('a mount that fails leaves the root where it was', () => {
        const { renderer, root, stageDiv, rootDiv } = setup()
        const dead = renderer.createStage(document.body.appendChild(document.createElement('div')))
        dead.destroy()

        expect(() => root.mount(dead)).toThrow()

        expect(rootDiv.parentElement).toBe(stageDiv)
    })

    test('a root whose stage was destroyed reports it, for good, and its element goes with the stage', () => {
        const { stage, root, host } = setup()

        stage.destroy()

        expect(root.hostDestroyed).toBe(true)
        expect(host.children).toHaveLength(0)
    })

    test('a root that was destroyed is not mounted again by a stage that is destroyed later', () => {
        const { stage, root } = setup()
        root.destroy()

        expect(() => stage.destroy()).not.toThrow()
    })
})
