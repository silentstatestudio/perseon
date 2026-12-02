import { describe, expect, test } from 'vitest'
import { readSceneFile } from '../testSupport/scenes'
import type { ITextureRef } from '../core/rendering'
import { PerseonPlayback } from '../core/simulation/PerseonPlayback'
import { ParticleItem } from '../core/simulation/ParticleItem'
import { FakeRenderer, FakeTicker } from '../core/testing'
import {
    ANIMATION_FORMAT_VERSION,
    type ParameterInitOptions,
    type ParameterUpdateOptions,
    type ParticleAnimationOptions,
    type ParticleLayerOptions,
} from '../core/types'

/*
 * Seeded replay, bit for bit. Every scene below is simulated for a fixed number of
 * frames at a fixed step, and after EVERY frame the state of EVERY live particle
 * (in the order of the emitter's live list) is folded into a digest over the raw
 * bits of its numbers: nothing is rounded, so a change in the last bit of any
 * field of any particle on any frame changes the digest. The digests are chained,
 * so the one recorded at a checkpoint covers every frame up to it.
 *
 * It exists to let the hot path of the engine be reworked (allocations, lookups)
 * with a proof that nothing observable moved: same state per particle and frame,
 * same order of the live list, same order and number of draws from the seeded
 * generator (a draw out of place changes every later birth). The expected values
 * were taken from the engine before such a rework. If one of them fails after a
 * deliberate change of behavior, regenerate them with PERSEON_GOLDEN_PRINT=1 and
 * say in the change why they moved.
 *
 * The first block are the load scenes in `src/testSupport/scenes/`, with their pool and rate cut
 * down so the test runs in seconds. The second block are scenes of this file,
 * written to reach what the load scenes do not: Linked sources that read the
 * velocity and acceleration vectors, sprite animation, values that integrate and
 * are clamped, a particle class with hooks, and the limit and spawn strategies.
 */

const STEP_MS = 1000 / 60
const FRAMES = 90
/** A digest is kept after these frames (counted from 1). */
const CHECKPOINTS = [1, 2, 5, 10, 20, 30, 45, 60, 75, 90]

// ── Digest ───────────────────────────────────────────────────────────────────

const scratch = new Float64Array(1)
const words = new Uint32Array(scratch.buffer)

/** Two 32-bit lanes over the raw words of whatever is added: 64 bits of fingerprint. */
class Digest {
    protected _first = 0x811c9dc5
    protected _second = 0x9e3779b9

    public word(value: number) {
        this._first = Math.imul(this._first ^ value, 0x01000193)
        this._second = Math.imul(this._second ^ (value + 0x7f4a7c15), 0x85ebca6b)
        this._second ^= this._second >>> 13
    }

    /** The exact bits of a double, `-0` and `NaN` payloads included. */
    public number(value: number) {
        scratch[0] = value
        this.word(words[0])
        this.word(words[1])
    }

    public text(value: string | undefined) {
        if (value === undefined) {
            this.word(0xffffffff)
            return
        }
        this.word(value.length)
        for (let index = 0; index < value.length; index++) this.word(value.charCodeAt(index))
    }

    public get hex(): string {
        return `${(this._first >>> 0).toString(16).padStart(8, '0')}${(this._second >>> 0).toString(16).padStart(8, '0')}`
    }

    public get lanes(): [number, number] {
        return [this._first, this._second]
    }
}

// ── What is read off a particle ──────────────────────────────────────────────

const addParticle = (
    digest: Digest,
    particle: ParticleItem,
    textureId: (texture: ITextureRef) => number,
    extra: ((particle: ParticleItem) => number[]) | undefined,
) => {
    digest.number(particle.x)
    digest.number(particle.y)
    digest.number(particle.velocityX)
    digest.number(particle.velocityY)
    digest.number(particle.accelerationX)
    digest.number(particle.accelerationY)
    digest.number(particle.rotation)
    digest.number(particle.rotationVelocity)
    digest.number(particle.rotationAcceleration)
    digest.number(particle.scaleX)
    digest.number(particle.scaleY)
    digest.number(particle.scaleVelocityX)
    digest.number(particle.scaleVelocityY)
    digest.number(particle.scaleAccelerationX)
    digest.number(particle.scaleAccelerationY)
    digest.number(particle.alpha)
    digest.number(particle.alphaVelocity)
    digest.number(particle.alphaAcceleration)
    digest.number(particle.tint)
    digest.number(particle.anchorX)
    digest.number(particle.anchorY)
    digest.number(textureId(particle.texture))
    digest.number(particle.lifetime)
    digest.number(particle.currentLife)
    digest.number(particle.lifeProgress)
    digest.number(particle.gravityFactor)
    digest.number(particle.dampingFactor)
    digest.number(particle.windFactor)
    digest.number(particle.maxVelocityX)
    digest.number(particle.maxVelocityY)
    digest.number(particle.maxScaleVelocityX)
    digest.number(particle.maxScaleVelocityY)
    digest.number(particle.maxRotationVelocity)
    digest.number(particle.maxAlphaVelocity)
    digest.number(particle['bornX'])
    digest.number(particle['bornY'])
    digest.number(particle.seed)
    digest.text(particle.sourceParticleId)
    // The hidden state of the layer's program: accumulators, frozen bases, locals.
    for (let slot = 0; slot < particle['mem'].length; slot++) digest.number(particle['mem'][slot])
    if (extra !== undefined) for (const value of extra(particle)) digest.number(value)
}

