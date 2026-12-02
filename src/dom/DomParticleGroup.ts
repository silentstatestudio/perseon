import type { IParticleGroup, IParticleVisualState, ITextureRef } from '../core/rendering'
import { DomTextureRef } from './DomTextureRef'
import { isElement } from './elements'
import type { StyledElement } from './elements'

/** An element that draws a particle: an HTML element, or an SVG one from a definition. */
type ParticleElement = StyledElement

/**
 * Every element the adapter made or took from a function of a definition, in any group: a function that returns one
 * of them again would have one element draw two particles.
 */
const madeElements = new WeakSet<Element>()

/**
 * How many times the definitions of a renderer changed (an id defined again or undefined). Shared by the renderer
 * and its groups: a group that sees a new count at its next `syncFrame` lets go of the free elements it keeps for
 * definitions that are gone, which costs one comparison per group and frame.
 */
export interface DomDefinitions {
    /** Grows with every change. */
    generation: number
}

/** The tint that leaves a particle as it is. */
const WHITE = 0xffffff

/** A number of the matrix as it is written: three decimals, enough for a turn not to step. */
const round = (value: number): number => Math.round(value * 1000) / 1000

/** The template of the pool an element for `texture` comes from: the element the page defined, or `null` for a frame of an atlas or no texture. */
const templateOf = (texture: ITextureRef): DomTextureRef | null =>
    texture instanceof DomTextureRef && texture.content !== null ? texture : null

/**
 * One element of a group and what was last written on it, so a value that did not change is not written again.
 * A particle the group holds carries the slot it is in as its `renderHandle`, so a slot is live while its
 * particle's handle is still that slot. Slots and their elements go back to the pool of their template together,
 * and an element that comes back keeps what it shows.
 */
class DomSlot {
    /** The group the slot belongs to. */
    readonly group: DomParticleGroup
    /** The element. */
    readonly element: ParticleElement
    /** The definition the element was made from, or `null` for an element that draws frames of an atlas. */
    readonly template: DomTextureRef | null
    /** The inline `color` the element had when it was made, which a white tint gives back. */
    readonly baseColor: string
    /** The texture whose background was last written, for an element of frames. */
    texture: ITextureRef | null = null
    /** The `background-image`, `background-size` and `background-position` last written, for an element of frames. */
    image: string | null = null
    size: string | null = null
    position: string | null = null
    /** The `width` and `height` last written, for an element of frames. */
    boxWidth: number = Number.NaN
    boxHeight: number = Number.NaN
    /** What `transform` was last worked out from. */
    x: number = Number.NaN
    y: number = Number.NaN
    rotation: number = Number.NaN
    scaleX: number = Number.NaN
    scaleY: number = Number.NaN
    anchorX: number = Number.NaN
    anchorY: number = Number.NaN
    width: number = Number.NaN
    height: number = Number.NaN
    /** The alpha last written as `opacity`. */
    alpha: number = Number.NaN
    /** The tint last written as `color`; an element is made with its own color, which is white. */
    tint: number = WHITE

    /**
     * @param group - The group the slot belongs to.
     * @param element - The element.
     * @param template - The definition it was made from, or `null`.
     */
    constructor(group: DomParticleGroup, element: ParticleElement, template: DomTextureRef | null) {
        this.group = group
        this.element = element
        this.template = template
        this.baseColor = element.style.color
    }
}

/**
 * The particles of one layer of an effect, in draw order, and the elements of the page they are: one element per
 * particle inside the `div` of the group, in the order they are drawn. A frame of an atlas is the background of a
 * `div`, an element the page defined is a copy of it (see `DomParticleRenderer.defineElement`), and a particle
 * with no texture keeps an element with no image and no size, which shows nothing and costs no more than any other.
 *
 * Each element is placed by one `transform: matrix(...)` that keeps the anchor point of the texture on (x, y) and
 * scales and turns around it, in the order a PixiJS `Sprite` does it; its alpha is its `opacity`. Elements the page
 * defined take the tint as their `color` (white gives them back their own) and carry `will-change: transform`,
 * without which a glyph would be drawn again on every frame; frames of an atlas take no tint. The blend mode of the
 * layer is the `mix-blend-mode` of each particle, never of the group, so `add` adds the particles to each other.
 *
 * Nothing is read from the page and nothing is written that did not change: `syncFrame` compares every particle
 * with what its element last got, whatever `dynamicProperties` says, so a still particle costs a few comparisons.
 * An addition puts its element in its place at once; a removal takes it out of the page at once, and the next
 * `syncFrame` drops the dead entries of the list in the same pass that writes the others. Elements are kept in a
 * pool for each definition (and one for frames), outside the page, and reused.
 *
 * Made by `DomRenderNode.createParticleGroup`, not directly.
 */
