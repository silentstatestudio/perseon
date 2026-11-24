export { Perseon } from './Perseon'
export type { PerseonOptions } from './Perseon'
// What a rejected config throws: a host tells it apart with `instanceof`.
export { PerseonConfigError } from '../core/utils/PerseonConfigError'
export { PixiV8Renderer } from './PixiV8Renderer'
export type { PixiV8RendererOptions } from './PixiV8Renderer'
export { createPixiApplication, resolveRendererBackend } from './createPixiApplication'
export type { RendererBackend, CreatePixiApplicationOptions, CreatedPixiApplication } from './createPixiApplication'
export { PixiV8RenderNode } from './PixiV8RenderNode'
export { PixiV8ParticleGroup } from './PixiV8ParticleGroup'
export { PixiV8TickerAdapter } from './PixiV8TickerAdapter'
export { PixiV8RendererCapabilities } from './PixiV8RendererCapabilities'
export { textureFromSource } from './textureLoader'
export { PixiV8ParticleAtlas, PARTICLE_ATLAS_CACHE_KEY } from './PixiV8ParticleAtlas'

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
