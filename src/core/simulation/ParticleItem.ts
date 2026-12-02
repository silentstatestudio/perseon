import { ParameterTypeChecker } from '../parameters/ParameterTypeChecker'
import { EMPTY_PARTICLE_EVENTS, type ParticleEventTrigger } from '../events'
import type { ParticleLayer } from './ParticleLayer'
import type { RandomListState } from '../types'
import type {
    CompiledParticleInitOptions,
    ParameterUpdateOptions,
    ParameterInitOptions,
    ParticleProgramContext,
    ParticleSpriteAnimationParameters,
    KillBehavior,
    SpriteAnimationTexturesOptions,
} from '../types'
import { clamp } from '../utils'
import { DAMPING_CONFIG } from '../parameters/parametersDefinitions'
import type { IParticleVisualState, IShape, ITextureRef, IRenderer } from '../rendering'
import { EMPTY_TEXTURE_REF } from '../rendering'
import { pointForceIdOf } from '../parameters/programLayout'

/** Below this squared speed damping is skipped (see `DAMPING_CONFIG.minSpeed`). */
const MIN_DAMPED_SPEED_SQ = DAMPING_CONFIG.minSpeed * DAMPING_CONFIG.minSpeed

// Not `implements PoolItem`: the pool's `init` is engine-only and left out of the
// published declarations, so the pool checks the shape where it is built instead.
/**
 * Renderer-agnostic particle. Holds physics, lifecycle, and visual state as
 * plain fields. The render adapter mirrors these fields to its backend each
 * frame via `IParticleGroup.syncFrame`.
 *
 * A host extends it to give its particles state and behavior of their own, and
 * hands the subclass to an emitter as `EmitterOptions.ParticleClass`: the hooks
 * are `onInit` and `onUpdate`, and an override of `reset` that calls
 * `super.reset()` clears its own state when the particle goes back to the pool.
 *
 * The engine pools its particles and calls `reset` and `destroy` on them; the
 * setup of a recycled particle and its step on every tick are the engine's own
 * and not part of this class's public surface.
 *
 * Names reserved for the engine, which a subclass cannot declare (doing so is a
 * compile error):
 * - `init`, `updatePhysics`, `updateEnvironment`, `updateTexture`: what the
 *   engine does with a particle, declared here as reserved methods.
 * - `layer`, `mem`, `bornX`, `bornY`: the engine's per-particle state,
 *   declared here as private members.
 *
 * The rest of the public fields are the particle's state, which the engine
 * writes as it simulates it: a hook may read them and write the visual and
 * physical ones (`x`, `velocityX`, `alpha`, `tint`…); a subclass must not
 * redeclare them with another meaning.
 */
export class ParticleItem implements IParticleVisualState {
    // ── Visual state (was inherited from PIXI Particle) ─────────────────────
    /** Horizontal position, in pixels, in the space its emitter draws in. */
    public x: number = 0
    /** Vertical position, in pixels, in the same space as `x`. */
    public y: number = 0
    /** Horizontal scale factor: 1 draws the texture at its own width. */
    public scaleX: number = 1
    /** Vertical scale factor: 1 draws the texture at its own height. */
    public scaleY: number = 1
    /** Rotation, in radians, around the anchor. */
    public rotation: number = 0
    /** Opacity, from 0 (invisible) to 1 (opaque). */
    public alpha: number = 1
    /** Color multiplied over the texture, as a `0xRRGGBB` number; `0xffffff` leaves it as it is. */
    public tint: number = 0xffffff
    /** Horizontal anchor as a fraction of the texture's width; 0.5 is the center. */
    public anchorX: number = 0.5
    /** Vertical anchor as a fraction of the texture's height; 0.5 is the center. */
    public anchorY: number = 0.5
    /** The texture drawn now; the sprite-sheet animation swaps it as frames advance. */
    public texture: ITextureRef = EMPTY_TEXTURE_REF
    /**
     * Opaque backend slot (see `IParticleVisualState.renderHandle`). The render
     * adapter stashes this particle's mirror object here so its per-frame sync
     * skips a map lookup. Cleared on `reset()` before the item is recycled.
     */
    public renderHandle: unknown = undefined

    // ── Pool / engine bookkeeping ───────────────────────────────────────────
    /** Whether the particle is waiting in its pool rather than alive. Written by the engine; a host only reads it. */
    public inPool: boolean = false

