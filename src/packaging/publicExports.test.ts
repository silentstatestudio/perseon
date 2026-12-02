import { describe, expect, it } from 'vitest'
import * as root from '../index'
import * as core from '../core'
import * as pixiV8 from '../pixi-v8'
import * as pixiV7 from '../pixi-v7'
import * as pixiV6 from '../pixi-v6'
import * as phaser from '../phaser'
import * as webgl from '../webgl'
import * as dom from '../dom'
import * as authoring from '../authoring'
import * as testing from '../testing'

/*
 * What each entry point exports at runtime, name by name, against the table of
 * the public surface (types are the compile-time test's: `publicSurface.types.test.ts`).
 * Exact on purpose: a name that slips in, as `export *` made them slip in before,
 * fails here as much as one that goes missing.
 */
const exported = (module: object): string[] => Object.keys(module).sort()

// The Pixi-free engine, as `@silentstatestudio/perseon` and `@silentstatestudio/perseon/core` give it.
const ENGINE = [
    'Emitter',
    'LocalDefaultHandle',
    'LocalParameterHandle',
    'ParameterHandle',
    'ParticleItem',
    'ParticleLayer',
    'PerseonAnimation',
    'PerseonConfigError',
    'PerseonIntegration',
    'PerseonPlayback',
    'parseAnimationOptions',
]

// What an adapter adds to the table's `Perseon`, `parseAnimationOptions` and `PerseonConfigError`:
// the renderer and its parts, as they were before this refactor, and the classes `Perseon` hands back.
const ADAPTER_COMMON = [
    'Emitter',
    'LocalDefaultHandle',
    'LocalParameterHandle',
    'ParameterHandle',
    'ParticleItem',
    'ParticleLayer',
    'Perseon',
    'PerseonAnimation',
    'PerseonConfigError',
    'PerseonPlayback',
    'parseAnimationOptions',
    'textureFromSource',
]

const ADAPTER_V8 = [
    ...ADAPTER_COMMON,
    'PARTICLE_ATLAS_CACHE_KEY',
    'PixiV8ParticleAtlas',
    'PixiV8ParticleGroup',
    'PixiV8RenderNode',
    'PixiV8Renderer',
    'PixiV8RendererCapabilities',
    'PixiV8TickerAdapter',
    'createPixiApplication',
    'resolveRendererBackend',
]

const ADAPTER_V7 = [
    ...ADAPTER_COMMON,
    'PARTICLE_ATLAS_CACHE_KEY',
    'PixiV7ParticleAtlas',
    'PixiV7ParticleGroup',
    'PixiV7RenderNode',
    'PixiV7Renderer',
    'PixiV7RendererCapabilities',
    'PixiV7TickerAdapter',
]

const ADAPTER_V6 = [
    ...ADAPTER_COMMON,
    'PixiV6ParticleAtlas',
    'PixiV6ParticleGroup',
    'PixiV6RenderNode',
    'PixiV6Renderer',
    'PixiV6RendererCapabilities',
    'PixiV6TickerAdapter',
]

// Phaser has no `textureFromSource`: its lookup needs the scene's texture manager, which the renderer holds.
const ADAPTER_PHASER = [
    ...ADAPTER_COMMON.filter((name) => name !== 'textureFromSource'),
    'PARTICLE_ATLAS_TEXTURE_KEY',
    'PhaserParticleAtlas',
    'PhaserParticleGroup',
    'PhaserRenderNode',
    'PhaserRenderer',
    'PhaserRendererCapabilities',
    'PhaserTextureRef',
    'PhaserTickerAdapter',
]

// The WebGL adapter has no `textureFromSource` either: its frames come from the atlases the page loaded.
const ADAPTER_WEBGL = [
    ...ADAPTER_COMMON.filter((name) => name !== 'textureFromSource'),
    'AnimationFrameTicker',
    'WebGLParticleAtlas',
    'WebGLParticleGroup',
    'WebGLParticleRenderer',
    'WebGLRenderNode',
    'WebGLRendererCapabilities',
    'WebGLStage',
    'WebGLTextureRef',
]

// The DOM adapter has no `textureFromSource` either: its frames come from the atlases the page loaded, and its
// elements from what the page defines on the renderer. Its clock is the one of the WebGL adapter.
const ADAPTER_DOM = [
    ...ADAPTER_COMMON.filter((name) => name !== 'textureFromSource'),
    'AnimationFrameTicker',
    'DomParticleAtlas',
    'DomParticleGroup',
    'DomParticleRenderer',
    'DomRenderNode',
    'DomRendererCapabilities',
    'DomStage',
    'DomTextureRef',
]

