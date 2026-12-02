import { afterEach, beforeEach } from 'vitest'
import { WebGLParticleRenderer } from '../index'
import type { WebGLStage, WebGLStageOptions } from '../index'
import { mapPoint, stubOffscreenCanvas } from './support'
import type { FakeContext2D } from './support'
import { cornersOf, useWebGL } from '../webglFixtures'
import type { FakeCanvas, FakeGL, WebGLEnvironment } from '../webglTestSupport'

/*
 * What the tests of the Canvas 2D fallback share on top of the doubles. The two drawers of the adapter draw the
 * same thing from the same particles, so the tests that are about what is drawn (order, visibility, offsets, one
 * draw per task) run once per drawer: `makeStageWorld` builds the same world on either, and `Drawn` says what
 * each one put on the canvas in the one shape both can be read in.
 */

/** The two ways a stage draws. */
export type Backend = 'webgl' | 'canvas2d'

/** The backends the shared tests run on. */
export const BACKENDS: Backend[] = ['webgl', 'canvas2d']

/** The renderers `makeStageWorld` built, destroyed after each test. */
const renderers: WebGLParticleRenderer[] = []

/**
 * Sets the browser double up before each test, with `OffscreenCanvas` as the 2D double too, and takes it away
 * after, destroying the renderers `makeStageWorld` made and the atlases the test loaded. Call it once at the top
 * of a test file.
 */
export function useCanvas2D(): WebGLEnvironment {
    const env = useWebGL()
    beforeEach(() => {
        stubOffscreenCanvas()
    })
    afterEach(() => {
        for (const renderer of renderers.splice(0)) renderer.destroy()
    })
    return env
}

/** A particle of a frame as one of the two drawers drew it, in CSS pixels of the canvas. */
export interface Drawn {
    /** Center of the quad, with the offsets of the nodes above it. */
    x: number
    y: number
    /** Length of its top edge and of its left edge (the size of the frame times the scale). */
    width: number
    height: number
    /** Where the frame starts on its image, from 0 to 1. */
    u0: number
    v0: number
    /** Its alpha from 0 to 1, as the packed byte keeps it. */
    alpha: number
}

/** A renderer, a canvas with a stage on it drawn by `backend`, and a root node mounted there. */
export interface StageWorld {
    backend: Backend
    env: WebGLEnvironment
    renderer: WebGLParticleRenderer
    canvas: FakeCanvas
    stage: WebGLStage
    root: ReturnType<WebGLParticleRenderer['createRootNode']>
    /** The context of the stage: the WebGL one or the 2D one, whichever drew. */
    gl: FakeGL | undefined
    ctx: FakeContext2D | undefined
    /** How many flushes the stage has drawn since it was made (a clear each). */
    flushes(): number
    /** What the last flush drew, in the order it drew it. */
    drawn(): Drawn[]
}

/** Options of a world. */
export interface WorldOptions {
    cssWidth?: number
    cssHeight?: number
    pixelRatio?: number
}

/** The options of a stage that draws with `backend`. */
export function stageOptions(backend: Backend, extra: Pick<WebGLStageOptions, 'pixelRatio'> = {}): WebGLStageOptions {
    return { backend, ...extra }
}

/** A canvas with a layout size that answers both kinds of context, so `backend` alone decides which one the stage takes. */
export function canvasFor(
    env: WebGLEnvironment,
    backend: Backend,
    options: { cssWidth?: number; cssHeight?: number } = {},
): FakeCanvas {
    const canvas = env.createCanvas({ cssWidth: options.cssWidth ?? 200, cssHeight: options.cssHeight ?? 100 })
    canvas.context2dAvailable = true
    // With `backend: 'canvas2d'` forced the stage never asks for WebGL, so a canvas that has it is the harder case.
    if (backend === 'canvas2d') canvas.webglAvailable = true
    return canvas
}

/** The pixels of the image a frame is on, as its double knows them. */
const sizeOf = (image: unknown): { width: number; height: number } => image as { width: number; height: number }