interface Scene {
    config: ParticleAnimationOptions
    /** Runs before the first frame, once the playback exists (it is already started). */
    setUp?: (playback: PerseonPlayback) => void
    /** Runs before every frame; `frame` counts from 0. */
    beforeFrame?: (playback: PerseonPlayback, frame: number) => void
    /** Numbers of a particle the engine does not own (a particle class's own state). */
    extra?: (particle: ParticleItem) => number[]
    /** Whatever the scene's own callbacks counted, added to the record. */
    counters?: () => number[]
}

export interface SceneFingerprint {
    /** Live particles after each checkpoint frame. */
    alive: number[]
    /** The chained digest after each checkpoint frame. */
    digests: string[]
    /** The next number of every emitter's generator after the last frame. */
    rng: number[]
    /** The scene's own counters, when it has any. */
    counters: number[]
}

const fingerprintOf = (scene: Scene): SceneFingerprint => {
    const renderer = new FakeRenderer()
    const ticker = new FakeTicker()
    const playback = new PerseonPlayback(scene.config, renderer, ticker)
    playback.start(true)
    scene.setUp?.(playback)

    const textureIds = new Map<ITextureRef, number>()
    const textureId = (texture: ITextureRef) => {
        let id = textureIds.get(texture)
        if (id === undefined) {
            id = textureIds.size
            textureIds.set(texture, id)
        }
        return id
    }

    let chainFirst = 0
    let chainSecond = 0
    const alive: number[] = []
    const digests: string[] = []

    for (let frame = 1; frame <= FRAMES; frame++) {
        scene.beforeFrame?.(playback, frame - 1)
        ticker.pump(STEP_MS)

        const digest = new Digest()
        digest.word(chainFirst)
        digest.word(chainSecond)
        const emitters = playback.instance.emitters
        digest.word(emitters.length)
        for (const emitter of emitters) {
            const particles = emitter.particles
            digest.word(particles.length)
            for (const particle of particles) addParticle(digest, particle, textureId, scene.extra)
        }
        // The order each render group holds its particles in: where a birth was inserted.
        const live = new Map<unknown, number>()
        emitters.forEach((emitter) => emitter.particles.forEach((particle, index) => live.set(particle, index)))
        for (const group of renderer.groups) {
            digest.word(group.particles.length)
            for (const particle of group.particles) digest.word(live.get(particle) ?? -1)
        }
        ;[chainFirst, chainSecond] = digest.lanes

        if (CHECKPOINTS.includes(frame)) {
            alive.push(emitters.reduce((total, emitter) => total + emitter.particles.length, 0))
            digests.push(digest.hex)
        }
    }

    const rng = playback.instance.emitters.map((emitter) => emitter.getRng().next())
    const counters = scene.counters?.() ?? []
    playback.destroy()
    return { alive, digests, rng, counters }
}

// ── The load scenes, cut down ─────────────────────────────────────────

/** The scene with its pool, and its rate when it has one, cut to a size a test can afford. */
const shrunk = (name: string): ParticleAnimationOptions => {
    const options = structuredClone(readSceneFile(name))
    for (const emitter of options.emitters) {
        if (emitter.capacity !== undefined) {
            emitter.capacity.maxAlive = 400
            emitter.capacity.initialPoolSize = 400
        }
        if (emitter.emission !== undefined && 'rate' in emitter.emission) emitter.emission.rate = 200
    }
    return options
}

