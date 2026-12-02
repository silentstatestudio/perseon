import { describe, expect, it } from 'vitest'
import type * as Root from '../index'
import type * as Core from '../core'
import type * as V8 from '../pixi-v8'
import type * as V7 from '../pixi-v7'
import type * as V6 from '../pixi-v6'
import type * as Ph from '../phaser'
import type * as Wg from '../webgl'
import type * as Dm from '../dom'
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

// `@silentstatestudio/perseon/pixi-v8`, `/pixi-v7`, `/pixi-v6`, `/phaser`, `/webgl` and `/dom`: the same names, the same types.
same<Equal<(typeof V8)['parseAnimationOptions'], typeof parseAnimationOptions>>()
same<Equal<(typeof V7)['parseAnimationOptions'], typeof parseAnimationOptions>>()
same<Equal<(typeof V6)['parseAnimationOptions'], typeof parseAnimationOptions>>()
same<Equal<(typeof Ph)['parseAnimationOptions'], typeof parseAnimationOptions>>()
same<Equal<(typeof Wg)['parseAnimationOptions'], typeof parseAnimationOptions>>()
same<Equal<(typeof Dm)['parseAnimationOptions'], typeof parseAnimationOptions>>()
same<Equal<InstanceType<(typeof V8)['PerseonConfigError']>, PerseonConfigError>>()
same<Equal<InstanceType<(typeof V7)['PerseonConfigError']>, PerseonConfigError>>()
same<Equal<InstanceType<(typeof V6)['PerseonConfigError']>, PerseonConfigError>>()
same<Equal<InstanceType<(typeof Ph)['PerseonConfigError']>, PerseonConfigError>>()
same<Equal<InstanceType<(typeof Wg)['PerseonConfigError']>, PerseonConfigError>>()
same<Equal<InstanceType<(typeof Dm)['PerseonConfigError']>, PerseonConfigError>>()
same<Has<typeof V8, 'Perseon'>>()
same<Has<typeof V7, 'Perseon'>>()
same<Has<typeof V6, 'Perseon'>>()
same<Has<typeof Ph, 'Perseon'>>()
// The way a stage of `/webgl` draws, which only that entry has.
same<Equal<Wg.WebGLStageBackend, 'webgl' | 'canvas2d'>>()
same<Equal<Wg.WebGLStage['backend'], Wg.WebGLStageBackend>>()
// What an element of `/dom` is made from and what its textures are, which only that entry has; its atlas reads the JSON of `/webgl`.
same<Equal<Dm.DomElementContent, string | Element | (() => Element)>>()
same<Equal<Dm.DomTextureRef['kind'], 'frame' | 'element'>>()
same<Equal<Dm.DomParticleAtlasData, Wg.WebGLParticleAtlasData>>()

