// What an editor needs to build and validate animations and a game does not:
// the domains and catalogs it lays its controls out from, and the checks it
// runs on what the user types.
export {
    MAX_PARAMETER_VALUE,
    MIN_PARAMETER_VALUE,
    NAME_MAX_LENGTH,
    TEXT_DOMAINS,
    COMMON_NUMERIC_DOMAINS,
    CUSTOM_PARAMETER_DOMAINS,
    PARTICLE_PARAMETER_DOMAINS,
    PARTICLE_OPTION_DOMAINS,
    POINT_FORCE_DOMAINS,
    EMITTER_PARAMETER_DOMAINS,
    EMITTER_OPTION_DOMAINS,
    PARAMETER_OPTION_DOMAINS,
    MODIFIER_DOMAINS,
    MODULATOR_DOMAINS,
    SPRITE_ANIMATION_DOMAINS,
} from '../core/parameters/parametersDefinitions'
export { COLOR_DOMAIN, sanitizeName } from '../core/parameters/parameterValidation'
export * from '../core/parameters/linkedSourceCatalog'
export * from '../core/parameters/probabilityCurvePresets'
export {
    PARTICLE_EVENT_TRIGGERS,
    EMITTER_EVENT_TRIGGERS,
    isValidEventName,
    isParticleEventTrigger,
    isEmitterEventTrigger,
    isEventTrigger,
} from '../core/events/eventTriggers'
export type { ParticleEventTrigger, EmitterEventTrigger, EventTrigger } from '../core/events/eventTriggers'
export * from '../core/rendering/blendModeCatalog'
export { ParameterTypeChecker } from '../core/parameters/ParameterTypeChecker'
export {
    collectLayerTextureSources,
    collectTextureSources,
    collectTextureSourcesByLayer,
    findMissingTextureSources,
} from '../core/serialization/collectTextureSources'
// The check a tool runs on an animation file before handing it to a game: the engine's own load, without a renderer.
export { validateAnimationOptions } from '../core/serialization/validateAnimationOptions'
export type {
    AnimationValidationIssue,
    AnimationValidationResult,
    ValidateAnimationOptions,
} from '../core/serialization/validateAnimationOptions'
// The catalog of option paths `option()` accepts: an editor lays its live
// controls out from it and checks them against it.
export { OPTION_PATH_CATALOG, findOptionPathEntry } from '../core/parameters/optionPaths'
export type {
    OptionScope,
    OptionNodeKind,
    OptionStage,
    OptionStrategy,
    OptionPathEntry,
} from '../core/parameters/optionPaths'
// What an editor needs to draw the curves and modulators it writes, and to stamp the file it saves.
export { compileCurveSegments } from '../core/parameters/curveEvaluator'
export { MODULATOR_TIME_ELAPSED_SOURCE } from '../core/parameters/Modulator'
export { ANIMATION_FORMAT_VERSION } from '../core/types/formatVersion'
export type { CustomParameterSampleScope } from '../core/types/compiled'
// The shortest step the warm-up simulates by: an editor works out how much of `simulateTime` a prewarm covers from it.
export { WARM_UP_MIN_STEP_SECONDS } from '../core/simulation/warmUpStep'
