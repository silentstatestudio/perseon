import { afterEach, describe, expect, test, vi } from 'vitest'
import { WebGLParticleRenderer } from './index'
import { DYNAMIC, loadAtlas, makeWorld, particle, programOf, useWebGL } from './webglFixtures'
import { FakeResizeObserver, GLC } from './webglTestSupport'

/**
 * `WebGLStage`: one `<canvas>` and its WebGL context. It owns the program and the buffers, sizes the drawing
 * buffer from the layout size and the pixel ratio, clears the canvas to transparent and draws every mounted
 * effect in order, once per task however many things changed in it.
 *
 * It is made by `renderer.createStage(canvas)`; the canvas belongs to the page, which gives it its size.
 */
const env = useWebGL()

describe('creating a stage', () => {
    test('asks the canvas for a WebGL 1 context: transparent, premultiplied, nothing else', () => {
        const canvas = env.createCanvas()

        new WebGLParticleRenderer().createStage(canvas.asElement())

        expect(canvas.contextRequests).toHaveLength(1)
        expect(canvas.contextRequests[0].type).toBe('webgl')
        expect(canvas.contextRequests[0].attributes).toMatchObject({
            alpha: true,
            premultipliedAlpha: true,
            antialias: false,
            depth: false,
            stencil: false,
            preserveDrawingBuffer: false,
        })
    })

    test('throws a clear error where there is no WebGL, and leaves the canvas alone', () => {
        const canvas = env.createCanvas()
        canvas.webglAvailable = false

        expect(() => new WebGLParticleRenderer().createStage(canvas.asElement(), { backend: 'webgl' })).toThrow(
            /^Perseon - WebGL is not available on this canvas/,
        )
        expect(canvas.listenerCount()).toBe(0)
    })

    test('accepts only a canvas', () => {
        const renderer = new WebGLParticleRenderer()

        expect(() => renderer.createStage({} as HTMLCanvasElement)).toThrow(/canvas/i)
        expect(() => renderer.createStage(null as unknown as HTMLCanvasElement)).toThrow(/canvas/i)
    })

    test('reports its canvas, and that it is neither destroyed nor lost', () => {
        const { stage, canvas } = makeWorld(env)

        expect(stage.canvas).toBe(canvas)
        expect(stage.isDestroyed).toBe(false)
        expect(stage.isContextLost).toBe(false)
    })

    test('makes one program and two buffers: the vertices of a batch and the indices of its quads', () => {
        const { gl } = makeWorld(env)

        expect(gl.live()).toMatchObject({ programs: 1, buffers: 2, textures: 0 })
        const sizes = gl
            .buffersMade()
            .map((buffer) => buffer.data.byteLength)
            .sort((a, b) => a - b)
        // 16 383 quads of 4 vertices of 20 bytes, and 16 383 quads of 6 indices of 2 bytes.
        expect(sizes).toEqual([16383 * 6 * 2, 16383 * 4 * 20])
    })

    test('declares the uniforms and the attributes it uses, and enables blending', async () => {
        const { gl } = makeWorld(env)
        await env.settle()

        const program = programOf(gl)
        expect([...program.uniforms].sort()).toEqual(['u_offset', 'u_size', 'u_tex'])
        expect(program.attributes.size).toBe(3)
        expect(gl.enabled.has(GLC.BLEND)).toBe(true)
    })

    test('reads the layout of the vertices as the quads are written: two floats of position, two of texture, four bytes of color', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, root, gl } = makeWorld(env)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark')), 0)
        group.syncFrame()
        await env.settle()

        const pointers = [...gl.pointers.values()].map(({ size, type, normalized, stride, offset }) => ({
            size,
            type,
            normalized,
            stride,
            offset,
        }))
        expect(pointers).toEqual(
            expect.arrayContaining([
                { size: 2, type: GLC.FLOAT, normalized: false, stride: 20, offset: 0 },
                { size: 2, type: GLC.FLOAT, normalized: false, stride: 20, offset: 8 },
                { size: 4, type: GLC.UNSIGNED_BYTE, normalized: true, stride: 20, offset: 16 },
            ]),
        )
        expect(gl.problems).toEqual([])
    })
})

