import type { IParticleGroup, IParticleGroupOptions, IParticleVisualState } from '../core/rendering'
import type { AtlasPage } from './atlasPage'
import { blendStateOf } from './blendModes'
import type { BlendState } from './blendModes'
import type { WebGLRenderNode } from './WebGLRenderNode'
import { WebGLTextureRef } from './WebGLTextureRef'

/** 32-bit words per vertex: x, y, u, v as floats and the packed color. */
const VERTEX_WORDS = 5
/** 32-bit words per particle: four vertices. */
export const QUAD_WORDS = 4 * VERTEX_WORDS
/** Particles the buffer of a group has room for before it first grows. */
const INITIAL_CAPACITY = 64
/** What the previous page of a run is before the first particle: no page is this, so the first particle starts a run. */
const NO_RUN: unique symbol = Symbol('no run')

/**
 * One place in the list of a group. A particle the group holds carries the slot it is in as its `renderHandle`,
 * so a slot is live while its particle's handle is still that slot: removing the particle (or the engine resetting
 * it, or adding it again) leaves the old slot dead without touching the list. Slots are reused.
 */
class GroupSlot {
    /** The group the slot belongs to. */
    readonly group: WebGLParticleGroup

    /** @param group - The group the slot belongs to. */
    constructor(group: WebGLParticleGroup) {
        this.group = group
    }
}

/**
 * The particles of one layer of an effect, in draw order, and the vertices they become: four corners per
 * particle (position, texture coordinates, color), worked out on the CPU in the order a PixiJS `Sprite` does it:
 * scale, then rotation, then position, with the anchor taken over the texture's size.
 *
 * `syncFrame` rewrites the vertices of every particle, in order, whatever `dynamicProperties` says: the stage
 * redraws everything on each draw anyway, and keeping the buffer aligned with insertions would cost more than
 * writing it. Removals are deferred, as in the PixiJS 8 adapter: `removeParticle` only marks the particle's slot
 * dead, and the next write drops every dead slot in the same pass that writes the live ones, so a frame with many
 * deaths costs one pass, not one per death. A group changed without a `syncFrame` after it is rewritten when it is
 * next drawn. While writing, the group notes where the atlas image changes from one particle to the next, so the
 * stage binds each image once per run.
 *
 * Made by `WebGLRenderNode.createParticleGroup`, not directly.
 */
export class WebGLParticleGroup implements IParticleGroup {
    /**
     * The node that made the group.
     * @internal
     */
    readonly node: WebGLRenderNode
    /**
     * The blend state the group is drawn with.
     * @internal
     */
    readonly blendState: BlendState
    /**
     * The vertices of the particles as floats, `QUAD_WORDS` per particle, valid for the first `size` particles
     * after a write.
     * @internal
     */
    floats: Float32Array
    /**
     * The same bytes as words, for the packed colors: alpha in the high byte, then blue, green and red.
     * @internal
     */
    words: Uint32Array
    /**
     * Where each run of particles on one image starts, for the first `runCount` runs.
     * @internal
     */
    readonly runStarts: number[] = []
    /**
     * The image of each run, or `null` for particles with no frame of an atlas, which are not drawn.
     * @internal
     */
    readonly runPages: Array<AtlasPage | null> = []
    /**
     * How many runs the last write found.
     * @internal
     */
    runCount: number = 0
    /**
     * Whether particles were added or removed since the vertices were written.
     * @internal
     */
    stale: boolean = false
    /** The particles in draw order, dead slots included until the next write. */
    protected readonly _live: IParticleVisualState[] = []
    /** The slot of each entry of `_live`. */
    protected readonly _slots: GroupSlot[] = []
    /** Slots of dropped entries, reused before a new one is made. */
    protected readonly _spare: GroupSlot[] = []
    /** How many entries of `_live` are dead. */
    protected _retired: number = 0
    /** Whether an insertion between live particles already dropped the dead slots since the last write. */
    protected _droppedSinceWrite: boolean = false
    /** Whether the group is drawn. */
    protected _visible: boolean = true
    /** How many particles the buffer has room for. */
    protected _capacity: number = INITIAL_CAPACITY