export class DomParticleGroup implements IParticleGroup {
    /**
     * The `div` of the group.
     * @internal
     */
    readonly element: HTMLElement
    /** The `mix-blend-mode` of every particle of the group, or `null` for none. */
    protected readonly _blendMode: string | null
    /** The particles in draw order, dead slots included until the next write. */
    protected readonly _live: IParticleVisualState[] = []
    /** The slot of each entry of `_live`. */
    protected readonly _slots: DomSlot[] = []
    /** Free elements of frames of an atlas, outside the page. */
    protected readonly _framePool: DomSlot[] = []
    /** Free elements of each definition, outside the page. */
    protected readonly _templatePools: Map<DomTextureRef, DomSlot[]> = new Map()
    /** How many entries of `_live` are dead. */
    protected _retired: number = 0
    /** Whether an insertion between live particles already dropped the dead slots since the last write. */
    protected _droppedSinceWrite: boolean = false
    /** Whether the group is drawn. */
    protected _visible: boolean = true
    /** The changes of the definitions of the renderer. */
    protected readonly _definitions: DomDefinitions
    /** The count of `_definitions` the pools were last checked against. */
    protected _seenDefinitions: number

    /**
     * @param element - The `div` of the group, which its node puts in the page.
     * @param blendMode - The `mix-blend-mode` of its particles, or `null` for none.
     * @param definitions - The changes of the definitions of the renderer.
     * @internal
     */
    constructor(element: HTMLElement, blendMode: string | null, definitions: DomDefinitions) {
        this.element = element
        this._blendMode = blendMode
        this._definitions = definitions
        this._seenDefinitions = definitions.generation
    }

    /** How many particles the group holds. */
    get size(): number {
        return this._live.length - this._retired
    }

    /** Whether the particles are drawn (`display: none` on the `div` when not). Hidden, the group keeps them, and `syncFrame` still writes them. */
    get visible(): boolean {
        return this._visible
    }
    set visible(value: boolean) {
        if (value === this._visible) return
        this._visible = value
        this.element.style.display = value ? '' : 'none'
    }

    /**
     * Draws `particle` at `index` of the draw order: 0 is drawn first, beneath the rest. An index past the end
     * draws it last, one below 0 first. A particle the group already holds moves to `index`.
     */
    addParticle(particle: IParticleVisualState, index: number): void {
        const slot = this._take(templateOf(particle.texture))
        const handle = particle.renderHandle
        if (handle instanceof DomSlot && handle.group === this) {
            // Held already: its slot dies here, before anything below reads which slots are live.
            handle.element.remove()
            particle.renderHandle = undefined
            this._retired += 1
        }
        const size = this.size
        const between = index > 0 && index < size
        // Dead slots can stay before the first live particle or after the last one. Between them `index` counts
        // live particles only: the first such insertion since the last write drops the dead slots (in the engine's
        // order, the deaths of a step come before its births), and later ones look up the slot instead.
        if (between && this._retired > 0 && !this._droppedSinceWrite) {
            this._dropRetired()
            this._droppedSinceWrite = true
        }
        const live = this._live
        const slots = this._slots
        const count = live.length
        // Not between: past the end (or not a number) is the end, 0 or below the start.
        const at = !between ? (index <= 0 ? 0 : count) : this._retired > 0 ? this._slotOf(index) : index
        // The page holds only the live elements: the one of the live particle at `at` is the one to go before.
        const before = !between ? (index <= 0 ? this.element.firstChild : null) : at < count ? slots[at].element : null
        this._write(slot, particle)
        this.element.insertBefore(slot.element, before)
        // Shift in place, without `splice`, which would allocate.
        live.push(particle)
        slots.push(slot)
        for (let i = count; i > at; i--) {
            live[i] = live[i - 1]
            slots[i] = slots[i - 1]
        }
        live[at] = particle
        slots[at] = slot
        particle.renderHandle = slot
    }

    /** Stops drawing `particle`, whose element leaves the page at once; one the group does not hold is ignored. */
    removeParticle(particle: IParticleVisualState): void {
        const handle = particle.renderHandle
        if (!(handle instanceof DomSlot) || handle.group !== this) return
        handle.element.remove()
        particle.renderHandle = undefined
        this._retired += 1
        // Nothing live is left: drop every slot now, so an empty group holds nothing.
        if (this._retired === this._live.length) this._dropAll()
    }

    /** Stops drawing every particle, whose elements leave the page; the group stays usable. */
    removeAll(): void {
        const live = this._live
        const slots = this._slots
        for (let i = 0; i < live.length; i++) if (live[i].renderHandle === slots[i]) live[i].renderHandle = undefined
        // Every element goes, also of a particle the engine let go of without removing it: `_dropAll` takes it out.
        this._dropAll()
    }

