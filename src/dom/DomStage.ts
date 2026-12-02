import type { DomRenderNode } from './DomRenderNode'
import { isElement } from './elements'

/**
 * The elements whose `position` a stage changed from `static` to `relative`, how many stages stand on each, and
 * what their inline `position` was before. One record per element for the whole module, so two stages on one
 * element give it back as it was only when the last of them is destroyed.
 */
const positioned = new WeakMap<Element, { stages: number; inline: string; hadStyle: boolean }>()

/**
 * One element of the page and the `div` the effects mounted on it are drawn in. The stage adds that `div` at the
 * end of the element, writes only inline styles (no stylesheet, so it works in a shadow tree and in an
 * `iframe`), and gives it no size: it is a point at the top left corner of the padding box of the element, which
 * is where the `x` and `y` of an effect count from, in CSS pixels. For that the element must be what positions
 * its absolutely positioned descendants: one whose `position` is `static` gets `position: relative` inline, and
 * gets its own back when the stage is destroyed (unless the page changed it since). The `position` is read once,
 * the first time an effect is mounted on the stage while the element is in the page (an element that is not in the
 * page has no style to read yet), so a stage can be made before its element is inserted.
 *
 * The `div` of the stage takes no clicks (`pointer-events: none`, which every particle inherits; a template of
 * `defineElement` that sets `pointer-events: auto` takes them) and is hidden from assistive technology
 * (`aria-hidden`). Particles that leave the box of the element show, unless the page clips it (`overflow`).
 * Nothing the stage puts in the page makes a stacking context, so the blend modes of the particles reach the page
 * under them.
 *
 * Made by `Perseon.createStage(element)` or `DomParticleRenderer.createStage(element)`, not directly.
 */
export class DomStage {
    /** The element of the page the stage was made on. */
    readonly element: HTMLElement
    /**
     * The renderer that made the stage: only its playbacks are mounted here.
     * @internal
     */
    readonly owner: object
    /**
     * The `div` the roots mounted here are put in, the last child of `element` until the stage is destroyed.
     * @internal
     */
    readonly div: HTMLElement
    /** The roots mounted here. */
    protected readonly _roots: Set<DomRenderNode> = new Set()
    /** Called once, from `destroy`, so the renderer stops holding the stage. */
    protected readonly _release: (stage: DomStage) => void
    /** Whether the `position` of the element was read, with the element in the page. */
    protected _positionRead: boolean = false
    /** Whether this stage counts in the record of `positioned` for its element. */
    protected _positioned: boolean = false
    /** Set by `destroy`. */
    protected _destroyed: boolean = false

    /**
     * Adds the `div` of the stage at the end of `element`.
     *
     * @param element - The element of the page, which the page owns.
     * @param owner - The renderer that makes the stage.
     * @param release - Called with the stage when it is destroyed.
     * @throws A `TypeError` when `element` is not an element of a page.
     * @internal
     */
    constructor(element: HTMLElement, owner: object, release: (stage: DomStage) => void) {
        if (!isElement(element)) {
            throw new TypeError('Perseon - a stage is made over an element of the page, such as a <div>')
        }
        this.element = element
        this.owner = owner
        this._release = release

        const div = element.ownerDocument.createElement('div')
        const style = div.style
        style.position = 'absolute'
        style.left = '0'
        style.top = '0'
        style.width = '0'
        style.height = '0'
        style.pointerEvents = 'none'
        div.setAttribute('aria-hidden', 'true')
        element.appendChild(div)
        this.div = div
    }

    /** Whether `destroy` has run. */
    get isDestroyed(): boolean {
        return this._destroyed
    }

    /**
     * Takes the `div` of the stage and everything in it out of the page, gives the element back its `position`
     * if the stage set it, and tells the roots mounted here: their playbacks end with `hostDestroyed` on their next
     * step. The element is left as it was found. Idempotent.
     */
    destroy(): void {
        if (this._destroyed) return
        this._destroyed = true
        for (const root of this._roots) root.hostGone()
        this._roots.clear()
        this.div.remove()
        if (this._positioned) releasePosition(this.element)
        this._release(this)
    }

    /**
     * Puts `root` on top of what is mounted here.
     * @internal
     */
    attachRoot(root: DomRenderNode): void {
        if (!this._positionRead && this.element.isConnected) {
            this._positionRead = true
            this._positioned = claimPosition(this.element)
        }
        this._roots.add(root)
        this.div.appendChild(root.element)
    }

    /**
     * Takes `root` off the stage.
     * @internal
     */
    detachRoot(root: DomRenderNode): void {
        this._roots.delete(root)
        root.element.remove()
    }
}

/**
 * Makes `element`, which is in the page, the origin of the coordinates of its stages: `position: relative` when it
 * is `static`. Returns whether the stage counts in the record of `positioned`.
 */
function claimPosition(element: HTMLElement): boolean {
    const record = positioned.get(element)
    if (record !== undefined) {
        record.stages += 1
        return true
    }
    const view = element.ownerDocument.defaultView
    const position = view !== null ? view.getComputedStyle(element).position : element.style.position
    if (position !== 'static') return false
    positioned.set(element, { stages: 1, inline: element.style.position, hadStyle: element.hasAttribute('style') })
    element.style.position = 'relative'
    return true
}

/** Gives `element` back the `position` it had, when the last of its stages goes and the page has not changed it. */
function releasePosition(element: HTMLElement): void {
    const record = positioned.get(element)
    if (record === undefined) return
    record.stages -= 1
    if (record.stages > 0) return
    positioned.delete(element)
    if (element.style.position !== 'relative') return
    element.style.position = record.inline
    // Reading the attribute first makes the browser write the emptied style to it; without that, some browsers
    // leave an empty `style` attribute behind.
    if (!record.hadStyle && element.getAttribute('style') === '') element.removeAttribute('style')
}