    /**
     * Id of the particle type this instance was spawned from
     * (`ParticleLayerOptions.id`). `undefined` when the host supplied no id. The
     * engine reads this on kill to keep its per-type alive counts accurate.
     */
    public sourceParticleId: string | undefined = undefined

    /**
     * The Particle Layer this instance was spawned from, or `null` while it is
     * in the pool. The engine reads it on add/kill to route the particle to its
     * own render group (one group per layer) — the layer itself rather than an
     * index into its emitter, because a layer added or removed at runtime
     * renumbers that index under every particle already alive.
     *
     * Reserved for the engine: private so a subclass cannot declare the name,
     * and read by the engine's other classes as `particle['layer']`.
     */
    // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/naming-convention -- private and without `_`: the published declarations reserve this very name against a subclass
    private layer: ParticleLayer | null = null
    /**
     * The layer's list memory, captured at spawn so the update path points the
     * context at it without going through the layer.
     */
    protected _listState: RandomListState = []

    /** The random value drawn at birth; read through `seed`. */
    protected _seed: number = 0
    /** The state of the particle's texture-frame animation, or `null` when it has none or it has ended. */
    protected _spriteAnimation: ParticleSpriteAnimationParameters | null = null

    /**
     * The state the layer's program keeps per particle: frozen
     * bases of modulated values, the polar components of a recomposed vector,
     * point-force factors, the `'particle'` locals it reads. Indexed by the
     * layout of the program its layer runs (`compiledParameters.layout`), and only written by that program.
     *
     * Sized once to the most any layer of the emitter needs, so the pool can
     * hand the same particle to any of them without allocating at birth;
     * zeroed when the particle goes back to the pool.
     *
     * Reserved for the engine, as `layer`: the compiled operations reach it as `particle['mem']`.
     */
    // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/naming-convention -- as `layer`
    private mem: Float64Array = NO_MEMORY

    /**
     * The emission transform it was born with: the layer's,
     * its emitter's and the playback's, summed at birth. A position the layer
     * writes live (Linked or modulated) is written over it, so a change of
     * transform never moves a live particle.
     *
     * Reserved for the engine, as `layer`: the compiled operations reach it as `particle['bornX']`.
     */
    // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/naming-convention -- as `layer`
    private bornX: number = 0
    /** Reserved for the engine, as `bornX`. */
    // eslint-disable-next-line no-restricted-syntax, @typescript-eslint/naming-convention -- as `layer`
    private bornY: number = 0

    // ── Physics state ───────────────────────────────────────────────────────
    /** Horizontal velocity, in pixels per second. */
    public velocityX: number = 0
    /** Vertical velocity, in pixels per second. */
    public velocityY: number = 0
    /** Horizontal acceleration, in pixels per second squared. */
    public accelerationX: number = 0
    /** Vertical acceleration, in pixels per second squared. */
    public accelerationY: number = 0
    /** Rate of change of `scaleX`, per second. */
    public scaleVelocityX: number = 0
    /** Rate of change of `scaleY`, per second. */
    public scaleVelocityY: number = 0
    /** Rate of change of `scaleVelocityX`, per second squared. */
    public scaleAccelerationX: number = 0
    /** Rate of change of `scaleVelocityY`, per second squared. */
    public scaleAccelerationY: number = 0
    /** Rate of change of `rotation`, in radians per second. */
    public rotationVelocity: number = 0
    /** Rate of change of `rotationVelocity`, in radians per second squared. */
    public rotationAcceleration: number = 0
    /** Rate of change of `alpha`, per second. */
    public alphaVelocity: number = 0
    /** Rate of change of `alphaVelocity`, per second squared. */
    public alphaAcceleration: number = 0
    /** Cap on the absolute value of `velocityX`, in pixels per second; negative means no cap. */
    public maxVelocityX: number = -1
    /** Cap on the absolute value of `velocityY`, in pixels per second; negative means no cap. */
    public maxVelocityY: number = -1
    /** Cap on the absolute value of `scaleVelocityX`; negative means no cap. */
    public maxScaleVelocityX: number = -1
    /** Cap on the absolute value of `scaleVelocityY`; negative means no cap. */
    public maxScaleVelocityY: number = -1
    /** Cap on the absolute value of `rotationVelocity`, in radians per second; negative means no cap. */
    public maxRotationVelocity: number = -1
    /** Cap on the absolute value of `alphaVelocity`; negative means no cap. */
    public maxAlphaVelocity: number = -1
    /** How long the particle lives, in seconds; `Infinity` until its layer gives it one. */
    public lifetime: number = Infinity
    /** Seconds lived so far. */
    public currentLife: number = 0
    /** Fraction of the lifetime lived, from 0 to 1; 0 while `lifetime` is 0. */
    public lifeProgress: number = 0
    /** How strongly the playback's gravity pulls this particle; 0 leaves it unaffected. */
    public gravityFactor: number = 0
    /** How strongly the playback's damping slows this particle; 0 leaves it unaffected. */
    public dampingFactor: number = 0
    /** How strongly the playback's wind pushes this particle; 0 leaves it unaffected. */
    public windFactor: number = 0

