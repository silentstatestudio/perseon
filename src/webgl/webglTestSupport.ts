import { vi } from 'vitest'
import { FakeContext2D } from './test2d/support'

/*
 * Doubles for testing the WebGL adapter in Node, where there is no browser: a `WebGLRenderingContext` that
 * records what it is asked to do and keeps what it is given, a `<canvas>` that hands it out, and the few globals
 * the adapter reads (`requestAnimationFrame`, `ResizeObserver`, `devicePixelRatio`, `fetch`, `createImageBitmap`).
 *
 * The context is faithful to WebGL 1 where the adapter goes: blend state, buffers with their contents, programs
 * with the attributes and uniforms their sources declare, textures with what was uploaded to them and how, a
 * draw that decodes the quads it would rasterize, and context loss, after which every object made before is
 * invalid. A method the double does not have throws, so a call the adapter was not expected to make shows up.
 *
 * It imports nothing of the adapter: its own tests (`webglTestSupport.test.ts`) run without it.
 */

/** The WebGL 1 constants the adapter can use, with their real values. */
export const GLC = {
    DEPTH_BUFFER_BIT: 0x0100,
    COLOR_BUFFER_BIT: 0x4000,
    TRIANGLES: 0x0004,
    ZERO: 0,
    ONE: 1,
    SRC_COLOR: 0x0300,
    ONE_MINUS_SRC_COLOR: 0x0301,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    DST_ALPHA: 0x0304,
    ONE_MINUS_DST_ALPHA: 0x0305,
    DST_COLOR: 0x0306,
    ONE_MINUS_DST_COLOR: 0x0307,
    SRC_ALPHA_SATURATE: 0x0308,
    FUNC_ADD: 0x8006,
    FUNC_SUBTRACT: 0x800a,
    FUNC_REVERSE_SUBTRACT: 0x800b,
    BLEND: 0x0be2,
    CULL_FACE: 0x0b44,
    DEPTH_TEST: 0x0b71,
    SCISSOR_TEST: 0x0c11,
    ARRAY_BUFFER: 0x8892,
    ELEMENT_ARRAY_BUFFER: 0x8893,
    STREAM_DRAW: 0x88e0,
    STATIC_DRAW: 0x88e4,
    DYNAMIC_DRAW: 0x88e8,
    BYTE: 0x1400,
    UNSIGNED_BYTE: 0x1401,
    SHORT: 0x1402,
    UNSIGNED_SHORT: 0x1403,
    UNSIGNED_INT: 0x1405,
    FLOAT: 0x1406,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    NEAREST: 0x2600,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    RGBA: 0x1908,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
    FRAGMENT_SHADER: 0x8b30,
    VERTEX_SHADER: 0x8b31,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_VIEWPORT_DIMS: 0x0d3a,
    NO_ERROR: 0,
    CONTEXT_LOST_WEBGL: 0x9242,
} as const

/** The blend factors and equations by value, so a recorded state reads as the names the code uses. */
const BLEND_NAMES = new Map<number, string>(
    (
        [
            'ZERO',
            'ONE',
            'SRC_COLOR',
            'ONE_MINUS_SRC_COLOR',
            'SRC_ALPHA',
            'ONE_MINUS_SRC_ALPHA',
            'DST_ALPHA',
            'ONE_MINUS_DST_ALPHA',
            'DST_COLOR',
            'ONE_MINUS_DST_COLOR',
            'SRC_ALPHA_SATURATE',
            'FUNC_ADD',
            'FUNC_SUBTRACT',
            'FUNC_REVERSE_SUBTRACT',
        ] as const
    ).map((name) => [GLC[name], name]),
)

/** The name of a blend factor or equation value; a number nobody named comes back as text. */
export const blendName = (value: number): string => BLEND_NAMES.get(value) ?? `0x${value.toString(16)}`

/** The blend state a draw ran with, as names: `normal` is `ADD/ADD` with `ONE, ONE_MINUS_SRC_ALPHA` for color and alpha. */
export interface BlendSnapshot {
    /** The equation of the color channels and of alpha. */
    equation: [string, string]
    /** The factors: source color, destination color, source alpha, destination alpha. */
    func: [string, string, string, string]
}

/** The blend state `normal` is drawn with. */
export const NORMAL_BLEND: BlendSnapshot = {
    equation: ['FUNC_ADD', 'FUNC_ADD'],
    func: ['ONE', 'ONE_MINUS_SRC_ALPHA', 'ONE', 'ONE_MINUS_SRC_ALPHA'],
}

/** One vertex of a drawn quad, as the vertex buffer holds it: position, texture coordinates and packed color. */
export interface DecodedVertex {
    x: number
    y: number
    u: number
    v: number
    /** The packed color as written: bytes R, G, B, A from the lowest. */
    color: number
}

/** The four vertices a group of six indices draws. */
export interface DecodedQuad {
    /** Index of its first vertex. */
    base: number
    /** The vertices in the order of the buffer. */
    vertices: DecodedVertex[]
    /** The packed color of the first vertex (all four are checked to agree by `FakeGL.problems`). */
    color: number
}

/** One `drawElements` call, with what it ran with. */
export interface DrawRecord {
    mode: number
    count: number
    type: number
    offset: number
    /** The indices drawn, as the element buffer held them. */
    indices: number[]
    /** The quads the indices make, in the order they are drawn. */
    quads: DecodedQuad[]
    blend: BlendSnapshot
    /** The texture bound when it ran. */
    texture: FakeGLTexture | null
    /** The `u_size` and `u_offset` uniforms of the program in use, if it declares and set them. */
    size: [number, number] | undefined
    offsetUniform: [number, number] | undefined
    /** How many times `clear` had been called when it ran: draws of one flush share it. */
    clears: number
}

/** The bytes of a buffer and what was done to it. */
export class FakeGLObject {
    deleted = false
    constructor(
        readonly kind: 'buffer' | 'texture' | 'program' | 'shader',
        readonly generation: number,
    ) {}
}

/** A buffer: its bytes, and how often it was filled. */
export class FakeGLBuffer extends FakeGLObject {
    data: ArrayBuffer = new ArrayBuffer(0)
    usage = 0
    /** Calls of `bufferData` on it. */
    allocations = 0
    /** Calls of `bufferSubData` on it. */
    subUploads = 0
    constructor(generation: number) {
        super('buffer', generation)
    }
}

