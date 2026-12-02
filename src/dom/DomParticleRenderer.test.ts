import { describe, expect, test } from 'vitest'
import { EMPTY_TEXTURE_REF } from '../core/rendering'
import { AnimationFrameTicker, DomParticleRenderer, DomRendererCapabilities, DomStage, DomTextureRef } from './index'
import { DYNAMIC, addGroup, loadAtlas, makeWorld, particle, trackRenderer, useDom } from './domTestSupport'

/**
 * `DomParticleRenderer`: what the engine asks of a renderer. It makes the stages (one per element of the page)
 * and the root nodes, turns the texture ids of an animation into references to the frames of the atlases the page
 * loaded or to the elements it defined, and lends the clock. It is also what a host that wires playbacks by hand
 * uses, without `Perseon`.
 */
const env = useDom()

describe('the renderer', () => {
    test('has a clock of its own on animation frames, and says what it can blend', () => {
        const renderer = trackRenderer()

        expect(renderer.ticker).toBeInstanceOf(AnimationFrameTicker)
        expect(renderer.capabilities).toBeInstanceOf(DomRendererCapabilities)
    })

    test('is made, and makes root nodes, without asking for a frame or touching the page', () => {
        const before = document.body.innerHTML
        const renderer = new DomParticleRenderer()

        const root = renderer.createRootNode()

        expect(root.hostDestroyed).toBe(false)
        expect(renderer.createRootNode()).not.toBe(root)
        expect(env.rafRequests).toBe(0)
        expect(document.body.innerHTML).toBe(before)
    })

    test('makes a stage for each element of the page, and each is its own', () => {
        const renderer = trackRenderer()
        const first = document.body.appendChild(document.createElement('div'))
        const second = document.body.appendChild(document.createElement('div'))

        const a = renderer.createStage(first)
        const b = renderer.createStage(second)

        expect(a).toBeInstanceOf(DomStage)
        expect(a).not.toBe(b)
        expect([a.element, b.element]).toEqual([first, second])
    })

    test('a root node is made apart, visible and at the origin', () => {
        const root = trackRenderer().createRootNode()

        expect([root.visible, root.x, root.y]).toEqual([true, 0, 0])
    })
})

describe('resolving a texture', () => {
    test('a frame of a loaded atlas gives a reference with its size in CSS pixels, the same one every time', async () => {
        await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
        const renderer = trackRenderer()

        const spark = renderer.resolveTexture('spark')

        expect(spark).toBeInstanceOf(DomTextureRef)
        expect([spark.width, spark.height]).toEqual([16, 8])
        expect(renderer.resolveTexture('spark')).toBe(spark)
    })

    test.each([
        ['an id nothing has', 'nowhere'],
        ['a number', 7],
        ['null', null],
        ['undefined', undefined],
        ['an object', { id: 'spark' }],
        ['an empty string', ''],
    ])('%s gives the empty reference, which is not drawn', async (_name, source) => {
        await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])

        expect(trackRenderer().resolveTexture(source)).toBe(EMPTY_TEXTURE_REF)
    })

    test('a frame is seen by every renderer: the atlases belong to the page, not to one of them', async () => {
        await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])

        expect(trackRenderer().resolveTexture('spark')).toBeInstanceOf(DomTextureRef)
        expect(trackRenderer().resolveTexture('spark')).toBeInstanceOf(DomTextureRef)
    })

    test('remembers what it resolved until clearTextureCache, and asks the atlases again after', async () => {
        await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
        const renderer = trackRenderer()
        const old = renderer.resolveTexture('spark')
        await loadAtlas(env, { spark: [0, 0, 4, 4] }, [8, 8])

        expect(renderer.resolveTexture('spark')).toBe(old)
        renderer.clearTextureCache()

        const fresh = renderer.resolveTexture('spark')
        expect(fresh).not.toBe(old)
        expect([fresh.width, fresh.height]).toEqual([4, 4])
    })

    test('an id asked for before its atlas was loaded stays empty until the cache is cleared', async () => {
        const renderer = trackRenderer()
        expect(renderer.resolveTexture('spark')).toBe(EMPTY_TEXTURE_REF)

        await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
        expect(renderer.resolveTexture('spark')).toBe(EMPTY_TEXTURE_REF)

        renderer.clearTextureCache()
        expect(renderer.resolveTexture('spark')).toBeInstanceOf(DomTextureRef)
    })

    test('a particle that was born with a reference keeps it when the cache is cleared', async () => {
        await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
        const world = makeWorld(env)
        const { group, div } = addGroup(world)
        const old = world.renderer.resolveTexture('spark')
        group.addParticle(particle(old, { x: 5 }), 0)

        world.renderer.clearTextureCache()
        group.syncFrame()

        expect(div.children).toHaveLength(1)
        expect((div.firstElementChild as HTMLElement).style.backgroundImage).not.toBe('')
    })
})

describe('destroying the renderer', () => {
    test('destroys the stages it made and tells the roots mounted on them', () => {
        const { renderer, root, stage, host } = makeWorld(env)
        const otherHost = document.body.appendChild(document.createElement('div'))
        const other = renderer.createStage(otherHost)

        renderer.destroy()

        expect(stage.isDestroyed).toBe(true)
        expect(other.isDestroyed).toBe(true)
        expect(root.hostDestroyed).toBe(true)
        expect(host.children).toHaveLength(0)
        expect(otherHost.children).toHaveLength(0)
    })

    test('destroys the root nodes that were never mounted', () => {
        const renderer = trackRenderer()
        const root = renderer.createRootNode()
        const group = root.createParticleGroup(DYNAMIC)

        renderer.destroy()

        expect(() => root.destroy()).not.toThrow()
        expect(group.size).toBe(0)
    })

    test('leaves the atlases alone: they are the page’s', async () => {
        const atlas = await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
        const renderer = trackRenderer()
        renderer.resolveTexture('spark')

        renderer.destroy()

        expect(atlas.hasFrame('spark')).toBe(true)
        expect(trackRenderer().resolveTexture('spark')).toBeInstanceOf(DomTextureRef)
    })

    test('forgets what it resolved', async () => {
        await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
        const renderer = trackRenderer()
        const before = renderer.resolveTexture('spark')
        await loadAtlas(env, { spark: [0, 0, 4, 4] }, [8, 8])
        expect(renderer.resolveTexture('spark')).toBe(before)

        renderer.destroy()

        expect(renderer.resolveTexture('spark')).not.toBe(before)
    })

    test('forgets the elements it was given: the ids they had resolve to nothing', () => {
        const renderer = trackRenderer()
        renderer.defineElement('party', '🎉', { width: 28, height: 28 })

        renderer.destroy()

        expect(renderer.resolveTexture('party')).toBe(EMPTY_TEXTURE_REF)
    })

    test('is idempotent, and does not trip over a node or a stage that was destroyed before', () => {
        const { renderer, root, stage } = makeWorld(env)
        root.destroy()
        stage.destroy()

        expect(() => renderer.destroy()).not.toThrow()
        expect(() => renderer.destroy()).not.toThrow()
    })

    test('takes everything it put in the page out of it', async () => {
        await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
        const world = makeWorld(env)
        const { group } = addGroup(world)
        group.addParticle(particle(world.renderer.resolveTexture('spark')), 0)
        expect(world.host.style.position).toBe('relative')

        world.renderer.destroy()

        expect(world.host.children).toHaveLength(0)
        expect(world.host.style.position).toBe('')
    })
})