same<Equal<V8.PerseonAnimation, PerseonAnimation>>()
same<Equal<V7.PerseonAnimation, PerseonAnimation>>()
same<Equal<V6.PerseonAnimation, PerseonAnimation>>()
same<Equal<Ph.PerseonAnimation, PerseonAnimation>>()
same<Equal<Wg.PerseonAnimation, PerseonAnimation>>()
same<Equal<Dm.PerseonAnimation, PerseonAnimation>>()
same<Equal<V8.AnimationPlayOptions, AnimationPlayOptions>>()
same<Equal<V7.AnimationPlayOptions, AnimationPlayOptions>>()
same<Equal<V6.AnimationPlayOptions, AnimationPlayOptions>>()
same<Equal<Ph.AnimationPlayOptions, AnimationPlayOptions>>()
same<Equal<Wg.AnimationPlayOptions, AnimationPlayOptions>>()
same<Equal<Dm.AnimationPlayOptions, AnimationPlayOptions>>()
same<Equal<V8.PerseonPlayback, PerseonPlayback>>()
same<Equal<V7.PerseonPlayback, PerseonPlayback>>()
same<Equal<V6.PerseonPlayback, PerseonPlayback>>()
same<Equal<Ph.PerseonPlayback, PerseonPlayback>>()
same<Equal<Wg.PerseonPlayback, PerseonPlayback>>()
same<Equal<Dm.PerseonPlayback, PerseonPlayback>>()
same<Equal<V8.PlaybackFinishedResult, PlaybackFinishedResult>>()
same<Equal<V7.PlaybackFinishedResult, PlaybackFinishedResult>>()
same<Equal<V6.PlaybackFinishedResult, PlaybackFinishedResult>>()
same<Equal<Ph.PlaybackFinishedResult, PlaybackFinishedResult>>()
same<Equal<Wg.PlaybackFinishedResult, PlaybackFinishedResult>>()
same<Equal<Dm.PlaybackFinishedResult, PlaybackFinishedResult>>()
same<Equal<V8.PlaybackHost, PlaybackHost>>()
same<Equal<V7.PlaybackHost, PlaybackHost>>()
same<Equal<V6.PlaybackHost, PlaybackHost>>()
same<Equal<Ph.PlaybackHost, PlaybackHost>>()
same<Equal<Wg.PlaybackHost, PlaybackHost>>()
same<Equal<Dm.PlaybackHost, PlaybackHost>>()
same<Equal<V8.Emitter, EmitterView>>()
same<Equal<V7.Emitter, EmitterView>>()
same<Equal<V6.Emitter, EmitterView>>()
same<Equal<Ph.Emitter, EmitterView>>()
same<Equal<Wg.Emitter, EmitterView>>()
same<Equal<Dm.Emitter, EmitterView>>()
same<Equal<V8.ParticleLayer, ParticleLayerView>>()
same<Equal<V7.ParticleLayer, ParticleLayerView>>()
same<Equal<V6.ParticleLayer, ParticleLayerView>>()
same<Equal<Ph.ParticleLayer, ParticleLayerView>>()
same<Equal<Wg.ParticleLayer, ParticleLayerView>>()
same<Equal<Dm.ParticleLayer, ParticleLayerView>>()
same<Equal<V8.ParameterHandle<number>, ParameterHandle<number>>>()
same<Equal<V7.ParameterHandle<number>, ParameterHandle<number>>>()
same<Equal<V6.ParameterHandle<number>, ParameterHandle<number>>>()
same<Equal<Ph.ParameterHandle<number>, ParameterHandle<number>>>()
same<Equal<Wg.ParameterHandle<number>, ParameterHandle<number>>>()
same<Equal<Dm.ParameterHandle<number>, ParameterHandle<number>>>()
same<Equal<V8.LocalDefaultHandle, LocalDefaultHandle>>()
same<Equal<V7.LocalDefaultHandle, LocalDefaultHandle>>()
same<Equal<V6.LocalDefaultHandle, LocalDefaultHandle>>()
same<Equal<Ph.LocalDefaultHandle, LocalDefaultHandle>>()
same<Equal<Wg.LocalDefaultHandle, LocalDefaultHandle>>()
same<Equal<Dm.LocalDefaultHandle, LocalDefaultHandle>>()
same<Equal<V8.ParameterDescription, ParameterDescription>>()
same<Equal<V7.ParameterDescription, ParameterDescription>>()
same<Equal<V6.ParameterDescription, ParameterDescription>>()
same<Equal<Ph.ParameterDescription, ParameterDescription>>()
same<Equal<Wg.ParameterDescription, ParameterDescription>>()
same<Equal<Dm.ParameterDescription, ParameterDescription>>()
same<Equal<V8.EmissionTransform, EmissionTransform>>()
same<Equal<V7.EmissionTransform, EmissionTransform>>()
same<Equal<V6.EmissionTransform, EmissionTransform>>()
same<Equal<Ph.EmissionTransform, EmissionTransform>>()
same<Equal<Wg.EmissionTransform, EmissionTransform>>()
same<Equal<Dm.EmissionTransform, EmissionTransform>>()
same<Equal<V8.PerseonEvent, PerseonEvent>>()
same<Equal<V7.PerseonEvent, PerseonEvent>>()
same<Equal<V6.PerseonEvent, PerseonEvent>>()
same<Equal<Ph.PerseonEvent, PerseonEvent>>()
same<Equal<Wg.PerseonEvent, PerseonEvent>>()
same<Equal<Dm.PerseonEvent, PerseonEvent>>()
same<Equal<V8.ParticleSnapshot, ParticleSnapshot>>()
same<Equal<V7.ParticleSnapshot, ParticleSnapshot>>()
same<Equal<V6.ParticleSnapshot, ParticleSnapshot>>()
same<Equal<Ph.ParticleSnapshot, ParticleSnapshot>>()
same<Equal<Wg.ParticleSnapshot, ParticleSnapshot>>()
same<Equal<Dm.ParticleSnapshot, ParticleSnapshot>>()
same<Equal<V8.Unsubscribe, Unsubscribe>>()
same<Equal<V7.Unsubscribe, Unsubscribe>>()
same<Equal<V6.Unsubscribe, Unsubscribe>>()
same<Equal<Ph.Unsubscribe, Unsubscribe>>()
same<Equal<Wg.Unsubscribe, Unsubscribe>>()
same<Equal<Dm.Unsubscribe, Unsubscribe>>()
same<Equal<V8.AnimationDescription, AnimationDescription>>()
same<Equal<V7.AnimationDescription, AnimationDescription>>()
same<Equal<V6.AnimationDescription, AnimationDescription>>()
same<Equal<Ph.AnimationDescription, AnimationDescription>>()
same<Equal<Wg.AnimationDescription, AnimationDescription>>()
same<Equal<Dm.AnimationDescription, AnimationDescription>>()
same<Equal<V8.ParticleAnimationOptions, ParticleAnimationOptions>>()
same<Equal<V7.ParticleAnimationOptions, ParticleAnimationOptions>>()
same<Equal<V6.ParticleAnimationOptions, ParticleAnimationOptions>>()
same<Equal<Ph.ParticleAnimationOptions, ParticleAnimationOptions>>()
same<Equal<Wg.ParticleAnimationOptions, ParticleAnimationOptions>>()
same<Equal<Dm.ParticleAnimationOptions, ParticleAnimationOptions>>()