    /**
     * Writes on the element of every particle what changed in its visual state since it was last written, and
     * drops the dead entries of the list. A particle whose texture changed to another definition (or between a
     * frame and a definition) gets a new element in the same place, and the old one goes back to its pool.
     */
    syncFrame(): void {
        if (this._definitions.generation !== this._seenDefinitions) this._dropRetiredPools()
        const live = this._live
        const slots = this._slots
        const total = live.length
        let kept = 0
        for (let i = 0; i < total; i++) {
            const p = live[i]
            let slot = slots[i]
            if (p.renderHandle !== slot) {
                this._free(slot)
                continue
            }
            const template = templateOf(p.texture)
            if (template !== slot.template) {
                const fresh = this._take(template)
                this._write(fresh, p)
                slot.element.replaceWith(fresh.element)
                this._free(slot)
                p.renderHandle = fresh
                slot = fresh
            } else {
                this._write(slot, p)
            }
            live[kept] = p
            slots[kept] = slot
            kept++
        }
        live.length = kept
        slots.length = kept
        this._retired = 0
        this._droppedSinceWrite = false
    }

    /** Takes the `div` of the group out of the page and lets go of its particles and of every element it made. The group is not used again. */
    destroy(): void {
        this.removeAll()
        this._framePool.length = 0
        this._templatePools.clear()
        this.element.remove()
    }

    /** Writes on the element of `slot` what differs from the visual state of `p`. */
    protected _write(slot: DomSlot, p: IParticleVisualState): void {
        const texture = p.texture
        const style = slot.element.style
        if (slot.template === null && texture !== slot.texture) this._writeFrame(slot, texture)

        const width = texture.width
        const height = texture.height
        if (
            p.x !== slot.x ||
            p.y !== slot.y ||
            p.rotation !== slot.rotation ||
            p.scaleX !== slot.scaleX ||
            p.scaleY !== slot.scaleY ||
            p.anchorX !== slot.anchorX ||
            p.anchorY !== slot.anchorY ||
            width !== slot.width ||
            height !== slot.height
        ) {
            slot.x = p.x
            slot.y = p.y
            slot.rotation = p.rotation
            slot.scaleX = p.scaleX
            slot.scaleY = p.scaleY
            slot.anchorX = p.anchorX
            slot.anchorY = p.anchorY
            slot.width = width
            slot.height = height
            writeTransform(style, p, width, height)
        }

        if (p.alpha !== slot.alpha) {
            slot.alpha = p.alpha
            style.opacity = String(p.alpha)
        }

        if (slot.template !== null && p.tint !== slot.tint) {
            slot.tint = p.tint
            style.color = p.tint === WHITE ? slot.baseColor : `#${(p.tint & WHITE).toString(16).padStart(6, '0')}`
        }
    }

    /** Writes the background and the size of `texture` on an element of frames, only what differs. */
    protected _writeFrame(slot: DomSlot, texture: ITextureRef): void {
        slot.texture = texture
        const frame = texture instanceof DomTextureRef ? texture.frame : null
        const style = slot.element.style
        // No frame of an atlas: no image and no size, which shows nothing.
        const image = frame === null ? '' : frame.image
        const size = frame === null ? '' : frame.size
        const position = frame === null ? '' : frame.position
        const width = frame === null ? 0 : texture.width
        const height = frame === null ? 0 : texture.height
        if (image !== slot.image) {
            slot.image = image
            style.backgroundImage = image
        }
        if (size !== slot.size) {
            slot.size = size
            style.backgroundSize = size
        }
        if (position !== slot.position) {
            slot.position = position
            style.backgroundPosition = position
        }
        if (width !== slot.boxWidth) {
            slot.boxWidth = width
            style.width = `${width}px`
        }
        if (height !== slot.boxHeight) {
            slot.boxHeight = height
            style.height = `${height}px`
        }
    }

    /**
     * A free slot of the pool of `template`, or a new one with a new element, written with what it never changes. A
     * definition whose function fails gets an empty element, which shows nothing, as a particle with no texture.
     */
    protected _take(template: DomTextureRef | null): DomSlot {
        const pool = template === null ? this._framePool : this._templatePools.get(template)
        const free = pool?.pop()
        if (free !== undefined) return free

        const document = this.element.ownerDocument
        const made = template === null ? null : instantiate(template, document)
        const element = made ?? document.createElement('div')
        madeElements.add(element)
        const style = element.style
        if (template === null) style.backgroundRepeat = 'no-repeat'
        style.position = 'absolute'
        style.left = '0'
        style.top = '0'
        style.margin = '0'
        style.boxSizing = 'border-box'
        style.transformOrigin = '0 0'
        if (template !== null) {
            style.width = `${template.width}px`
            style.height = `${template.height}px`
            // Without its own layer, text or SVG is drawn again on every frame it moves. An empty element needs none.
            if (made !== null) style.willChange = 'transform'
        }
        if (this._blendMode !== null) style.mixBlendMode = this._blendMode
        return new DomSlot(this, element, template)
    }

