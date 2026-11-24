import type { ParticleItem } from '../simulation/ParticleItem'
import type { ParticleSnapshot, ParticleSnapshotObject } from '../types/events'

/**
 * The `ParticleSnapshot` an event hands its listeners:
 * a copy of the particle as it is at the trigger, with the position of the
 * playback (`x`, `y`) added for `parentX`/`parentY`. Numbers only: no
 * reference to the pooled particle, its layer or anything of the instance.
 *
 * Read-only for real: one copy per event, shared by all its
 * listeners, so its fields are getters with no setter, and assigning one
 * throws a `TypeError` in strict mode (a listener's module is). The numbers
 * live in private fields, so nothing is frozen per event: it costs what a
 * plain object of the same fields does.
 */
export class ReadonlyParticleSnapshot implements ParticleSnapshot {
    readonly #x: number
    readonly #y: number
    readonly #parentX: number
    readonly #parentY: number
    readonly #velocityX: number
    readonly #velocityY: number
    readonly #rotation: number
    readonly #scaleX: number
    readonly #scaleY: number
    readonly #alpha: number
    readonly #tint: number
    readonly #lifetime: number
    readonly #currentLife: number

    constructor(particle: ParticleItem, x: number, y: number) {
        this.#x = particle.x
        this.#y = particle.y
        this.#parentX = particle.x + x
        this.#parentY = particle.y + y
        this.#velocityX = particle.velocityX
        this.#velocityY = particle.velocityY
        this.#rotation = particle.rotation
        this.#scaleX = particle.scaleX
        this.#scaleY = particle.scaleY
        this.#alpha = particle.alpha
        this.#tint = particle.tint
        this.#lifetime = particle.lifetime
        this.#currentLife = particle.currentLife
    }

    /** Position in the space of the animation. */
    public get x(): number {
        return this.#x
    }

    public get y(): number {
        return this.#y
    }

    /** Position in the space of the playback's parent: `x + pb.x`, `y + pb.y`. */
    public get parentX(): number {
        return this.#parentX
    }

    public get parentY(): number {
        return this.#parentY
    }

    public get velocityX(): number {
        return this.#velocityX
    }

    public get velocityY(): number {
        return this.#velocityY
    }

    public get rotation(): number {
        return this.#rotation
    }

    public get scaleX(): number {
        return this.#scaleX
    }

    public get scaleY(): number {
        return this.#scaleY
    }

    public get alpha(): number {
        return this.#alpha
    }

    public get tint(): number {
        return this.#tint
    }

    public get lifetime(): number {
        return this.#lifetime
    }

    public get currentLife(): number {
        return this.#currentLife
    }

    /** A new plain object with every field, built only when asked for: a mutable copy, the caller's. */
    public toObject(): ParticleSnapshotObject {
        return {
            x: this.#x,
            y: this.#y,
            parentX: this.#parentX,
            parentY: this.#parentY,
            velocityX: this.#velocityX,
            velocityY: this.#velocityY,
            rotation: this.#rotation,
            scaleX: this.#scaleX,
            scaleY: this.#scaleY,
            alpha: this.#alpha,
            tint: this.#tint,
            lifetime: this.#lifetime,
            currentLife: this.#currentLife,
        }
    }

    /** What `JSON.stringify` writes: `toObject()`. */
    public toJSON(): ParticleSnapshotObject {
        return this.toObject()
    }
}
