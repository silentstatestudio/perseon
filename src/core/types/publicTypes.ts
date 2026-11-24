// The types a host can name: the format, the option paths, what the particle
// hooks receive and the list memory a `ParticleClass` inherits. Everything else in `compiled` is
// what the compilation produces and the engine reads, which the entry points leave out, and so is
// `pool`: the engine's pool requires its items' shape, which a `ParticleClass` gets from `ParticleItem`.
export type * from './geometry'
export type * from './curves'
export type * from './colors'
export type * from './domains'
export type * from './regions'
export type * from './forces'
export type * from './events'
export type * from './rendering'
export type * from './parameters'
export type * from './particles'
export type * from './emitter'
export type * from './animation'
export type * from './optionPaths'
export type { RandomListState, CustomParameterSampleScope } from './compiled'
// Types that appear in the signatures of the public classes.
export type { OptionStage, OptionStrategy, OptionNodeKind } from '../parameters/optionPaths'
export type { EventTrigger, ParticleEventTrigger, EmitterEventTrigger } from '../events/eventTriggers'
export type { DiagnosticsPolicy } from '../utils/diagnostics'
