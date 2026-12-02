import { afterEach, beforeEach, vi } from 'vitest'
import type { IParticleGroupOptions, IParticleVisualState, ITextureRef } from '../core/rendering'
import { DomParticleAtlas, DomParticleRenderer } from './index'
import type { DomParticleAtlasData, DomStage } from './index'

/*
 * What the tests of the DOM adapter share. They run on jsdom, which has no layout, no image decoding and none of
 * `fetch`, `URL.createObjectURL` or `CSS.supports`: the environment below stands in for those, and everything
 * else goes through the public classes of the entry, so a test says what a host would do and reads back what a
 * browser would be given: the elements and their inline styles.
 */

/** What a fake `fetch` answers for one URL. */
interface Route {
    /** The status. Defaults to 200. */
    status?: number
    /** The size of the image the bytes decode to. Defaults to 64 by 64. */
    width?: number
    height?: number
    /** Holds the answer until this promise settles, so a test controls which of two loads ends first. */
    gate?: Promise<void>
    /** The bytes do not decode: `Image.decode()` rejects. */
    undecodable?: boolean
}

/** The size an image of the environment has, by the `blob:` URL it was given. */
interface ImageSize {
    width: number
    height: number
    undecodable: boolean
}

/** The properties of `HTMLImageElement` the environment replaces, and what they were. */
type ImageProperty = 'decode' | 'naturalWidth' | 'naturalHeight' | 'width' | 'height'

/**
 * The browser around the adapter: install it before a test and remove it after (`install`, `uninstall`). It
 * stubs `requestAnimationFrame` (a queue the test advances with `frame`), `fetch`, `URL.createObjectURL` and
 * `URL.revokeObjectURL`, and gives `HTMLImageElement` a `decode()` and a size that follow the `blob:` URL it was
 * given. `CSS` is not there until `stubCss`, so a test can run on a page that has none, as Node does.
 */
export class DomEnvironment {
    /** Pending `requestAnimationFrame` callbacks. */
    readonly pending = new Map<number, (time: number) => void>()
    /** Every `requestAnimationFrame` call. */
    rafRequests = 0
    /** What `fetch` was asked for. */
    fetch = vi.fn()
    /** What `URL.createObjectURL` was given, and `URL.revokeObjectURL`. */
    createObjectURL = vi.fn()
    revokeObjectURL = vi.fn()
    /** The `src` of every image `decode()` was called on. */
    decodes: string[] = []

    protected _nextFrame = 1
    protected _blobCount = 0
    protected _clock: { mockRestore(): void } | null = null
    protected readonly _routes = new Map<string, Route>()
    protected readonly _blobs = new WeakMap<object, ImageSize>()
    protected readonly _urlSizes = new Map<string, ImageSize>()
    protected readonly _imageOriginals = new Map<string, PropertyDescriptor | undefined>()

    /** Sets the browser up, empty. */
    install(): void {
        this.pending.clear()
        this._nextFrame = 1
        this._blobCount = 0
        this.rafRequests = 0
        this.decodes = []
        this._routes.clear()
        this._urlSizes.clear()

        this.fetch = vi.fn(async (input: unknown) => {
            const url = String(input)
            const route = this._routes.get(url) ?? {}
            if (route.gate) await route.gate
            const status = route.status ?? 200
            const blob = this.blob(route.width ?? 64, route.height ?? 64, route.undecodable)
            return { ok: status >= 200 && status < 300, status, statusText: `status ${status}`, blob: async () => blob }
        })
        this.createObjectURL = vi.fn((blob: object) => {
            this._blobCount += 1
            const url = `blob:perseon-test/${this._blobCount}`
            this._urlSizes.set(url, this._blobs.get(blob) ?? { width: 0, height: 0, undecodable: true })
            return url
        })
        this.revokeObjectURL = vi.fn()

        vi.stubGlobal('requestAnimationFrame', (callback: (time: number) => void) => {
            this.rafRequests += 1
            const id = this._nextFrame++
            this.pending.set(id, callback)
            return id
        })
        vi.stubGlobal('cancelAnimationFrame', (id: number) => {
            this.pending.delete(id)
        })
        vi.stubGlobal('fetch', this.fetch)
        this._clock = vi.spyOn(performance, 'now').mockReturnValue(0)
        Object.defineProperty(URL, 'createObjectURL', {
            value: this.createObjectURL,
            configurable: true,
            writable: true,
        })
        Object.defineProperty(URL, 'revokeObjectURL', {
            value: this.revokeObjectURL,
            configurable: true,
            writable: true,
        })
        this._patchImages()
    }

