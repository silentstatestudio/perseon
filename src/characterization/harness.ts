import { PerseonIntegration } from '../core/simulation/PerseonIntegration'
import type { PerseonAnimation } from '../core/simulation/PerseonAnimation'
import type { PerseonPlayback } from '../core/simulation/PerseonPlayback'
import { FakeRenderer, FakeTicker } from '../core/testing'
import type { FakeRenderNode } from '../core/testing'
import type { IParticleGroup, IParticleVisualState, IRenderNode, IRenderRootNode } from '../core/rendering'
import type { ParticleAnimationOptions } from '../core/types'
import { withSeed } from './fixtures'
import { particleVelocity, play as playThroughSurface } from './surface'

/**
 * Characterization harness: drives an animation the way a game does and reports
 * what the renderer sees, frame by frame.
 *
 * It only touches surfaces that are meant to stay stable — `PerseonIntegration`
 * → `createAnimation` → `play`, the fake ticker and renderer, and the
 * `IParticleVisualState` the render groups hold — so a trace recorded today is
 * comparable with one recorded after a later change. Any API that may be retired
 * or changed goes through `surface.ts`, never through here.
 */

/**
 * Whether a characterization file pins today's behavior (`'as-is'`) or the
 * intended one (`'changed'`); see the "Rules" in this folder's README. Each file
 * exports one: `export const status: Status = 'as-is'`.
 */
export type Status = 'as-is' | 'changed'

/** Seed every characterization uses unless it is about the seed itself. */
export const DEFAULT_SEED = 1

/**
 * 50 fps: an exact float, above the default 60 Hz update gate, and 25 frames make
 * 0.5 s. Some reference numbers were taken at `1000 / 60` × 30 frames: a test
 * that checks them passes that `deltaMS` and those `frames`.
 */
export const DEFAULT_DELTA_MS = 20

/** Stand-in for the host container a playback mounts under. */
export const WORLD = { name: 'characterization-world' }

/** One particle as the renderer sees it on one frame. */
export interface TracedParticle {
    /**
     * Stable for one life of one particle, in birth order. A pooled particle
     * reborn gets a new id, so ids are what to follow across frames, not objects.
     */
    id: number
    /** Index of the playback's root node in the renderer, in creation order. */
    root: number
    /** Index of the emitter (child node) under that root, in declaration order. */
    emitter: number
    /** Index of the render group (= layer) under that emitter, in z-order. */
    group: number
    /** Position in the playback's space: the particle's plus its emitter node's. */
    x: number
    y: number
    /**
     * The velocity the engine holds for the particle, in px/s, read through
     * `surface.particleVelocity` — not derived from positions, which would give
     * the mean of the velocities at the start and at the end of the step instead.
     */
    vx: number
    vy: number
    rotation: number
    scaleX: number
    scaleY: number
    alpha: number
    tint: number
    anchorX: number
    anchorY: number
    /** Source string the texture was resolved from (the frame of a sprite), if any. */
    texture: string | undefined
}

/** What the renderer holds after a frame. */
export interface TraceFrame {
    /** Pumps so far: frame 0 is right after `play()` (warm-up included). */
    index: number
    /** Milliseconds pumped so far. */
    timeMS: number
    /** In render order: by root, emitter, group, then position in the group. */
    particles: TracedParticle[]
}

export interface StageOptions {
    /**
     * Animation seed, written into the config through `fixtures.withSeed`.
     * Defaults to `DEFAULT_SEED`; pass `undefined` explicitly for an unseeded one.
     */
    seed?: number | undefined
}

export interface PlayOptions {
    /** The host container. Defaults to `WORLD`. */
    parent?: unknown
    x?: number
    y?: number
    emit?: boolean
    /**
     * This playback's own seed (the `seed` option of `play()`). Distinct
     * from the stage's `seed`, which is the animation's.
     */
    seed?: number
}

/**
 * An integration with one animation created and nothing played yet: the
 * lower-level entry point, for a test that needs several plays, pool recycling
 * or to act between frames in ways `runTrace` does not cover.
 */
export interface Stage {
    readonly perseon: PerseonIntegration
    readonly renderer: FakeRenderer
    readonly ticker: FakeTicker
    readonly animation: PerseonAnimation
    /** The exact object handed to `createAnimation` (seed applied). */
    readonly config: ParticleAnimationOptions
    /** Milliseconds pumped so far. */
    readonly timeMS: number
    /** Frames pumped so far. */
    readonly frameIndex: number
    play(options?: PlayOptions): PerseonPlayback
    /** Pump `times` frames of `deltaMS` each and return what the renderer shows after the last one. */
    pump(deltaMS?: number, times?: number): TraceFrame
    /** What the renderer shows now, without pumping. */
    snapshot(): TraceFrame
    destroy(): void
}

