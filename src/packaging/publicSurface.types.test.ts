import { describe, expect, it } from 'vitest'
import type * as Root from '../index'
import type * as Core from '../core'
import type * as V8 from '../pixi-v8'
import type * as V7 from '../pixi-v7'
import type { Ticker as PixiV8Ticker } from 'pixi.js'
import type * as Authoring from '../authoring'
import type * as Testing from '../testing'
import type { PerseonAnimation, AnimationPlayOptions } from '../core/simulation/PerseonAnimation'
import type { PerseonPlayback, PlaybackHost } from '../core/simulation/PerseonPlayback'
import type { PlaybackFinishedResult } from '../core/simulation/PlaybackInstance'
import type { EmitterView } from '../core/simulation/EmitterView'
import type { ParticleLayerView } from '../core/simulation/ParticleLayerView'
import type { ParameterHandle, ParameterDescription } from '../core/simulation/ParameterHandle'
import type { LocalDefaultHandle } from '../core/simulation/LocalDefaultHandle'
import type { EmissionTransform } from '../core/simulation/TransformFacade'
import type { AnimationDescription } from '../core/simulation/describeAnimation'
import type { PerseonIntegration } from '../core/simulation/PerseonIntegration'
import type { PerseonEvent, ParticleSnapshot, Unsubscribe } from '../core/types/events'
import type { ParticleAnimationOptions } from '../core/types/animation'
import type { KillBehavior, KillOptions } from '../core/types/regions'
import type {
    PlaybackOptionPath,
    PlaybackOptionType,
    EmitterOptionPath,
    EmitterOptionType,
    LayerOptionPath,
    LayerOptionType,
} from '../core/types/optionPaths'
import type { IRenderer, IRenderNode, IRenderRootNode, IParticleGroup, ITicker } from '../core/rendering/interfaces'
import type { PerseonConfigError } from '../core/utils/PerseonConfigError'
import type { FakeRenderer } from '../core/testing/FakeRenderer'
import type { FakeTicker } from '../core/testing/FakeTicker'
import type { FakeRenderNode } from '../core/testing/FakeRenderNode'
import type { FakeParticleGroup } from '../core/testing/FakeParticleGroup'
import type { LocalParameterHandle } from '../core/simulation/LocalParameterHandle'
import type { ParameterTypeChecker } from '../core/parameters/ParameterTypeChecker'
import type { parseAnimationOptions } from '../core/serialization/parseAnimationOptions'
import type { sanitizeName } from '../core/parameters/parameterValidation'
import type {
    validateAnimationOptions,
    AnimationValidationIssue,
    AnimationValidationResult,
    ValidateAnimationOptions,
} from '../core/serialization/validateAnimationOptions'

/*
 * One assertion per name of the public surface table: the entry point exports it
 * and it is the very type the library defines, not a look-alike. Compile-time
 * only (`Equal` instead of `expectTypeOf`, which costs tsc far more): a missing
 * or diverging name fails `typecheck`, which the gate runs.
 */
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const same = <Check extends true>(): Check | void => {}
/** Whether module `M` exports the name `K`. */
type Has<M, K extends string> = K extends keyof M ? true : false

// `@silentstatestudio/perseon/pixi-v8` and `@silentstatestudio/perseon/pixi-v7`: the same names, the same types.
same<Equal<(typeof V8)['parseAnimationOptions'], typeof parseAnimationOptions>>()
same<Equal<(typeof V7)['parseAnimationOptions'], typeof parseAnimationOptions>>()
same<Equal<InstanceType<(typeof V8)['PerseonConfigError']>, PerseonConfigError>>()
same<Equal<InstanceType<(typeof V7)['PerseonConfigError']>, PerseonConfigError>>()
same<Has<typeof V8, 'Perseon'>>()
same<Has<typeof V7, 'Perseon'>>()