// The option-path types, which the adapters re-export with the rest of the format.
same<Equal<V8.PlaybackOptionPath, PlaybackOptionPath>>()
same<Equal<V7.PlaybackOptionPath, PlaybackOptionPath>>()
same<Equal<V6.PlaybackOptionPath, PlaybackOptionPath>>()
same<Equal<Ph.PlaybackOptionPath, PlaybackOptionPath>>()
same<Equal<Wg.PlaybackOptionPath, PlaybackOptionPath>>()
same<Equal<Dm.PlaybackOptionPath, PlaybackOptionPath>>()
same<Equal<V8.PlaybackOptionType<PlaybackOptionPath>, PlaybackOptionType<PlaybackOptionPath>>>()
same<Equal<V7.PlaybackOptionType<PlaybackOptionPath>, PlaybackOptionType<PlaybackOptionPath>>>()
same<Equal<V6.PlaybackOptionType<PlaybackOptionPath>, PlaybackOptionType<PlaybackOptionPath>>>()
same<Equal<Ph.PlaybackOptionType<PlaybackOptionPath>, PlaybackOptionType<PlaybackOptionPath>>>()
same<Equal<Wg.PlaybackOptionType<PlaybackOptionPath>, PlaybackOptionType<PlaybackOptionPath>>>()
same<Equal<Dm.PlaybackOptionType<PlaybackOptionPath>, PlaybackOptionType<PlaybackOptionPath>>>()
same<Equal<V8.EmitterOptionPath, EmitterOptionPath>>()
same<Equal<V7.EmitterOptionPath, EmitterOptionPath>>()
same<Equal<V6.EmitterOptionPath, EmitterOptionPath>>()
same<Equal<Ph.EmitterOptionPath, EmitterOptionPath>>()
same<Equal<Wg.EmitterOptionPath, EmitterOptionPath>>()
same<Equal<Dm.EmitterOptionPath, EmitterOptionPath>>()
same<Equal<V8.EmitterOptionType<EmitterOptionPath>, EmitterOptionType<EmitterOptionPath>>>()
same<Equal<V7.EmitterOptionType<EmitterOptionPath>, EmitterOptionType<EmitterOptionPath>>>()
same<Equal<V6.EmitterOptionType<EmitterOptionPath>, EmitterOptionType<EmitterOptionPath>>>()
same<Equal<Ph.EmitterOptionType<EmitterOptionPath>, EmitterOptionType<EmitterOptionPath>>>()
same<Equal<Wg.EmitterOptionType<EmitterOptionPath>, EmitterOptionType<EmitterOptionPath>>>()
same<Equal<Dm.EmitterOptionType<EmitterOptionPath>, EmitterOptionType<EmitterOptionPath>>>()
same<Equal<V8.LayerOptionPath, LayerOptionPath>>()
same<Equal<V7.LayerOptionPath, LayerOptionPath>>()
same<Equal<V6.LayerOptionPath, LayerOptionPath>>()
same<Equal<Ph.LayerOptionPath, LayerOptionPath>>()
same<Equal<Wg.LayerOptionPath, LayerOptionPath>>()
same<Equal<Dm.LayerOptionPath, LayerOptionPath>>()
same<Equal<V8.LayerOptionType<LayerOptionPath>, LayerOptionType<LayerOptionPath>>>()
same<Equal<V7.LayerOptionType<LayerOptionPath>, LayerOptionType<LayerOptionPath>>>()
same<Equal<V6.LayerOptionType<LayerOptionPath>, LayerOptionType<LayerOptionPath>>>()
same<Equal<Ph.LayerOptionType<LayerOptionPath>, LayerOptionType<LayerOptionPath>>>()
same<Equal<Wg.LayerOptionType<LayerOptionPath>, LayerOptionType<LayerOptionPath>>>()
same<Equal<Dm.LayerOptionType<LayerOptionPath>, LayerOptionType<LayerOptionPath>>>()

