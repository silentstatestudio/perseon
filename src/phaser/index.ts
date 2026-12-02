export { Perseon } from './Perseon'
export type { PerseonOptions } from './Perseon'
// What a rejected config throws: a host tells it apart with `instanceof`.
export { PerseonConfigError } from '../core/utils/PerseonConfigError'
export { PhaserRenderer } from './PhaserRenderer'
export type { PhaserRendererOptions } from './PhaserRenderer'
export { PhaserRenderNode } from './PhaserRenderNode'
export { PhaserParticleGroup } from './PhaserParticleGroup'
export { PhaserTickerAdapter } from './PhaserTickerAdapter'
export { PhaserRendererCapabilities } from './PhaserRendererCapabilities'
export { PhaserTextureRef } from './PhaserTextureRef'
export { PhaserParticleAtlas, PARTICLE_ATLAS_TEXTURE_KEY } from './PhaserParticleAtlas'
export type { PhaserParticleAtlasData } from './PhaserParticleAtlas'
// How the adapter describes what it is given of Phaser: a real Phaser `Scene`, `Container` or `Layer` fits.
export type {
    PhaserEventsLike,
    PhaserFrameLike,
    PhaserTextureLike,
    PhaserTextureManagerLike,
    PhaserRendererLike,
    PhaserGameObjectLike,
    PhaserContainerLike,
    PhaserLayerLike,
    PhaserSceneLike,
    PhaserParent,
} from './phaserTypes'

// What `Perseon` hands back, so annotating what `createAnimation` and `play` return, or testing it
// with `instanceof`, needs no second import path. They are values and not `export type`: a class that
// leaves through `export type` reaches the built declarations as a value the JavaScript does not have.
export {
    PerseonAnimation,
    PerseonPlayback,
    Emitter,
    ParticleLayer,
    ParticleItem,
    ParameterHandle,
    LocalDefaultHandle,
    LocalParameterHandle,
} from '../core/simulation'
export type {
    AnimationPlayOptions,
    PlaybackFinishedReason,
    PlaybackFinishedResult,
    PlaybackHost,
    ParameterDescription,
    EmissionTransform,
    AnimationDescription,
} from '../core/simulation'
// The render interfaces and capabilities that appear in the options and members of the adapter (`ITicker`...).
export type * from '../core/rendering/interfaces'
export type * from '../core/rendering/rendererCapabilities'
// The format's types: `ParticleAnimationOptions`, `PerseonEvent`, `ParticleSnapshot`,
// `Unsubscribe`, the option-path types and the rest of what an animation is made of.
export type * from '../core/types/publicTypes'
export { parseAnimationOptions } from '../core/serialization'