    /** Takes every stub away. */
    uninstall(): void {
        vi.unstubAllGlobals()
        this._clock?.mockRestore()
        this._clock = null
        delete (URL as unknown as Record<string, unknown>).createObjectURL
        delete (URL as unknown as Record<string, unknown>).revokeObjectURL
        for (const [name, descriptor] of this._imageOriginals) {
            if (descriptor) Object.defineProperty(HTMLImageElement.prototype, name, descriptor)
        }
        this._imageOriginals.clear()
    }

    /** What `fetch` answers for `url`; the default is a 200 with an image of 64 by 64. */
    serve(url: string, route: Route): void {
        this._routes.set(url, route)
    }

    /** A `Blob` that stands for an image of the given size, as a file the user picked. */
    blob(width = 64, height = 64, undecodable = false): Blob {
        const blob = new Blob(['image'])
        this._blobs.set(blob, { width, height, undecodable })
        return blob
    }

    /** The `blob:` URLs `createObjectURL` handed out, in order. */
    get objectUrls(): string[] {
        return this.createObjectURL.mock.results.map((result) => String(result.value))
    }

    /** The URLs `revokeObjectURL` was called with, in order. */
    get revokedUrls(): string[] {
        return this.revokeObjectURL.mock.calls.map((call) => String(call[0]))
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

    /**
     * Gives the page `CSS.supports`, which answers with `answer` for every property and value. Call it before the
     * adapter asks. Without it there is no `CSS` global, as in Node.
     */
    stubCss(answer: boolean | ((property: string, value: string) => boolean)): ReturnType<typeof vi.fn> {
        const supports = vi.fn((property: string, value: string) =>
            typeof answer === 'boolean' ? answer : answer(property, value),
        )
        vi.stubGlobal('CSS', { supports })
        return supports
    }

    /** Replaces the image properties of jsdom, which has no decoder, with ones that follow the `blob:` URL of the image. */
    protected _patchImages(): void {
        const proto = HTMLImageElement.prototype as unknown as Record<string, unknown>
        const sizeOf = (image: HTMLImageElement) => this._urlSizes.get(image.src)
        const define = (name: ImageProperty, descriptor: PropertyDescriptor): void => {
            if (!this._imageOriginals.has(name)) {
                this._imageOriginals.set(name, Object.getOwnPropertyDescriptor(proto, name))
            }
            Object.defineProperty(proto, name, { configurable: true, enumerable: true, ...descriptor })
        }
        const decodes = this.decodes
        define('decode', {
            writable: true,
            value: async function decode(this: HTMLImageElement): Promise<void> {
                decodes.push(this.src)
                const size = sizeOf(this)
                if (!size || size.undecodable)
                    throw new DOMException('The source image cannot be decoded', 'EncodingError')
            },
        })
        define('naturalWidth', {
            get(this: HTMLImageElement) {
                return sizeOf(this)?.width ?? 0
            },
        })
        define('naturalHeight', {
            get(this: HTMLImageElement) {
                return sizeOf(this)?.height ?? 0
            },
        })
        define('width', {
            get(this: HTMLImageElement) {
                return sizeOf(this)?.width ?? 0
            },
            set() {},
        })
        define('height', {
            get(this: HTMLImageElement) {
                return sizeOf(this)?.height ?? 0
            },
            set() {},
        })
    }
}

const atlases: DomParticleAtlas[] = []
/** The renderers `makeWorld` built, destroyed after each test so no stage of one test waits on into the next. */
const renderers: DomParticleRenderer[] = []

/**
 * Sets the browser double up before each test and takes it away after, destroys the renderers and atlases the
 * test made (the registry of frame ids is shared by the whole module, so one test's frames must not reach the
 * next) and empties the document. Call it once at the top of a test file.
 */
export function useDom(): DomEnvironment {
    const env = new DomEnvironment()
    beforeEach(() => env.install())
    afterEach(() => {
        for (const renderer of renderers.splice(0)) renderer.destroy()
        for (const atlas of atlases.splice(0)) atlas.destroy()
        document.body.replaceChildren()
        env.uninstall()
        vi.restoreAllMocks()
    })
    return env
}

/** A renderer that is destroyed when the test ends. */
export function trackRenderer(): DomParticleRenderer {
    const renderer = new DomParticleRenderer()
    renderers.push(renderer)
    return renderer
}

/** An atlas that is destroyed when the test ends, as `loadAtlas` makes them. */
export function trackAtlas(): DomParticleAtlas {
    const atlas = new DomParticleAtlas()
    atlases.push(atlas)
    return atlas
}

/** Frames of an atlas by id: `[x, y, w, h]` each, in the shape the editor writes (not rotated, not trimmed). */
export type FrameTable = Record<string, [number, number, number, number]>

/** The data of an atlas, in the shape of the JSON the editor exports. */
export function atlasData(frames: FrameTable, scale = 1): DomParticleAtlasData {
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
    } as DomParticleAtlasData
}