// The kill of a layer: the region that kills its particles, and where.
same<Equal<V8.KillOptions, KillOptions>>()
same<Equal<V7.KillOptions, KillOptions>>()
same<Equal<V6.KillOptions, KillOptions>>()
same<Equal<Ph.KillOptions, KillOptions>>()
same<Equal<Wg.KillOptions, KillOptions>>()
same<Equal<Dm.KillOptions, KillOptions>>()
same<Equal<V8.KillBehavior, KillBehavior>>()
same<Equal<V7.KillBehavior, KillBehavior>>()
same<Equal<V6.KillBehavior, KillBehavior>>()
same<Equal<Ph.KillBehavior, KillBehavior>>()
same<Equal<Wg.KillBehavior, KillBehavior>>()
same<Equal<Dm.KillBehavior, KillBehavior>>()
// The names the kill had before are gone, with no alias.
// @ts-expect-error renamed KillOptions
export type V8HasParticleRegionRef = V8.ParticleRegionRef
// @ts-expect-error renamed KillBehavior
export type V8HasRegionBehavior = V8.RegionBehavior
// @ts-expect-error renamed KillOptions
export type V7HasParticleRegionRef = V7.ParticleRegionRef
// @ts-expect-error renamed KillOptions
export type V6HasParticleRegionRef = V6.ParticleRegionRef
// @ts-expect-error renamed KillOptions
export type PhaserHasParticleRegionRef = Ph.ParticleRegionRef
// @ts-expect-error renamed KillOptions
export type WebglHasParticleRegionRef = Wg.ParticleRegionRef
// @ts-expect-error renamed KillOptions
export type DomHasParticleRegionRef = Dm.ParticleRegionRef
// @ts-expect-error renamed KillBehavior
export type V7HasRegionBehavior = V7.RegionBehavior
// @ts-expect-error renamed KillBehavior
export type V6HasRegionBehavior = V6.RegionBehavior
// @ts-expect-error renamed KillBehavior
export type PhaserHasRegionBehavior = Ph.RegionBehavior
// @ts-expect-error renamed KillBehavior
export type WebglHasRegionBehavior = Wg.RegionBehavior
// @ts-expect-error renamed KillBehavior
export type DomHasRegionBehavior = Dm.RegionBehavior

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
same<Equal<FakeTicker extends NonNullable<V6.PerseonOptions['ticker']> ? true : false, true>>()
same<Equal<FakeTicker extends NonNullable<Ph.PerseonOptions['ticker']> ? true : false, true>>()
same<Equal<FakeTicker extends NonNullable<Wg.PerseonOptions['ticker']> ? true : false, true>>()
same<Equal<FakeTicker extends NonNullable<Dm.PerseonOptions['ticker']> ? true : false, true>>()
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
export type V6HasPlaybackSource = V6.PlaybackSource
// @ts-expect-error not exported
export type PhaserHasPlaybackSource = Ph.PlaybackSource
// @ts-expect-error not exported
export type WebglHasPlaybackSource = Wg.PlaybackSource
// @ts-expect-error not exported
export type DomHasPlaybackSource = Dm.PlaybackSource
// @ts-expect-error not exported
export type V7HasCompiledParameterInitOptions = V7.CompiledParameterInitOptions
// @ts-expect-error not exported
export type V6HasCompiledParameterInitOptions = V6.CompiledParameterInitOptions
// @ts-expect-error not exported
export type PhaserHasCompiledParameterInitOptions = Ph.CompiledParameterInitOptions
// @ts-expect-error not exported
export type WebglHasCompiledParameterInitOptions = Wg.CompiledParameterInitOptions
// @ts-expect-error not exported
export type DomHasCompiledParameterInitOptions = Dm.CompiledParameterInitOptions
// @ts-expect-error not exported
export type V7HasCompiledParameterUpdateOptions = V7.CompiledParameterUpdateOptions
// @ts-expect-error not exported
export type V6HasCompiledParameterUpdateOptions = V6.CompiledParameterUpdateOptions
// @ts-expect-error not exported
export type PhaserHasCompiledParameterUpdateOptions = Ph.CompiledParameterUpdateOptions
// @ts-expect-error not exported
export type WebglHasCompiledParameterUpdateOptions = Wg.CompiledParameterUpdateOptions
// @ts-expect-error not exported
export type DomHasCompiledParameterUpdateOptions = Dm.CompiledParameterUpdateOptions
// @ts-expect-error not exported
export type V7HasCompiledParticleParameters = V7.CompiledParticleParameters
// @ts-expect-error not exported
export type V6HasCompiledParticleParameters = V6.CompiledParticleParameters
// @ts-expect-error not exported
export type PhaserHasCompiledParticleParameters = Ph.CompiledParticleParameters
// @ts-expect-error not exported
export type WebglHasCompiledParticleParameters = Wg.CompiledParticleParameters
// @ts-expect-error not exported
export type DomHasCompiledParticleParameters = Dm.CompiledParticleParameters
// @ts-expect-error not exported
export type V7HasCompiledEmitter = V7.CompiledEmitter
// @ts-expect-error not exported
export type V6HasCompiledEmitter = V6.CompiledEmitter
// @ts-expect-error not exported
export type PhaserHasCompiledEmitter = Ph.CompiledEmitter
// @ts-expect-error not exported
export type WebglHasCompiledEmitter = Wg.CompiledEmitter
// @ts-expect-error not exported
export type DomHasCompiledEmitter = Dm.CompiledEmitter
// @ts-expect-error not exported
export type V7HasCompiledAnimation = V7.CompiledAnimation
// @ts-expect-error not exported
export type V6HasCompiledAnimation = V6.CompiledAnimation
// @ts-expect-error not exported
export type PhaserHasCompiledAnimation = Ph.CompiledAnimation
// @ts-expect-error not exported
export type WebglHasCompiledAnimation = Wg.CompiledAnimation
// @ts-expect-error not exported
export type DomHasCompiledAnimation = Dm.CompiledAnimation
// @ts-expect-error not exported
export type V7HasLinkedSourceScope = V7.LinkedSourceScope
// @ts-expect-error not exported
export type V6HasLinkedSourceScope = V6.LinkedSourceScope
// @ts-expect-error not exported
export type PhaserHasLinkedSourceScope = Ph.LinkedSourceScope
// @ts-expect-error not exported
export type WebglHasLinkedSourceScope = Wg.LinkedSourceScope
// @ts-expect-error not exported
export type DomHasLinkedSourceScope = Dm.LinkedSourceScope
// @ts-expect-error not exported
export type V7HasIParticleRngSource = V7.IParticleRngSource
// @ts-expect-error not exported
export type V6HasIParticleRngSource = V6.IParticleRngSource
// @ts-expect-error not exported
export type PhaserHasIParticleRngSource = Ph.IParticleRngSource
// @ts-expect-error not exported
export type WebglHasIParticleRngSource = Wg.IParticleRngSource
// @ts-expect-error not exported
export type DomHasIParticleRngSource = Dm.IParticleRngSource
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
same<Equal<V6.CustomParameterSampleScope, Authoring.CustomParameterSampleScope>>()
same<Equal<Ph.CustomParameterSampleScope, Authoring.CustomParameterSampleScope>>()
same<Equal<Wg.CustomParameterSampleScope, Authoring.CustomParameterSampleScope>>()
same<Equal<Dm.CustomParameterSampleScope, Authoring.CustomParameterSampleScope>>()
same<Equal<Root.OptionStage, Authoring.OptionStage>>()
same<Equal<Core.OptionStage, Authoring.OptionStage>>()
same<Equal<V8.OptionStage, Authoring.OptionStage>>()
same<Equal<V7.OptionStage, Authoring.OptionStage>>()
same<Equal<V6.OptionStage, Authoring.OptionStage>>()
same<Equal<Ph.OptionStage, Authoring.OptionStage>>()
same<Equal<Wg.OptionStage, Authoring.OptionStage>>()
same<Equal<Dm.OptionStage, Authoring.OptionStage>>()
same<Equal<Root.OptionStrategy, Authoring.OptionStrategy>>()
same<Equal<V8.OptionStrategy, Authoring.OptionStrategy>>()
same<Equal<V7.OptionStrategy, Authoring.OptionStrategy>>()
same<Equal<V6.OptionStrategy, Authoring.OptionStrategy>>()
same<Equal<Ph.OptionStrategy, Authoring.OptionStrategy>>()
same<Equal<Wg.OptionStrategy, Authoring.OptionStrategy>>()
same<Equal<Dm.OptionStrategy, Authoring.OptionStrategy>>()
same<Equal<Root.OptionNodeKind, Authoring.OptionNodeKind>>()
same<Equal<V8.OptionNodeKind, Authoring.OptionNodeKind>>()
same<Equal<V7.OptionNodeKind, Authoring.OptionNodeKind>>()
same<Equal<V6.OptionNodeKind, Authoring.OptionNodeKind>>()
same<Equal<Ph.OptionNodeKind, Authoring.OptionNodeKind>>()
same<Equal<Wg.OptionNodeKind, Authoring.OptionNodeKind>>()
same<Equal<Dm.OptionNodeKind, Authoring.OptionNodeKind>>()
same<Equal<Root.EventTrigger, Authoring.EventTrigger>>()
same<Equal<V8.EventTrigger, Authoring.EventTrigger>>()
same<Equal<V7.EventTrigger, Authoring.EventTrigger>>()
same<Equal<V6.EventTrigger, Authoring.EventTrigger>>()
same<Equal<Ph.EventTrigger, Authoring.EventTrigger>>()
same<Equal<Wg.EventTrigger, Authoring.EventTrigger>>()
same<Equal<Dm.EventTrigger, Authoring.EventTrigger>>()
same<Equal<Root.ParticleEventTrigger, Authoring.ParticleEventTrigger>>()
same<Equal<V8.ParticleEventTrigger, Authoring.ParticleEventTrigger>>()
same<Equal<V7.ParticleEventTrigger, Authoring.ParticleEventTrigger>>()
same<Equal<V6.ParticleEventTrigger, Authoring.ParticleEventTrigger>>()
same<Equal<Ph.ParticleEventTrigger, Authoring.ParticleEventTrigger>>()
same<Equal<Wg.ParticleEventTrigger, Authoring.ParticleEventTrigger>>()
same<Equal<Dm.ParticleEventTrigger, Authoring.ParticleEventTrigger>>()
same<Equal<Root.EmitterEventTrigger, Authoring.EmitterEventTrigger>>()
same<Equal<V8.EmitterEventTrigger, Authoring.EmitterEventTrigger>>()
same<Equal<V7.EmitterEventTrigger, Authoring.EmitterEventTrigger>>()
same<Equal<V6.EmitterEventTrigger, Authoring.EmitterEventTrigger>>()
same<Equal<Ph.EmitterEventTrigger, Authoring.EmitterEventTrigger>>()
same<Equal<Wg.EmitterEventTrigger, Authoring.EmitterEventTrigger>>()
same<Equal<Dm.EmitterEventTrigger, Authoring.EmitterEventTrigger>>()
same<Equal<Root.DiagnosticsPolicy, 'warn' | 'throw' | 'silent'>>()
same<Equal<Core.DiagnosticsPolicy, 'warn' | 'throw' | 'silent'>>()
same<Equal<V8.DiagnosticsPolicy, 'warn' | 'throw' | 'silent'>>()
same<Equal<V7.DiagnosticsPolicy, 'warn' | 'throw' | 'silent'>>()
same<Equal<V6.DiagnosticsPolicy, 'warn' | 'throw' | 'silent'>>()
same<Equal<Ph.DiagnosticsPolicy, 'warn' | 'throw' | 'silent'>>()
same<Equal<Wg.DiagnosticsPolicy, 'warn' | 'throw' | 'silent'>>()
same<Equal<Dm.DiagnosticsPolicy, 'warn' | 'throw' | 'silent'>>()
// The render interfaces an adapter's options and members mention.
same<Equal<V8.ITicker, ITicker>>()
same<Equal<V7.ITicker, ITicker>>()
same<Equal<V6.ITicker, ITicker>>()
same<Equal<Ph.ITicker, ITicker>>()
same<Equal<Wg.ITicker, ITicker>>()
same<Equal<Dm.ITicker, ITicker>>()
same<Equal<V8.IRenderer, IRenderer>>()
same<Equal<V7.IRenderer, IRenderer>>()
same<Equal<V6.IRenderer, IRenderer>>()
same<Equal<Ph.IRenderer, IRenderer>>()
same<Equal<Wg.IRenderer, IRenderer>>()
same<Equal<Dm.IRenderer, IRenderer>>()