export const createStage = (config: ParticleAnimationOptions, options: StageOptions = {}): Stage => {
    const seed = 'seed' in options ? options.seed : DEFAULT_SEED
    const seeded = withSeed(config, seed)

    const renderer = new FakeRenderer()
    const births = trackBirths(renderer)
    const ticker = new FakeTicker()
    const perseon = new PerseonIntegration(renderer, ticker)
    const animation = perseon.createAnimation(seeded)

    let timeMS = 0
    let frameIndex = 0

    const snapshot = (): TraceFrame => {
        const particles: TracedParticle[] = []
        renderer.nodes.forEach((root, rootIndex) => {
            root.children.forEach((emitterNode, emitterIndex) => {
                emitterNode.groups.forEach((group, groupIndex) => {
                    group.particles.forEach((particle) => {
                        const velocity = particleVelocity(particle)
                        particles.push({
                            id: births.idOf(particle),
                            root: rootIndex,
                            emitter: emitterIndex,
                            group: groupIndex,
                            x: emitterNode.x + particle.x,
                            y: emitterNode.y + particle.y,
                            vx: velocity.x,
                            vy: velocity.y,
                            rotation: particle.rotation,
                            scaleX: particle.scaleX,
                            scaleY: particle.scaleY,
                            alpha: particle.alpha,
                            tint: particle.tint,
                            anchorX: particle.anchorX,
                            anchorY: particle.anchorY,
                            texture: textureSourceOf(renderer, particle),
                        })
                    })
                })
            })
        })
        return { index: frameIndex, timeMS, particles }
    }

    return {
        perseon,
        renderer,
        ticker,
        animation,
        config: seeded,
        get timeMS() {
            return timeMS
        },
        get frameIndex() {
            return frameIndex
        },
        play: ({ parent = WORLD, ...play }: PlayOptions = {}) => playThroughSurface(animation, { parent, ...play }),
        pump: (deltaMS = DEFAULT_DELTA_MS, times = 1) => {
            for (let i = 0; i < times; i++) {
                ticker.pump(deltaMS)
                timeMS += deltaMS
                frameIndex += 1
            }
            return snapshot()
        },
        snapshot,
        destroy: () => perseon.destroy(),
    }
}

export interface TraceOptions extends StageOptions {
    /** Frames to pump after `play()`. Default 10. */
    frames?: number
    deltaMS?: number
    /** Where and how the single playback is played. */
    play?: PlayOptions
    /**
     * Called before pumping frame `frame` (1-based), with the playback and the
     * stage: the hook for acting mid-run (moving an emitter, setting a value…),
     * always through `surface.ts` when the API may be retired or changed.
     */
    beforeFrame?: (frame: number, playback: PerseonPlayback, stage: Stage) => void
}

export interface Trace {
    /** `frames[k]` is the state after `k` pumps; `frames[0]` is right after `play()`. */
    frames: TraceFrame[]
    playback: PerseonPlayback
    stage: Stage
    /** The last frame. */
    last: TraceFrame
}

/**
 * Play `config` once and record what the renderer shows after `play()` and after
 * each of `frames` pumps. The integration is left alive (the trace's `stage`),
 * so a test may keep inspecting it; `stage.destroy()` is optional in a test.
 */
export const runTrace = (config: ParticleAnimationOptions, options: TraceOptions = {}): Trace => {
    const { frames = 10, deltaMS = DEFAULT_DELTA_MS, play, beforeFrame, ...stageOptions } = options
    const stage = createStage(config, stageOptions)
    const playback = stage.play(play)

    const recorded: TraceFrame[] = [stage.snapshot()]
    for (let frame = 1; frame <= frames; frame++) {
        beforeFrame?.(frame, playback, stage)
        recorded.push(stage.pump(deltaMS))
    }

    return { frames: recorded, playback, stage, last: recorded[recorded.length - 1] }
}

/** The particle with `id` on `frame`, or `undefined` if it is not on screen then. */
export const particleById = (frame: TraceFrame, id: number): TracedParticle | undefined =>
    frame.particles.find((particle) => particle.id === id)

/** One particle's life across a trace: its state on every frame it is on screen. */
export const lifeOf = (trace: Trace, id: number): TracedParticle[] =>
    trace.frames.flatMap((frame) => frame.particles.filter((particle) => particle.id === id))

/**
 * Births are what the render groups are told: every `addParticle` is a new life.
 * Wrapping the fake renderer's factories (on this instance only) catches every
 * group, including those created after `play()`, without touching the engine.
 */
const trackBirths = (renderer: FakeRenderer) => {
    const ids = new WeakMap<IParticleVisualState, number>()
    let next = 0
    const born = (particle: IParticleVisualState) => ids.set(particle, next++)

    const trackGroup = (group: IParticleGroup): IParticleGroup => {
        const addParticle = group.addParticle.bind(group)
        group.addParticle = (particle, index) => {
            born(particle)
            addParticle(particle, index)
        }
        return group
    }

    const trackNode = <T extends IRenderNode>(node: T): T => {
        const fake = node as unknown as FakeRenderNode
        const createParticleGroup = fake.createParticleGroup.bind(fake)
        fake.createParticleGroup = (options) => trackGroup(createParticleGroup(options))
        const createChildNode = fake.createChildNode.bind(fake)
        fake.createChildNode = () => trackNode(createChildNode())
        return node
    }

    const createRootNode = renderer.createRootNode.bind(renderer)
    renderer.createRootNode = (): IRenderRootNode => trackNode(createRootNode())

    return {
        idOf(particle: IParticleVisualState): number {
            const id = ids.get(particle)
            if (id !== undefined) return id
            // Only reachable for a particle placed without `addParticle`.
            born(particle)
            return ids.get(particle) as number
        },
    }
}

const textureSourceOf = (renderer: FakeRenderer, particle: IParticleVisualState): string | undefined => {
    for (const [source, reference] of renderer.textureCache) {
        if (reference === particle.texture) return typeof source === 'string' ? source : undefined
    }
    return undefined
}