/** Loads an atlas from an image of the environment of the given size, and destroys it when the test ends. */
export async function loadAtlas(
    env: DomEnvironment,
    frames: FrameTable,
    size: [number, number] = [64, 64],
    scale = 1,
): Promise<DomParticleAtlas> {
    const atlas = trackAtlas()
    await atlas.load(env.blob(size[0], size[1]), atlasData(frames, scale))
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

/** The group options a layer of the editor has: every property dynamic. */
export const DYNAMIC: IParticleGroupOptions = {
    dynamicProperties: { vertex: true, rotation: true, color: true, uvs: true },
}

/** A renderer, a host element in the page with a stage on it, and a root node mounted there. */
export interface World {
    env: DomEnvironment
    renderer: DomParticleRenderer
    /** The element of the page the stage was made on. */
    host: HTMLElement
    stage: DomStage
    /** The element of the stage: the last child of `host`. */
    stageDiv: HTMLElement
    root: ReturnType<DomParticleRenderer['createRootNode']>
    /** The element of `root`: the last child of `stageDiv` when it was mounted. */
    rootDiv: HTMLElement
}

/** Builds a world: a `div` of the page, a stage on it and a root mounted there. */
export function makeWorld(env: DomEnvironment, options: { hostStyle?: string } = {}): World {
    const host = document.createElement('div')
    if (options.hostStyle) host.setAttribute('style', options.hostStyle)
    document.body.appendChild(host)
    const renderer = trackRenderer()
    const stage = renderer.createStage(host)
    const stageDiv = host.lastElementChild as HTMLElement
    const root = renderer.createRootNode()
    root.mount(stage)
    const rootDiv = stageDiv.lastElementChild as HTMLElement
    return { env, renderer, host, stage, stageDiv, root, rootDiv }
}

/** The last child of an element, which is where a node puts the element of what it just made. */
export function lastChild(parent: Element): HTMLElement {
    return parent.lastElementChild as HTMLElement
}

/** The element of a particle layer: a group made on the root, and its element, the root's last child. */
export function addGroup(world: World, options: IParticleGroupOptions = DYNAMIC) {
    const group = world.root.createParticleGroup(options)
    return { group, div: lastChild(world.rootDiv) }
}

/** The six numbers of the `matrix(...)` an element carries, or `null` when its transform is anything else. */
export function matrixOf(element: Element): number[] | null {
    const text = (element as HTMLElement).style.transform
    const found = /^matrix\(\s*([^)]*)\)$/.exec(text)
    if (found === null) return null
    const numbers = found[1].split(',').map((part) => Number(part.trim()) || 0)
    return numbers.length === 6 ? numbers : null
}

/** The decimals a number was written with in the transform of an element, for every one of its numbers. */
export function decimalsOf(element: Element): number[] {
    const found = /^matrix\(\s*([^)]*)\)$/.exec((element as HTMLElement).style.transform)
    if (found === null) return []
    return found[1].split(',').map((part) => (part.trim().split('.')[1] ?? '').length)
}

/**
 * The matrix a particle must get, worked out from the rules of a `Sprite` as the design gives them: the anchor
 * point of the texture lands on (x, y), and scale and rotation act on it. Rounded to three decimals.
 */
export function expectedMatrix(p: IParticleVisualState): number[] {
    const { width, height } = p.texture
    const cos = p.rotation === 0 ? 1 : Math.cos(p.rotation)
    const sin = p.rotation === 0 ? 0 : Math.sin(p.rotation)
    const a = cos * p.scaleX
    const b = sin * p.scaleX
    const c = -sin * p.scaleY
    const d = cos * p.scaleY
    const ax = p.anchorX * width
    const ay = p.anchorY * height
    const e = p.x - a * ax - c * ay
    const f = p.y - b * ax - d * ay
    return [a, b, c, d, e, f].map((value) => Math.round(value * 1000) / 1000 || 0)
}

/** The opacity of an element as a number: an element with none written is opaque. */
export function opacityOf(element: Element): number {
    const text = (element as HTMLElement).style.opacity
    return text === '' ? 1 : Number(text)
}

