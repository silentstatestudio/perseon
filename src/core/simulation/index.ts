export { PerseonIntegration } from './PerseonIntegration'
export { PerseonAnimation } from './PerseonAnimation'
export type { AnimationPlayOptions } from './PerseonAnimation'
export { PerseonPlayback } from './PerseonPlayback'
export type { PlaybackHost } from './PerseonPlayback'
export type { PlaybackFinishedReason, PlaybackFinishedResult } from './PlaybackInstance'
// The views a playback hands out keep the public names.
export { EmitterView as Emitter } from './EmitterView'
export { ParticleLayerView as ParticleLayer } from './ParticleLayerView'
export type { EmissionTransform } from './TransformFacade'
// Handles are made by `option` and `param`; a host annotates with them, it does not construct them.
// They are exported as values, not as types: a class that leaves through `export type` reaches the
// built declarations as a value the JavaScript does not have.
export { ParameterHandle } from './ParameterHandle'
export type { ParameterDescription } from './ParameterHandle'
export { LocalDefaultHandle } from './LocalDefaultHandle'
export { LocalParameterHandle } from './LocalParameterHandle'
export type { AnimationDescription } from './describeAnimation'
export { ParticleItem } from './ParticleItem'