describe('the size of the drawing buffer', () => {
    test('at a pixel ratio of 1 it is the layout size of the canvas, and the projection uses it', async () => {
        const { gl, canvas, stage } = makeWorld(env, { cssWidth: 200, cssHeight: 100 })

        stage.invalidate()
        await env.settle()

        expect([canvas.width, canvas.height]).toEqual([200, 100])
        expect(gl.viewportRect).toEqual([0, 0, 200, 100])
        expect(programOf(gl).uniformValues.get('u_size')).toEqual([200, 100])
    })

    test('at a higher ratio the buffer grows and the projection stays in CSS pixels', async () => {
        env.devicePixelRatio = 2
        const { gl, canvas, stage } = makeWorld(env, { cssWidth: 200, cssHeight: 100 })

        stage.invalidate()
        await env.settle()

        expect([canvas.width, canvas.height]).toEqual([400, 200])
        expect(gl.viewportRect).toEqual([0, 0, 400, 200])
        expect(programOf(gl).uniformValues.get('u_size')).toEqual([200, 100])
    })

    test('rounds a fractional size to whole pixels', async () => {
        env.devicePixelRatio = 1.5
        const { canvas, stage } = makeWorld(env, { cssWidth: 100.5, cssHeight: 50.2 })

        stage.invalidate()
        await env.settle()

        // 100.5 * 1.5 = 150.75 and 50.2 * 1.5 = 75.3.
        expect([canvas.width, canvas.height]).toEqual([151, 75])
    })

    test('the pixelRatio option wins over the ratio of the screen', async () => {
        env.devicePixelRatio = 3
        const canvas = env.createCanvas({ cssWidth: 200, cssHeight: 100 })
        const stage = new WebGLParticleRenderer().createStage(canvas.asElement(), { pixelRatio: 1 })

        stage.invalidate()
        await env.settle()

        expect([canvas.width, canvas.height]).toEqual([200, 100])
    })

    test('reads the ratio of the screen each time it draws: a window moved to another screen is corrected at the next draw', async () => {
        const { canvas, stage } = makeWorld(env, { cssWidth: 200, cssHeight: 100 })
        stage.invalidate()
        await env.settle()
        expect(canvas.width).toBe(200)

        env.devicePixelRatio = 2
        stage.invalidate()
        await env.settle()

        expect([canvas.width, canvas.height]).toEqual([400, 200])
    })

    test('does not set the size when it has not changed: setting it clears the canvas', async () => {
        const { canvas, stage } = makeWorld(env, { cssWidth: 200, cssHeight: 100 })
        stage.invalidate()
        await env.settle()
        const writes = canvas.sizeWrites

        stage.invalidate()
        await env.settle()
        stage.invalidate()
        await env.settle()

        expect(canvas.sizeWrites).toBe(writes)
    })

    test('the viewport is the drawing buffer the browser gave, which can be smaller than asked', async () => {
        env.devicePixelRatio = 2
        const { gl, stage } = makeWorld(env, { cssWidth: 200, cssHeight: 100, gl: { maxDrawingBuffer: 300 } })

        stage.invalidate()
        await env.settle()

        expect(gl.viewportRect).toEqual([0, 0, 300, 200])
        expect(programOf(gl).uniformValues.get('u_size')).toEqual([200, 100])
    })

    test('without a layout size (a canvas that is not laid out), takes the size of the canvas as it is', async () => {
        const canvas = env.createCanvas({ width: 320, height: 240 })
        const stage = new WebGLParticleRenderer().createStage(canvas.asElement())

        stage.invalidate()
        await env.settle()

        expect([canvas.width, canvas.height]).toEqual([320, 240])
        expect(programOf(canvas.gl!).uniformValues.get('u_size')).toEqual([320, 240])
    })

    test('without a layout size and at a higher ratio, keeps the buffer as it is and takes it to be at that ratio, draw after draw', async () => {
        env.devicePixelRatio = 2
        const canvas = env.createCanvas({ width: 320, height: 240 })
        const stage = new WebGLParticleRenderer().createStage(canvas.asElement())

        for (let draw = 0; draw < 3; draw += 1) {
            stage.invalidate()
            await env.settle()
        }

        // Growing it to 640 by 480 would make it 1280 by 960 at the next draw, and so on.
        expect([canvas.width, canvas.height]).toEqual([320, 240])
        expect(canvas.sizeWrites).toBe(0)
        expect(programOf(canvas.gl!).uniformValues.get('u_size')).toEqual([160, 120])
    })

    test('a pixelRatio that is not a positive number is refused', () => {
        const renderer = new WebGLParticleRenderer()

        for (const pixelRatio of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(() => renderer.createStage(env.createCanvas().asElement(), { pixelRatio })).toThrow(/pixelRatio/)
        }
    })

    test('watches the canvas with a ResizeObserver, and a new size is drawn at once, with nothing animating', async () => {
        env.withResizeObserver()
        env.devicePixelRatio = 2
        const { gl, canvas } = makeWorld(env, { cssWidth: 200, cssHeight: 100 })
        await env.settle()
        const clears = gl.clears

        env.resize(canvas, 300, 150)
        await env.settle()

        expect([canvas.width, canvas.height]).toEqual([600, 300])
        expect(gl.clears).toBe(clears + 1)
        expect(programOf(gl).uniformValues.get('u_size')).toEqual([300, 150])
    })

    test('and a ResizeObserver is not needed to work', async () => {
        expect(typeof ResizeObserver).toBe('undefined')
        const { canvas, stage } = makeWorld(env, { cssWidth: 200, cssHeight: 100 })

        stage.invalidate()
        await env.settle()

        expect(canvas.width).toBe(200)
    })
})