/** Whether an element would show something: in the page, not hidden, and with an image or content. */
export function isDrawn(element: Element): boolean {
    const style = (element as HTMLElement).style
    if (!element.isConnected || style.display === 'none') return false
    return style.backgroundImage !== '' || (element.textContent ?? '') !== '' || element.childElementCount > 0
}

/** The elements of a group, in the order they are drawn. */
export function elementsOf(div: Element): HTMLElement[] {
    return [...div.children] as HTMLElement[]
}

/**
 * The x of every particle of a group in the order of the tree, for particles made with `particle(spark, { x })`
 * (16 wide, centered anchor, no scale or rotation), so that `x` says which particle is which.
 */
export function xsOf(div: Element, width = 16): number[] {
    return elementsOf(div).map((element) => (matrixOf(element) ?? [0, 0, 0, 0, Number.NaN, 0])[4] + width / 2)
}

/** The same as `xsOf`, leaving out what would show nothing. */
export function drawnXs(div: Element, width = 16): number[] {
    return elementsOf(div)
        .filter(isDrawn)
        .map((element) => (matrixOf(element) ?? [0, 0, 0, 0, Number.NaN, 0])[4] + width / 2)
}

/** A small generator with a seed, so a failing sequence can be run again. */
export function random(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0
        return state / 2 ** 32
    }
}

/** Compares colors the way jsdom writes them: `#rrggbb` comes back as `rgb(r, g, b)`. */
export function rgb(color: number): string {
    return `rgb(${(color >> 16) & 255}, ${(color >> 8) & 255}, ${color & 255})`
}

/** Waits for what is queued as promises: a load that was gated, an `await` inside the adapter. */
export async function flush(): Promise<void> {
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve()
}

/**
 * Counts the writes to the inline style of elements, whichever way the adapter makes them (a property or
 * `setProperty`), so a test can say that a value that did not change was not written again. Counts per element and
 * per property name, with dashes and case ignored (`mix-blend-mode` and `mixBlendMode` are one).
 */
export class StyleWrites {
    protected readonly _log: Array<{ style: object; property: string }> = []
    protected readonly _restore: Array<() => void> = []

    /** Starts counting. */
    install(): void {
        const properties = Object.getPrototypeOf(document.createElement('div').style) as object
        const declaration = Object.getPrototypeOf(properties) as {
            setProperty: (...args: string[]) => void
            removeProperty: (...args: string[]) => string
        }
        const normalize = (name: string): string => name.replace(/-/g, '').toLowerCase()
        const log = this._log
        for (const name of Object.getOwnPropertyNames(properties)) {
            const descriptor = Object.getOwnPropertyDescriptor(properties, name)
            if (!descriptor?.set || !descriptor.configurable) continue
            const original = descriptor.set
            Object.defineProperty(properties, name, {
                ...descriptor,
                set(this: object, value: unknown) {
                    log.push({ style: this, property: normalize(name) })
                    original.call(this, value)
                },
            })
            this._restore.push(() => Object.defineProperty(properties, name, descriptor))
        }
        const setProperty = declaration.setProperty
        declaration.setProperty = function (this: object, name: string, ...rest: string[]) {
            log.push({ style: this, property: normalize(name) })
            setProperty.call(this, name, ...rest)
        }
        const removeProperty = declaration.removeProperty
        declaration.removeProperty = function (this: object, name: string) {
            log.push({ style: this, property: normalize(name) })
            return removeProperty.call(this, name)
        }
        this._restore.push(() => {
            declaration.setProperty = setProperty
            declaration.removeProperty = removeProperty
        })
    }

    /** Stops counting and puts the style objects back as they were. */
    uninstall(): void {
        for (const restore of this._restore.splice(0)) restore()
    }

    /** Forgets what was counted. */
    clear(): void {
        this._log.length = 0
    }

    /** How many times `property` of `element` was written since the last `clear`. */
    count(element: Element, property: string): number {
        const wanted = property.replace(/-/g, '').toLowerCase()
        return this._log.filter((entry) => entry.style === (element as HTMLElement).style && entry.property === wanted)
            .length
    }

    /** How many writes of any property the element had since the last `clear`. */
    total(element: Element): number {
        return this._log.filter((entry) => entry.style === (element as HTMLElement).style).length
    }
}

/** Starts counting style writes for the test and stops when it ends. */
export function useStyleWrites(): StyleWrites {
    const writes = new StyleWrites()
    beforeEach(() => writes.install())
    afterEach(() => writes.uninstall())
    return writes
}