/** The 2D context a stage took, or a failure that says the stage did not take one (it drew with something else). */
export function context2dOf(canvas: FakeCanvas): FakeContext2D {
    if (!canvas.ctx2d) throw new Error('the stage took no 2D context from the canvas')
    return canvas.ctx2d
}

/** Builds a world on `backend`; the renderer is destroyed when the test ends. */
export function makeStageWorld(env: WebGLEnvironment, backend: Backend, options: WorldOptions = {}): StageWorld {
    const canvas = canvasFor(env, backend, options)
    const renderer = new WebGLParticleRenderer()
    renderers.push(renderer)
    const stage = renderer.createStage(canvas.asElement(), stageOptions(backend, { pixelRatio: options.pixelRatio }))
    const root = renderer.createRootNode()
    root.mount(stage)
    return {
        backend,
        env,
        renderer,
        canvas,
        stage,
        root,
        get gl() {
            return canvas.gl
        },
        get ctx() {
            return canvas.ctx2d
        },
        flushes: () => (backend === 'webgl' ? canvas.gl!.clears : context2dOf(canvas).clears),
        drawn: () => (backend === 'webgl' ? drawnByWebGL(canvas.gl!) : drawnByCanvas2D(canvas, context2dOf(canvas))),
    }
}

/** What the last flush of a WebGL context drew. */
export function drawnByWebGL(gl: FakeGL): Drawn[] {
    return gl.lastFlushDraws().flatMap((draw) => {
        const [offsetX, offsetY] = draw.offsetUniform ?? [0, 0]
        return draw.quads.map((quad) => {
            const [topLeft, topRight, bottomLeft, bottomRight] = cornersOf(quad)
            return {
                x: (topLeft[0] + bottomRight[0]) / 2 + offsetX,
                y: (topLeft[1] + bottomRight[1]) / 2 + offsetY,
                width: Math.hypot(topRight[0] - topLeft[0], topRight[1] - topLeft[1]),
                height: Math.hypot(bottomLeft[0] - topLeft[0], bottomLeft[1] - topLeft[1]),
                u0: topLeft[2],
                v0: topLeft[3],
                alpha: (quad.color >>> 24) / 255,
            }
        })
    })
}

/**
 * What the last flush of a 2D context drew: one `drawImage` is one particle, and the unit square is mapped by its
 * transform onto the canvas in buffer pixels, which the ratio of the buffer to the CSS size takes back to CSS pixels.
 * A draw from the tint sheet is not read here (its source is not a frame of the atlas): the shared tests draw white.
 */
export function drawnByCanvas2D(canvas: FakeCanvas, ctx: FakeContext2D): Drawn[] {
    const cssWidth = canvas.clientWidth > 0 ? canvas.clientWidth : canvas.width
    const cssHeight = canvas.clientHeight > 0 ? canvas.clientHeight : canvas.height
    const rx = canvas.width / cssWidth
    const ry = canvas.height / cssHeight
    return ctx.lastFlushDraws().map((draw) => {
        const [a, b, c, d] = draw.transform
        const [cx, cy] = mapPoint(draw.transform, 0.5, 0.5)
        const image = sizeOf(draw.image)
        return {
            x: cx / rx,
            y: cy / ry,
            width: Math.hypot(a / rx, b / ry),
            height: Math.hypot(c / rx, d / ry),
            u0: draw.source!.x / image.width,
            v0: draw.source!.y / image.height,
            alpha: draw.globalAlpha,
        }
    })
}

/** Compares what was drawn with what is expected, to 3 decimals, naming where they differ. */
export function sameDrawn(actual: Drawn[], expected: Array<Partial<Drawn>>): string | null {
    if (actual.length !== expected.length) return `${actual.length} particles drawn instead of ${expected.length}`
    for (let index = 0; index < actual.length; index += 1) {
        for (const [key, want] of Object.entries(expected[index]) as Array<[keyof Drawn, number]>) {
            if (Math.abs(actual[index][key] - want) >= 0.0005) {
                return `particle ${index}: ${key} is ${actual[index][key]}, expected ${want}`
            }
        }
    }
    return null
}