    // ── Kill region ─────────────────────────────────────────────────────────
    // Resolved once at spawn from its layer's `kill` config so the kill check
    // in the hot loop reads a direct shape reference, not a map lookup.
    /** The shape of the region named in its layer's `kill`, or `null` when the layer has none. */
    public killShape: IShape | null = null
    /** Whether that region kills the particle inside it (`inside`) or outside it (`outside`); `null` when the layer has no `kill`. */
    public killBehavior: KillBehavior | null = null
    /** Id of the region named in its layer's `kill`, carried so region events can name it in their payload; `null` when it has none. */
    public killRegionId: string | null = null
    /**
     * Which side of its kill region the particle was on last frame. `onRegionEnter` /
     * `onRegionExit` fire on the change of side, so this is seeded at spawn with
     * the particle's actual containment — being born inside is not an entry.
     * Written by the engine; a host only reads it.
     */
    public wasInsideKillRegion: boolean = false

    /**
     * Event names bound to this particle's triggers, copied from its compiled
     * parameters at spawn. The particle carries them because its triggers fire
     * from the engine's update loop, far from the compiler that grouped them.
     *
     * Read-only for the particle's whole life: it points at the compiled group
     * (shared by every particle of the type) or at the shared empty one.
     * Written by the engine at birth and when the particle goes back to its pool.
     */
    public events: Readonly<Record<ParticleEventTrigger, readonly string[]>> = EMPTY_PARTICLE_EVENTS

    /**
     * Time elapsed since the particle was born, in seconds. Alias of currentLife.
     * When used as a linked-parameter source, particles with no configured lifetime
     * (lifetime = Infinity) feed Infinity into the transfer function curve, which
     * clamps to the curve's last y-value for the entire particle lifetime.
     */
    public get lifeElapsed(): number {
        return this.currentLife
    }

    /** A random value of this particle, from 0 (inclusive) to 1 (exclusive): drawn at birth from its own generator. */
    public get seed(): number {
        return this._seed
    }

    /** Same as `x`. */
    public get positionX(): number {
        return this.x
    }

    /** Same as `y`. */
    public get positionY(): number {
        return this.y
    }

    // The four polar readers below are `ParameterSampler.vectorFromPoint` written out
    // (same `Math.sqrt` of the same sum, same `Math.atan2`), so a read that happens
    // for every particle on every tick builds no point and no vector.
    /** Speed, in pixels per second: the length of the velocity vector. */
    public get velocityMagnitude(): number {
        return Math.sqrt(this.velocityX * this.velocityX + this.velocityY * this.velocityY)
    }

    /** Direction of the velocity vector, in radians, as `Math.atan2(velocityY, velocityX)`. */
    public get velocityAngle(): number {
        return Math.atan2(this.velocityY, this.velocityX)
    }

    /** Length of the acceleration vector, in pixels per second squared. */
    public get accelerationMagnitude(): number {
        return Math.sqrt(this.accelerationX * this.accelerationX + this.accelerationY * this.accelerationY)
    }

    /** Direction of the acceleration vector, in radians, as `Math.atan2(accelerationY, accelerationX)`. */
    public get accelerationAngle(): number {
        return Math.atan2(this.accelerationY, this.accelerationX)
    }

    /**
     * Per-particle sensitivity to each global point force that acts on it,
     * keyed by force id. A new map on each read, built from the state the
     * engine keeps for the particle: a factor of 0 — declared so, or cleared
     * because the force was removed — leaves the force out, as the particle is
     * unaffected by it.
     */
    public get pointForceFactors(): ReadonlyMap<string, number> {
        const factors = new Map<string, number>()
        const layout = this.layer?.compiledParameters.layout
        if (!layout) return factors
        for (const entry of layout.entries) {
            if (entry.role !== 'pointForceFactor') continue
            const factor = this.mem[entry.index]
            if (factor) factors.set(pointForceIdOf(entry.node), factor)
        }
        return factors
    }