/** One `texImage2D` call: what it uploaded and with what pixel-store state. */
export interface TextureUpload {
    source: unknown
    internalformat: number
    format: number
    type: number
    /** `UNPACK_PREMULTIPLY_ALPHA_WEBGL` when it ran. */
    premultiply: boolean
    /** `UNPACK_FLIP_Y_WEBGL` when it ran. */
    flipY: boolean
}

/** A texture: what was uploaded to it and its parameters. */
export class FakeGLTexture extends FakeGLObject {
    uploads: TextureUpload[] = []
    params = new Map<number, number>()
    constructor(generation: number) {
        super('texture', generation)
    }
    /** The last thing uploaded, which is the image the texture shows. */
    get source(): unknown {
        return this.uploads[this.uploads.length - 1]?.source
    }
}

/** A program: its sources' declarations and the uniforms set on it. */
export class FakeGLProgram extends FakeGLObject {
    shaders: FakeGLShader[] = []
    attributes = new Map<string, number>()
    uniforms = new Set<string>()
    uniformValues = new Map<string, number[]>()
    linked = false
    constructor(generation: number) {
        super('program', generation)
    }
}

/** A shader: its source. */
export class FakeGLShader extends FakeGLObject {
    source = ''
    constructor(
        generation: number,
        readonly type: number,
    ) {
        super('shader', generation)
    }
}

/** What `getUniformLocation` hands out. */
interface UniformLocation {
    program: FakeGLProgram
    name: string
}

/** One call recorded on a context. */
export interface CallRecord {
    name: string
    args: unknown[]
}

/** One enabled-or-not vertex attribute, as `vertexAttribPointer` set it. */
export interface AttribPointer {
    size: number
    type: number
    normalized: boolean
    stride: number
    offset: number
    buffer: FakeGLBuffer | null
}

/** The bytes per vertex the adapter writes: x, y, u, v as 32-bit floats, then the packed color. */
export const VERTEX_BYTES = 20

/** The options of the `WebGLRenderingContext` double. */
export interface FakeGLOptions {
    /** `MAX_TEXTURE_SIZE`. Defaults to 4096. */
    maxTextureSize?: number
    /** The most the drawing buffer can be on each side: a larger canvas is clipped to it, as browsers do. Defaults to unlimited. */
    maxDrawingBuffer?: number
    /** Whether shaders fail to compile, as on a driver that rejects them. Defaults to `false`. */
    failCompile?: boolean
}

/**
 * A `WebGLRenderingContext` that records. Everything the adapter is expected to use is here, with the state the
 * real thing would keep; `calls` is every call in order, `draws` every draw already decoded, and `problems` lists
 * what a real context would have reported or drawn nothing for: a draw with no program, a buffer read out of its
 * range, an object used after it was deleted or after the context was lost.
 */
export class FakeGL {
    /** The constants, as a context has them as properties (`gl.ONE`, ...). */
    [constant: string]: unknown
    readonly canvas: FakeCanvas
    readonly maxTextureSize: number
    readonly maxDrawingBuffer: number
    readonly failCompile: boolean
    /** The attributes `getContext` was asked for. */
    attributes: Record<string, unknown> = {}

    calls: CallRecord[] = []
    draws: DrawRecord[] = []
    /** What a real context would have flagged; a test of well-behaved code expects this empty. */
    problems: string[] = []
    /** The objects used after they were deleted or after a context loss. */
    invalidUses: string[] = []

    /** Calls of `clear`, since the context was made (not reset by `reset`). */
    clears = 0
    /** Whether the context is lost. */
    lost = false
    /** Counts the contexts the canvas has had: an object made in an earlier one is invalid in this one. */
    generation = 0
    /** Calls that came while the context was lost, which a real one ignores. */
    callsWhileLost: CallRecord[] = []
    /** Whether the last `webglcontextlost` was cancelled (`preventDefault`), which is what lets a context come back. */
    lossWasPrevented = false
    /** Whether the loss has been announced to the canvas: `loseContext` announces it in a later task, as browsers do. */
    lossAnnounced = false
    /**
     * The errors `WEBGL_lose_context` generated, which a real context reports only as `INVALID_OPERATION`: losing a
     * lost context, or asking for one back that is not lost, or whose loss was not announced and cancelled yet.
     */
    extensionErrors: string[] = []

    // State.
    enabled = new Set<number>()
    equationState: [number, number] = [GLC.FUNC_ADD, GLC.FUNC_ADD]
    blendFactors: [number, number, number, number] = [GLC.ONE, GLC.ZERO, GLC.ONE, GLC.ZERO]
    viewportRect: [number, number, number, number] = [0, 0, 0, 0]
    clearColorValue: [number, number, number, number] = [0, 0, 0, 0]
    currentProgram: FakeGLProgram | null = null
    arrayBuffer: FakeGLBuffer | null = null
    elementBuffer: FakeGLBuffer | null = null
    texture: FakeGLTexture | null = null
    pixelStore = new Map<number, number | boolean>()
    pointers = new Map<number, AttribPointer>()
    enabledAttributes = new Set<number>()

    /** Every object made, with those of earlier contexts and deleted ones, so a leak can be counted. */
    objects: FakeGLObject[] = []

    /**
     * `WEBGL_lose_context`, as the specification has it: `loseContext` loses the context at once and announces
     * the loss in a later task; `restoreContext` brings it back in a later task, and only when it is lost and its
     * loss was announced and cancelled. Otherwise each generates an `INVALID_OPERATION` (`extensionErrors`).
     */
    readonly loseExtension = {
        loseContext: vi.fn(() => this.loseLater()),
        restoreContext: vi.fn(() => this.requestRestore()),
    }

    constructor(canvas: FakeCanvas, options: FakeGLOptions = {}) {
        Object.assign(this, GLC)
        this.canvas = canvas
        this.maxTextureSize = options.maxTextureSize ?? 4096
        this.maxDrawingBuffer = options.maxDrawingBuffer ?? Number.POSITIVE_INFINITY
        this.failCompile = options.failCompile ?? false
    }

    /** The double as the type the adapter is written against. */
    asContext(): WebGLRenderingContext {
        return this as unknown as WebGLRenderingContext
    }

