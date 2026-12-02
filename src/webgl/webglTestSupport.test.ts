import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
    FakeCanvas,
    FakeGL,
    FakeImage,
    GLC,
    NORMAL_BLEND,
    VERTEX_BYTES,
    WebGLEnvironment,
    blendName,
} from './webglTestSupport'

/**
 * The doubles the tests of the WebGL adapter stand on. A test that passes against a double that is wrong proves
 * nothing, so what the doubles promise (the state they keep, the quads they decode, the loss they simulate) is
 * checked here, without the adapter.
 */
const env = new WebGLEnvironment()
beforeEach(() => env.install())
afterEach(() => env.uninstall())

const VERTEX_SOURCE =
    'attribute vec2 a_position;\nattribute vec2 a_uv;\nattribute vec4 a_color;\nuniform vec2 u_size;\nuniform vec2 u_offset;\n'
const FRAGMENT_SOURCE = 'precision mediump float;\nuniform sampler2D u_tex;\n'

/** A context with a linked program, a vertex buffer of `quads` quads, the standard indices and a texture, ready to draw. */
function readyToDraw(quads = 2): { gl: FakeGL; canvas: FakeCanvas; vertices: Float32Array; words: Uint32Array } {
    const canvas = env.createCanvas()
    const gl = canvas.getContext('webgl') as FakeGL
    gl.enable(GLC.BLEND)
    const vertexShader = gl.createShader(GLC.VERTEX_SHADER)!
    gl.shaderSource(vertexShader, VERTEX_SOURCE)
    const fragmentShader = gl.createShader(GLC.FRAGMENT_SHADER)!
    gl.shaderSource(fragmentShader, FRAGMENT_SOURCE)
    const program = gl.createProgram()!
    gl.attachShader(program, vertexShader)
    gl.attachShader(program, fragmentShader)
    gl.linkProgram(program)
    gl.useProgram(program)

    const vertexBuffer = gl.createBuffer()!
    gl.bindBuffer(GLC.ARRAY_BUFFER, vertexBuffer)
    gl.bufferData(GLC.ARRAY_BUFFER, quads * 4 * VERTEX_BYTES, GLC.DYNAMIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, GLC.FLOAT, false, VERTEX_BYTES, 0)
    const indices = new Uint16Array(quads * 6)
    for (let quad = 0; quad < quads; quad += 1)
        indices.set(
            [0, 1, 2, 0, 2, 3].map((n) => n + quad * 4),
            quad * 6,
        )
    const indexBuffer = gl.createBuffer()!
    gl.bindBuffer(GLC.ELEMENT_ARRAY_BUFFER, indexBuffer)
    gl.bufferData(GLC.ELEMENT_ARRAY_BUFFER, indices, GLC.STATIC_DRAW)
    const texture = gl.createTexture()!
    gl.bindTexture(GLC.TEXTURE_2D, texture)

    const data = new ArrayBuffer(quads * 4 * VERTEX_BYTES)
    return { gl, canvas, vertices: new Float32Array(data), words: new Uint32Array(data) }
}

