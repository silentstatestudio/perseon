// What a host on a plain web page writes against the built package: `@silentstatestudio/perseon/dom`
// resolves through `package.json#exports`, and nothing else is needed, since the entry draws each particle as an
// element of the page and has no peer dependency. Checked with `consumer.ts` (`consumer/tsconfig.json`), with
// `skipLibCheck: false`: the built declarations name only the `DOM` types the compiler already has
// (`HTMLElement`, `Element`, `Blob`).
import { DomParticleAtlas, DomTextureRef, Perseon, parseAnimationOptions } from '@silentstatestudio/perseon/dom'
import type {
    DomElementContent,
    DomElementSize,
    DomParticleAtlasData,
    DomStage,
    ITicker,
    PerseonOptions,
} from '@silentstatestudio/perseon/dom'

declare const host: HTMLElement
declare const file: Blob
declare const icon: SVGSVGElement

// The atlas JSON the editor writes, as `fetch(...).then((response) => response.json())` hands it over.
const data: DomParticleAtlasData = {
    frames: { spark: { frame: { x: 0, y: 0, w: 8, h: 8 } } },
    meta: { scale: 1 },
}

const atlas = new DomParticleAtlas()
export const fromUrl: Promise<void> = atlas.load('/fx/atlas.png', data)
export const fromAbsoluteUrl: Promise<void> = atlas.load(new URL('https://example.com/atlas.png'), data)
export const fromFile: Promise<void> = atlas.load(file, data)
export const frames: string[] = atlas.frameIds
export const hasSpark: boolean = atlas.hasFrame('spark')
// @ts-expect-error an element of the page is not an image the atlas takes: pass its URL, or a Blob
export const fromElement: Promise<void> = atlas.load(host, data)
atlas.destroy()

const clock: ITicker = { add: () => undefined, remove: () => undefined }
const options: PerseonOptions = { ticker: clock, diagnostics: 'warn' }
const perseon = new Perseon(options)
export const stage: DomStage = perseon.createStage(host)
export const sameElement: HTMLElement = stage.element
export const gone: boolean = stage.isDestroyed

// What an element of the page is made from: text, an element to clone (HTML or SVG), or a function.
const size: DomElementSize = { width: 28, height: 28 }
const made: DomElementContent = () => document.createElement('button')
perseon.defineElement('party', '🎉', size)
perseon.defineElement('icon', icon, { width: 16, height: 16 })
perseon.defineElement('button', made, size)
perseon.undefineElement('button')
export const kind: 'frame' | 'element' = (perseon.renderer.resolveTexture('party') as DomTextureRef).kind
// @ts-expect-error the size is required: the engine places the particle by it, and it is never measured
perseon.defineElement('nosize', '✨')

export const animation = perseon.createAnimation(
    parseAnimationOptions(
        '{"formatVersion":3,"emitters":[{"id":"a","emission":{"count":2},"particles":{"texture":"party","lifetime":1}}]}',
    ),
)
export const playback = animation.play({ parent: stage, x: 120, y: 80 })

// A stage is the parent of a playback: without one there is nothing to draw on.
// @ts-expect-error `parent` is required
animation.play({ x: 1, y: 1 })

stage.destroy()