    get drawingBufferWidth(): number {
        return Math.min(this.canvas.width, this.maxDrawingBuffer)
    }

    get drawingBufferHeight(): number {
        return Math.min(this.canvas.height, this.maxDrawingBuffer)
    }

    // ---- What the tests read ----

    /** Forgets the recorded calls, draws and problems; the state stays. */
    reset(): void {
        this.calls = []
        this.draws = []
        this.problems = []
        this.invalidUses = []
        this.callsWhileLost = []
    }

    /** How many calls of `name` there are, or have been since `from` (an index of `calls`). */
    count(name: string, from = 0): number {
        return this.calls.slice(from).filter((call) => call.name === name).length
    }

    /** The arguments of every call of `name`. */
    argsOf(name: string, from = 0): unknown[][] {
        return this.calls
            .slice(from)
            .filter((call) => call.name === name)
            .map((call) => call.args)
    }

    /** The draws of the last flush: those that came after the last `clear`. */
    lastFlushDraws(): DrawRecord[] {
        return this.draws.filter((draw) => draw.clears === this.clears)
    }

    /** The quads of the last flush, in the order they were drawn. */
    lastFlushQuads(): DecodedQuad[] {
        return this.lastFlushDraws().flatMap((draw) => draw.quads)
    }

    /** Every object made in this context that has not been deleted. */
    live(): { buffers: number; textures: number; programs: number; shaders: number } {
        const alive = this.objects.filter((object) => !object.deleted && object.generation === this.generation)
        const of = (kind: FakeGLObject['kind']): number => alive.filter((object) => object.kind === kind).length
        return { buffers: of('buffer'), textures: of('texture'), programs: of('program'), shaders: of('shader') }
    }

    /** Every texture made in any context of the canvas, deleted or not. */
    texturesMade(): FakeGLTexture[] {
        return this.objects.filter((object): object is FakeGLTexture => object instanceof FakeGLTexture)
    }

    /** Every buffer made in any context of the canvas, deleted or not. */
    buffersMade(): FakeGLBuffer[] {
        return this.objects.filter((object): object is FakeGLBuffer => object instanceof FakeGLBuffer)
    }

    /** The blend state now, as names. */
    blendSnapshot(): BlendSnapshot {
        return {
            equation: [blendName(this.equationState[0]), blendName(this.equationState[1])],
            func: this.blendFactors.map(blendName) as BlendSnapshot['func'],
        }
    }

    // ---- Context loss ----

    /** Loses the context: the objects made so far are gone, and the canvas hears `webglcontextlost` at once (a GPU reset, as a test drives it). */
    lose(): void {
        if (this.lost) return
        this.lost = true
        this.announceLoss()
    }

    /** What `loseContext` does: the context is lost now, and the loss is announced in a later task. */
    loseLater(): void {
        if (this.lost) return void this.extensionErrors.push('loseContext: the context is already lost')
        this.lost = true
        this.lossAnnounced = false
        this.lossWasPrevented = false
        setTimeout(() => this.announceLoss(), 0)
    }

    /** Tells the canvas the context is lost, and notes whether the loss was cancelled. */
    announceLoss(): void {
        const event = this.canvas.dispatch('webglcontextlost')
        this.lossWasPrevented = event.defaultPrevented
        this.lossAnnounced = true
    }

    /** What `restoreContext` does: the context comes back in a later task, if it can. */
    requestRestore(): void {
        if (!this.lost) return void this.extensionErrors.push('restoreContext: the context is not lost')
        if (!this.lossAnnounced || !this.lossWasPrevented) {
            return void this.extensionErrors.push('restoreContext: the loss was not announced and cancelled yet')
        }
        setTimeout(() => this.restore(), 0)
    }

    /** Brings a lost context back with a clean state, and the canvas hears `webglcontextrestored`. */
    restore(): void {
        if (!this.lost) return
        this.lost = false
        this.lossAnnounced = false
        this.generation += 1
        this.enabled.clear()
        this.equationState = [GLC.FUNC_ADD, GLC.FUNC_ADD]
        this.blendFactors = [GLC.ONE, GLC.ZERO, GLC.ONE, GLC.ZERO]
        this.currentProgram = null
        this.arrayBuffer = null
        this.elementBuffer = null
        this.texture = null
        this.pixelStore.clear()
        this.pointers.clear()
        this.enabledAttributes.clear()
        this.canvas.dispatch('webglcontextrestored')
    }

    // ---- The context ----

    isContextLost(): boolean {
        return this.lost
    }

    getContextAttributes(): Record<string, unknown> {
        return this.attributes
    }

    getError(): number {
        return this.lost ? GLC.CONTEXT_LOST_WEBGL : GLC.NO_ERROR
    }

    getExtension(name: string): unknown {
        this._log('getExtension', [name])
        // A lost context gives no extension.
        return name === 'WEBGL_lose_context' && !this.lost ? this.loseExtension : null
    }

    getSupportedExtensions(): string[] {
        return ['WEBGL_lose_context']
    }

    getParameter(parameter: number): unknown {
        this._log('getParameter', [parameter])
        if (parameter === GLC.MAX_TEXTURE_SIZE) return this.maxTextureSize
        if (parameter === GLC.MAX_VIEWPORT_DIMS) return new Int32Array([32767, 32767])
        return null
    }

    enable(capability: number): void {
        if (this._log('enable', [capability])) this.enabled.add(capability)
    }

    disable(capability: number): void {
        if (this._log('disable', [capability])) this.enabled.delete(capability)
    }

    depthMask(flag: boolean): void {
        this._log('depthMask', [flag])
    }

    colorMask(r: boolean, g: boolean, b: boolean, a: boolean): void {
        this._log('colorMask', [r, g, b, a])
    }

    scissor(x: number, y: number, width: number, height: number): void {
        this._log('scissor', [x, y, width, height])
    }

    viewport(x: number, y: number, width: number, height: number): void {
        if (this._log('viewport', [x, y, width, height])) this.viewportRect = [x, y, width, height]
    }

    clearColor(r: number, g: number, b: number, a: number): void {
        if (this._log('clearColor', [r, g, b, a])) this.clearColorValue = [r, g, b, a]
    }

