/**
 * The GPU side of a stage: one program, one vertex buffer the size of a batch, and the indices of a batch of
 * quads. A stage makes them when its context is ready and again after the context comes back from a loss.
 */

/**
 * Quads per batch: one upload and one draw each. Not 16 384: that batch would use the vertex index 65 535, which a
 * WebGL 2 context always reads as "restart the primitive" and so drops the last triangle. With WebGL 1 it would
 * not bite, but the limit keeps a later move to WebGL 2 from breaking anything.
 */
export const BATCH_QUADS = 16383
/** Bytes per vertex: x, y, u, v as 32-bit floats, then the color as four bytes. */
export const VERTEX_BYTES = 20

/**
 * The quad's corners come from the CPU in local coordinates; the node's position and the canvas size are uniforms.
 * The color comes as the tint and the alpha, and is premultiplied here, as PixiJS 8 does.
 */
const VERTEX_SHADER = `
attribute vec2 a_position;
attribute vec2 a_uv;
attribute vec4 a_color;
uniform vec2 u_size;
uniform vec2 u_offset;
varying vec2 v_uv;
varying vec4 v_color;
void main() {
    v_uv = a_uv;
    v_color = vec4(a_color.rgb * a_color.a, a_color.a);
    vec2 clip = (a_position + u_offset) / u_size * 2.0 - 1.0;
    gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`

/** High precision where the device has it: medium precision cannot address every texel of a 4096 pixel atlas. */
const FRAGMENT_SHADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_tex;
varying vec2 v_uv;
varying vec4 v_color;
void main() {
    gl_FragColor = texture2D(u_tex, v_uv) * v_color;
}`

/** What a stage draws with, made in one context. */
export interface GLResources {
    /** The program. */
    readonly program: WebGLProgram
    /** The vertices of one batch, rewritten for each. */
    readonly vertices: WebGLBuffer
    /** The indices of a full batch, written once. */
    readonly indices: WebGLBuffer
    /** The location of the position attribute. */
    readonly position: number
    /** The location of the texture coordinates attribute. */
    readonly uv: number
    /** The location of the color attribute. */
    readonly color: number
    /** The uniform of the CSS size of the canvas, set once per draw of the stage. */
    readonly size: WebGLUniformLocation | null
    /** The uniform of the position of the node a group is under, set once per group. */
    readonly offset: WebGLUniformLocation | null
    /** The largest image the context takes as a texture. */
    readonly maxTextureSize: number
}

/** The indices of a batch: two triangles per quad, built once for the module. */
let batchIndices: Uint16Array | undefined

const indicesOfABatch = (): Uint16Array => {
    if (batchIndices) return batchIndices
    const indices = new Uint16Array(BATCH_QUADS * 6)
    for (let quad = 0, at = 0, vertex = 0; quad < BATCH_QUADS; quad++, at += 6, vertex += 4) {
        // Corners: 0 top left, 1 top right, 2 bottom left, 3 bottom right.
        indices[at] = vertex
        indices[at + 1] = vertex + 1
        indices[at + 2] = vertex + 2
        indices[at + 3] = vertex + 1
        indices[at + 4] = vertex + 3
        indices[at + 5] = vertex + 2
    }
    batchIndices = indices
    return indices
}

function compile(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
    const shader = gl.createShader(type)
    if (shader === null) return null
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        const log = gl.getShaderInfoLog(shader)
        gl.deleteShader(shader)
        throw new Error(`Perseon - the WebGL shader of the stage did not compile: ${log ?? 'no log'}`)
    }
    return shader
}

/**
 * Makes the program and the buffers in `gl`, with blending on. `null` when the context is lost meanwhile: the
 * stage tries again when it comes back.
 */
export function createResources(gl: WebGLRenderingContext): GLResources | null {
    if (gl.isContextLost()) return null
    const vertexShader = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER)
    const fragmentShader = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER)
    const program = gl.createProgram()
    const vertices = gl.createBuffer()
    const indices = gl.createBuffer()
    if (vertexShader === null || fragmentShader === null || program === null || vertices === null || indices === null) {
        return null
    }
    gl.attachShader(program, vertexShader)
    gl.attachShader(program, fragmentShader)
    gl.linkProgram(program)
    // Marked for deletion: they go with the program.
    gl.deleteShader(vertexShader)
    gl.deleteShader(fragmentShader)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
        const log = gl.getProgramInfoLog(program)
        gl.deleteProgram(program)
        gl.deleteBuffer(vertices)
        gl.deleteBuffer(indices)
        throw new Error(`Perseon - the WebGL program of the stage did not link: ${log ?? 'no log'}`)
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, vertices)
    gl.bufferData(gl.ARRAY_BUFFER, BATCH_QUADS * 4 * VERTEX_BYTES, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indicesOfABatch(), gl.STATIC_DRAW)

    gl.useProgram(program)
    gl.uniform1i(gl.getUniformLocation(program, 'u_tex'), 0)
    gl.activeTexture(gl.TEXTURE0)
    gl.enable(gl.BLEND)

    return {
        program,
        vertices,
        indices,
        position: gl.getAttribLocation(program, 'a_position'),
        uv: gl.getAttribLocation(program, 'a_uv'),
        color: gl.getAttribLocation(program, 'a_color'),
        size: gl.getUniformLocation(program, 'u_size'),
        offset: gl.getUniformLocation(program, 'u_offset'),
        maxTextureSize: (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number | null) ?? 0,
    }
}

/** Uses the program and binds the buffers and the layout of a vertex: what every draw of a stage starts with. */
export function bindResources(gl: WebGLRenderingContext, resources: GLResources): void {
    gl.useProgram(resources.program)
    gl.bindBuffer(gl.ARRAY_BUFFER, resources.vertices)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, resources.indices)
    gl.enableVertexAttribArray(resources.position)
    gl.vertexAttribPointer(resources.position, 2, gl.FLOAT, false, VERTEX_BYTES, 0)
    gl.enableVertexAttribArray(resources.uv)
    gl.vertexAttribPointer(resources.uv, 2, gl.FLOAT, false, VERTEX_BYTES, 8)
    gl.enableVertexAttribArray(resources.color)
    gl.vertexAttribPointer(resources.color, 4, gl.UNSIGNED_BYTE, true, VERTEX_BYTES, 16)
}

/** Deletes the program and the buffers. */
export function deleteResources(gl: WebGLRenderingContext, resources: GLResources): void {
    gl.deleteBuffer(resources.vertices)
    gl.deleteBuffer(resources.indices)
    gl.deleteProgram(resources.program)
}