same<Equal<V8.PerseonAnimation, PerseonAnimation>>()
same<Equal<V7.PerseonAnimation, PerseonAnimation>>()
same<Equal<V8.AnimationPlayOptions, AnimationPlayOptions>>()
same<Equal<V7.AnimationPlayOptions, AnimationPlayOptions>>()
same<Equal<V8.PerseonPlayback, PerseonPlayback>>()
same<Equal<V7.PerseonPlayback, PerseonPlayback>>()
same<Equal<V8.PlaybackFinishedResult, PlaybackFinishedResult>>()
same<Equal<V7.PlaybackFinishedResult, PlaybackFinishedResult>>()
same<Equal<V8.PlaybackHost, PlaybackHost>>()
same<Equal<V7.PlaybackHost, PlaybackHost>>()
same<Equal<V8.Emitter, EmitterView>>()
same<Equal<V7.Emitter, EmitterView>>()
same<Equal<V8.ParticleLayer, ParticleLayerView>>()
same<Equal<V7.ParticleLayer, ParticleLayerView>>()
same<Equal<V8.ParameterHandle<number>, ParameterHandle<number>>>()
same<Equal<V7.ParameterHandle<number>, ParameterHandle<number>>>()
same<Equal<V8.LocalDefaultHandle, LocalDefaultHandle>>()
same<Equal<V7.LocalDefaultHandle, LocalDefaultHandle>>()
same<Equal<V8.ParameterDescription, ParameterDescription>>()
same<Equal<V7.ParameterDescription, ParameterDescription>>()
same<Equal<V8.EmissionTransform, EmissionTransform>>()
same<Equal<V7.EmissionTransform, EmissionTransform>>()
same<Equal<V8.PerseonEvent, PerseonEvent>>()
same<Equal<V7.PerseonEvent, PerseonEvent>>()
same<Equal<V8.ParticleSnapshot, ParticleSnapshot>>()
same<Equal<V7.ParticleSnapshot, ParticleSnapshot>>()
same<Equal<V8.Unsubscribe, Unsubscribe>>()
same<Equal<V7.Unsubscribe, Unsubscribe>>()
same<Equal<V8.AnimationDescription, AnimationDescription>>()
same<Equal<V7.AnimationDescription, AnimationDescription>>()
same<Equal<V8.ParticleAnimationOptions, ParticleAnimationOptions>>()
same<Equal<V7.ParticleAnimationOptions, ParticleAnimationOptions>>()

// The option-path types, which the adapters re-export with the rest of the format.
same<Equal<V8.PlaybackOptionPath, PlaybackOptionPath>>()
same<Equal<V7.PlaybackOptionPath, PlaybackOptionPath>>()
same<Equal<V8.PlaybackOptionType<PlaybackOptionPath>, PlaybackOptionType<PlaybackOptionPath>>>()
same<Equal<V7.PlaybackOptionType<PlaybackOptionPath>, PlaybackOptionType<PlaybackOptionPath>>>()
same<Equal<V8.EmitterOptionPath, EmitterOptionPath>>()
same<Equal<V7.EmitterOptionPath, EmitterOptionPath>>()
same<Equal<V8.EmitterOptionType<EmitterOptionPath>, EmitterOptionType<EmitterOptionPath>>>()
same<Equal<V7.EmitterOptionType<EmitterOptionPath>, EmitterOptionType<EmitterOptionPath>>>()
same<Equal<V8.LayerOptionPath, LayerOptionPath>>()
same<Equal<V7.LayerOptionPath, LayerOptionPath>>()
same<Equal<V8.LayerOptionType<LayerOptionPath>, LayerOptionType<LayerOptionPath>>>()
same<Equal<V7.LayerOptionType<LayerOptionPath>, LayerOptionType<LayerOptionPath>>>()

// The kill of a layer: the region that kills its particles, and where.
same<Equal<V8.KillOptions, KillOptions>>()
same<Equal<V7.KillOptions, KillOptions>>()
same<Equal<V8.KillBehavior, KillBehavior>>()
same<Equal<V7.KillBehavior, KillBehavior>>()
// The names the kill had before are gone, with no alias.
// @ts-expect-error renamed KillOptions
export type V8HasParticleRegionRef = V8.ParticleRegionRef
// @ts-expect-error renamed KillBehavior
export type V8HasRegionBehavior = V8.RegionBehavior
// @ts-expect-error renamed KillOptions
export type V7HasParticleRegionRef = V7.ParticleRegionRef
// @ts-expect-error renamed KillBehavior
export type V7HasRegionBehavior = V7.RegionBehavior