    clear(mask: number): void {
        if (!this._log('clear', [mask])) return
        this.clears += 1
    }

    blendFunc(source: number, destination: number): void {
        if (this._log('blendFunc', [source, destination]))
            this.blendFactors = [source, destination, source, destination]
    }

    blendFuncSeparate(srcRGB: number, dstRGB: number, srcA: number, dstA: number): void {
        if (this._log('blendFuncSeparate', [srcRGB, dstRGB, srcA, dstA])) {
            this.blendFactors = [srcRGB, dstRGB, srcA, dstA]
        }
    }

    blendEquation(mode: number): void {
        if (this._log('blendEquation', [mode])) this.equationState = [mode, mode]
    }

    blendEquationSeparate(rgb: number, alpha: number): void {
        if (this._log('blendEquationSeparate', [rgb, alpha])) this.equationState = [rgb, alpha]
    }

    // ---- Shaders and programs ----

    createShader(type: number): FakeGLShader | null {
        if (!this._log('createShader', [type])) return null
        return this._make(new FakeGLShader(this.generation, type))
    }

    shaderSource(shader: FakeGLShader, source: string): void {
        if (this._log('shaderSource', [shader, source])) shader.source = source
    }

    compileShader(shader: FakeGLShader): void {
        this._log('compileShader', [shader])
    }

    getShaderParameter(shader: FakeGLShader, parameter: number): unknown {
        this._log('getShaderParameter', [shader, parameter])
        return parameter === GLC.COMPILE_STATUS ? !this.failCompile : null
    }

    getShaderInfoLog(): string {
        return this.failCompile ? 'ERROR: 0:1: syntax error' : ''
    }

    deleteShader(shader: FakeGLShader | null): void {
        if (this._log('deleteShader', [shader]) && shader) shader.deleted = true
    }

    createProgram(): FakeGLProgram | null {
        if (!this._log('createProgram', [])) return null
        return this._make(new FakeGLProgram(this.generation))
    }

    attachShader(program: FakeGLProgram, shader: FakeGLShader): void {
        if (!this._log('attachShader', [program, shader])) return
        this._check(program, 'attachShader')
        this._check(shader, 'attachShader')
        program.shaders.push(shader)
    }

    linkProgram(program: FakeGLProgram): void {
        if (!this._log('linkProgram', [program])) return
        this._check(program, 'linkProgram')
        program.attributes.clear()
        program.uniforms.clear()
        for (const shader of program.shaders) {
            for (const match of shader.source.matchAll(
                /\battribute\s+(?:(?:lowp|mediump|highp)\s+)?\w+\s+(\w+)\s*;/g,
            )) {
                if (!program.attributes.has(match[1])) program.attributes.set(match[1], program.attributes.size)
            }
            for (const match of shader.source.matchAll(/\buniform\s+(?:(?:lowp|mediump|highp)\s+)?\w+\s+(\w+)\s*;/g)) {
                program.uniforms.add(match[1])
            }
        }
        program.linked = true
    }

    getProgramParameter(program: FakeGLProgram, parameter: number): unknown {
        this._log('getProgramParameter', [program, parameter])
        return parameter === GLC.LINK_STATUS ? program.linked : null
    }

    getProgramInfoLog(): string {
        return ''
    }

    useProgram(program: FakeGLProgram | null): void {
        if (!this._log('useProgram', [program])) return
        this._check(program, 'useProgram')
        this.currentProgram = program
    }

    deleteProgram(program: FakeGLProgram | null): void {
        if (this._log('deleteProgram', [program]) && program) program.deleted = true
    }

    getAttribLocation(program: FakeGLProgram, name: string): number {
        this._log('getAttribLocation', [program, name])
        return program.attributes.get(name) ?? -1
    }

    getUniformLocation(program: FakeGLProgram, name: string): UniformLocation | null {
        this._log('getUniformLocation', [program, name])
        return program.uniforms.has(name) ? { program, name } : null
    }

    uniform1i(location: UniformLocation | null, x: number): void {
        this._setUniform('uniform1i', location, [x])
    }

    uniform1f(location: UniformLocation | null, x: number): void {
        this._setUniform('uniform1f', location, [x])
    }

    uniform2f(location: UniformLocation | null, x: number, y: number): void {
        this._setUniform('uniform2f', location, [x, y])
    }

    uniform2fv(location: UniformLocation | null, values: ArrayLike<number>): void {
        this._setUniform('uniform2fv', location, [values[0], values[1]])
    }

    uniform4f(location: UniformLocation | null, x: number, y: number, z: number, w: number): void {
        this._setUniform('uniform4f', location, [x, y, z, w])
    }

    // ---- Buffers ----

    createBuffer(): FakeGLBuffer | null {
        if (!this._log('createBuffer', [])) return null
        return this._make(new FakeGLBuffer(this.generation))
    }

    bindBuffer(target: number, buffer: FakeGLBuffer | null): void {
        if (!this._log('bindBuffer', [target, buffer])) return
        this._check(buffer, 'bindBuffer')
        if (target === GLC.ARRAY_BUFFER) this.arrayBuffer = buffer
        else if (target === GLC.ELEMENT_ARRAY_BUFFER) this.elementBuffer = buffer
    }

    deleteBuffer(buffer: FakeGLBuffer | null): void {
        if (this._log('deleteBuffer', [buffer]) && buffer) buffer.deleted = true
    }

    bufferData(target: number, sizeOrData: number | ArrayBufferView | ArrayBuffer, usage: number): void {
        if (!this._log('bufferData', [target, sizeOrData, usage])) return
        const buffer = target === GLC.ARRAY_BUFFER ? this.arrayBuffer : this.elementBuffer
        if (!buffer) return void this.problems.push('bufferData with no buffer bound')
        this._check(buffer, 'bufferData')
        buffer.allocations += 1
        buffer.usage = usage
        if (typeof sizeOrData === 'number') buffer.data = new ArrayBuffer(sizeOrData)
        else if (sizeOrData instanceof ArrayBuffer) buffer.data = sizeOrData.slice(0)
        else {
            buffer.data = new ArrayBuffer(sizeOrData.byteLength)
            new Uint8Array(buffer.data).set(
                new Uint8Array(sizeOrData.buffer, sizeOrData.byteOffset, sizeOrData.byteLength),
            )
        }
    }

