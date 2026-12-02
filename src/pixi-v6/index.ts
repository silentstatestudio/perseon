export { Perseon } from './Perseon'
export type { PerseonOptions } from './Perseon'
// What a rejected config throws: a host tells it apart with `instanceof`.
export { PerseonConfigError } from '../core/utils/PerseonConfigError'
export { PixiV6Renderer } from './PixiV6Renderer'
export type { PixiV6RendererOptions } from './PixiV6Renderer'
// The draw path is the one of the PixiJS 7 adapter, which runs unchanged on PixiJS 6: the same
// classes, under PixiJS 6 names.
export { PixiV7RenderNode as PixiV6RenderNode } from '../pixi-v7/PixiV7RenderNode'
export { PixiV7ParticleGroup as PixiV6ParticleGroup } from '../pixi-v7/PixiV7ParticleGroup'
export { PixiV7TickerAdapter as PixiV6TickerAdapter } from '../pixi-v7/PixiV7TickerAdapter'
export { PixiV7RendererCapabilities as PixiV6RendererCapabilities } from '../pixi-v7/PixiV7RendererCapabilities'
export { textureFromSource } from './textureLoader'
export { PixiV6ParticleAtlas } from './PixiV6ParticleAtlas'
export type { PixiV6SpritesheetData } from './PixiV6ParticleAtlas'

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