// `@silentstatestudio/perseon/core` and `@silentstatestudio/perseon`: the same without Pixi, plus the integration, the playback class and the render interfaces.
same<Equal<InstanceType<(typeof Core)['PerseonIntegration']>, PerseonIntegration>>()
same<Equal<InstanceType<(typeof Root)['PerseonIntegration']>, PerseonIntegration>>()
same<Equal<InstanceType<(typeof Core)['PerseonPlayback']>, PerseonPlayback>>()
same<Equal<InstanceType<(typeof Root)['PerseonPlayback']>, PerseonPlayback>>()
same<Equal<InstanceType<(typeof Core)['PerseonConfigError']>, PerseonConfigError>>()
same<Equal<InstanceType<(typeof Root)['PerseonConfigError']>, PerseonConfigError>>()
same<Equal<(typeof Core)['parseAnimationOptions'], typeof parseAnimationOptions>>()
same<Equal<(typeof Root)['parseAnimationOptions'], typeof parseAnimationOptions>>()
same<Equal<Core.PerseonAnimation, PerseonAnimation>>()
same<Equal<Core.Emitter, EmitterView>>()
same<Equal<Root.Emitter, EmitterView>>()
same<Equal<Core.ParticleLayer, ParticleLayerView>>()
same<Equal<Root.ParticleLayer, ParticleLayerView>>()
same<Equal<Core.PlaybackHost, PlaybackHost>>()
same<Equal<Core.AnimationPlayOptions, AnimationPlayOptions>>()
same<Equal<Core.PlaybackFinishedResult, PlaybackFinishedResult>>()
same<Equal<Core.ParameterHandle<number>, ParameterHandle<number>>>()
same<Equal<Core.LocalDefaultHandle, LocalDefaultHandle>>()
same<Equal<Core.ParameterDescription, ParameterDescription>>()
same<Equal<Core.AnimationDescription, AnimationDescription>>()
same<Equal<Core.EmissionTransform, EmissionTransform>>()
same<Equal<Core.PerseonEvent, PerseonEvent>>()
same<Equal<Core.ParticleSnapshot, ParticleSnapshot>>()
same<Equal<Core.Unsubscribe, Unsubscribe>>()
same<Equal<Core.ParticleAnimationOptions, ParticleAnimationOptions>>()
same<Equal<Core.IRenderer, IRenderer>>()
same<Equal<Core.IRenderNode, IRenderNode>>()
same<Equal<Core.IRenderRootNode, IRenderRootNode>>()
same<Equal<Core.IParticleGroup, IParticleGroup>>()
same<Equal<Core.ITicker, ITicker>>()

// `PerseonOptions['ticker']` takes the host's Pixi `Ticker` as well as an `ITicker` (the `FakeTicker`).
same<Equal<FakeTicker extends NonNullable<V8.PerseonOptions['ticker']> ? true : false, true>>()
same<Equal<FakeTicker extends NonNullable<V7.PerseonOptions['ticker']> ? true : false, true>>()
same<Equal<PixiV8Ticker extends NonNullable<V8.PerseonOptions['ticker']> ? true : false, true>>()