    bufferSubData(target: number, offset: number, data: ArrayBufferView | ArrayBuffer): void {
        if (!this._log('bufferSubData', [target, offset, data])) return
        const buffer = target === GLC.ARRAY_BUFFER ? this.arrayBuffer : this.elementBuffer
        if (!buffer) return void this.problems.push('bufferSubData with no buffer bound')
        this._check(buffer, 'bufferSubData')
        const bytes =
            data instanceof ArrayBuffer
                ? new Uint8Array(data)
                : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        if (offset < 0 || offset + bytes.byteLength > buffer.data.byteLength) {
            return void this.problems.push(
                `bufferSubData out of range: ${bytes.byteLength} bytes at ${offset} in a buffer of ${buffer.data.byteLength}`,
            )
        }
        buffer.subUploads += 1
        new Uint8Array(buffer.data).set(bytes, offset)
    }

    enableVertexAttribArray(index: number): void {
        if (this._log('enableVertexAttribArray', [index])) this.enabledAttributes.add(index)
    }

    disableVertexAttribArray(index: number): void {
        if (this._log('disableVertexAttribArray', [index])) this.enabledAttributes.delete(index)
    }

    vertexAttribPointer(
        index: number,
        size: number,
        type: number,
        normalized: boolean,
        stride: number,
        offset: number,
    ): void {
        if (!this._log('vertexAttribPointer', [index, size, type, normalized, stride, offset])) return
        this.pointers.set(index, { size, type, normalized, stride, offset, buffer: this.arrayBuffer })
    }

    // ---- Textures ----

    createTexture(): FakeGLTexture | null {
        if (!this._log('createTexture', [])) return null
        return this._make(new FakeGLTexture(this.generation))
    }

    bindTexture(target: number, texture: FakeGLTexture | null): void {
        if (!this._log('bindTexture', [target, texture])) return
        this._check(texture, 'bindTexture')
        this.texture = texture
    }

    deleteTexture(texture: FakeGLTexture | null): void {
        if (!this._log('deleteTexture', [texture]) || !texture) return
        texture.deleted = true
        if (this.texture === texture) this.texture = null
    }

    activeTexture(unit: number): void {
        this._log('activeTexture', [unit])
    }

    pixelStorei(parameter: number, value: number | boolean): void {
        if (this._log('pixelStorei', [parameter, value])) this.pixelStore.set(parameter, value)
    }

    texParameteri(target: number, parameter: number, value: number): void {
        if (!this._log('texParameteri', [target, parameter, value])) return
        if (this.texture) this.texture.params.set(parameter, value)
    }

    generateMipmap(target: number): void {
        this._log('generateMipmap', [target])
    }

    /** Both forms: `(target, level, internalformat, format, type, source)` and the one with a size and a border. */
    texImage2D(...args: unknown[]): void {
        if (!this._log('texImage2D', args)) return
        if (!this.texture) return void this.problems.push('texImage2D with no texture bound')
        this._check(this.texture, 'texImage2D')
        this.texture.uploads.push({
            source: args[args.length - 1],
            internalformat: args[2] as number,
            format: (args.length === 6 ? args[3] : args[6]) as number,
            type: (args.length === 6 ? args[4] : args[7]) as number,
            premultiply: this.pixelStore.get(GLC.UNPACK_PREMULTIPLY_ALPHA_WEBGL) === true,
            flipY: this.pixelStore.get(GLC.UNPACK_FLIP_Y_WEBGL) === true,
        })
    }

    // ---- Drawing ----

    drawElements(mode: number, count: number, type: number, offset: number): void {
        if (!this._log('drawElements', [mode, count, type, offset])) return
        const where = `drawElements #${this.draws.length}`
        const program = this.currentProgram
        const indexBuffer = this.elementBuffer
        const attribute = [...this.enabledAttributes]
            .map((index) => this.pointers.get(index))
            .find((pointer) => pointer?.buffer)
        if (!program) this.problems.push(`${where}: no program in use`)
        if (!indexBuffer) this.problems.push(`${where}: no index buffer bound`)
        if (!attribute) this.problems.push(`${where}: no vertex attribute enabled with a buffer`)
        if (!this.enabled.has(GLC.BLEND)) this.problems.push(`${where}: blending is not enabled`)
        if (!this.texture) this.problems.push(`${where}: no texture bound`)
        if (mode !== GLC.TRIANGLES || type !== GLC.UNSIGNED_SHORT) {
            this.problems.push(`${where}: expected triangles of unsigned short indices`)
        }
        if (!indexBuffer || !attribute?.buffer || type !== GLC.UNSIGNED_SHORT) return

        if (offset % 2 !== 0 || offset + count * 2 > indexBuffer.data.byteLength) {
            this.problems.push(`${where}: reads ${count} indices at byte ${offset} of ${indexBuffer.data.byteLength}`)
            return
        }
        const indices = [...new Uint16Array(indexBuffer.data, offset, count)]
        const vertexBuffer = attribute.buffer
        if (attribute.stride !== VERTEX_BYTES) this.problems.push(`${where}: stride ${attribute.stride}`)
        const highest = indices.reduce((most, index) => Math.max(most, index), -1)
        if ((highest + 1) * VERTEX_BYTES > vertexBuffer.data.byteLength) {
            this.problems.push(`${where}: reads vertex ${highest} of a buffer of ${vertexBuffer.data.byteLength} bytes`)
            return
        }

        const floats = new Float32Array(vertexBuffer.data)
        const words = new Uint32Array(vertexBuffer.data)
        const vertex = (index: number): DecodedVertex => {
            const at = (index * VERTEX_BYTES) / 4
            return { x: floats[at], y: floats[at + 1], u: floats[at + 2], v: floats[at + 3], color: words[at + 4] }
        }
        const quads: DecodedQuad[] = []
        if (count % 6 !== 0) this.problems.push(`${where}: ${count} indices are not whole quads`)
        for (let first = 0; first + 6 <= count; first += 6) {
            const group = indices.slice(first, first + 6)
            const base = Math.min(...group)
            if (new Set(group).size !== 4 || Math.max(...group) !== base + 3 || base % 4 !== 0) {
                this.problems.push(`${where}: indices ${group.join(',')} are not the two triangles of one quad`)
                continue
            }
            const vertices = [0, 1, 2, 3].map((corner) => vertex(base + corner))
            if (vertices.some((each) => each.color !== vertices[0].color)) {
                this.problems.push(`${where}: the corners of quad ${first / 6} have different colors`)
            }
            quads.push({ base, vertices, color: vertices[0].color })
        }

        this.draws.push({
            mode,
            count,
            type,
            offset,
            indices,
            quads,
            blend: this.blendSnapshot(),
            texture: this.texture,
            size: program?.uniformValues.get('u_size') as [number, number] | undefined,
            offsetUniform: program?.uniformValues.get('u_offset') as [number, number] | undefined,
            clears: this.clears,
        })
    }