describe('a canvas the page gave no CSS size', () => {
    afterEach(() => vi.restoreAllMocks())

    /** A stage over an unstyled canvas with one particle that is synced and drawn `draws` times. */
    async function drawUnstyled(options: { maxCssWidth?: number; pixelRatio?: number } = {}, draws = 60) {
        env.withResizeObserver()
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const canvas = env.createUnstyledCanvas({ maxCssWidth: options.maxCssWidth })
        const renderer = new WebGLParticleRenderer()
        const stage = renderer.createStage(canvas.asElement(), { pixelRatio: options.pixelRatio })
        const root = renderer.createRootNode()
        root.mount(stage)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark'), { x: 100, y: 50 }), 0)
        const widths: number[] = []
        for (let draw = 0; draw < draws; draw += 1) {
            group.syncFrame()
            await env.settle()
            widths.push(canvas.width)
        }
        return { canvas, stage, widths, gl: canvas.gl! }
    }

    test.each([2, 3])(
        'at a pixel ratio of %i the buffer does not feed back into the size: 60 draws, one size',
        async (ratio) => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            env.devicePixelRatio = ratio

            const { canvas, widths, gl } = await drawUnstyled()

            expect(new Set(widths)).toEqual(new Set([300 * ratio]))
            expect([canvas.width, canvas.height]).toEqual([300 * ratio, 150 * ratio])
            expect([canvas.clientWidth, canvas.clientHeight]).toEqual([300, 150])
            expect([canvas.style.width, canvas.style.height]).toEqual(['300px', '150px'])
            expect(programOf(gl).uniformValues.get('u_size')).toEqual([300, 150])
            expect(warn).toHaveBeenCalledTimes(1)
            expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - The canvas has no CSS size/)
        },
    )

    test('with a max-width wider than the canvas, it does not grow to fill it', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        env.devicePixelRatio = 2

        const { canvas, widths } = await drawUnstyled({ maxCssWidth: 1900 })

        expect(new Set(widths)).toEqual(new Set([600]))
        expect(canvas.clientWidth).toBe(300)
    })

    test('at a pixel ratio of 1, or with pixelRatio 1, nothing is written to its style and nothing is said', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        const atOne = await drawUnstyled({}, 10)
        env.devicePixelRatio = 2
        const fixed = await drawUnstyled({ pixelRatio: 1 }, 10)

        for (const { canvas, widths } of [atOne, fixed]) {
            expect(new Set(widths)).toEqual(new Set([300]))
            expect(canvas.style).toEqual({})
        }
        expect(warn).not.toHaveBeenCalled()
    })
})

describe('a canvas the page gave only a CSS width, its height following its proportions', () => {
    afterEach(() => vi.restoreAllMocks())

    test('a height that moves by a pixel of rounding is not fixed, so the canvas keeps its proportions', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        env.withResizeObserver()
        env.devicePixelRatio = 1.25
        const canvas = env.createUnstyledCanvas({ width: 100, height: 50 })
        canvas.style.width = '103px'
        const stage = new WebGLParticleRenderer().createStage(canvas.asElement())

        // Laid out at 103 by 51.5; the buffer becomes 129 by 64, and the rounded height reads 51 instead of 52.
        env.resize(canvas, 103, 51.5)
        await env.settle()
        stage.invalidate()
        await env.settle()

        expect([canvas.width, canvas.height]).toEqual([129, 64])
        expect(canvas.style.height).toBeUndefined()
        expect(warn).not.toHaveBeenCalled()
    })
})