const loadScenes = (): Record<string, Scene> => {
    let gone = 0
    let goneSum = 0
    return {
        load: { config: shrunk('particle-load-10k') },
        'linked and modulated': { config: shrunk('runtime-linked-modulated') },
        noise: { config: shrunk('runtime-noise-modulated') },
        onDeath: {
            config: shrunk('runtime-ondeath'),
            setUp: (playback) => {
                playback.on('gone', (event) => {
                    gone++
                    goneSum += event.particle?.x ?? 0
                })
            },
            counters: () => [gone, goneSum],
        },
        'param per frame': {
            config: readSceneFile('runtime-param-frame'),
            beforeFrame: (playback, frame) => playback.param('intensity').set(0.25 + 0.5 * ((frame % 60) / 60)),
        },
        'play burst': { config: readSceneFile('runtime-play-burst') },
        'play with params': {
            config: readSceneFile('runtime-play-params'),
            setUp: (playback) => playback.param('power').set(0.25),
        },
    }
}

// ── Scenes of this file ──────────────────────────────────────────────────────

const TAU = Math.PI * 2

const animationOf = (
    seed: number,
    layers: ParticleLayerOptions | ParticleAnimationOptions['emitters'][number]['particles'],
    emitter: Partial<ParticleAnimationOptions['emitters'][number]> = {},
    forces: ParticleAnimationOptions['externalForces'] = {
        gravity: 120,
        damping: 0.2,
        wind: { angle: 0.5, magnitude: 30 },
    },
): ParticleAnimationOptions => ({
    formatVersion: ANIMATION_FORMAT_VERSION,
    randomness: { seed },
    externalForces: forces,
    emitters: [
        {
            id: 'golden',
            capacity: { maxAlive: 250, initialPoolSize: 250 },
            emission: { rate: 125 },
            initialState: { simulateTime: 1.5 },
            particles: layers,
            ...emitter,
        },
    ],
})

const line = (from: [number, number], to: [number, number]) => ({
    points: [
        { x: from[0], y: from[1] },
        { x: to[0], y: to[1] },
    ],
    segmentBends: [0.2],
})

const sine = (frequency: number, amplitude: number, timeSource?: 'lifeProgress') => ({
    source: {
        type: 'modulator' as const,
        modulator: {
            shape: 'sine' as const,
            frequency,
            amplitude,
            offset: 0,
            phase: 0,
            ...(timeSource && { timeSource }),
        },
    },
    blend: 'add' as const,
    strength: 1,
})

/** Linked fields that read the velocity and the acceleration, as a vector and as polar components. */
const vectorSources: ParticleLayerOptions = {
    id: 'vectors',
    texture: 'dot',
    lifetime: 2,
    kinetics: {
        velocity: { angle: { min: 0, max: TAU }, magnitude: { min: 40, max: 220 } },
        acceleration: { angle: { min: 0, max: TAU }, magnitude: { min: 5, max: 60 } },
        maxVelocity: 500,
    },
    scale: { value: { sourceParameterId: 'velocityMagnitude', transferFunction: line([0, 0.2], [400, 1.6]) } },
    alpha: { value: { sourceParameterId: 'accelerationMagnitude', transferFunction: line([0, 1], [120, 0.2]) } },
    rotation: { value: { sourceParameterId: 'velocityAngle', transferFunction: line([-3.2, 0], [3.2, TAU]) } },
    color: {
        value: {
            sourceParameterId: 'accelerationAngle',
            stops: [
                [-3.2, 0xff4040],
                [0, 0x40ff40],
                [3.2, 0x4040ff],
            ],
        },
    },
    externalForces: { gravityFactor: 1, dampingFactor: 1, windFactor: 1 },
}

/** The same sources on a second layer, through a modulated value and a Linked velocity, and Linked scale per axis. */
const vectorSourcesInStacks: ParticleLayerOptions = {
    id: 'vectorStacks',
    texture: 'dot',
    lifetime: 1.5,
    kinetics: {
        velocity: { angle: { min: 0, max: TAU }, magnitude: { min: 20, max: 120 } },
        acceleration: { angle: { min: 0, max: TAU }, magnitude: 30 },
    },
    scale: {
        value: {
            x: { sourceParameterId: 'velocityAngle', transferFunction: line([-3.2, 0.5], [3.2, 1.5]) },
            y: { sourceParameterId: 'accelerationAngle', transferFunction: line([-3.2, 1.5], [3.2, 0.5]) },
        },
    },
    alpha: {
        value: {
            base: { sourceParameterId: 'velocityMagnitude', transferFunction: line([0, 1], [200, 0.3]) },
            modifiers: [sine(2, 0.2)],
        },
    },
    rotation: {
        value: 0,
        velocity: { sourceParameterId: 'accelerationMagnitude', transferFunction: line([0, 0], [60, 3]) },
    },
    externalForces: { gravityFactor: 0.5 },
}