    // ---- Internals ----

    /** Records a call and says whether it goes through: a lost context ignores everything. */
    protected _log(name: string, args: unknown[]): boolean {
        const call = { name, args }
        if (this.lost) {
            this.callsWhileLost.push(call)
            return false
        }
        this.calls.push(call)
        return true
    }

    protected _make<T extends FakeGLObject>(object: T): T {
        this.objects.push(object)
        return object
    }

    protected _check(object: FakeGLObject | null, call: string): void {
        if (!object) return
        if (object.generation !== this.generation)
            this.invalidUses.push(`${call}: ${object.kind} of an earlier context`)
        else if (object.deleted) this.invalidUses.push(`${call}: deleted ${object.kind}`)
    }

    protected _setUniform(name: string, location: UniformLocation | null, values: number[]): void {
        if (!this._log(name, [location, ...values]) || !location) return
        location.program.uniformValues.set(location.name, values)
    }
}

/** An event as the canvas double dispatches it. */
export interface FakeEvent {
    type: string
    target: unknown
    defaultPrevented: boolean
    preventDefault(): void
}

/**
 * A `<canvas>`: a size, a place to ask for a context, and listeners. It stands for the `HTMLCanvasElement`
 * global too (`instanceof` works), and for a canvas used as the image of an atlas.
 */
export class FakeCanvas {
    readonly tagName = 'CANVAS'
    readonly nodeName = 'CANVAS'
    style: Record<string, string> = {}
    /** Each `getContext` call: the kind asked for and the attributes. */
    contextRequests: Array<{ type: string; attributes: unknown }> = []
    /** Whether `getContext('webgl')` answers with a context; `false` is a browser without WebGL. */
    webglAvailable = true
    /**
     * Whether `getContext('2d')` answers with a context. `false` by default, as for the tests of the WebGL
     * drawer; a test of the Canvas 2D fallback turns it on. A canvas keeps the kind of its first context, as a
     * browser does: once it has a WebGL context it answers no 2D one, and the other way round.
     */
    context2dAvailable = false
    /** The 2D context, made the first time `getContext('2d')` is asked and answered. */
    ctx2d: FakeContext2D | undefined
    /** How often `width` or `height` was set: setting either clears the drawing buffer, so the adapter should not do it for nothing. */
    sizeWrites = 0
    /**
     * Whether the page gave the canvas no CSS size, so it is laid out at its own `width` and `height` in CSS
     * pixels, as a browser does, unless `style.width` or `style.height` says otherwise (and up to `maxCssWidth`,
     * which stands for `max-width`). A change of the attributes then changes the layout size, and the
     * `ResizeObserver`s that watch the canvas hear it in a later task.
     */
    sizedByAttributes = false
    /** The `max-width` of a canvas sized by its attributes, in CSS pixels. */
    maxCssWidth = Number.POSITIVE_INFINITY
    /** Told when the layout size changed by itself (`sizedByAttributes`); the environment delivers it to the observers. */
    onLayoutChange: (() => void) | undefined
    /** The layout size set by the test, for a canvas the page gives a CSS size. */
    protected _clientWidth = 0
    protected _clientHeight = 0
    /** The options its context is made with. */
    glOptions: FakeGLOptions
    /** The context, made the first time `getContext('webgl')` is asked. */
    gl: FakeGL | undefined

    protected _width = 300
    protected _height = 150
    protected readonly _listeners = new Map<string, Set<unknown>>()

    constructor(options: { width?: number; height?: number; gl?: FakeGLOptions } = {}) {
        this._width = options.width ?? 300
        this._height = options.height ?? 150
        this.glOptions = options.gl ?? {}
    }

    get width(): number {
        return this._width
    }

    set width(value: number) {
        const before = [this.clientWidth, this.clientHeight].join()
        this._width = value
        this.sizeWrites += 1
        // Setting the size of a canvas resets the state of its 2D context.
        this.ctx2d?.resetState()
        if (this.sizedByAttributes && [this.clientWidth, this.clientHeight].join() !== before) this.onLayoutChange?.()
    }

    get height(): number {
        return this._height
    }

    set height(value: number) {
        const before = [this.clientWidth, this.clientHeight].join()
        this._height = value
        this.sizeWrites += 1
        this.ctx2d?.resetState()
        if (this.sizedByAttributes && [this.clientWidth, this.clientHeight].join() !== before) this.onLayoutChange?.()
    }

    /** The layout width: the one set by the test, or, sized by its attributes, `style.width` or `width`. */
    get clientWidth(): number {
        if (!this.sizedByAttributes) return this._clientWidth
        if (this.style.width) return parseFloat(this.style.width)
        return Math.min(this._width, this.maxCssWidth)
    }

    set clientWidth(value: number) {
        this._clientWidth = value
    }

    /** The layout height: the one set by the test, or, sized by its attributes, `style.height` or `height`. */
    get clientHeight(): number {
        if (!this.sizedByAttributes) return this._clientHeight
        if (this.style.height) return parseFloat(this.style.height)
        // An image without a CSS height keeps its aspect ratio when its width is capped.
        const width = this.style.width ? parseFloat(this.style.width) : Math.min(this._width, this.maxCssWidth)
        // Rounded to whole pixels, as clientHeight is.
        return this._width > 0 ? Math.round((this._height * width) / this._width) : this._height
    }

    set clientHeight(value: number) {
        this._clientHeight = value
    }