// The classes of the adapters and of the root are values, and the very classes the library defines.
same<Equal<InstanceType<(typeof V8)['PerseonPlayback']>, PerseonPlayback>>()
same<Equal<InstanceType<(typeof V7)['PerseonPlayback']>, PerseonPlayback>>()
same<Equal<InstanceType<(typeof V6)['PerseonPlayback']>, PerseonPlayback>>()
same<Equal<InstanceType<(typeof Ph)['PerseonPlayback']>, PerseonPlayback>>()
same<Equal<InstanceType<(typeof Wg)['PerseonPlayback']>, PerseonPlayback>>()
same<Equal<InstanceType<(typeof Dm)['PerseonPlayback']>, PerseonPlayback>>()
same<Equal<InstanceType<(typeof V8)['PerseonAnimation']>, PerseonAnimation>>()
same<Equal<InstanceType<(typeof V7)['PerseonAnimation']>, PerseonAnimation>>()
same<Equal<InstanceType<(typeof V6)['PerseonAnimation']>, PerseonAnimation>>()
same<Equal<InstanceType<(typeof Ph)['PerseonAnimation']>, PerseonAnimation>>()
same<Equal<InstanceType<(typeof Wg)['PerseonAnimation']>, PerseonAnimation>>()
same<Equal<InstanceType<(typeof Dm)['PerseonAnimation']>, PerseonAnimation>>()
same<Equal<(typeof V8)['Emitter']['prototype'], EmitterView>>()
same<Equal<(typeof V8)['ParticleLayer']['prototype'], ParticleLayerView>>()
same<Equal<(typeof V8)['LocalParameterHandle']['prototype'], LocalParameterHandle>>()
same<Equal<(typeof V7)['LocalParameterHandle']['prototype'], LocalParameterHandle>>()
same<Equal<(typeof V6)['LocalParameterHandle']['prototype'], LocalParameterHandle>>()
same<Equal<(typeof Ph)['LocalParameterHandle']['prototype'], LocalParameterHandle>>()
same<Equal<(typeof Wg)['LocalParameterHandle']['prototype'], LocalParameterHandle>>()
same<Equal<(typeof Dm)['LocalParameterHandle']['prototype'], LocalParameterHandle>>()
same<Equal<(typeof Root)['LocalParameterHandle']['prototype'], LocalParameterHandle>>()
same<Equal<(typeof Core)['LocalParameterHandle']['prototype'], LocalParameterHandle>>()
same<Equal<(typeof Root)['LocalDefaultHandle']['prototype'], LocalDefaultHandle>>()
same<Equal<Core.ParameterHandle<unknown>, ParameterHandle<unknown>>>()
same<Has<typeof V8, 'ParticleItem'>>()
same<Has<typeof V7, 'ParticleItem'>>()
same<Has<typeof V6, 'ParticleItem'>>()
same<Has<typeof Ph, 'ParticleItem'>>()
same<Equal<Root.LocalParameterHandle, LocalParameterHandle>>()

describe('public surface', () => {
    it('is checked at compile time: `pnpm typecheck` fails when a name is missing or differs', () => {
        expect(true).toBe(true)
    })
})