// `@silentstatestudio/perseon/authoring`: domains, catalogs, `sanitizeName`, `collect*TextureSources`, `ParameterTypeChecker`.
same<Equal<typeof Authoring.sanitizeName, typeof sanitizeName>>()
same<Equal<InstanceType<typeof Authoring.ParameterTypeChecker>, ParameterTypeChecker>>()
same<Equal<typeof Authoring.MAX_PARAMETER_VALUE, 1_000_000>>()
same<Equal<typeof Authoring.NAME_MAX_LENGTH, 50>>()
same<Has<typeof Authoring, 'PARTICLE_PARAMETER_DOMAINS'>>()
same<Has<typeof Authoring, 'EMITTER_PARAMETER_DOMAINS'>>()
same<Has<typeof Authoring, 'LINKED_SOURCE_CATALOG'>>()
same<Has<typeof Authoring, 'PARTICLE_EVENT_TRIGGERS'>>()
same<Has<typeof Authoring, 'EMITTER_EVENT_TRIGGERS'>>()
same<Has<typeof Authoring, 'BLEND_MODE_CATALOG'>>()
same<Has<typeof Authoring, 'PROBABILITY_CURVE_PRESETS'>>()
same<Has<typeof Authoring, 'collectTextureSources'>>()
same<Has<typeof Authoring, 'collectLayerTextureSources'>>()
same<Has<typeof Authoring, 'collectTextureSourcesByLayer'>>()
// The validator of a whole animation file, and the three types of its signature.
same<Equal<typeof Authoring.validateAnimationOptions, typeof validateAnimationOptions>>()
same<Equal<Authoring.AnimationValidationIssue, AnimationValidationIssue>>()
same<Equal<Authoring.AnimationValidationResult, AnimationValidationResult>>()
same<Equal<Authoring.ValidateAnimationOptions, ValidateAnimationOptions>>()
same<Equal<Extract<Authoring.AnimationValidationResult, { ok: true }>['animation'], ParticleAnimationOptions>>()

// `@silentstatestudio/perseon/testing`: the doubles, the parts they build, and nothing else.
same<Equal<InstanceType<typeof Testing.FakeRenderer>, FakeRenderer>>()
same<Equal<InstanceType<typeof Testing.FakeTicker>, FakeTicker>>()
same<Equal<InstanceType<typeof Testing.FakeRenderNode>, FakeRenderNode>>()
same<Equal<InstanceType<typeof Testing.FakeParticleGroup>, FakeParticleGroup>>()
same<Equal<keyof typeof Testing, 'FakeRenderer' | 'FakeTicker' | 'FakeRenderNode' | 'FakeParticleGroup'>>()