    /**
     * Configures sprite-sheet animation for this particle. All source ids are
     * pre-resolved to `ITextureRef` via the renderer's cache here, so the hot
     * update loop only indexes into the resolved array — no per-frame lookups.
     */
    public setSpriteAnimation(options: SpriteAnimationTexturesOptions, renderer: IRenderer, rng?: { next(): number }) {
        if (!ParameterTypeChecker.isSpriteAnimationOptions(options)) return

        const numTextures = options.textures.length
        if (numTextures === 0) {
            throw new Error('SpriteAnimationOptions must contain at least one texture.')
        }

        const animationFPS = options.animationFPS === undefined ? 12 : clamp(options.animationFPS, 0.01, 1000)
        let startFrame = options.startFrame === undefined ? 0 : clamp(options.startFrame, -1, numTextures - 1)

        const resolved: ITextureRef[] = new Array(numTextures)
        for (let i = 0; i < numTextures; i++) {
            resolved[i] = renderer.resolveTexture(options.textures[i])
        }

        this._spriteAnimation = {
            textures: resolved,
            elapsedTime: 0,
            intervalSec: 1 / animationFPS,
            currentIndex: 0,
            loop: options.animationLoop ?? true,
        }

        if (startFrame === -1) {
            const randomValue = rng ? rng.next() : Math.random()
            startFrame = Math.floor(randomValue * numTextures)
        }

        this.texture = resolved[startFrame]
        this._spriteAnimation.currentIndex = startFrame
        this._spriteAnimation.elapsedTime = 0
    }

    /**
     * Reserved for the engine, which sets up through it every particle it takes
     * from its pool. A subclass does its own setup in `onInit`: declaring a
     * member of this name is a compile error, and there is nothing to call.
     */
    public init(...reserved: never[]): never
    /**
     * Initialize the particle, as it leaves its pool to be born.
     *
     * @internal The engine's: a host's own setup goes in `onInit`.
     */
    public init(options: CompiledParticleInitOptions): void
    public init(options: CompiledParticleInitOptions) {
        const { layer, emitter } = options
        const { compiledParameters, listState } = layer
        const ctx = emitter.particleContext

        // Once per pooled item at most: every later birth finds it big enough.
        if (this.mem.length < compiledParameters.layout.size) this.mem = new Float64Array(emitter.particleMemSize)

        // The generator of the births, which the emitter reseeded with this particle's seed: with
        // several layers its first draw chose the layer, and the draws that follow are the particle's own.
        this._seed = ctx.rng.next()
        this.sourceParticleId = compiledParameters.id
        this.layer = layer
        this.events = compiledParameters.events
        // Before the setters, not after: they read it, and a pooled item still
        // carries the previous occupant's layer until this lands.
        this._listState = listState
        ctx.listState = listState

        // The origin of the birth, which the emitter worked out from the three levels of the emission
        // transform and their paths, kept: where it is born when the layer declares no position, and
        // what the position setters add to theirs.
        this.x = this.bornX = emitter.birthX
        this.y = this.bornY = emitter.birthY

        const ops = compiledParameters.onSpawnSetters
        for (let i = 0; i < ops.length; i++) ops[i](this, ctx)

        // Host callbacks get a literal of their own, as they always did, and
        // the list memory captured above rather than the shared context's. Their
        // `emitter` is the one of the generation in force, not the engine's own.
        const hostOnInit = compiledParameters.onInit
        if (hostOnInit !== null) {
            hostOnInit({ particle: this, emitter: emitter.hookEmitter, rng: ctx.rng, listState })
        }

        // Only when overridden, so a plain particle builds no literal for an
        // empty call. Read off the instance, not the class: an override can be
        // an instance field (`onInit = () => …`), which no prototype shows.
        if (this.onInit !== BASE_ON_INIT) {
            this.onInit({ particle: this, emitter: emitter.hookEmitter, rng: ctx.rng })
        }
    }