    /**
     * @param node - The node that makes the group, and is told of every change.
     * @param options - The blend mode of the layer; `dynamicProperties` is not needed, everything is written.
     * @internal
     */
    constructor(node: WebGLRenderNode, options: IParticleGroupOptions) {
        this.node = node
        this.blendState = blendStateOf(options.blendMode)
        const bytes = new ArrayBuffer(INITIAL_CAPACITY * QUAD_WORDS * 4)
        this.floats = new Float32Array(bytes)
        this.words = new Uint32Array(bytes)
    }

    /** How many particles the group holds. */
    get size(): number {
        return this._live.length - this._retired
    }

    /** Whether the particles are drawn. Hidden, the group keeps them, and `syncFrame` still writes them. */
    get visible(): boolean {
        return this._visible
    }
    set visible(value: boolean) {
        if (value === this._visible) return
        this._visible = value
        this.node.markChanged()
    }

    /**
     * Draws `particle` at `index` of the draw order: 0 is drawn first, beneath the rest. An index past the end
     * draws it last, one below 0 first. A particle the group already holds moves to `index`.
     */
    addParticle(particle: IParticleVisualState, index: number): void {
        const handle = particle.renderHandle
        if (handle instanceof GroupSlot && handle.group === this) {
            // Held already: its slot dies here, before anything below reads which slots are live.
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
        const slot = this._spare.pop() ?? new GroupSlot(this)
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
        this.stale = true
        this.node.markChanged()
    }

    /** Stops drawing `particle`; one the group does not hold is ignored. */
    removeParticle(particle: IParticleVisualState): void {
        const handle = particle.renderHandle
        if (!(handle instanceof GroupSlot) || handle.group !== this) return
        particle.renderHandle = undefined
        this._retired += 1
        // Nothing live is left: drop every slot now, so an empty group holds nothing.
        if (this._retired === this._live.length) this._dropAll()
        this.stale = true
        this.node.markChanged()
    }

    /** Stops drawing every particle; the group stays usable. */
    removeAll(): void {
        const live = this._live
        if (live.length === 0) return
        const slots = this._slots
        for (let i = 0; i < live.length; i++) if (live[i].renderHandle === slots[i]) live[i].renderHandle = undefined
        this._dropAll()
        this.stale = true
        this.node.markChanged()
    }

    /** Writes the vertices of every particle from its visual state, and asks for a draw. */
    syncFrame(): void {
        this.writeVertices()
        this.node.markChanged()
    }

    /** Lets go of the particles and the buffer. The group is not used again. */
    destroy(): void {
        this.removeAll()
        this._spare.length = 0
        this.floats = new Float32Array(0)
        this.words = new Uint32Array(0)
        this._capacity = 0
        this.runCount = 0
        this.runPages.length = 0
    }

    /**
     * Writes the vertices of every live particle in draw order, and the runs of particles on one image, dropping
     * the dead slots in the same pass.
     *
     * The loop allocates nothing: it reads each particle's fields into locals and writes 20 words. A particle
     * that does not rotate skips the trigonometry; one with a texture that is not a frame of an atlas (the empty
     * texture) gets a quad with no size, in a run that is not drawn.
     *
     * @internal
     */
    writeVertices(): void {
        const live = this._live
        const slots = this._slots
        const spare = this._spare
        const total = live.length
        if (total > this._capacity) this._grow(total)
        const f = this.floats
        const w = this.words
        const starts = this.runStarts
        const pages = this.runPages
        const previousRuns = this.runCount
        let runs = 0
        let lastPage: AtlasPage | null | typeof NO_RUN = NO_RUN
        let kept = 0

        for (let i = 0; i < total; i++) {
            const p = live[i]
            const slot = slots[i]
            if (p.renderHandle !== slot) {
                spare.push(slot)
                continue
            }
            if (kept !== i) {
                live[kept] = p
                slots[kept] = slot
            }
            const o = kept * QUAD_WORDS

            const texture = p.texture
            let page: AtlasPage | null = null
            let u0 = 0
            let v0 = 0
            let u1 = 0
            let v1 = 0
            if (texture instanceof WebGLTextureRef) {
                page = texture.page
                u0 = texture.u0
                v0 = texture.v0
                u1 = texture.u1
                v1 = texture.v1
            }
            if (page !== lastPage) {
                starts[runs] = kept
                pages[runs] = page
                runs++
                lastPage = page
            }

            const width = texture.width * p.scaleX
            const height = texture.height * p.scaleY
            const x0 = -p.anchorX * width
            const y0 = -p.anchorY * height
            const x1 = x0 + width
            const y1 = y0 + height
            // Most particles of most effects do not rotate: no sine or cosine for them.
            const rotation = p.rotation
            let cos = 1
            let sin = 0
            if (rotation !== 0) {
                cos = Math.cos(rotation)
                sin = Math.sin(rotation)
            }
            const x = p.x
            const y = p.y
            const x0c = x0 * cos
            const x0s = x0 * sin
            const x1c = x1 * cos
            const x1s = x1 * sin
            const y0c = y0 * cos
            const y0s = y0 * sin
            const y1c = y1 * cos
            const y1s = y1 * sin

            // As PixiJS 8 packs it: the tint as it is and the alpha clipped to 0-1 and truncated to a byte; the
            // vertex shader premultiplies. Red is the lowest byte: written as a 32-bit word, that is the first in
            // memory on a little-endian machine, which every platform with WebGL is, and the color attribute reads
            // the bytes in memory order as R, G, B, A.
            const alpha = p.alpha
            const a = alpha > 0 ? (alpha < 1 ? alpha : 1) : 0
            const tint = p.tint
            const color =
                ((((a * 255) | 0) << 24) | ((tint & 255) << 16) | (tint & 0xff00) | ((tint >> 16) & 255)) >>> 0

            // Corners: top left, top right, bottom left, bottom right of the frame.
            f[o] = x + x0c - y0s
            f[o + 1] = y + x0s + y0c
            f[o + 2] = u0
            f[o + 3] = v0
            w[o + 4] = color
            f[o + 5] = x + x1c - y0s
            f[o + 6] = y + x1s + y0c
            f[o + 7] = u1
            f[o + 8] = v0
            w[o + 9] = color
            f[o + 10] = x + x0c - y1s
            f[o + 11] = y + x0s + y1c
            f[o + 12] = u0
            f[o + 13] = v1
            w[o + 14] = color
            f[o + 15] = x + x1c - y1s
            f[o + 16] = y + x1s + y1c
            f[o + 17] = u1
            f[o + 18] = v1
            w[o + 19] = color
            kept++
        }

        live.length = kept
        slots.length = kept
        this._retired = 0
        this._droppedSinceWrite = false
        // Runs past the new count would keep images alive that may have been destroyed since.
        for (let r = runs; r < previousRuns; r++) pages[r] = null
        this.runCount = runs
        this.stale = false
    }

    /** Drops the dead slots, keeping the order of the live ones. */
    protected _dropRetired(): void {
        const live = this._live
        const slots = this._slots
        let kept = 0
        for (let i = 0; i < live.length; i++) {
            const slot = slots[i]
            if (live[i].renderHandle !== slot) {
                this._spare.push(slot)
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

    /** Drops every slot, live or dead; the handles of the live ones are the caller's to clear. */
    protected _dropAll(): void {
        const slots = this._slots
        for (let i = 0; i < slots.length; i++) this._spare.push(slots[i])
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

    /** Makes room for at least `count` particles, doubling, so growing is rare. */
    protected _grow(count: number): void {
        let capacity = this._capacity > 0 ? this._capacity : INITIAL_CAPACITY
        while (capacity < count) capacity *= 2
        const bytes = new ArrayBuffer(capacity * QUAD_WORDS * 4)
        this.floats = new Float32Array(bytes)
        this.words = new Uint32Array(bytes)
        this._capacity = capacity
    }
}