const AUTHORING = [
    // Domains.
    'COMMON_NUMERIC_DOMAINS',
    'COLOR_DOMAIN',
    'CUSTOM_PARAMETER_DOMAINS',
    'EMITTER_OPTION_DOMAINS',
    'EMITTER_PARAMETER_DOMAINS',
    'MAX_PARAMETER_VALUE',
    'MIN_PARAMETER_VALUE',
    'MODIFIER_DOMAINS',
    'MODULATOR_DOMAINS',
    'NAME_MAX_LENGTH',
    'PARAMETER_OPTION_DOMAINS',
    'PARTICLE_OPTION_DOMAINS',
    'PARTICLE_PARAMETER_DOMAINS',
    'POINT_FORCE_DOMAINS',
    'SPRITE_ANIMATION_DOMAINS',
    'TEXT_DOMAINS',
    // Catalogs: Linked sources, triggers, blend modes, curve presets, option paths.
    'BLEND_MODE_CATALOG',
    'DEFAULT_BLEND_MODE',
    'DEFAULT_PROBABILITY_CURVE_PRESET_ID',
    'EMITTER_EVENT_TRIGGERS',
    'LINKED_SOURCE_CATALOG',
    'OPTION_PATH_CATALOG',
    'PARTICLE_EVENT_TRIGGERS',
    'PROBABILITY_CURVE_PRESETS',
    'PROBABILITY_CURVE_PRESET_OPTIONS',
    'findOptionPathEntry',
    'getProbabilityCurvePreset',
    // The checks and conversions an editor runs on what the user types or draws.
    'ANIMATION_FORMAT_VERSION',
    'MODULATOR_TIME_ELAPSED_SOURCE',
    'ParameterTypeChecker',
    'WARM_UP_MIN_STEP_SECONDS',
    'collectLayerTextureSources',
    'collectTextureSources',
    'collectTextureSourcesByLayer',
    'compileCurveSegments',
    'createProbabilityCurveFromPreset',
    'findMissingTextureSources',
    'isEmitterEventTrigger',
    'isEventTrigger',
    'isParticleBlendMode',
    'isParticleEventTrigger',
    'isValidEventName',
    'sanitizeName',
    // The check of a whole animation file, as the engine loads it.
    'validateAnimationOptions',
]

const TESTING = ['FakeParticleGroup', 'FakeRenderNode', 'FakeRenderer', 'FakeTicker']

// What is internal, and what `export *` used to let out by accident.
const INTERNAL = [
    'ParameterCompiler',
    'ParameterSampler',
    'ParameterStore',
    'Modulator',
    'compileCurveSegments',
    'evaluateCurve',
    'sanitizeName',
    'assertOneOf',
    'assertColorValue',
    'assertEventBindings',
    'assertParticleTexture',
    'assertKillOptions',
    'assertParticleAnimationOptions',
    'LIMIT_STRATEGIES',
    'SPAWN_STRATEGIES',
    'SEED_MODES',
    'ParticlePool',
    'EmissionScheduler',
    'SimulationClock',
    'FrameGate',
    'SharedTicker',
    'EventBus',
    'PointForce',
    'PointForceRegistry',
    'Region',
    'RegionRegistry',
    'ExternalForces',
    'OPTION_PATH_CATALOG',
    'EMPTY_TEXTURE_REF',
    'ANIMATION_FORMAT_VERSION',
    'SeededRNG',
]

describe('exports of each entry point', () => {
    it('perseon and perseon/core: the engine without Pixi', () => {
        expect(exported(root)).toEqual(ENGINE)
        expect(exported(core)).toEqual(ENGINE)
    })

    it('a class is the same one from the root, core and every adapter', () => {
        for (const name of ['PerseonAnimation', 'PerseonPlayback', 'Emitter', 'ParticleLayer', 'ParticleItem']) {
            const fromRoot = (root as Record<string, unknown>)[name]
            expect(fromRoot, name).toBeDefined()
            for (const module of [core, pixiV8, pixiV7, pixiV6, phaser, webgl, dom])
                expect((module as Record<string, unknown>)[name], name).toBe(fromRoot)
        }
        for (const name of ['ParameterHandle', 'LocalDefaultHandle', 'LocalParameterHandle']) {
            const fromRoot = (root as Record<string, unknown>)[name]
            expect(fromRoot, name).toBeDefined()
            for (const module of [core, pixiV8, pixiV7, pixiV6, phaser, webgl, dom])
                expect((module as Record<string, unknown>)[name], name).toBe(fromRoot)
        }
    })

    it('@silentstatestudio/perseon/pixi-v8 and @silentstatestudio/perseon/pixi-v7: Perseon, the parser and the error, with the adapter', () => {
        expect(exported(pixiV8)).toEqual([...ADAPTER_V8].sort())
        expect(exported(pixiV7)).toEqual([...ADAPTER_V7].sort())
    })

    it('@silentstatestudio/perseon/pixi-v6: the same, with the adapter under PixiJS 6 names and no cache key', () => {
        expect(exported(pixiV6)).toEqual([...ADAPTER_V6].sort())
    })

    it('@silentstatestudio/perseon/phaser: Perseon, the parser and the error, with the adapter under Phaser names', () => {
        expect(exported(phaser)).toEqual([...ADAPTER_PHASER].sort())
    })

    it('@silentstatestudio/perseon/webgl: Perseon, the parser and the error, with the adapter under WebGL names', () => {
        expect(exported(webgl)).toEqual([...ADAPTER_WEBGL].sort())
    })

    it('@silentstatestudio/perseon/dom: Perseon, the parser and the error, with the adapter under DOM names', () => {
        expect(exported(dom)).toEqual([...ADAPTER_DOM].sort())
    })

    it('@silentstatestudio/perseon/authoring: domains, catalogs and the editor checks', () => {
        expect(exported(authoring)).toEqual([...AUTHORING].sort())
    })

    it('@silentstatestudio/perseon/testing: the doubles and the parts they build, and nothing else', () => {
        expect(exported(testing)).toEqual(TESTING)
    })

    it('what is internal is in no entry point the game or the editor reach it by', () => {
        // The authoring entry exports a few of these on purpose (the catalog, the format version,
        // `compileCurveSegments`, `sanitizeName`): they are checked above, by name.
        const ofAuthoring = new Set(AUTHORING)
        for (const [entry, module] of Object.entries({
            root,
            core,
            pixiV8,
            pixiV7,
            pixiV6,
            phaser,
            webgl,
            dom,
            testing,
        })) {
            const leaked = INTERNAL.filter((name) => name in module)
            expect(leaked, entry).toEqual([])
        }
        const leaked = INTERNAL.filter((name) => name in authoring && !ofAuthoring.has(name))
        expect(leaked, 'authoring').toEqual([])
    })
})