    /**
     * Reserved for the engine, which advances the particle's sprite-sheet
     * animation through it on every tick. Declaring a member of this name is a
     * compile error, and there is nothing to call.
     */
    public updateTexture(...reserved: never[]): never
    /**
     * Advances the sprite-sheet animation by `elapsedSec`. Indexes into the
     * pre-resolved texture array — no string lookup or cache hit per frame.
     *
     * @internal For `updatePhysics`.
     */
    public updateTexture(elapsedSec: number): void
    public updateTexture(elapsedSec: number) {
        if (this._spriteAnimation === null) return

        const numTextures = this._spriteAnimation.textures.length
        if (numTextures === 0) return

        this._spriteAnimation.elapsedTime += elapsedSec

        const { intervalSec } = this._spriteAnimation
        // The epsilon absorbs float error (0.3 - 0.1 - 0.1 = 0.0999…) so a step of exactly
        // N intervals advances N frames; the remainder is clamped at 0 and never accumulates drift.
        const epsilon = intervalSec * 1e-9
        const steps = Math.floor((this._spriteAnimation.elapsedTime + epsilon) / intervalSec)
        if (steps <= 0) return

        this._spriteAnimation.elapsedTime = Math.max(0, this._spriteAnimation.elapsedTime - steps * intervalSec)
        const nextIndex = this._spriteAnimation.currentIndex + steps

        if (nextIndex >= numTextures && !this._spriteAnimation.loop) {
            // Past the last frame without looping: stay on it and stop animating.
            this.texture = this._spriteAnimation.textures[numTextures - 1]
            this._spriteAnimation = null
            return
        }

        this._spriteAnimation.currentIndex = nextIndex % numTextures
        this.texture = this._spriteAnimation.textures[this._spriteAnimation.currentIndex]
    }

    /**
     * Reserved for the engine, which steps every live particle through it on
     * every tick. A subclass does its own step in `onUpdate`: declaring a member
     * of this name is a compile error, and there is nothing to call.
     */
    public updatePhysics(...reserved: never[]): never
    /**
     * Updates the particle's physics, visual properties, and lifecycle by
     * `ctx.elapsedSec`: the whole step, or, in the step the particle is
     * born in, its age (what is left of the step after its instant, never 0).
     * The operations of its program get `ctx` itself and read the step there.
     *
     * @internal The engine's, every tick: a host's own step goes in `onUpdate`.
     */
    public updatePhysics(ctx: ParticleProgramContext): void
    public updatePhysics(ctx: ParticleProgramContext) {
        const { elapsedSec, emitter } = ctx

        this.currentLife += elapsedSec
        this.lifeProgress = this.lifetime === 0 ? 0 : Math.min(this.currentLife / this.lifetime, 1)

        // The layer's program, read through the layer: one context, pointed at this particle's list memory,
        // and positional arguments — no literal per op.
        // No layer means a host callback already sent this particle back to
        // the pool this tick: it runs no program, as before.
        const layer = this.layer
        if (layer !== null) {
            const { onUpdateSetters: ops, onUpdate: hostOnUpdate } = layer.compiledParameters
            ctx.listState = this._listState
            for (let i = 0; i < ops.length; i++) ops[i](this, ctx)
            if (hostOnUpdate !== null) {
                hostOnUpdate({
                    particle: this,
                    elapsedSec,
                    emitter: emitter.hookEmitter,
                    rng: ctx.rng,
                    listState: this._listState,
                })
            }
        }

        this.updateTexture(elapsedSec)

        // Same check as `onInit`'s, on the instance.
        if (this.onUpdate !== BASE_ON_UPDATE) {
            this.onUpdate({ elapsedSec, particle: this, emitter: emitter.hookEmitter, rng: ctx.rng })
        }
    }