    /** The one context of the canvas (a canvas keeps the one it made: asking again gives the same). */
    getContext(type: '2d', attributes?: unknown): FakeContext2D | null
    getContext(type: string, attributes?: unknown): FakeGL | null
    getContext(type: string, attributes?: unknown): FakeGL | FakeContext2D | null {
        this.contextRequests.push({ type, attributes })
        if (type === '2d') {
            if (!this.context2dAvailable || this.gl) return null
            if (!this.ctx2d) {
                this.ctx2d = new FakeContext2D(this)
                this.ctx2d.attributes = attributes
            }
            return this.ctx2d
        }
        if (type !== 'webgl' || !this.webglAvailable || this.ctx2d) return null
        if (!this.gl) {
            this.gl = new FakeGL(this, this.glOptions)
            this.gl.attributes = { ...(attributes as Record<string, unknown> | undefined) }
        }
        return this.gl
    }

    addEventListener(type: string, listener: unknown): void {
        const set = this._listeners.get(type) ?? new Set()
        set.add(listener)
        this._listeners.set(type, set)
    }

    removeEventListener(type: string, listener: unknown): void {
        this._listeners.get(type)?.delete(listener)
    }

    /** How many listeners there are, of `type` or of any type. */
    listenerCount(type?: string): number {
        if (type !== undefined) return this._listeners.get(type)?.size ?? 0
        return [...this._listeners.values()].reduce((total, set) => total + set.size, 0)
    }

    /** Calls the listeners of `type` with an event, and gives the event back to see whether it was cancelled. */
    dispatch(type: string): FakeEvent {
        const event: FakeEvent = {
            type,
            target: this,
            defaultPrevented: false,
            preventDefault() {
                this.defaultPrevented = true
            },
        }
        for (const listener of [...(this._listeners.get(type) ?? [])]) {
            if (typeof listener === 'function') listener(event)
            else (listener as { handleEvent(event: FakeEvent): void }).handleEvent(event)
        }
        return event
    }

    /** The double as the type the adapter is written against. */
    asElement(): HTMLCanvasElement {
        return this as unknown as HTMLCanvasElement
    }
}

/** An `<img>`: loaded, or not yet, with the `decode()` a browser gives it. It stands for the `HTMLImageElement` global. */
export class FakeImage {
    readonly tagName = 'IMG'
    readonly nodeName = 'IMG'
    readonly naturalWidth: number
    readonly naturalHeight: number
    readonly width: number
    readonly height: number
    complete: boolean
    decode = vi.fn(async (): Promise<void> => {
        this.complete = true
    })

    constructor(width: number, height: number, options: { complete?: boolean } = {}) {
        this.naturalWidth = this.width = width
        this.naturalHeight = this.height = height
        this.complete = options.complete ?? true
    }

    asElement(): HTMLImageElement {
        return this as unknown as HTMLImageElement
    }
}

/** An `ImageBitmap`, which has to be closed. It stands for the `ImageBitmap` global. */
export class FakeImageBitmap {
    readonly width: number
    readonly height: number
    close = vi.fn()

    constructor(width: number, height: number) {
        this.width = width
        this.height = height
    }
}

/** A `ResizeObserver`: the callback and what it watches. */
export class FakeResizeObserver {
    static instances: FakeResizeObserver[] = []
    readonly observed: Array<{ target: unknown; options: unknown }> = []
    disconnected = false

    constructor(readonly callback: (entries: unknown[], observer: FakeResizeObserver) => void) {
        FakeResizeObserver.instances.push(this)
    }

    observe(target: unknown, options?: unknown): void {
        this.observed.push({ target, options })
    }

    unobserve(target: unknown): void {
        const at = this.observed.findIndex((entry) => entry.target === target)
        if (at >= 0) this.observed.splice(at, 1)
    }

    disconnect(): void {
        this.disconnected = true
        this.observed.length = 0
    }
}

/** What `matchMedia` answers: a `(resolution: Ndppx)` query, which matches while `devicePixelRatio` is N. */
export class FakeMediaQueryList {
    readonly listeners = new Set<() => void>()
    matches: boolean

    constructor(
        readonly media: string,
        protected readonly _env: WebGLEnvironment,
    ) {
        this.matches = this._evaluate()
    }

    addEventListener(type: string, listener: () => void): void {
        if (type === 'change') this.listeners.add(listener)
    }

    removeEventListener(type: string, listener: () => void): void {
        if (type === 'change') this.listeners.delete(listener)
    }

    /** Evaluates the query again, and tells the listeners if the answer changed. */
    update(): void {
        const matches = this._evaluate()
        if (matches === this.matches) return
        this.matches = matches
        for (const listener of [...this.listeners]) listener()
    }

    protected _evaluate(): boolean {
        const ratio = /resolution:\s*([\d.]+)dppx/.exec(this.media)?.[1]
        return ratio !== undefined && Number(ratio) === this._env.devicePixelRatio
    }
}

/** What `serve` says a URL answers with. */
export interface Route {
    /** The status. Defaults to 200. */
    status?: number
    /** The size of the image the bytes decode to. Defaults to 64 by 64. */
    width?: number
    height?: number
    /** Holds the answer until this promise settles, so a test controls which of two loads ends first. */
    gate?: Promise<void>
    /** The bytes do not decode: `createImageBitmap` rejects. */
    undecodable?: boolean
}

/**
 * The browser around the adapter: install it before a test and remove it after (`install`, `uninstall`). It
 * stubs `requestAnimationFrame` (a queue the test advances with `frame`), `devicePixelRatio`,
 * `HTMLCanvasElement`, `HTMLImageElement` and `ImageBitmap` (the classes above, so `instanceof` works), `fetch`
 * and `createImageBitmap`. `ResizeObserver` is not there until `withResizeObserver`, so a test can run on a
 * page that has none, as Node does.
 */
export class WebGLEnvironment {
    /** Pending `requestAnimationFrame` callbacks. */
    readonly pending = new Map<number, (time: number) => void>()
    /** Every `requestAnimationFrame` call, and every `cancelAnimationFrame`. */
    rafRequests = 0
    rafCancels = 0
    /** What `fetch` was asked for, and what `createImageBitmap` was given. */
    fetch = vi.fn()
    createImageBitmap = vi.fn()
    /** Every bitmap `createImageBitmap` made. */
    bitmaps: FakeImageBitmap[] = []
    /** Every `matchMedia` answer handed out, once `withMatchMedia` was called. */
    mediaQueries: FakeMediaQueryList[] = []