// What is internal is no type of any entry point: an `export type *` that brought the compiled
// types back would turn each `@ts-expect-error` below into an error of its own.
// @ts-expect-error not exported
export type RootHasPlaybackSource = Root.PlaybackSource
// @ts-expect-error not exported
export type RootHasCompiledParameterInitOptions = Root.CompiledParameterInitOptions
// @ts-expect-error not exported
export type RootHasCompiledParameterUpdateOptions = Root.CompiledParameterUpdateOptions
// @ts-expect-error not exported
export type RootHasCompiledParticleParameters = Root.CompiledParticleParameters
// @ts-expect-error not exported
export type RootHasCompiledEmitter = Root.CompiledEmitter
// @ts-expect-error not exported
export type RootHasCompiledAnimation = Root.CompiledAnimation
// @ts-expect-error not exported
export type RootHasLinkedSourceScope = Root.LinkedSourceScope
// @ts-expect-error not exported
export type RootHasIParticleRngSource = Root.IParticleRngSource
// @ts-expect-error not exported
export type CoreHasPlaybackSource = Core.PlaybackSource
// @ts-expect-error not exported
export type CoreHasCompiledParameterInitOptions = Core.CompiledParameterInitOptions
// @ts-expect-error not exported
export type CoreHasCompiledParameterUpdateOptions = Core.CompiledParameterUpdateOptions
// @ts-expect-error not exported
export type CoreHasCompiledParticleParameters = Core.CompiledParticleParameters
// @ts-expect-error not exported
export type CoreHasCompiledEmitter = Core.CompiledEmitter
// @ts-expect-error not exported
export type CoreHasCompiledAnimation = Core.CompiledAnimation
// @ts-expect-error not exported
export type CoreHasLinkedSourceScope = Core.LinkedSourceScope
// @ts-expect-error not exported
export type CoreHasIParticleRngSource = Core.IParticleRngSource
// @ts-expect-error not exported
export type V8HasPlaybackSource = V8.PlaybackSource
// @ts-expect-error not exported
export type V8HasCompiledParameterInitOptions = V8.CompiledParameterInitOptions
// @ts-expect-error not exported
export type V8HasCompiledParameterUpdateOptions = V8.CompiledParameterUpdateOptions
// @ts-expect-error not exported
export type V8HasCompiledParticleParameters = V8.CompiledParticleParameters
// @ts-expect-error not exported
export type V8HasCompiledEmitter = V8.CompiledEmitter
// @ts-expect-error not exported
export type V8HasCompiledAnimation = V8.CompiledAnimation
// @ts-expect-error not exported
export type V8HasLinkedSourceScope = V8.LinkedSourceScope
// @ts-expect-error not exported
export type V8HasIParticleRngSource = V8.IParticleRngSource
// @ts-expect-error not exported
export type V7HasPlaybackSource = V7.PlaybackSource
// @ts-expect-error not exported
export type V7HasCompiledParameterInitOptions = V7.CompiledParameterInitOptions
// @ts-expect-error not exported
export type V7HasCompiledParameterUpdateOptions = V7.CompiledParameterUpdateOptions
// @ts-expect-error not exported
export type V7HasCompiledParticleParameters = V7.CompiledParticleParameters
// @ts-expect-error not exported
export type V7HasCompiledEmitter = V7.CompiledEmitter
// @ts-expect-error not exported
export type V7HasCompiledAnimation = V7.CompiledAnimation
// @ts-expect-error not exported
export type V7HasLinkedSourceScope = V7.LinkedSourceScope
// @ts-expect-error not exported
export type V7HasIParticleRngSource = V7.IParticleRngSource
// @ts-expect-error not exported
export type AuthoringHasPlaybackSource = Authoring.PlaybackSource
// @ts-expect-error not exported
export type AuthoringHasCompiledParameterInitOptions = Authoring.CompiledParameterInitOptions
// @ts-expect-error not exported
export type AuthoringHasCompiledParameterUpdateOptions = Authoring.CompiledParameterUpdateOptions
// @ts-expect-error not exported
export type AuthoringHasCompiledParticleParameters = Authoring.CompiledParticleParameters
// @ts-expect-error not exported
export type AuthoringHasCompiledEmitter = Authoring.CompiledEmitter
// @ts-expect-error not exported
export type AuthoringHasCompiledAnimation = Authoring.CompiledAnimation
// @ts-expect-error not exported
export type AuthoringHasLinkedSourceScope = Authoring.LinkedSourceScope
// @ts-expect-error not exported
export type AuthoringHasIParticleRngSource = Authoring.IParticleRngSource
// @ts-expect-error not exported
export type TestingHasPlaybackSource = Testing.PlaybackSource
// @ts-expect-error not exported
export type TestingHasCompiledParameterInitOptions = Testing.CompiledParameterInitOptions
// @ts-expect-error not exported
export type TestingHasCompiledParameterUpdateOptions = Testing.CompiledParameterUpdateOptions
// @ts-expect-error not exported
export type TestingHasCompiledParticleParameters = Testing.CompiledParticleParameters
// @ts-expect-error not exported
export type TestingHasCompiledEmitter = Testing.CompiledEmitter
// @ts-expect-error not exported
export type TestingHasCompiledAnimation = Testing.CompiledAnimation
// @ts-expect-error not exported
export type TestingHasLinkedSourceScope = Testing.LinkedSourceScope
// @ts-expect-error not exported
export type TestingHasIParticleRngSource = Testing.IParticleRngSource
// The types that appear in the signatures of the public classes can be imported from where the classes are.
same<Equal<Authoring.CustomParameterSampleScope, 'playback' | 'emitter' | 'particle'>>()
same<Equal<Root.CustomParameterSampleScope, Authoring.CustomParameterSampleScope>>()
same<Equal<Core.CustomParameterSampleScope, Authoring.CustomParameterSampleScope>>()
same<Equal<V8.CustomParameterSampleScope, Authoring.CustomParameterSampleScope>>()
same<Equal<V7.CustomParameterSampleScope, Authoring.CustomParameterSampleScope>>()
same<Equal<Root.OptionStage, Authoring.OptionStage>>()
same<Equal<Core.OptionStage, Authoring.OptionStage>>()
same<Equal<V8.OptionStage, Authoring.OptionStage>>()
same<Equal<V7.OptionStage, Authoring.OptionStage>>()
same<Equal<Root.OptionStrategy, Authoring.OptionStrategy>>()
same<Equal<V8.OptionStrategy, Authoring.OptionStrategy>>()
same<Equal<V7.OptionStrategy, Authoring.OptionStrategy>>()
same<Equal<Root.OptionNodeKind, Authoring.OptionNodeKind>>()
same<Equal<V8.OptionNodeKind, Authoring.OptionNodeKind>>()
same<Equal<V7.OptionNodeKind, Authoring.OptionNodeKind>>()
same<Equal<Root.EventTrigger, Authoring.EventTrigger>>()
same<Equal<V8.EventTrigger, Authoring.EventTrigger>>()
same<Equal<V7.EventTrigger, Authoring.EventTrigger>>()
same<Equal<Root.ParticleEventTrigger, Authoring.ParticleEventTrigger>>()
same<Equal<V8.ParticleEventTrigger, Authoring.ParticleEventTrigger>>()
same<Equal<V7.ParticleEventTrigger, Authoring.ParticleEventTrigger>>()
same<Equal<Root.EmitterEventTrigger, Authoring.EmitterEventTrigger>>()
same<Equal<V8.EmitterEventTrigger, Authoring.EmitterEventTrigger>>()
same<Equal<V7.EmitterEventTrigger, Authoring.EmitterEventTrigger>>()
same<Equal<Root.DiagnosticsPolicy, 'warn' | 'throw' | 'silent'>>()
same<Equal<Core.DiagnosticsPolicy, 'warn' | 'throw' | 'silent'>>()
same<Equal<V8.DiagnosticsPolicy, 'warn' | 'throw' | 'silent'>>()
same<Equal<V7.DiagnosticsPolicy, 'warn' | 'throw' | 'silent'>>()
// The render interfaces an adapter's options and members mention.
same<Equal<V8.ITicker, ITicker>>()
same<Equal<V7.ITicker, ITicker>>()
same<Equal<V8.IRenderer, IRenderer>>()
same<Equal<V7.IRenderer, IRenderer>>()