    /**
     * Gives a slot that left the list back to the pool of its template, and takes its element out of the page if
     * it is still there: a particle the engine let go of without `removeParticle` leaves it there until now.
     */
    protected _free(slot: DomSlot): void {
        slot.element.remove()
        const template = slot.template
        if (template === null) {
            this._framePool.push(slot)
            return
        }
        // A definition that is gone is not kept: its element is let go of.
        if (template.retired) return
        const pool = this._templatePools.get(template)
        if (pool === undefined) this._templatePools.set(template, [slot])
        else pool.push(slot)
    }

    /** Lets go of the free elements of the definitions that are gone. */
    protected _dropRetiredPools(): void {
        this._seenDefinitions = this._definitions.generation
        for (const template of this._templatePools.keys()) if (template.retired) this._templatePools.delete(template)
    }

    /** Drops the dead slots, keeping the order of the live ones. */
    protected _dropRetired(): void {
        const live = this._live
        const slots = this._slots
        let kept = 0
        for (let i = 0; i < live.length; i++) {
            const slot = slots[i]
            if (live[i].renderHandle !== slot) {
                this._free(slot)
                continue
            }
            live[kept] = live[i]
            slots[kept] = slot
            kept++
        }
        live.length = kept
        slots.length = kept
        this._retired = 0
    }

    /** Drops every slot, live or dead, and takes their elements out of the page; the handles are the caller's to clear. */
    protected _dropAll(): void {
        const slots = this._slots
        for (let i = 0; i < slots.length; i++) this._free(slots[i])
        this._live.length = 0
        slots.length = 0
        this._retired = 0
    }

    /** The place in the list of the live particle at `index`, counting live particles only. */
    protected _slotOf(index: number): number {
        const live = this._live
        const slots = this._slots
        let seen = 0
        for (let i = 0; i < live.length; i++) {
            if (live[i].renderHandle !== slots[i]) continue
            if (seen === index) return i
            seen++
        }
        return live.length
    }
}

/**
 * Writes the one `matrix(...)` that puts the anchor point of a `width` by `height` texture on (x, y), scaled and
 * turned around it, with `transform-origin` at the top left corner: the transform of a PixiJS `Sprite`.
 */
function writeTransform(style: CSSStyleDeclaration, p: IParticleVisualState, width: number, height: number): void {
    // Most particles of most effects do not rotate: no sine or cosine for them.
    const rotation = p.rotation
    let cos = 1
    let sin = 0
    if (rotation !== 0) {
        cos = Math.cos(rotation)
        sin = Math.sin(rotation)
    }
    const a = cos * p.scaleX
    const b = sin * p.scaleX
    const c = -sin * p.scaleY
    const d = cos * p.scaleY
    const ax = p.anchorX * width
    const ay = p.anchorY * height
    const e = p.x - a * ax - c * ay
    const f = p.y - b * ax - d * ay
    style.transform = `matrix(${round(a)}, ${round(b)}, ${round(c)}, ${round(d)}, ${round(e)}, ${round(f)})`
}

/**
 * Makes an element of a definition, in `document`, or `null` when its function throws or does not return a new
 * element: the console says so once per definition.
 */
function instantiate(template: DomTextureRef, document: Document): ParticleElement | null {
    const content = template.content
    if (typeof content === 'string') {
        // Text, never HTML: a character or an emoji, as tall as the box and centered in it.
        const span = document.createElement('span')
        span.textContent = content
        const style = span.style
        style.fontSize = `${template.height}px`
        style.lineHeight = `${template.height}px`
        // A flex box centers what is wider than the box too (an emoji is wider than its font size), which
        // `text-align` does not.
        style.display = 'flex'
        style.justifyContent = 'center'
        style.alignItems = 'center'
        style.whiteSpace = 'nowrap'
        return span
    }
    if (typeof content !== 'function') return (content as Element).cloneNode(true) as ParticleElement
    let problem: string
    try {
        const made: unknown = content()
        if (!isElement(made)) problem = `returned ${made === null ? 'null' : typeof made}, not an element`
        else if (madeElements.has(made)) problem = 'returned an element the adapter already uses'
        else if (made.parentNode !== null) problem = 'returned an element that already has a parent'
        else return made
    } catch (error) {
        problem = `threw: ${error instanceof Error ? error.message : String(error)}`
    }
    if (!template.warned) {
        template.warned = true
        console.warn(
            `Perseon - the function of the element "${template.id}" ${problem}; it must return a new element with no parent at each call. Its particles are drawn empty.`,
        )
    }
    return null
}