/** Sprite animation, one layer that loops from a random frame and one that does not, and a plain texture. */
const spriteLayers = {
    selectionMode: 'random' as const,
    values: [
        {
            value: {
                id: 'looping',
                texture: {
                    textures: ['a0', 'a1', 'a2', 'a3', 'a4'],
                    animationFPS: 14,
                    startFrame: -1,
                    animationLoop: true,
                },
                lifetime: { min: 0.8, max: 2 },
                kinetics: { velocity: { angle: { min: 0, max: TAU }, magnitude: { min: 30, max: 90 } } },
            } satisfies ParticleLayerOptions,
        },
        {
            value: {
                id: 'once',
                texture: { textures: ['b0', 'b1', 'b2'], animationFPS: 9, startFrame: 1, animationLoop: false },
                lifetime: 1.8,
                kinetics: { velocity: { angle: { min: 0, max: TAU }, magnitude: 60 } },
            } satisfies ParticleLayerOptions,
        },
        {
            value: {
                id: 'plain',
                texture: 'plain',
                lifetime: 1.2,
                kinetics: { velocity: { angle: { min: 0, max: TAU }, magnitude: { min: 10, max: 40 } } },
            } satisfies ParticleLayerOptions,
        },
    ],
}

/**
 * Values that integrate and run into their domain, along each path that clamps:
 * a plain value with a velocity, a Linked value with a velocity, a modulated one,
 * and a modulated one with no velocity at all.
 */
const clampedLayers = {
    selectionMode: 'random' as const,
    values: [
        {
            value: {
                id: 'plainIntegrates',
                texture: 'plain',
                lifetime: 2,
                kinetics: { velocity: { angle: { min: 0, max: TAU }, magnitude: 50 } },
                alpha: { value: 1, velocity: { min: -1, max: -0.2 }, acceleration: -0.3 },
                scale: { value: 1, velocity: { min: -1.5, max: 0.5 }, acceleration: -0.2 },
            } satisfies ParticleLayerOptions,
        },
        {
            value: {
                id: 'linkedIntegrates',
                texture: 'plain',
                lifetime: 2,
                alpha: {
                    value: { sourceParameterId: 'lifeProgress', transferFunction: line([0, 0.2], [1, 0.9]) },
                    velocity: { min: 0.1, max: 0.9 },
                    maxVelocity: 0.6,
                },
                scale: {
                    value: { sourceParameterId: 'lifeProgress', transferFunction: line([0, 1], [1, 2]) },
                    velocity: { min: -2, max: 2 },
                },
            } satisfies ParticleLayerOptions,
        },
        {
            value: {
                id: 'modulatedIntegrates',
                texture: 'plain',
                lifetime: 2,
                alpha: { value: { base: 0.5, modifiers: [sine(3, 0.6)] }, velocity: { min: -0.5, max: 0.5 } },
                scale: {
                    value: { base: { min: 0.5, max: 1.5 }, modifiers: [sine(2, 1.4, 'lifeProgress')] },
                    velocity: { min: -1, max: 1 },
                },
            } satisfies ParticleLayerOptions,
        },
        {
            value: {
                id: 'modulatedOnly',
                texture: 'plain',
                lifetime: 2,
                alpha: { value: { base: { min: 0.2, max: 0.9 }, modifiers: [sine(4, 0.9)] } },
                scale: { value: { base: 1, modifiers: [sine(2.5, 1.6)] } },
            } satisfies ParticleLayerOptions,
        },
    ],
}

/** A particle class with state of its own and hooks that draw from the generator, as does the layer's. */
class HookedParticle extends ParticleItem {
    public marker = 0
    public ticks = 0

    public override onInit({ rng, emitter }: ParameterInitOptions) {
        this.marker = rng.next() + (emitter.id === 'golden' ? 1 : 0)
        this.x += this.marker
    }

    public override onUpdate({ rng, elapsedSec }: ParameterUpdateOptions) {
        this.ticks++
        this.y += (rng.next() - 0.5) * elapsedSec * 20
    }

    public override reset() {
        super.reset()
        this.marker = 0
        this.ticks = 0
    }
}