describe('a change of the pixel ratio with nothing animating', () => {
    test('is not watched where the query lists have no addEventListener, and the stage is made all the same', () => {
        const addListener = vi.fn()
        vi.stubGlobal('matchMedia', (media: string) => ({ media, matches: true, addListener }))

        expect(() => makeWorld(env)).not.toThrow()

        expect(addListener).not.toHaveBeenCalled()
    })

    test('is drawn at once at the new ratio, where the page has matchMedia, and the stage watches the next one', async () => {
        env.withMatchMedia()
        const { canvas, stage, gl } = makeWorld(env, { cssWidth: 200, cssHeight: 100 })
        stage.invalidate()
        await env.settle()
        const clears = gl.clears

        env.moveToScreen(2)
        await env.settle()
        expect([canvas.width, canvas.height]).toEqual([400, 200])
        expect(gl.clears).toBe(clears + 1)

        env.moveToScreen(1.5)
        await env.settle()
        expect(canvas.width).toBe(300)
    })

    test('the stage stops watching when it is destroyed, and does not watch when its pixelRatio is fixed', () => {
        env.withMatchMedia()
        const { stage } = makeWorld(env)
        new WebGLParticleRenderer().createStage(env.createCanvas().asElement(), { pixelRatio: 1 })

        expect(env.mediaQueries.filter((list) => list.listeners.size > 0)).toHaveLength(1)
        stage.destroy()
        expect(env.mediaQueries.filter((list) => list.listeners.size > 0)).toHaveLength(0)
    })
})

describe('what a flush draws', () => {
    test('clears to transparent before it draws, and clears when there is nothing to draw', async () => {
        const { gl, stage } = makeWorld(env)

        stage.invalidate()
        await env.settle()

        expect(gl.clears).toBeGreaterThanOrEqual(1)
        expect(gl.clearColorValue).toEqual([0, 0, 0, 0])
        expect(gl.argsOf('clear').at(-1)).toEqual([GLC.COLOR_BUFFER_BIT])
        expect(gl.draws).toEqual([])
    })

    test('draws after the clear, in one go: the quads of the last flush are all of them', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, root, gl } = makeWorld(env)
        const group = root.createParticleGroup(DYNAMIC)
        const spark = renderer.resolveTexture('spark')
        group.addParticle(particle(spark, { x: 10 }), 0)
        group.addParticle(particle(spark, { x: 20 }), 1)
        group.syncFrame()

        await env.settle()

        expect(gl.lastFlushQuads()).toHaveLength(2)
        expect(gl.problems).toEqual([])
    })

    test('uploads only the vertices in use, not the whole buffer of a batch', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, root, gl } = makeWorld(env)
        const group = root.createParticleGroup(DYNAMIC)
        for (let index = 0; index < 100; index += 1) {
            group.addParticle(particle(renderer.resolveTexture('spark'), { x: index }), index)
        }
        group.syncFrame()
        await env.settle()

        const uploads = gl.argsOf('bufferSubData').filter(([target]) => target === GLC.ARRAY_BUFFER)
        expect(uploads.map(([, offset, data]) => [offset, (data as ArrayBufferView).byteLength])).toEqual([
            [0, 100 * 80],
        ])
    })

    test('uses the program, the viewport and the blend state it needs in every flush, not only the first', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, root, gl, stage } = makeWorld(env)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark')), 0)
        group.syncFrame()
        await env.settle()
        gl.reset()

        stage.invalidate()
        await env.settle()

        expect(gl.lastFlushQuads()).toHaveLength(1)
        expect(gl.problems).toEqual([])
        expect(gl.count('clear')).toBe(1)
    })
})

