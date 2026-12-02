import { afterEach, beforeEach } from 'vitest'
import type { IParticleVisualState, ITextureRef } from '../core/rendering'
import { WebGLParticleAtlas, WebGLParticleRenderer } from './index'
import type { WebGLParticleAtlasData, WebGLStage } from './index'
import { FakeImage, WebGLEnvironment } from './webglTestSupport'
import type { DecodedQuad, FakeCanvas, FakeGL, FakeGLOptions, FakeGLProgram } from './webglTestSupport'

/*
 * What the tests of the adapter share on top of the doubles: they build the adapter's own objects, so they live
 * apart from `webglTestSupport.ts`, which has to run without it. Everything goes through the public classes of
 * the entry, so a test says what a host would do.
 */

const atlases: WebGLParticleAtlas[] = []
/** The renderers `makeWorld` built, destroyed after each test so no stage of one test waits on into the next. */
const renderers: WebGLParticleRenderer[] = []

/**
 * Sets the browser double up before each test and takes it away after, and destroys the atlases the test
 * loaded (the registry of frame ids is shared by the whole module, so one test's frames must not reach the next).
 * Call it once at the top of a test file.
 */
export function useWebGL(): WebGLEnvironment {
    const env = new WebGLEnvironment()
    beforeEach(() => env.install())
    afterEach(() => {
        for (const renderer of renderers.splice(0)) renderer.destroy()
        for (const atlas of atlases.splice(0)) atlas.destroy()
        env.uninstall()
    })
    return env
}

/** Frames of an atlas by id: `[x, y, w, h]` each, in the shape the editor writes (not rotated, not trimmed). */
export type FrameTable = Record<string, [number, number, number, number]>

/** The data of an atlas, in the shape of the JSON the editor exports. */
export function atlasData(frames: FrameTable, scale = 1): WebGLParticleAtlasData {
    return {
        frames: Object.fromEntries(
            Object.entries(frames).map(([id, [x, y, w, h]]) => [
                id,
                {
                    frame: { x, y, w, h },
                    rotated: false,
                    trimmed: false,
                    sourceSize: { w, h },
                    spriteSourceSize: { x: 0, y: 0, w, h },
                },
            ]),
        ),
        meta: { scale },
    } as WebGLParticleAtlasData
}

/** Loads an atlas from an image of the page of the given size, and destroys it when the test ends. */
export async function loadAtlas(
    frames: FrameTable,
    size: [number, number] = [64, 64],
    scale = 1,
): Promise<WebGLParticleAtlas> {
    const atlas = new WebGLParticleAtlas()
    atlases.push(atlas)
    await atlas.load(new FakeImage(size[0], size[1]).asElement(), atlasData(frames, scale))
    return atlas
}

/** A particle at rest with a texture: unit scale, no rotation, centered anchor, opaque and untinted. */
export function particle(texture: ITextureRef, overrides: Partial<IParticleVisualState> = {}): IParticleVisualState {
    return {
        x: 0,
        y: 0,
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
        alpha: 1,
        tint: 0xffffff,
        anchorX: 0.5,
        anchorY: 0.5,
        texture,
        ...overrides,
    }
}

/** A renderer, a canvas with a stage on it, and a root node mounted there. */
export interface World {
    env: WebGLEnvironment
    renderer: WebGLParticleRenderer
    canvas: FakeCanvas
    gl: FakeGL
    stage: WebGLStage
    root: ReturnType<WebGLParticleRenderer['createRootNode']>
}

/** Builds a world with a canvas of `cssWidth` by `cssHeight` and a pixel ratio of 1. */
export function makeWorld(
    env: WebGLEnvironment,
    options: { cssWidth?: number; cssHeight?: number; gl?: FakeGLOptions } = {},
): World {
    const canvas = env.createCanvas({
        cssWidth: options.cssWidth ?? 200,
        cssHeight: options.cssHeight ?? 100,
        gl: options.gl,
    })
    const renderer = new WebGLParticleRenderer()
    renderers.push(renderer)
    const stage = renderer.createStage(canvas.asElement())
    const root = renderer.createRootNode()
    root.mount(stage)
    return { env, renderer, canvas, gl: canvas.gl as FakeGL, stage, root }
}

/** The group options a layer of the editor has: every property dynamic. */
export const DYNAMIC = { dynamicProperties: { vertex: true, rotation: true, color: true, uvs: true } } as const

/** The corners of a drawn quad in the order of the texture: top left, top right, bottom left, bottom right (by their texture coordinates). */
export function cornersOf(quad: DecodedQuad): Array<[number, number, number, number]> {
    return [...quad.vertices]
        .sort((a, b) => a.v - b.v || a.u - b.u)
        .map((vertex) => [vertex.x, vertex.y, vertex.u, vertex.v])
}

/**
 * The packed color the adapter writes, as PixiJS 8 packs it: the tint as it is, R lowest, and the alpha clipped to
 * 0-1 and truncated to a byte, highest. The vertex shader premultiplies.
 */
export function packColor(tint: number, alpha: number): number {
    const r = (tint >> 16) & 255
    const g = (tint >> 8) & 255
    const b = tint & 255
    const a = Math.floor(Math.min(Math.max(alpha, 0), 1) * 255)
    return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0
}

/**
 * Where the four corners of a particle's quad go, worked out from the rules of a `Sprite`: scale, then rotation,
 * then position, with the anchor taken over the texture's size. In the order of `cornersOf`, with the texture
 * coordinates of the frame `[u0, v0, u1, v1]`.
 */
export function expectedCorners(
    p: IParticleVisualState,
    uv: [number, number, number, number],
): Array<[number, number, number, number]> {
    const { width, height } = p.texture
    const x0 = -p.anchorX * width * p.scaleX
    const x1 = x0 + width * p.scaleX
    const y0 = -p.anchorY * height * p.scaleY
    const y1 = y0 + height * p.scaleY
    const cos = Math.cos(p.rotation)
    const sin = Math.sin(p.rotation)
    const at = (px: number, py: number): [number, number] => [p.x + px * cos - py * sin, p.y + px * sin + py * cos]
    const [u0, v0, u1, v1] = uv
    return [
        [...at(x0, y0), u0, v0],
        [...at(x1, y0), u1, v0],
        [...at(x0, y1), u0, v1],
        [...at(x1, y1), u1, v1],
    ]
}

/** Compares numbers with the precision of a 32-bit float, naming where they differ. */
export function closeTo(actual: readonly number[], expected: readonly number[], digits = 4): string | null {
    if (actual.length !== expected.length) return `length ${actual.length} instead of ${expected.length}`
    for (let index = 0; index < actual.length; index += 1) {
        if (Math.abs(actual[index] - expected[index]) >= 10 ** -digits / 2) {
            return `[${index}] is ${actual[index]}, expected ${expected[index]}`
        }
    }
    return null
}

/** The x of the center of each quad of the last flush, in the order they were drawn: for telling unrotated particles apart by their position. */
export function drawnOrder(gl: FakeGL): number[] {
    return gl.lastFlushQuads().map((quad) => {
        const corners = cornersOf(quad)
        return (corners[0][0] + corners[1][0]) / 2
    })
}

/** The program the adapter made (the live one), to read the uniforms it set. */
export function programOf(gl: FakeGL): FakeGLProgram {
    return gl.objects.find((object): object is FakeGLProgram => object.kind === 'program' && !object.deleted)!
}

/** Makes an atlas that is destroyed when the test ends, as `loadAtlas` does for the ones it loads. */
export function trackAtlas(): WebGLParticleAtlas {
    const atlas = new WebGLParticleAtlas()
    atlases.push(atlas)
    return atlas
}