const hookedLayer: ParticleLayerOptions = {
    id: 'hooked',
    texture: 'dot',
    lifetime: 1.2,
    kinetics: { velocity: { angle: { min: 0, max: TAU }, magnitude: { min: 30, max: 100 } } },
    alpha: { value: { sourceParameterId: 'lifeProgress', transferFunction: line([0, 1], [1, 0]) } },
    onInit: ({ particle, rng }) => {
        particle.rotation = rng.next() * TAU
    },
    onUpdate: ({ particle, rng, elapsedSec }) => {
        particle.x += (rng.next() - 0.5) * elapsedSec * 30
    },
}

const limitScene = (limitStrategy: 'killOldest' | 'killRandom' | 'preventNew', seed: number): Scene => ({
    config: animationOf(
        seed,
        {
            selectionMode: 'ordered',
            values: [
                { value: { ...vectorSources, id: 'first', lifetime: 4, texture: 'one' } },
                { value: { ...hookedLayer, id: 'second', lifetime: 4, texture: 'two' } },
            ],
        },
        {
            capacity: { maxAlive: 90, initialPoolSize: 20, limitStrategy },
            emission: { rate: 100, spawnStrategy: 'random' },
        },
    ),
})

const ownScenes = (): Record<string, Scene> => ({
    'vector sources': {
        config: animationOf(11, {
            selectionMode: 'ordered',
            values: [{ value: vectorSources }, { value: vectorSourcesInStacks }],
        }),
    },
    'sprite animation': { config: animationOf(23, spriteLayers, { capacity: { maxAlive: 200, initialPoolSize: 50 } }) },
    'clamped integration': { config: animationOf(37, clampedLayers) },
    'particle class and hooks': {
        config: animationOf(41, hookedLayer, { ParticleClass: HookedParticle }),
        extra: (particle) => [(particle as HookedParticle).marker, (particle as HookedParticle).ticks],
    },
    'kill oldest, spawn random': limitScene('killOldest', 53),
    'kill random, spawn random': limitScene('killRandom', 59),
    'prevent new, spawn random': limitScene('preventNew', 61),
    'two emitters': {
        config: {
            ...animationOf(67, vectorSources),
            emitters: [
                { ...animationOf(67, spriteLayers).emitters[0], id: 'sprites' },
                { ...animationOf(67, hookedLayer, { ParticleClass: HookedParticle }).emitters[0], id: 'hooked' },
                { ...animationOf(67, clampedLayers).emitters[0], id: 'clamped' },
            ],
        },
        extra: (particle) => [particle instanceof HookedParticle ? particle.marker : -1],
    },
})

// ── The expected values ──────────────────────────────────────────────────────

