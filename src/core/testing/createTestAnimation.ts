import { PerseonPlayback } from '../simulation/PerseonPlayback'
import { ParticleItem } from '../simulation/ParticleItem'
import type { Emitter } from '../simulation/Emitter'
import { FakeRenderer } from './FakeRenderer'
import type { IRenderer, ITicker } from '../rendering'
import { ANIMATION_FORMAT_VERSION } from '../types'
import type {
    EmitterOptions,
    ParticleAnimationOptions,
    ParticleLayerOptions,
    PoolItemConstructor,
    RandomValueList,
} from '../types'

/**
 * A one-emitter animation declared as a single flat option bag: animation-level keys
 * (regions, events, point forces, external forces, globals and locals) and
 * emitter-level keys (capacity, emission, playback…) side by side.
 *
 * Test convenience only — real hosts declare the two levels explicitly.
 */
export type TestAnimationOptions = Partial<Omit<ParticleAnimationOptions, 'emitters'>> &
    Partial<Omit<EmitterOptions, 'ParticleClass' | 'particles'>> & {
        /** Host infrastructure, which the animation options no longer carry. */
        renderer?: IRenderer
        ticker?: ITicker
        ParticleClass?: PoolItemConstructor<ParticleItem>
        particles?: RandomValueList<ParticleLayerOptions> | ParticleLayerOptions
    }

/** Animation-level slice of `TestAnimationOptions`, plus the host's own objects. */
export type TestAnimationLevelOptions = Partial<Omit<ParticleAnimationOptions, 'emitters'>> & {
    renderer?: IRenderer
    ticker?: ITicker
}

/** Emitter-level slice of `TestAnimationOptions`, with sensible test defaults. */
export type TestEmitterOptions = Partial<Omit<EmitterOptions, 'ParticleClass'>> & {
    ParticleClass?: PoolItemConstructor<ParticleItem>
}

/**
 * Build an animation with several emitters and return them in declaration order.
 * Use when the behavior under test spans emitters (shared registries, RNG
 * inheritance, z-order…).
 */
export const createTestEmitters = (
    emitters: TestEmitterOptions[],
    animationOptions: TestAnimationLevelOptions = {},
): readonly Emitter[] => {
    const { renderer, ticker, ...options } = animationOptions
    const playback = new PerseonPlayback(
        {
            formatVersion: ANIMATION_FORMAT_VERSION,
            ...options,
            emitters: emitters.map((emitter) => ({
                ...emitter,
                ParticleClass: emitter.ParticleClass ?? ParticleItem,
                particles: emitter.particles ?? { texture: '__test_texture__' },
            })),
        },
        renderer ?? new FakeRenderer(),
        ticker,
    )
    // The instance's emitters, not the views the playback hands out: the tests reach their internals.
    return playback.instance.emitters
}

/**
 * Build a `PerseonPlayback` holding exactly one `Emitter` and return that
 * emitter, its instance's. The engine is reachable through `emitter.playback`
 * (the `PlaybackInstance`), which is where playback and every shared registry live.
 */
export const createTestAnimation = (options: TestAnimationOptions = {}): Emitter => {
    const {
        renderer,
        ticker,
        regions,
        events,
        pointForces,
        externalForces,
        globalParameters,
        localParameters,
        performance,
        randomness,
        ParticleClass,
        particles,
        ...emitterOptions
    } = options

    // `randomness` is the one key that exists at BOTH scopes with different
    // shapes, and the intersection type lets either through. `seedMode` is the
    // emitter-only field, so it decides which scope was meant: without it a bare
    // `{ seed }` seeds the animation (the emitter derives from it), and with it
    // the whole thing belongs to the emitter — where an animation-level `seed`
    // is not merely ignored but rejected by `assertEmitterOptions`.
    const isEmitterRandomness = randomness !== undefined && 'seedMode' in randomness

    const playback = new PerseonPlayback(
        {
            formatVersion: ANIMATION_FORMAT_VERSION,
            regions,
            events,
            pointForces,
            externalForces,
            globalParameters,
            localParameters,
            performance,
            randomness: isEmitterRandomness ? undefined : randomness,
            emitters: [
                {
                    ParticleClass: ParticleClass ?? ParticleItem,
                    particles: particles ?? { texture: '__test_texture__' },
                    performance,
                    ...(isEmitterRandomness ? { randomness } : {}),
                    ...emitterOptions,
                },
            ],
        },
        renderer ?? new FakeRenderer(),
        ticker,
    )

    return playback.instance.emitters[0]
}
