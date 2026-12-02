import { describe, expect, test } from 'vitest'
import { EMPTY_TEXTURE_REF } from '../core/rendering'
import { AnimationFrameTicker, WebGLParticleRenderer, WebGLRendererCapabilities, WebGLTextureRef } from './index'
import { DYNAMIC, loadAtlas, makeWorld, particle, useWebGL } from './webglFixtures'

/**
 * `WebGLParticleRenderer`: what the engine asks of a renderer. It makes the stages (one per canvas) and the root
 * nodes, turns the texture ids of an animation into references to the frames of the atlases the page loaded, and
 * lends the clock. It is also what a host that wires playbacks by hand uses, without `Perseon`.
 */
const env = useWebGL()

describe('the renderer', () => {
    test('has a clock of its own on animation frames, and says what it can blend', () => {
        const renderer = new WebGLParticleRenderer()

        expect(renderer.ticker).toBeInstanceOf(AnimationFrameTicker)
        expect(renderer.capabilities).toBeInstanceOf(WebGLRendererCapabilities)
    })

    test('can be made, and make root nodes, where there is no WebGL, no canvas and no window', () => {
        const renderer = new WebGLParticleRenderer()

        const root = renderer.createRootNode()

        expect(root.hostDestroyed).toBe(false)
        expect(renderer.createRootNode()).not.toBe(root)
        expect(env.rafRequests).toBe(0)
    })

    test('makes a stage for each canvas, and each has its own context', () => {
        const renderer = new WebGLParticleRenderer()
        const first = env.createCanvas()
        const second = env.createCanvas()

        const a = renderer.createStage(first.asElement())
        const b = renderer.createStage(second.asElement())

        expect(a).not.toBe(b)
        expect([a.canvas, b.canvas]).toEqual([first, second])
        expect(first.gl).not.toBe(second.gl)
    })
})

describe('resolving a texture', () => {
    test('a frame of a loaded atlas gives a reference with its size in CSS pixels, the same one every time', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const renderer = new WebGLParticleRenderer()

        const spark = renderer.resolveTexture('spark')

        expect(spark).toBeInstanceOf(WebGLTextureRef)
        expect([spark.width, spark.height]).toEqual([16, 8])
        expect(renderer.resolveTexture('spark')).toBe(spark)
    })

    test.each([
        ['an id no atlas has', 'nowhere'],
        ['a number', 7],
        ['null', null],
        ['undefined', undefined],
        ['an object', { id: 'spark' }],
        ['an empty string', ''],
    ])('%s gives the empty reference, which is not drawn', async (_name, source) => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])

        expect(new WebGLParticleRenderer().resolveTexture(source)).toBe(EMPTY_TEXTURE_REF)
    })

    test('a frame is seen by every renderer: the atlases belong to the page, not to one of them', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])

        const [one, two] = [new WebGLParticleRenderer(), new WebGLParticleRenderer()]

        expect(one.resolveTexture('spark')).toBeInstanceOf(WebGLTextureRef)
        expect(two.resolveTexture('spark')).toBeInstanceOf(WebGLTextureRef)
    })

    test('remembers what it resolved until clearTextureCache, and asks the atlases again after', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const renderer = new WebGLParticleRenderer()
        const old = renderer.resolveTexture('spark')
        await loadAtlas({ spark: [0, 0, 4, 4] }, [8, 8])

        expect(renderer.resolveTexture('spark')).toBe(old)
        renderer.clearTextureCache()

        const fresh = renderer.resolveTexture('spark')
        expect(fresh).not.toBe(old)
        expect([fresh.width, fresh.height]).toEqual([4, 4])
    })

    test('a particle that was born with a reference keeps it when the cache is cleared', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, root, gl } = makeWorld(env)
        const group = root.createParticleGroup(DYNAMIC)
        const old = renderer.resolveTexture('spark')
        group.addParticle(particle(old, { x: 5 }), 0)

        renderer.clearTextureCache()
        group.syncFrame()
        await env.settle()

        expect(gl.lastFlushQuads()).toHaveLength(1)
    })
})

describe('destroying the renderer', () => {
    test('destroys the stages it made and tells the roots mounted on them', () => {
        const { renderer, root, stage } = makeWorld(env)
        const other = renderer.createStage(env.createCanvas().asElement())

        renderer.destroy()

        expect(stage.isDestroyed).toBe(true)
        expect(other.isDestroyed).toBe(true)
        expect(root.hostDestroyed).toBe(true)
    })

    test('leaves the atlases alone: they are the page’s', async () => {
        const atlas = await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const renderer = new WebGLParticleRenderer()
        renderer.resolveTexture('spark')

        renderer.destroy()

        expect(atlas.hasFrame('spark')).toBe(true)
        expect(new WebGLParticleRenderer().resolveTexture('spark')).toBeInstanceOf(WebGLTextureRef)
    })

    test('forgets what it resolved', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const renderer = new WebGLParticleRenderer()
        const before = renderer.resolveTexture('spark')
        await loadAtlas({ spark: [0, 0, 4, 4] }, [8, 8])
        expect(renderer.resolveTexture('spark')).toBe(before)

        renderer.destroy()

        expect(renderer.resolveTexture('spark')).not.toBe(before)
    })

    test('is idempotent, and does not trip over a node or a stage that was destroyed before', () => {
        const { renderer, root, stage } = makeWorld(env)
        root.destroy()
        stage.destroy()

        expect(() => renderer.destroy()).not.toThrow()
        expect(() => renderer.destroy()).not.toThrow()
    })

    test('a stage is released with its context: nothing of the GPU is left', () => {
        const { renderer, gl } = makeWorld(env)

        renderer.destroy()

        expect(gl.live()).toMatchObject({ programs: 0, buffers: 0, textures: 0 })
        expect(gl.loseExtension.loseContext).toHaveBeenCalledTimes(1)
    })
})