describe('the WebGL context double', () => {
    test('has the constants as properties, with their real values', () => {
        const gl = env.createCanvas().getContext('webgl') as FakeGL

        expect(gl.ONE).toBe(1)
        expect(gl.ONE_MINUS_SRC_ALPHA).toBe(0x303)
        expect(gl.FUNC_REVERSE_SUBTRACT).toBe(0x800b)
        expect(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL).toBe(37441)
        expect(blendName(GLC.DST_COLOR)).toBe('DST_COLOR')
    })

    test('keeps the blend state, and normalizes the plain and the separate forms to one', () => {
        const gl = env.createCanvas().getContext('webgl') as FakeGL

        gl.blendFunc(GLC.ONE, GLC.ONE_MINUS_SRC_ALPHA)
        gl.blendEquation(GLC.FUNC_ADD)
        expect(gl.blendSnapshot()).toEqual(NORMAL_BLEND)

        gl.blendFuncSeparate(GLC.DST_COLOR, GLC.ONE_MINUS_SRC_ALPHA, GLC.ONE, GLC.ONE_MINUS_SRC_ALPHA)
        gl.blendEquationSeparate(GLC.FUNC_REVERSE_SUBTRACT, GLC.FUNC_ADD)
        expect(gl.blendSnapshot()).toEqual({
            equation: ['FUNC_REVERSE_SUBTRACT', 'FUNC_ADD'],
            func: ['DST_COLOR', 'ONE_MINUS_SRC_ALPHA', 'ONE', 'ONE_MINUS_SRC_ALPHA'],
        })
        expect(gl.count('blendFuncSeparate')).toBe(1)
    })

    test('keeps what is written to a buffer, whole or in part, and flags a write past its end', () => {
        const gl = env.createCanvas().getContext('webgl') as FakeGL
        const buffer = gl.createBuffer()!
        gl.bindBuffer(GLC.ARRAY_BUFFER, buffer)
        gl.bufferData(GLC.ARRAY_BUFFER, 16, GLC.DYNAMIC_DRAW)

        gl.bufferSubData(GLC.ARRAY_BUFFER, 4, new Uint8Array([1, 2, 3, 4]))

        expect([...new Uint8Array(buffer.data)]).toEqual([0, 0, 0, 0, 1, 2, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0])
        expect(buffer.subUploads).toBe(1)
        expect(gl.problems).toEqual([])
        gl.bufferSubData(GLC.ARRAY_BUFFER, 14, new Uint8Array([1, 2, 3, 4]))
        expect(gl.problems).toHaveLength(1)
    })

    test('finds the attributes and uniforms a linked program declares, and none it does not', () => {
        const { gl } = readyToDraw()
        const program = gl.currentProgram!

        expect(gl.getAttribLocation(program, 'a_position')).toBe(0)
        expect(gl.getAttribLocation(program, 'a_color')).toBe(2)
        expect(gl.getAttribLocation(program, 'a_missing')).toBe(-1)
        expect(gl.getUniformLocation(program, 'u_size')).not.toBeNull()
        expect(gl.getUniformLocation(program, 'u_tex')).not.toBeNull()
        expect(gl.getUniformLocation(program, 'u_missing')).toBeNull()
    })

    test('records a texture upload with the pixel-store state it ran under', () => {
        const { gl } = readyToDraw()
        const image = new FakeImage(8, 8)

        gl.pixelStorei(GLC.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
        gl.texImage2D(GLC.TEXTURE_2D, 0, GLC.RGBA, GLC.RGBA, GLC.UNSIGNED_BYTE, image)
        gl.pixelStorei(GLC.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
        gl.texImage2D(GLC.TEXTURE_2D, 0, GLC.RGBA, GLC.RGBA, GLC.UNSIGNED_BYTE, image)

        expect(gl.texture!.uploads.map((upload) => upload.premultiply)).toEqual([true, false])
        expect(gl.texture!.source).toBe(image)
    })

    test('decodes the quads a draw makes, from the bytes and the indices, in the order of the indices', () => {
        const { gl, vertices, words } = readyToDraw(2)
        // Quad 0 at x 0..1, quad 1 at x 10..11; their colors differ.
        const corners = [
            [0, 0, 0, 0],
            [1, 0, 1, 0],
            [1, 1, 1, 1],
            [0, 1, 0, 1],
        ]
        for (let quad = 0; quad < 2; quad += 1) {
            corners.forEach(([x, y, u, v], corner) => {
                const at = ((quad * 4 + corner) * VERTEX_BYTES) / 4
                vertices.set([x + quad * 10, y, u, v], at)
                words[at + 4] = quad === 0 ? 0xff0000ff : 0x80402010
            })
        }
        gl.bufferSubData(GLC.ARRAY_BUFFER, 0, vertices)
        const program = gl.currentProgram!
        gl.uniform2f(gl.getUniformLocation(program, 'u_size'), 300, 150)
        gl.uniform2f(gl.getUniformLocation(program, 'u_offset'), 5, 6)
        gl.clear(GLC.COLOR_BUFFER_BIT)

        gl.drawElements(GLC.TRIANGLES, 12, GLC.UNSIGNED_SHORT, 0)

        expect(gl.problems).toEqual([])
        const [draw] = gl.draws
        expect(draw.quads).toHaveLength(2)
        expect(draw.quads[1].vertices[0]).toMatchObject({ x: 10, y: 0, u: 0, v: 0 })
        expect(draw.quads.map((quad) => quad.color)).toEqual([0xff0000ff, 0x80402010])
        expect(draw.size).toEqual([300, 150])
        expect(draw.offsetUniform).toEqual([5, 6])
        expect(draw.blend).toEqual({ equation: ['FUNC_ADD', 'FUNC_ADD'], func: ['ONE', 'ZERO', 'ONE', 'ZERO'] })
        expect(gl.lastFlushQuads()).toHaveLength(2)
    })

    test('draws a range of the indices, which is how a batch starts in the middle', () => {
        const { gl, vertices } = readyToDraw(2)
        gl.bufferSubData(GLC.ARRAY_BUFFER, 0, vertices)

        gl.drawElements(GLC.TRIANGLES, 6, GLC.UNSIGNED_SHORT, 12)

        expect(gl.problems).toEqual([])
        expect(gl.draws[0].quads.map((quad) => quad.base)).toEqual([4])
    })

    test('flags what a real context would not draw: no program, no texture, blending off, reading past the buffers', () => {
        const { gl } = readyToDraw(1)
        gl.useProgram(null)
        gl.bindTexture(GLC.TEXTURE_2D, null)
        gl.disable(GLC.BLEND)

        gl.drawElements(GLC.TRIANGLES, 12, GLC.UNSIGNED_SHORT, 0)

        expect(gl.problems.some((problem) => /no program/.test(problem))).toBe(true)
        expect(gl.problems.some((problem) => /no texture/.test(problem))).toBe(true)
        expect(gl.problems.some((problem) => /blending/.test(problem))).toBe(true)
        expect(gl.problems.some((problem) => /reads 12 indices/.test(problem))).toBe(true)
        expect(gl.draws).toEqual([])
    })

    test('flags indices that are not the two triangles of one quad', () => {
        const { gl, vertices } = readyToDraw(2)
        gl.bufferSubData(GLC.ARRAY_BUFFER, 0, vertices)

        gl.drawElements(GLC.TRIANGLES, 6, GLC.UNSIGNED_SHORT, 6)

        expect(gl.problems.some((problem) => /not the two triangles/.test(problem))).toBe(true)
    })

    test('counts what is alive, so a leak shows', () => {
        const { gl } = readyToDraw()

        expect(gl.live()).toEqual({ buffers: 2, textures: 1, programs: 1, shaders: 2 })
        gl.deleteTexture(gl.texture)
        gl.deleteProgram(gl.currentProgram)
        expect(gl.live()).toEqual({ buffers: 2, textures: 0, programs: 0, shaders: 2 })
    })

    test('ignores calls while lost, and keeps them apart', () => {
        const { gl } = readyToDraw()
        gl.reset()

        gl.lose()
        gl.enable(GLC.DEPTH_TEST)
        gl.clear(GLC.COLOR_BUFFER_BIT)

        expect(gl.isContextLost()).toBe(true)
        expect(gl.calls).toEqual([])
        expect(gl.callsWhileLost.map((call) => call.name)).toEqual(['enable', 'clear'])
        expect(gl.clears).toBe(0)
    })

    test('tells the canvas of the loss, says whether it was cancelled, and brings the context back clean', () => {
        const { gl, canvas } = readyToDraw()
        const lost = vi.fn((event: { preventDefault(): void }) => event.preventDefault())
        const restored = vi.fn()
        canvas.addEventListener('webglcontextlost', lost)
        canvas.addEventListener('webglcontextrestored', restored)

        gl.lose()

        expect(lost).toHaveBeenCalledTimes(1)
        expect(gl.lossWasPrevented).toBe(true)
        gl.restore()
        expect(restored).toHaveBeenCalledTimes(1)
        expect(gl.isContextLost()).toBe(false)
        expect(gl.currentProgram).toBeNull()
        expect(gl.enabled.has(GLC.BLEND)).toBe(false)
        expect(gl.live()).toEqual({ buffers: 0, textures: 0, programs: 0, shaders: 0 })
    })

    test('flags an object of an earlier context used after the context came back, and a deleted one', () => {
        const { gl } = readyToDraw()
        const oldProgram = gl.currentProgram
        const oldTexture = gl.texture!
        gl.lose()
        gl.restore()

        gl.useProgram(oldProgram)
        gl.bindTexture(GLC.TEXTURE_2D, oldTexture)

        expect(gl.invalidUses).toEqual([
            'useProgram: program of an earlier context',
            'bindTexture: texture of an earlier context',
        ])

        const fresh = gl.createTexture()!
        gl.deleteTexture(fresh)
        gl.bindTexture(GLC.TEXTURE_2D, fresh)
        expect(gl.invalidUses[2]).toBe('bindTexture: deleted texture')
    })

    test('answers WEBGL_lose_context, and no other extension', () => {
        const gl = env.createCanvas().getContext('webgl') as FakeGL

        const extension = gl.getExtension('WEBGL_lose_context') as { loseContext(): void }
        expect(gl.getExtension('OES_element_index_uint')).toBeNull()
        extension.loseContext()

        expect(gl.isContextLost()).toBe(true)
    })

    test('loseContext loses at once and announces the loss in a later task; a lost context gives no extension', async () => {
        const canvas = env.createCanvas()
        const gl = canvas.getContext('webgl') as FakeGL
        const lost = vi.fn((event: { preventDefault(): void }) => event.preventDefault())
        canvas.addEventListener('webglcontextlost', lost)

        gl.loseExtension.loseContext()

        expect(gl.isContextLost()).toBe(true)
        expect(lost).not.toHaveBeenCalled()
        expect(gl.getExtension('WEBGL_lose_context')).toBeNull()
        await env.settle()
        expect(lost).toHaveBeenCalledTimes(1)
        expect([gl.lossAnnounced, gl.lossWasPrevented]).toEqual([true, true])
    })

    test('restoreContext fails unless the context is lost and its loss was announced and cancelled, and restores in a later task', async () => {
        const canvas = env.createCanvas()
        const gl = canvas.getContext('webgl') as FakeGL
        const restored = vi.fn()
        canvas.addEventListener('webglcontextrestored', restored)

        gl.loseExtension.restoreContext()
        expect(gl.extensionErrors).toHaveLength(1)

        gl.loseExtension.loseContext()
        gl.loseExtension.restoreContext()
        expect(gl.extensionErrors).toHaveLength(2)
        await env.settle()
        // Announced, but nobody cancelled it.
        gl.loseExtension.restoreContext()
        expect(gl.extensionErrors).toHaveLength(3)

        canvas.addEventListener('webglcontextlost', (event: { preventDefault(): void }) => event.preventDefault())
        gl.restore()
        gl.loseExtension.loseContext()
        await env.settle()
        gl.loseExtension.restoreContext()
        expect(gl.isContextLost()).toBe(true)
        await env.settle()
        expect(gl.isContextLost()).toBe(false)
        expect(restored).toHaveBeenCalledTimes(2)
        expect(gl.extensionErrors).toHaveLength(3)
    })

    test('shaders fail to compile when asked to, with a log', () => {
        const gl = env.createCanvas({ gl: { failCompile: true } }).getContext('webgl') as FakeGL
        const shader = gl.createShader(GLC.VERTEX_SHADER)!

        gl.compileShader(shader)

        expect(gl.getShaderParameter(shader, GLC.COMPILE_STATUS)).toBe(false)
        expect(gl.getShaderInfoLog()).not.toBe('')
    })

    test('clips the drawing buffer to the most the context allows', () => {
        const canvas = env.createCanvas({ gl: { maxDrawingBuffer: 1000 } })
        const gl = canvas.getContext('webgl') as FakeGL
        canvas.width = 3000
        canvas.height = 500

        expect([gl.drawingBufferWidth, gl.drawingBufferHeight]).toEqual([1000, 500])
    })

    test('throws on a method it does not have, so an unexpected call shows', () => {
        const gl = env.createCanvas().getContext('webgl') as FakeGL

        expect(() => (gl as unknown as { drawArraysInstanced(): void }).drawArraysInstanced()).toThrow(TypeError)
    })
})

describe('the canvas double', () => {
    test('answers a context for webgl, the same one every time, and none for another kind', () => {
        const canvas = env.createCanvas()

        const gl = canvas.getContext('webgl', { alpha: true })

        expect(gl).toBeInstanceOf(FakeGL)
        expect(canvas.getContext('webgl')).toBe(gl)
        expect(gl?.attributes).toEqual({ alpha: true })
        expect(canvas.getContext('webgl2')).toBeNull()
        expect(canvas.getContext('2d')).toBeNull()
        expect(canvas.contextRequests.map((request) => request.type)).toEqual(['webgl', 'webgl', 'webgl2', '2d'])
    })

    test('answers none when there is no WebGL', () => {
        const canvas = env.createCanvas()
        canvas.webglAvailable = false

        expect(canvas.getContext('webgl')).toBeNull()
    })

    test('counts the writes of its size, and defaults to the 300 by 150 of a real canvas', () => {
        const canvas = env.createCanvas()
        expect([canvas.width, canvas.height]).toEqual([300, 150])

        canvas.width = 10
        canvas.height = 20

        expect([canvas.width, canvas.height, canvas.sizeWrites]).toEqual([10, 20, 2])
    })

    test('keeps listeners, calls them with a cancellable event, and drops them', () => {
        const canvas = env.createCanvas()
        const listener = vi.fn((event: { preventDefault(): void }) => event.preventDefault())
        canvas.addEventListener('webglcontextlost', listener)
        canvas.addEventListener('webglcontextrestored', () => undefined)
        expect(canvas.listenerCount()).toBe(2)

        const event = canvas.dispatch('webglcontextlost')

        expect(listener).toHaveBeenCalledTimes(1)
        expect(event.defaultPrevented).toBe(true)
        canvas.removeEventListener('webglcontextlost', listener)
        expect(canvas.listenerCount('webglcontextlost')).toBe(0)
        expect(canvas.dispatch('webglcontextlost').defaultPrevented).toBe(false)
    })

    test('stands for the HTMLCanvasElement and HTMLImageElement of the page', () => {
        expect(env.createCanvas()).toBeInstanceOf(HTMLCanvasElement)
        expect(new FakeImage(1, 1)).toBeInstanceOf(HTMLImageElement)
    })
})

describe('the browser double', () => {
    test('queues animation frames and runs them with the timestamp, once', () => {
        const seen: number[] = []
        requestAnimationFrame((time) => seen.push(time))
        requestAnimationFrame((time) => seen.push(time * 2))
        expect(env.pendingFrames).toBe(2)

        env.frame(10)
        env.frame(20)

        expect(seen).toEqual([10, 20])
        expect(env.pendingFrames).toBe(0)
        expect(env.rafRequests).toBe(2)
    })

    test('cancels a frame, and a frame asked for while running waits for the next', () => {
        const seen: string[] = []
        const id = requestAnimationFrame(() => seen.push('cancelled'))
        cancelAnimationFrame(id)
        requestAnimationFrame(() => {
            seen.push('first')
            requestAnimationFrame(() => seen.push('second'))
        })

        env.frame(1)
        expect(seen).toEqual(['first'])
        env.frame(2)

        expect(seen).toEqual(['first', 'second'])
        expect(env.rafCancels).toBe(1)
    })

    test('has no ResizeObserver until asked, and then reports a size to whoever watches the canvas', () => {
        expect(typeof ResizeObserver).toBe('undefined')
        env.withResizeObserver()
        const canvas = env.createCanvas()
        const callback = vi.fn()
        const observer = new ResizeObserver(callback)
        observer.observe(canvas as unknown as Element)

        env.resize(canvas, 200, 100)

        expect([canvas.clientWidth, canvas.clientHeight]).toEqual([200, 100])
        expect(callback).toHaveBeenCalledTimes(1)
        const [entries] = callback.mock.calls[0] as [Array<{ contentRect: { width: number; height: number } }>]
        expect(entries[0].contentRect).toEqual({ width: 200, height: 100 })
        expect(devicePixelRatio).toBe(1)
        env.devicePixelRatio = 2
        expect(devicePixelRatio).toBe(2)
    })

    test('serves an image by URL: a blob of the size the route says, or a failure, or nothing until it is let go', async () => {
        env.serve('/a.png', { width: 32, height: 16 })
        env.serve('/missing.png', { status: 404 })

        const ok = (await fetch('/a.png')) as Response
        const missing = (await fetch('/missing.png')) as Response
        const bitmap = (await createImageBitmap(await ok.blob(), { premultiplyAlpha: 'premultiply' })) as unknown as {
            width: number
            height: number
        }

        expect([ok.ok, missing.ok, missing.status]).toEqual([true, false, 404])
        expect([bitmap.width, bitmap.height]).toEqual([32, 16])
        expect(env.bitmaps).toHaveLength(1)

        let release!: () => void
        env.serve('/slow.png', { gate: new Promise<void>((resolve) => (release = resolve)) })
        let answered = false
        const slow = fetch('/slow.png').then(() => (answered = true))
        await env.settle()
        expect(answered).toBe(false)
        release()
        await slow
        expect(answered).toBe(true)
    })

    test('does not decode a blob it did not make, nor one served as undecodable', async () => {
        env.serve('/bad.png', { undecodable: true })

        await expect(createImageBitmap(new Blob(['x']))).rejects.toThrow(TypeError)
        const response = (await fetch('/bad.png')) as Response
        await expect(createImageBitmap(await response.blob())).rejects.toThrow()
    })

    test('an image of the page can still be loading, and decodes on request', async () => {
        const image = new FakeImage(4, 4, { complete: false })

        await image.decode()

        expect(image.complete).toBe(true)
        expect(image.decode).toHaveBeenCalledTimes(1)
    })

    test('settle lets the microtasks queued run', async () => {
        const order: string[] = []
        queueMicrotask(() => order.push('microtask'))

        await env.settle()

        expect(order).toEqual(['microtask'])
    })
})