describe('drawing once per task', () => {
    /** A stage with two effects of two groups each, and a way to touch all of them. */
    async function crowded() {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const world = makeWorld(env)
        const spark = world.renderer.resolveTexture('spark')
        const other = world.renderer.createRootNode()
        other.mount(world.stage)
        const groups = [world.root, other].flatMap((node) =>
            [0, 1].map(() => {
                const group = node.createParticleGroup(DYNAMIC)
                group.addParticle(particle(spark), 0)
                return group
            }),
        )
        await env.settle()
        return { ...world, groups, other, spark }
    }

    test('a step that syncs every group of every effect, moves them and changes them draws one frame', async () => {
        const { gl, groups, root, other, spark } = await crowded()
        const clears = gl.clears

        for (const group of groups) group.syncFrame()
        root.x += 1
        other.y += 1
        groups[0].visible = false
        groups[0].visible = true
        groups[1].addParticle(particle(spark), 1)

        expect(gl.clears).toBe(clears)
        await env.settle()
        expect(gl.clears).toBe(clears + 1)
    })

    test('drawing waits for the microtask: nothing is drawn while the task runs, and it is drawn before the next task', async () => {
        const { gl, groups } = await crowded()
        const clears = gl.clears

        groups[0].syncFrame()
        expect(gl.clears).toBe(clears)
        await Promise.resolve()

        expect(gl.clears).toBe(clears + 1)
    })

    test('does not ask for animation frames of its own: it draws in the task that changed something', async () => {
        const { gl, groups } = await crowded()
        const asked = env.rafRequests

        requestAnimationFrame(() => groups.forEach((group) => group.syncFrame()))
        env.frame(16)
        await Promise.resolve()

        // The frame's own request is the only one: the stage added none, and its draw came in the same task as the frame.
        expect(env.rafRequests).toBe(asked + 1)
        expect(env.pendingFrames).toBe(0)
        expect(gl.clears).toBeGreaterThan(0)
    })

    test('a frame of the clock that syncs all the groups is drawn once, before the browser could paint', async () => {
        const { gl, groups } = await crowded()
        const clears = gl.clears
        requestAnimationFrame(() => groups.forEach((group) => group.syncFrame()))

        env.frame(16)
        await Promise.resolve()

        expect(gl.clears).toBe(clears + 1)
        expect(gl.lastFlushQuads()).toHaveLength(4)
    })

    test('a hundred calls of invalidate are one flush', async () => {
        const { gl, stage } = await crowded()
        const clears = gl.clears

        for (let call = 0; call < 100; call += 1) stage.invalidate()
        await env.settle()

        expect(gl.clears).toBe(clears + 1)
    })

    test('two tasks that change things are two flushes', async () => {
        const { gl, groups } = await crowded()
        const clears = gl.clears

        groups[0].syncFrame()
        await env.settle()
        groups[1].syncFrame()
        await env.settle()

        expect(gl.clears).toBe(clears + 2)
    })

    test('when nothing changed, nothing is drawn', async () => {
        const { gl } = await crowded()
        const clears = gl.clears

        await env.settle()
        await env.settle()

        expect(gl.clears).toBe(clears)
    })

    test('a change in an effect that is not mounted draws nothing, on any stage', async () => {
        const { gl, renderer, spark } = await crowded()
        const parked = renderer.createRootNode()
        const group = parked.createParticleGroup(DYNAMIC)
        const clears = gl.clears

        group.addParticle(particle(spark), 0)
        group.syncFrame()
        parked.x = 4
        parked.visible = false
        await env.settle()

        expect(gl.clears).toBe(clears)
    })

    test('two stages draw on their own: a change in one does not draw the other', async () => {
        const { gl, renderer, groups } = await crowded()
        const second = env.createCanvas({ cssWidth: 100, cssHeight: 100 })
        renderer.createStage(second.asElement())
        await env.settle()
        const clears = gl.clears
        const otherClears = second.gl!.clears

        groups[0].syncFrame()
        await env.settle()

        expect(gl.clears).toBe(clears + 1)
        expect(second.gl!.clears).toBe(otherClears)
    })
})

describe('what mounting, moving and unmounting do to the canvas', () => {
    test('mounting an effect that has particles draws it, with no clock running', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, stage, gl } = makeWorld(env)
        const root = renderer.createRootNode()
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark')), 0)
        group.syncFrame()

        root.mount(stage)
        await env.settle()

        expect(gl.lastFlushQuads()).toHaveLength(1)
        expect(env.rafRequests).toBe(0)
    })

    test('unmounting clears the canvas and draws no more of it', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, root, gl } = makeWorld(env)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark')), 0)
        group.syncFrame()
        await env.settle()
        expect(gl.lastFlushQuads()).toHaveLength(1)
        const clears = gl.clears

        root.unmount()
        await env.settle()

        expect(gl.clears).toBe(clears + 1)
        expect(gl.lastFlushQuads()).toEqual([])
    })

    test('moving an effect from a click, between frames, draws it where it now is', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, root, gl } = makeWorld(env)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark')), 0)
        group.syncFrame()
        await env.settle()
        expect(gl.lastFlushDraws()[0].offsetUniform).toEqual([0, 0])

        root.x = 30
        root.y = 40
        await env.settle()

        expect(gl.lastFlushDraws()[0].offsetUniform).toEqual([30, 40])
    })
})

