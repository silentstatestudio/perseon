// What a host on a plain web page writes against the built package: `@silentstatestudio/perseon/webgl`
// resolves through `package.json#exports`, and nothing else is needed, since the entry draws with the WebGL
// of the browser (or its Canvas 2D, where there is no WebGL) and has no peer dependency. Checked with `consumer.ts` (`consumer/tsconfig.json`), with
// `skipLibCheck: false`: the built declarations name only the `DOM` types the compiler already has
// (`HTMLCanvasElement`, `HTMLImageElement`, `Blob`).
import { Perseon, WebGLParticleAtlas, parseAnimationOptions } from '@silentstatestudio/perseon/webgl'
import type {
    ITicker,
    PerseonOptions,
    WebGLParticleAtlasData,
    WebGLStage,
    WebGLStageBackend,
    WebGLStageOptions,
} from '@silentstatestudio/perseon/webgl'

declare const canvas: HTMLCanvasElement
declare const image: HTMLImageElement
declare const sheet: HTMLCanvasElement
declare const file: Blob

// The atlas JSON the editor writes, as `fetch(...).then((response) => response.json())` hands it over.
const data: WebGLParticleAtlasData = {
    frames: { spark: { frame: { x: 0, y: 0, w: 8, h: 8 } } },
    meta: { scale: 1 },
}

const atlas = new WebGLParticleAtlas()
export const fromUrl: Promise<void> = atlas.load('/fx/atlas.png', data)
export const fromAbsoluteUrl: Promise<void> = atlas.load(new URL('https://example.com/atlas.png'), data)
export const fromFile: Promise<void> = atlas.load(file, data)
export const fromElement: Promise<void> = atlas.load(image, data)
export const fromCanvas: Promise<void> = atlas.load(sheet, data)
export const frames: string[] = atlas.frameIds
export const hasSpark: boolean = atlas.hasFrame('spark')
atlas.destroy()

const clock: ITicker = { add: () => undefined, remove: () => undefined }
const options: PerseonOptions = { ticker: clock, diagnostics: 'warn' }
const perseon = new Perseon(options)
const stageOptions: WebGLStageOptions = { pixelRatio: 1 }
export const stage: WebGLStage = perseon.createStage(canvas, stageOptions)
export const sameCanvas: HTMLCanvasElement = stage.canvas
export const lost: boolean = stage.isContextLost
export const gone: boolean = stage.isDestroyed
// The way a stage draws: asked with `backend` ('auto' by default), read back as what came out.
declare const fallbackCanvas: HTMLCanvasElement
export const flat: WebGLStage = perseon.createStage(fallbackCanvas, { backend: 'canvas2d' })
export const kind: WebGLStageBackend = stage.backend
export const flatKind: 'webgl' | 'canvas2d' = flat.backend
export const subtractHere: string = flat.capabilities.blendModeSupport('subtract')
// @ts-expect-error `'auto'` is what is asked, never what comes out
export const notAuto: 'auto' = stage.backend

export const animation = perseon.createAnimation(
    parseAnimationOptions(
        '{"formatVersion":3,"emitters":[{"id":"a","emission":{"count":2},"particles":{"texture":"spark","lifetime":1}}]}',
    ),
)
export const playback = animation.play({ parent: stage, x: 120, y: 80 })

// A stage is the parent of a playback: without one there is nothing to draw on.
// @ts-expect-error `parent` is required
animation.play({ x: 1, y: 1 })

stage.destroy()