const EXPECTED: Record<string, SceneFingerprint> = {
    // Warm-up of 2 s now runs through the same step function as live frames (it ends exactly at 2 s, so frame 1 starts
    // from a different remainder); every particle draws its values from its own seed instead of the emitter stream;
    // positions follow the mean of the old and new velocity; the 200 births per second land at their exact instants.
    // Alive: 200/s x 2 s of life = 400, exactly the limit, so every checkpoint holds 400 (it was 395).
    load: {
        alive: [400, 400, 400, 400, 400, 400, 400, 400, 400, 400],
        digests: [
            '9580c715a8090cb3',
            'e4269eb83488702b',
            '4d93a50dd143b73a',
            '7914ee3212765950',
            '077c8e6b587bbd1a',
            '3677c4311883193a',
            'cb4b8b8edc952927',
            '214c68258963b80a',
            '6807aa3800b1ab10',
            'a0de071ba48d7f25',
        ],
        rng: [0.22958656353875995],
        counters: [],
    },
    // Same four changes as `load`, with a stack of linked and modulated fields (sine, triangle, life-progress sources):
    // life progress is now read at each particle's exact age, and the random bases come from the particle's own seed.
    // Alive: 200/s x 2 s = 400 = the limit, as in `load`.
    'linked and modulated': {
        alive: [400, 400, 400, 400, 400, 400, 400, 400, 400, 400],
        digests: [
            '6695bf2d475b2ad3',
            '5d545a1b9a091f18',
            '5f5cdd5fdd34c482',
            '2a65e228edb1b60b',
            'fcac734e829220b4',
            '023e7987630a71e1',
            'fe8a28b4e6bfc686',
            'ab775367418540ef',
            '0469fb63e940a408',
            '93cd5344e07e381e',
        ],
        rng: [0.22958656353875995],
        counters: [],
    },
    // Same four changes as `load`. The noise modulators are keyed by the particle seed, which is now derived from the
    // emitter seed and the birth number instead of drawn from the emitter stream, so every noise value moves too.
    // Alive: 200/s x 2 s = 400 = the limit.
    noise: {
        alive: [400, 400, 400, 400, 400, 400, 400, 400, 400, 400],
        digests: [
            'e03cb40ca2a946b0',
            '08b336d51d8dc61c',
            '6d50512f1a4ebc6f',
            'b09a4be98213aec8',
            'f3eb9568fd631e4e',
            '9c524a24b4dc7e5d',
            'a31347f995ad9971',
            '1426c8ebda1c0a22',
            'a1736ad9bf60c5c9',
            '0efa690b17c02f5d',
        ],
        rng: [0.22958656353875995],
        counters: [],
    },
    // Same four changes as `load`. Counters: the 300 particles of the warm-up that die in the 1.5 s replayed
    // (200/s x 1.5 s). formerly: 299, a particle was still drawn on the step after it had lived its lifetime, so the
    // last death fell one step later. The sum of their x moved: positions follow the new motion formula and the
    // values come from per-particle seeds. Alive: 400 = the limit.
    onDeath: {
        alive: [400, 400, 400, 400, 400, 400, 400, 400, 400, 400],
        digests: [
            'b0cf77952951c3e0',
            'ae94087a2d4381ec',
            '18c0b8d943b25a26',
            '1785bda410360ca9',
            '0377e7c9e6996de6',
            '1102be500e69c76c',
            '12f0d6a80049c7c6',
            '580cf76e73bb4a51',
            '0db3193543da92e6',
            '4d3a0d4381295a8f',
        ],
        rng: [0.22958656353875995],
        counters: [300, 16971.92513936943],
    },
    // Warm-up through the step function, per-particle seeds, mean-velocity motion, births at their exact instant.
    // Alive: nothing dies (life 5 s > 3.5 s of simulated time) and the limit (100) is not reached, so the count is the
    // births in [0, t) at 20/s: ceil(20 x (2 + frame/60)) = 41, 41, 42, 44, 47, 50, 55, 60, 65, 70. The old counts from
    // frame 30 on were one higher: the first birth of a cycle used to be primed, one more than the rate gives. The parameter set on every
    // frame is a playback value with no range, not a value drawn per particle.
    'param per frame': {
        alive: [41, 41, 42, 44, 47, 50, 55, 60, 65, 70],
        digests: [
            '7c81bed2efc3f97b',
            'f98b007ee57a2b63',
            'c141008165b4e942',
            '2304cc1a29d1411d',
            '454b07c9f1e007e5',
            '1882add7b286443c',
            '6788062d3aa6e3de',
            'f04134176d423dc3',
            'b4e1bab73c0adbab',
            '50c45efab95364d8',
        ],
        rng: [0.2684684139676392],
        counters: [],
    },
    // No warm-up and no rate: the 20 particles of the burst now come out in the step that opens it, at their exact
    // instant, instead of waiting for the next step; every particle draws its position and velocity from its own seed;
    // gravity is integrated with the mean-velocity formula. Alive: 20 until the 0.5 s life ends, 0 afterwards (unchanged).
    // The generator value is the emitter's own stream, which no longer depends on how many particles were born.
    'play burst': {
        alive: [20, 20, 20, 20, 20, 20, 0, 0, 0, 0],
        digests: [
            'b93363e6171ca332',
            '64d2f9610afd7399',
            '896f0e01fe574e64',
            'f7dc890f8fcb5fe2',
            '4df5a149c85beee5',
            'ae13c1edce975073',
            'e11b90deae36cf0c',
            'fef0ab9a9f146e6d',
            'fef8ce45b684af01',
            '043d846506000901',
        ],
        rng: [0.7705231795553118],
        counters: [],
    },
    // Same as `play burst` (same seed and emitter id, hence the same generator value), plus a rotation linked to a
    // playback parameter set to 0.25, which is a fixed value and not drawn per particle. Alive: 20, then 0.
    'play with params': {
        alive: [20, 20, 20, 20, 20, 20, 0, 0, 0, 0],
        digests: [
            '8f80a176272ce133',
            '100a1c8009040011',
            '0b911e6d6c61e3ba',
            '17a623405462c626',
            'aaf9a3df503ee3d2',
            '0950665e2a480e09',
            '99910af98396c992',
            'de57bd76b523cf9f',
            'b6c5531c792bca1e',
            'ed8feff4c8734c45',
        ],
        rng: [0.7705231795553118],
        counters: [],
    },
    // Warm-up of 1.5 s through the step function, per-particle seeds (angle and magnitude of velocity and acceleration,
    // which feed every linked field), mean-velocity motion with gravity, damping and wind, exact birth instants.
    // Alive: two ordered layers with lives 2 s and 1.5 s at 125/s give 125 x (2 + 1.5) / 2 = 218.75 in steady state
    // (219 or 218 here). Frame 1: 190 births in 1.5167 s minus the one 1.5 s particle born at 8 ms = 189.
    'vector sources': {
        alive: [189, 190, 193, 199, 209, 219, 219, 219, 219, 218],
        digests: [
            'bd2781d2c1fbecc9',
            'e851b1b4e993fe14',
            '5f61c536f1fa37bb',
            '86ee739a6939cb86',
            '68a9a7a7568d1ca8',
            '4916d2f5226031e3',
            'd99538d556c487f1',
            '63cb0219279b815f',
            '6cefe2fe6ce968a5',
            '7bbd9d027b2971d1',
        ],
        rng: [0.31067771976813674],
        counters: [],
    },
    // Warm-up through the step function, per-particle seeds (the layer, the start frame and the life are the first
    // draws of each particle, so every one of them moved), exact birth instants. Alive: random layers with mean life
    // about 1.47 s at 125/s give about 183 in steady state; the count wanders around it with the random choice.
    'sprite animation': {
        alive: [160, 161, 164, 173, 182, 188, 187, 185, 189, 188],
        digests: [
            '2db00e382780ec06',
            'be72905d10e693ee',
            '6c2ecc6edf0f737d',
            '68dee6379332b4b8',
            'c000ef4c546bd041',
            '2a3c82e48bfb2f90',
            'acfd431ea74736b3',
            '08f8ac1251856fb8',
            '471630b25bba34fa',
            '3cc19711ff21018b',
        ],
        rng: [0.5025786897167563],
        counters: [],
    },
    // Warm-up through the step function, per-particle seeds, exact birth instants, and mean-velocity motion with the
    // forces; the clamped alpha and scale integrate as before, with their births at new ages. Then the digests moved
    // again, alone, when alpha and scale with an acceleration of their own (the `plainIntegrates` layer) took the
    // position's rule: they advance by the mean of the velocities at the start and at the end of the step. The
    // layers without an acceleration give the same bits as before.
    // Alive: all four layers live 2 s at 125/s = 250 = the limit. Before the limit, the births in [0, t) are
    // ceil(125 x t): 190, 192, 198, 209, 230 at frames 1, 2, 5, 10, 20, then 250 (it was 247 or 248).
    'clamped integration': {
        alive: [190, 192, 198, 209, 230, 250, 250, 250, 250, 250],
        digests: [
            '55bfb82bdf9784d1',
            '8d90a9935e455f81',
            '8bf9b8ef4c7d51a9',
            '78c4b0186630b080',
            'a1e4dab42d792bb8',
            '5c1d90ee784037e3',
            '0fcf2ca56902e852',
            '6178f22d5bcea712',
            'bae1d46990d863c8',
            '6721ba508b923019',
        ],
        rng: [0.5255700631532818],
        counters: [],
    },
    // Warm-up through the step function, mean-velocity motion, exact birth instants. The class and layer hooks now get
    // the particle's own generator in `onInit` (the first draws after the layer pick) and the playback's shared
    // generator in `onUpdate`, which is re-seeded at every birth, so no draw shifts a later birth.
    // Alive: 125/s x 1.2 s = 150 (149 when a death falls exactly on the checkpoint).
    'particle class and hooks': {
        alive: [150, 150, 150, 150, 150, 149, 150, 150, 150, 149],
        digests: [
            'b4058323342d1be9',
            '00c251cf1989cf14',
            '021b6ce3097abd4d',
            'ebd032eda56e09e8',
            '942080acef8718f0',
            'f0d704f998ba8a44',
            '35f0bdb900e7591d',
            '39fec6c295acdd9b',
            'e33981f1838ee799',
            '09aa603f8cac939a',
        ],
        rng: [0.08154061948880553],
        counters: [],
    },
    // Warm-up through the step function, per-particle seeds, exact birth instants. The limit is pinned from the warm-up
    // (100/s for 1.5 s = 150 births, no deaths in a 4 s life), so alive is 90 = maxAlive throughout. The oldest
    // particle is removed the moment a birth does not fit, and the random insertion depth comes from the birth seed.
    'kill oldest, spawn random': {
        alive: [90, 90, 90, 90, 90, 90, 90, 90, 90, 90],
        digests: [
            '1e94bf8b7dd6d77e',
            '4ec36890fcb11f24',
            '632f1713ef205a74',
            'b55a4f21df6924ee',
            '8aee96598a334300',
            '5a7df2e633003817',
            'c7b6604c39622ffb',
            '75cb268b36886ff0',
            '93e9395b7c6f4346',
            '779c42a5685e3f40',
        ],
        rng: [0.5272887151222676],
        counters: [],
    },
    // Same as `kill oldest` for the warm-up, seeds, instants and the pinned 90 = maxAlive. The particle that makes room
    // is picked with a number taken from the seed of the birth that needs it, before that birth's layer is chosen,
    // so the choice no longer shifts the draws of the particles born after it.
    'kill random, spawn random': {
        alive: [90, 90, 90, 90, 90, 90, 90, 90, 90, 90],
        digests: [
            '46257962223db6c0',
            '09799a90833a98ad',
            'c3f4874a0cd4baab',
            'aa5ea6880e04f06c',
            '3dd3d3267e6b1831',
            'f3f7be7ce30acd3a',
            'd078c1182ea94bf1',
            '60480e2026e87d78',
            '95ebf179fe9741ed',
            'fb06dd985ca03b4b',
        ],
        rng: [0.7936386237852275],
        counters: [],
    },
    // Same as `kill oldest` for the warm-up, seeds and instants: 150 births attempted in the warm-up, the first 90 are
    // kept and the rest are refused, so alive is 90 = maxAlive throughout, and the survivors are those 90 born first.
    'prevent new, spawn random': {
        alive: [90, 90, 90, 90, 90, 90, 90, 90, 90, 90],
        digests: [
            '570238c5768a68ae',
            '65b312489952166d',
            'e14187b5eecb771d',
            '20c54c34031564ae',
            '4dd5004489e3dbca',
            '959f2bd24f292b40',
            '83b581c75479a69f',
            'bc8ebb620ecc2c8b',
            '918fb9e79f092639',
            '1da98b3dc1c2259f',
        ],
        rng: [0.12420268123969436],
        counters: [],
    },
    // Three emitters (sprites, hooked, clamped) with the same four changes; each draws from its own stream, derived
    // from the animation seed and its id, which is why the three generator values differ. Alive: frame 1 is 512 =
    // 150 (hooked, 125/s x 1.2 s) + 190 (clamped, births in [0, t)) + 172 (sprites, random layers); the total then
    // settles near 125 x (1.47 + 1.2 + 2) = 584. The digests moved again with `clamped integration`, for the same
    // reason: its `plainIntegrates` layer, whose alpha and scale have an acceleration.
    'two emitters': {
        alive: [512, 514, 522, 538, 562, 580, 579, 581, 574, 581],
        digests: [
            '0874ddb566fdcd8d',
            '79eb50ef2aef501b',
            '88353a4e64564b40',
            '8670295321c764e7',
            'aae292a2d23a73ac',
            '00b30483b89b27bb',
            '286757aeed2b1a6e',
            'f60d721f0e11fec7',
            '9c03ad3af4e0fda1',
            'fb0c9ebd57387bda',
        ],
        rng: [0.6753889347892255, 0.5589022466447204, 0.6589660807512701],
        counters: [],
    },
}

const SCENES = (): Record<string, Scene> => ({ ...loadScenes(), ...ownScenes() })

describe('seeded replay, frame by frame', () => {
    if (process.env.PERSEON_GOLDEN_PRINT === '1') {
        test('prints the fingerprints', () => {
            const printed: Record<string, SceneFingerprint> = {}
            for (const [name, scene] of Object.entries(SCENES())) printed[name] = fingerprintOf(scene)
            console.log(`GOLDEN_BEGIN\n${JSON.stringify(printed, null, 4)}\nGOLDEN_END`)
            expect(Object.keys(printed).length).toBeGreaterThan(0)
        })
        return
    }

    for (const name of Object.keys(SCENES())) {
        test(`${name}: the state of every particle on every frame is the recorded one`, () => {
            const scene = SCENES()[name]
            const fingerprint = fingerprintOf(scene)
            // Not every checkpoint has to see a live particle, but the scene must be doing something.
            expect(fingerprint.alive.some((count) => count > 0)).toBe(true)
            expect(fingerprint).toEqual(EXPECTED[name])
        })
    }
})
