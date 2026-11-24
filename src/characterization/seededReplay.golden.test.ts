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
    load: {
        alive: [400, 395, 395, 395, 395, 395, 395, 395, 395, 395],
        digests: [
            '979ce7786d7dc077',
            '6b27c49da857d3cc',
            '5c91dc14949ef220',
            '223df971b620e5c5',
            '097979117af39f8a',
            'f44efe8f867b102c',
            '14016b052d64dcbc',
            '8b6053d805c60ee7',
            '710b7a3c533d9675',
            '2828d5d6ab4e24c2',
        ],
        rng: [0.7592488890513778],
        counters: [],
    },
    'linked and modulated': {
        alive: [400, 395, 395, 395, 395, 395, 395, 395, 395, 395],
        digests: [
            'bc2d1d77ab3f5988',
            '517c0ad6ae92e4a2',
            'f59c662315f80779',
            'b6f7cb0e5524844a',
            'd81e26b41c42e474',
            '104e9223e505e114',
            'e86848cab495587c',
            '29af5b2f82df59a4',
            '20fd84270183d37a',
            '3a1b5b0d7794f637',
        ],
        rng: [0.319773418828845],
        counters: [],
    },
    noise: {
        alive: [400, 395, 395, 395, 395, 395, 395, 395, 395, 395],
        digests: [
            '17e20b794d909cc1',
            '8e4b30f901c2f4de',
            '9c51e4762b239055',
            '92aae83147b8d66f',
            'b9d3cda2b0b16cc2',
            '05cfa73b0847e71e',
            'b0c9e3ce89c53e80',
            '186663be64db098c',
            '16b742a946308f94',
            'e102f85b69f35fb4',
        ],
        rng: [0.319773418828845],
        counters: [],
    },
    onDeath: {
        alive: [400, 395, 395, 395, 395, 395, 395, 395, 395, 395],
        digests: [
            '8f3bd3fa09c41c47',
            '910a2a872451958b',
            '96a8024e39e3c730',
            '6706f10174d20c1e',
            '80d14e09f4c73fa1',
            'a4928cf623a2e223',
            'e6adc27582da2e93',
            '80d32940599bb7a4',
            'aaccc4f10ecba180',
            '016b7ebae40a4b31',
        ],
        rng: [0.6129144676961005],
        counters: [299, 13599.483703988699],
    },
    'param per frame': {
        alive: [41, 41, 42, 44, 47, 51, 56, 61, 66, 71],
        digests: [
            'f1751578031b2ca7',
            '7531861207b01a16',
            '25e620a81edacb6e',
            'a24fba6b6e7bb06f',
            '94e493d83a93b05f',
            'd7c6e54b305015fe',
            'ca34194cfc6640af',
            '033d7ad6e17aa954',
            'b3061884917a7166',
            'b1c0ef312e385efe',
        ],
        rng: [0.01557793258689344],
        counters: [],
    },
    'play burst': {
        alive: [20, 20, 20, 20, 20, 20, 0, 0, 0, 0],
        digests: [
            '8a0439aad0861eaf',
            '39ad9c7c0ab9fa8b',
            '9f43d305809d95a9',
            'afdede6a335c155d',
            '3099818b3139c392',
            'c819eb4fa5f02663',
            'a0a1fe8cf5e4bd64',
            'd2d14681d593bc1c',
            'd7e4790bedaeff50',
            'b26dacbc689d3251',
        ],
        rng: [0.4028759226202965],
        counters: [],
    },
    'play with params': {
        alive: [20, 20, 20, 20, 20, 20, 0, 0, 0, 0],
        digests: [
            '2989494aa98267b9',
            '284b4d366700f132',
            '22893a1432354652',
            '2d571db4c9b1092d',
            '945ec7e907cc8115',
            'c1316a3f09a51c99',
            '4aad99218edd12a7',
            '1746eaa5b8104d99',
            '9050ce3b36b7effa',
            'ba5537f0f46ab6bd',
        ],
        rng: [0.4028759226202965],
        counters: [],
    },
    'vector sources': {
        alive: [190, 190, 193, 199, 209, 220, 220, 220, 220, 220],
        digests: [
            '5883db1b4c36019a',
            '0bb3fc4faff9e6d0',
            '627802dd07bd8b8c',
            'ca954a9616985840',
            '85b460cb757e7cf0',
            'c385e14e2cd78ef6',
            '5b1016d493963e92',
            '47954a49a5e0db0a',
            '06bc9b35a7e46a52',
            'b22296013b490478',
        ],
        rng: [0.9564001820981503],
        counters: [],
    },
    'sprite animation': {
        alive: [168, 169, 172, 180, 184, 183, 183, 177, 175, 176],
        digests: [
            '578ac2c59bd9d389',
            'd792abcf2f69fb30',
            '5aa4c857e47053e5',
            '76ede25bd745f9bc',
            '56cc7848c1f9b76e',
            '13831a059e167704',
            '5354b285770d4e28',
            '57a95388c7946762',
            '8178661325e919f6',
            '4ae244981416d77b',
        ],
        rng: [0.5432002630550414],
        counters: [],
    },
    'clamped integration': {
        alive: [190, 192, 198, 209, 230, 250, 247, 247, 247, 248],
        digests: [
            '9f7234db70ae0e98',
            '5b77e79ae44de827',
            '5410255331c8aef9',
            '84ee3300fdad74a7',
            'e555d949f29faff6',
            'bdc19b5114d741cf',
            '68b0eb52a9df23bc',
            '16db1ed61d14bc6b',
            '2eb6c46b9addc685',
            '04ae7c966274318d',
        ],
        rng: [0.24639832065440714],
        counters: [],
    },
    'particle class and hooks': {
        alive: [150, 150, 150, 150, 150, 151, 150, 150, 150, 150],
        digests: [
            'c7cf5b477efa8de0',
            '7829b40cef4540b3',
            'b616c1c24d510040',
            '7c17d0d84ac27265',
            '5f1abf92a3a8f131',
            'a402aa62390d4179',
            '23231b8834aa1fe2',
            'fdf98dfb18ff9b5c',
            'e069e32af5d76be5',
            'e4ec46cc4c4d931e',
        ],
        rng: [0.4960124201606959],
        counters: [],
    },
    'kill oldest, spawn random': {
        alive: [90, 90, 90, 90, 90, 90, 90, 90, 90, 90],
        digests: [
            'c63968ba83443529',
            '93fff999670c1d80',
            '6df9a3a2f1a9dcea',
            '00bec8d0119f5218',
            'ea9394c88bde217e',
            'f9a36c3e99be0b85',
            '99f7a030a71f70fb',
            '48f9ad5f8e66a7d2',
            'a762cf345942d019',
            'e74fe2e64b981d45',
        ],
        rng: [0.2721445697825402],
        counters: [],
    },
    'kill random, spawn random': {
        alive: [90, 90, 90, 90, 90, 90, 90, 90, 90, 90],
        digests: [
            '14d1b257e43d6f26',
            '4094267b7da7e53a',
            '80e20a86b599ecb7',
            'ab64d6bf554a7194',
            '0e5dadd64a5b23a8',
            'adc6cc219d76d822',
            '705914ff9e3fa1b6',
            '9b3a12d52ec8c20c',
            '486ccfdc97101ca2',
            '0ed98388c0be22cb',
        ],
        rng: [0.7838971556629986],
        counters: [],
    },
    'prevent new, spawn random': {
        alive: [90, 90, 90, 90, 90, 90, 90, 90, 90, 90],
        digests: [
            'a8c0b37aea7795d7',
            'd78fb6895818fe87',
            '97e553700ca10494',
            'a80e486dcc351922',
            'e5ce8782f42c4bb1',
            '8f8a40074a0ada37',
            '3d7a62ee4b744e96',
            '6116bf2c2b83d91d',
            '5e49f0e65f1c00b9',
            '0162a8a8633e7a49',
        ],
        rng: [0.5792589897755533],
        counters: [],
    },
    'two emitters': {
        alive: [510, 512, 521, 535, 565, 589, 587, 587, 579, 582],
        digests: [
            'ea1964f736094d89',
            'abef1ef114ab2494',
            '13410540a51c6883',
            '2bf9bc8efa97c975',
            'eeffa47ef034927b',
            '77090daa6f671b1a',
            '65c1ccb4bd4e081e',
            '5dc74f5676777267',
            'fa2fd3d918938848',
            '78c8d43219c5cf4e',
        ],
        rng: [0.6325046527199447, 0.8434373752679676, 0.8584303713869303],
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
