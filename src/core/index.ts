// `@silentstatestudio/perseon/core` and `@silentstatestudio/perseon`: the engine without Pixi, as a host builds
// and plays animations with it. What is not named here is internal, and so is every
// barrel under this folder: they are how the engine's own files find each other.
export {
    PerseonIntegration,
    PerseonAnimation,
    PerseonPlayback,
    Emitter,
    ParticleLayer,
    // For the `ParticleClass` a host subclasses.
    ParticleItem,
    // What `option` and `param` hand back: a host annotates with them and tests with `instanceof`.
    ParameterHandle,
    LocalDefaultHandle,
    LocalParameterHandle,
} from './simulation'
export type {
    AnimationPlayOptions,
    PlaybackHost,
    PlaybackFinishedReason,
    PlaybackFinishedResult,
    EmissionTransform,
    ParameterDescription,
    AnimationDescription,
} from './simulation'
export type * from './types/publicTypes'
// The render interfaces a host implements, and what a renderer reports it can do.
export type * from './rendering/interfaces'
export type * from './rendering/rendererCapabilities'
export { parseAnimationOptions } from './serialization'
export { PerseonConfigError } from './utils/PerseonConfigError'