    /**
     * Reserved for the engine, which integrates the playback's gravity, damping and
     * wind through it. Declaring a member of this name is a compile error, and
     * there is nothing to call.
     */
    public updateEnvironment(...reserved: never[]): never
    /**
     * Integrates the continuous forces into the velocity over `elapsedSec`: the
     * acceleration, the playback's gravity and wind as two half impulses, and
     * between them the playback's damping (drag proportional to the square of
     * the speed) solved exactly, `v / (1 + c·|v|·elapsedSec)`. With the
     * position advancing by the mean of the velocity before and after, the
     * result barely depends on the step size. Part of the kinetics integration
     * (before the clamp), which calls it with its context.
     *
     * The step and the forces are read from `ctx` (`elapsedSec`, `env`) rather
     * than handed as arguments: a fractional argument of a call the JavaScript
     * engine does not inline is boxed, and once the integration grows past what
     * the engine inlines, this call is not (measured: a box per particle and step).
     *
     * @param ownAcceleration whether to integrate the particle's own acceleration along with the forces: false when
     * its layer declares none, so a value a host wrote by hand is not integrated.
     * @internal For the compiled integration.
     */
    public updateEnvironment(ctx: Pick<ParticleProgramContext, 'elapsedSec' | 'env'>, ownAcceleration: boolean): void
    public updateEnvironment(ctx: Pick<ParticleProgramContext, 'elapsedSec' | 'env'>, ownAcceleration: boolean) {
        const elapsedSec = ctx.elapsedSec
        const env = ctx.env
        let accelerationX = ownAcceleration ? this.accelerationX : 0
        let accelerationY = ownAcceleration ? this.accelerationY : 0
        const gravity = env.gravity
        if (gravity && this.gravityFactor) {
            accelerationY += gravity * this.gravityFactor
        }
        if (this.windFactor) {
            const wind = env.wind
            accelerationX += wind.x * this.windFactor
            accelerationY += wind.y * this.windFactor
        }
        const halfX = 0.5 * accelerationX * elapsedSec
        const halfY = 0.5 * accelerationY * elapsedSec
        let velocityX = this.velocityX + halfX
        let velocityY = this.velocityY + halfY

        const dampingCoef = env.dampingCoefficient
        if (dampingCoef && this.dampingFactor) {
            const speedSq = velocityX * velocityX + velocityY * velocityY
            if (speedSq > MIN_DAMPED_SPEED_SQ) {
                const factor = 1 / (1 + dampingCoef * this.dampingFactor * Math.sqrt(speedSq) * elapsedSec)
                velocityX *= factor
                velocityY *= factor
            }
        }

        this.velocityX = velocityX + halfX
        this.velocityY = velocityY + halfY
    }

    /**
     * Called once when the particle is born, after the engine has set it up and
     * after its layer's `ParticleLayerOptions.onInit`. Empty here: a
     * `ParticleClass` overrides it, as a method or as an arrow-function field.
     * @param _options the particle, its emitter and the particle's random generator.
     */
    public onInit(_options: ParameterInitOptions) {}
    /**
     * Called on every tick the particle lives, after the engine has stepped it
     * and after its layer's `ParticleLayerOptions.onUpdate`. Empty here, as `onInit`.
     * @param _options the seconds elapsed in this step, the particle, its emitter and the playback's shared random
     * generator: what is drawn from it repeats only with the same sequence of steps and depends on which other
     * particles drew before, but it never changes the birth values of any particle.
     */
    public onUpdate(_options: ParameterUpdateOptions) {}

    /**
     * Reset all particle values to defaults. Called when the particle goes back to its pool.
     * A `ParticleClass` with state of its own overrides it, calls `super.reset()`, and clears that state.
     */
    public reset() {
        this.x = 0
        this.y = 0
        this.scaleX = 1
        this.scaleY = 1
        this.rotation = 0
        this.alpha = 1
        this.tint = 0xffffff
        this.anchorX = 0.5
        this.anchorY = 0.5
        this.texture = EMPTY_TEXTURE_REF
        this.renderHandle = undefined

        this.velocityX = 0
        this.velocityY = 0
        this.accelerationX = 0
        this.accelerationY = 0
        this.scaleVelocityX = 0
        this.scaleVelocityY = 0
        this.scaleAccelerationX = 0
        this.scaleAccelerationY = 0
        this.rotationVelocity = 0
        this.rotationAcceleration = 0
        this.maxVelocityX = -1
        this.maxVelocityY = -1
        this.maxScaleVelocityX = -1
        this.maxScaleVelocityY = -1
        this.maxRotationVelocity = -1
        this.maxAlphaVelocity = -1
        this.alphaVelocity = 0
        this.alphaAcceleration = 0
        this.gravityFactor = 0
        this.dampingFactor = 0
        this.windFactor = 0
        this.mem.fill(0)
        this.bornX = 0
        this.bornY = 0
        this.killShape = null
        this.killBehavior = null
        this.killRegionId = null
        this.wasInsideKillRegion = false
        this.events = EMPTY_PARTICLE_EVENTS

        this._spriteAnimation = null
        this.sourceParticleId = undefined
        this.layer = null

        this.lifetime = Infinity
        this.currentLife = 0
        this.lifeProgress = 0
    }

    /** Called when the engine discards the particle; clears it like `reset`. */
    public destroy() {
        this.reset()
    }
}

/** The `mem` of a particle whose layers keep no state: shared, as it has no slot to write. */
const NO_MEMORY = new Float64Array(0)

// The base class's empty hooks, to tell an override from them without calling.
const BASE_ON_INIT = ParticleItem.prototype.onInit
const BASE_ON_UPDATE = ParticleItem.prototype.onUpdate
