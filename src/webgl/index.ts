export { Perseon } from './Perseon'
export type { PerseonOptions } from './Perseon'
// What a rejected config throws: a host tells it apart with `instanceof`.
export { PerseonConfigError } from '../core/utils/PerseonConfigError'
export { WebGLParticleRenderer } from './WebGLParticleRenderer'
export { WebGLStage } from './WebGLStage'
export type { WebGLStageBackend, WebGLStageOptions } from './WebGLStage'
export { WebGLRenderNode } from './WebGLRenderNode'
export { WebGLParticleGroup } from './WebGLParticleGroup'
export { WebGLTextureRef } from './WebGLTextureRef'
export { WebGLParticleAtlas } from './WebGLParticleAtlas'
export type {
    WebGLParticleAtlasData,
    WebGLParticleAtlasFrame,
    WebGLParticleAtlasImage,
    WebGLParticleAtlasMeta,
    WebGLParticleAtlasRect,
    WebGLParticleAtlasSize,
} from './WebGLParticleAtlas'
export { WebGLRendererCapabilities } from './WebGLRendererCapabilities'
export { AnimationFrameTicker } from './AnimationFrameTicker'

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