// The classes of the adapters and of the root are values, and the very classes the library defines.
same<Equal<InstanceType<(typeof V8)['PerseonPlayback']>, PerseonPlayback>>()
same<Equal<InstanceType<(typeof V7)['PerseonPlayback']>, PerseonPlayback>>()
same<Equal<InstanceType<(typeof V8)['PerseonAnimation']>, PerseonAnimation>>()
same<Equal<InstanceType<(typeof V7)['PerseonAnimation']>, PerseonAnimation>>()
same<Equal<(typeof V8)['Emitter']['prototype'], EmitterView>>()
same<Equal<(typeof V8)['ParticleLayer']['prototype'], ParticleLayerView>>()
same<Equal<(typeof V8)['LocalParameterHandle']['prototype'], LocalParameterHandle>>()
same<Equal<(typeof V7)['LocalParameterHandle']['prototype'], LocalParameterHandle>>()
same<Equal<(typeof Root)['LocalParameterHandle']['prototype'], LocalParameterHandle>>()
same<Equal<(typeof Core)['LocalParameterHandle']['prototype'], LocalParameterHandle>>()
same<Equal<(typeof Root)['LocalDefaultHandle']['prototype'], LocalDefaultHandle>>()
same<Equal<Core.ParameterHandle<unknown>, ParameterHandle<unknown>>>()
same<Has<typeof V8, 'ParticleItem'>>()
same<Has<typeof V7, 'ParticleItem'>>()
same<Equal<Root.LocalParameterHandle, LocalParameterHandle>>()

describe('public surface', () => {
    it('is checked at compile time: `pnpm typecheck` fails when a name is missing or differs', () => {
        expect(true).toBe(true)
    })
})