    protected _nextFrame = 1
    protected _ratio = 1
    protected readonly _routes = new Map<string, Route>()
    protected readonly _blobs = new WeakMap<object, { width: number; height: number; undecodable: boolean }>()

    /** Sets the browser up, empty. */
    install(): void {
        this.mediaQueries = []
        this.pending.clear()
        this._nextFrame = 1
        this.rafRequests = 0
        this.rafCancels = 0
        this.bitmaps = []
        this.mediaQueries = []
        this._routes.clear()
        this._ratio = 1
        FakeResizeObserver.instances = []

        this.fetch = vi.fn(async (input: unknown) => {
            const url = String(input)
            const route = this._routes.get(url) ?? {}
            if (route.gate) await route.gate
            const status = route.status ?? 200
            const blob = this.blob(route.width ?? 64, route.height ?? 64, route.undecodable)
            return { ok: status >= 200 && status < 300, status, statusText: `status ${status}`, blob: async () => blob }
        })
        this.createImageBitmap = vi.fn(async (source: object) => {
            const size = this._blobs.get(source)
            if (!size) throw new TypeError('createImageBitmap: the source is not an image')
            if (size.undecodable) throw new DOMException('The image could not be decoded', 'InvalidStateError')
            const bitmap = new FakeImageBitmap(size.width, size.height)
            this.bitmaps.push(bitmap)
            return bitmap
        })

        vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => {
            this.rafRequests += 1
            const id = this._nextFrame++
            this.pending.set(id, callback)
            return id
        })
        vi.stubGlobal('cancelAnimationFrame', (id: number) => {
            this.rafCancels += 1
            this.pending.delete(id)
        })
        vi.stubGlobal('devicePixelRatio', 1)
        vi.stubGlobal('HTMLCanvasElement', FakeCanvas)
        vi.stubGlobal('HTMLImageElement', FakeImage)
        vi.stubGlobal('ImageBitmap', FakeImageBitmap)
        vi.stubGlobal('fetch', this.fetch)
        vi.stubGlobal('createImageBitmap', this.createImageBitmap)
    }

    /** Takes every stub away. */
    uninstall(): void {
        vi.unstubAllGlobals()
        FakeResizeObserver.instances = []
    }

    /** Gives the page a `ResizeObserver`. Call it before the adapter looks for one. */
    withResizeObserver(): void {
        vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    }

    /** `window.devicePixelRatio`, read by the adapter each time it draws. */
    get devicePixelRatio(): number {
        return this._ratio
    }

    set devicePixelRatio(value: number) {
        this._ratio = value
        vi.stubGlobal('devicePixelRatio', value)
    }

    /** How many animation frames are asked for and not yet run. */
    get pendingFrames(): number {
        return this.pending.size
    }

    /** Runs the animation frames that were pending, with `time` as the timestamp, as a browser does at the start of a frame. */
    frame(time: number): void {
        const callbacks = [...this.pending.values()]
        this.pending.clear()
        for (const callback of callbacks) callback(time)
    }

    /** Lets everything queued run, microtasks included: for what the adapter does by itself after a change. */
    settle(): Promise<void> {
        return new Promise((resolve) => setTimeout(resolve, 0))
    }

    /** A canvas for the adapter, with the layout size given. */
    createCanvas(
        options: { width?: number; height?: number; cssWidth?: number; cssHeight?: number; gl?: FakeGLOptions } = {},
    ): FakeCanvas {
        const canvas = new FakeCanvas(options)
        canvas.clientWidth = options.cssWidth ?? 0
        canvas.clientHeight = options.cssHeight ?? 0
        return canvas
    }

    /**
     * A canvas in the document with no CSS size, laid out at its own attributes (300 by 150 unless given), as
     * `document.createElement('canvas')` is. `maxCssWidth` stands for a `max-width` of the page. Its observers hear
     * a change of its layout size in a later task, as a browser delivers them before it paints.
     */
    createUnstyledCanvas(options: { width?: number; height?: number; maxCssWidth?: number } = {}): FakeCanvas {
        const canvas = new FakeCanvas(options)
        canvas.sizedByAttributes = true
        if (options.maxCssWidth !== undefined) canvas.maxCssWidth = options.maxCssWidth
        canvas.onLayoutChange = () => {
            setTimeout(() => this.resize(canvas, canvas.clientWidth, canvas.clientHeight), 0)
        }
        return canvas
    }

    /** Gives the page `matchMedia`, which answers the `(resolution: Ndppx)` queries a stage watches. */
    withMatchMedia(): void {
        vi.stubGlobal('matchMedia', (query: string) => {
            const list = new FakeMediaQueryList(query, this)
            this.mediaQueries.push(list)
            return list
        })
    }

    /** Moves the window to a screen of another pixel ratio: `devicePixelRatio` changes, and the queries that no longer match say so. */
    moveToScreen(ratio: number): void {
        this.devicePixelRatio = ratio
        for (const list of [...this.mediaQueries]) list.update()
    }

    /** Tells every `ResizeObserver` that watches `canvas` that its layout size is now `width` by `height`. */
    resize(canvas: FakeCanvas, width: number, height: number): void {
        canvas.clientWidth = width
        canvas.clientHeight = height
        for (const observer of FakeResizeObserver.instances) {
            if (!observer.observed.some((entry) => entry.target === canvas)) continue
            const entry = {
                target: canvas,
                contentRect: { width, height },
                contentBoxSize: [{ inlineSize: width, blockSize: height }],
                borderBoxSize: [{ inlineSize: width, blockSize: height }],
                devicePixelContentBoxSize: [{ inlineSize: width, blockSize: height }],
            }
            observer.callback([entry], observer)
        }
    }

    /** Says what `fetch(url)` answers with. */
    serve(url: string, route: Route): void {
        this._routes.set(url, route)
    }

    /** A `Blob` that `createImageBitmap` decodes to an image of this size. */
    blob(width: number, height: number, undecodable = false): Blob {
        const blob = new Blob(['image'], { type: 'image/png' })
        this._blobs.set(blob, { width, height, undecodable })
        return blob
    }
}