describe('destroying a stage', () => {
    test('gives back everything it made, and the context itself', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, root, gl, stage } = makeWorld(env)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark')), 0)
        group.syncFrame()
        await env.settle()
        expect(gl.live().textures).toBe(1)

        stage.destroy()

        expect(stage.isDestroyed).toBe(true)
        expect(gl.live()).toMatchObject({ programs: 0, buffers: 0, textures: 0 })
        expect(gl.loseExtension.loseContext).toHaveBeenCalledTimes(1)
    })

    test('deletes before it loses the context, so the objects are gone and not merely forgotten', async () => {
        const { gl, stage } = makeWorld(env)
        await env.settle()

        stage.destroy()

        expect(gl.callsWhileLost.filter((call) => call.name.startsWith('delete'))).toEqual([])
    })

    test('is idempotent', () => {
        const { gl, stage } = makeWorld(env)

        stage.destroy()
        expect(() => stage.destroy()).not.toThrow()

        expect(gl.loseExtension.loseContext).toHaveBeenCalledTimes(1)
    })

    test('takes its listeners off the canvas and stops watching it', async () => {
        env.withResizeObserver()
        const { canvas, stage } = makeWorld(env)
        expect(canvas.listenerCount()).toBeGreaterThan(0)

        stage.destroy()

        // Only the one that cancels the loss it started, so the context can come back to a later stage; it goes
        // when the browser announces that loss, in a later task.
        expect(canvas.listenerCount()).toBe(1)
        expect(canvas.listenerCount('webglcontextlost')).toBe(1)
        await env.settle()
        expect(canvas.listenerCount()).toBe(0)
        expect(FakeResizeObserver.instances).toHaveLength(1)
        expect(FakeResizeObserver.instances.every((observer) => observer.disconnected)).toBe(true)
    })

    test('a flush that was waiting does not touch the context after it is gone', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, root, gl, stage } = makeWorld(env)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark')), 0)
        await env.settle()
        group.syncFrame()
        gl.reset()

        stage.destroy()
        await env.settle()

        const drawing = (call: { name: string }): boolean => call.name === 'clear' || call.name === 'drawElements'
        expect(gl.calls.filter(drawing)).toEqual([])
        expect(gl.callsWhileLost.filter(drawing)).toEqual([])
    })

    test('marks the roots mounted on it as destroyed by their host, and lets them go', async () => {
        const { renderer, root, stage } = makeWorld(env)
        const parked = renderer.createRootNode()
        expect(root.hostDestroyed).toBe(false)

        stage.destroy()

        expect(root.hostDestroyed).toBe(true)
        expect(parked.hostDestroyed).toBe(false)
    })

    test('a destroyed stage cannot be mounted on, and a call of invalidate on it does nothing', async () => {
        const { renderer, gl, stage } = makeWorld(env)
        stage.destroy()
        gl.reset()

        expect(() => renderer.createRootNode().mount(stage)).toThrow(Error)
        expect(() => stage.invalidate()).not.toThrow()
        await env.settle()
        expect(gl.calls).toEqual([])
    })

    test('destroying the stage of one canvas leaves another stage drawing', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, stage } = makeWorld(env)
        const secondCanvas = env.createCanvas({ cssWidth: 50, cssHeight: 50 })
        const second = renderer.createStage(secondCanvas.asElement())
        const root = renderer.createRootNode()
        root.mount(second)
        const group = root.createParticleGroup(DYNAMIC)
        group.addParticle(particle(renderer.resolveTexture('spark')), 0)
        group.syncFrame()

        stage.destroy()
        await env.settle()

        expect(second.isDestroyed).toBe(false)
        expect(secondCanvas.gl!.lastFlushQuads()).toHaveLength(1)
    })
})
