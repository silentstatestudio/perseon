import { ANIMATION_FORMAT_VERSION } from '../core/types'
import type {
    CustomParameterOption,
    CustomParameterSampleScope,
    CustomParameterType,
    CustomParameterValue,
    EmitterOptions,
    NumericDomain,
    ParticleAnimationOptions,
    ParticleLayerOptions,
    RandomValueList,
} from '../core/types'

/**
 * The ONE place a characterization config is built.
 *
 * Every characterization test declares its animation through these functions
 * and never writes a `ParticleAnimationOptions` literal by hand. The input is a
 * spec frozen in today's shape — parameters declared where they are read:
 * `globalParameters` at the root, `localParameters` on the emitter and on the
 * layer, `sampleScope` `'global' | 'emitter'` — and the output is whatever
 * format the engine reads: format 3 (`formatVersion`, every parameter hoisted
 * to the root's `localParameters` with the `sampleScope` of the place it was
 * declared in, `'global'` → `'playback'`).
 *
 * The spec types are declared HERE for that reason: typing the input with the
 * engine's types would stop the tests compiling the day those types lose
 * `localParameters`. Only the parameter-related keys are frozen; everything else
 * in the format is taken from the engine.
 *
 * Defaults are chosen so a test reads as "only what matters to it": one
 * particle, a long life, no forces, Fixed values, no ids. Overrides are
 * shallow — a key given replaces the default whole.
 */

/** Texture source of every default layer. The fake renderer resolves any string. */
export const TEXTURE = '__characterization__'

/** Life long enough that no default particle dies inside a test. */
export const DEFAULT_LIFETIME = 100

// ── Frozen spec types ────────────────────────────────────────────────────────

/** A custom parameter as declared today (format 1). */
export interface ParameterSpec {
    id: string
    type: CustomParameterType
    label: string
    domain: NumericDomain | string[]
    value: CustomParameterValue
    /** Today's `'global'` or `'emitter'`, or a format-2 scope, which is kept as declared. */
    sampleScope?: 'global' | CustomParameterSampleScope
}

export type LayerSpec = Omit<ParticleLayerOptions, 'localParameters'> & {
    localParameters?: ParameterSpec[]
}

export type EmitterSpec = Omit<EmitterOptions, 'particles' | 'localParameters'> & {
    particles: LayerSpec | RandomValueList<LayerSpec>
    localParameters?: ParameterSpec[]
}

export type AnimationSpec = Omit<
    ParticleAnimationOptions,
    'formatVersion' | 'emitters' | 'globalParameters' | 'localParameters'
> & {
    emitters: EmitterSpec[]
    globalParameters?: ParameterSpec[]
}

// ── Builders ─────────────────────────────────────────────────────────────────

/** One particle layer: a static particle at the emitter's origin unless overridden. */
export const layer = (overrides: Partial<LayerSpec> = {}): LayerSpec => ({
    texture: TEXTURE,
    lifetime: DEFAULT_LIFETIME,
    ...overrides,
})

/**
 * One emitter: emits a single particle of a default `layer()` on its first
 * frame. No `id` by default — anonymous emitters are a case of their own (D15),
 * so a test that needs one names it.
 */
export const emitter = (overrides: Partial<EmitterSpec> = {}): EmitterSpec => ({
    emission: { count: 1 },
    ...overrides,
    particles: overrides.particles ?? layer(),
})

/**
 * A whole animation, in the format the engine reads. With no `emitters`, a
 * single default `emitter()`. Forces are left undeclared: today that means
 * gravity, wind and damping all 0.
 */
export const animation = (spec: Partial<AnimationSpec> = {}): ParticleAnimationOptions => {
    const { emitters = [emitter()], globalParameters, ...rest } = spec
    // Declaration order is kept: the animation's first, then each emitter's
    // and each of its layers', in the order the engine used to register them.
    const localParameters = [
        ...(globalParameters ?? []).map((parameter) => toParameter(parameter, 'playback')),
        ...emitters.flatMap(localsOfEmitter),
    ]
    return {
        formatVersion: ANIMATION_FORMAT_VERSION,
        ...rest,
        ...(localParameters.length > 0 ? { localParameters } : {}),
        emitters: emitters.map(toEmitter),
    }
}

/** Shorthand for the common case: one emitter with one layer. */
export const singleLayer = (
    layerOverrides: Partial<LayerSpec> = {},
    emitterOverrides: Partial<Omit<EmitterSpec, 'particles'>> = {},
    animationSpec: Partial<Omit<AnimationSpec, 'emitters'>> = {},
): ParticleAnimationOptions =>
    animation({ ...animationSpec, emitters: [emitter({ ...emitterOverrides, particles: layer(layerOverrides) })] })

/**
 * The same config with its animation seed set. The harness calls this, so the
 * seed is one option of `runTrace` and not something each test writes into its
 * config. `undefined` leaves the animation unseeded.
 */
export const withSeed = (config: ParticleAnimationOptions, seed: number | undefined): ParticleAnimationOptions =>
    seed === undefined ? config : { ...config, randomness: { ...config.randomness, seed } }

// ── Spec → engine format (format 3) ──────────────────────────────────────────
//
// Each conversion keeps the objects a test handed in (lists, areas, curves) by
// reference, so a test that mutates them after `createAnimation` (D23) reaches
// what the engine was given.

/**
 * A parameter moved to the root, scoped by where it was declared: the
 * animation's draw once per playback, an emitter's once per emission cycle
 * (`'global'` on one meant once per session) and a layer's once per particle.
 * A value outside today's enum passes as it is, so the load rejects it (D18).
 */
const toParameter = (parameter: ParameterSpec, placement: CustomParameterSampleScope): CustomParameterOption => {
    const declared = parameter.sampleScope
    if (declared !== undefined && declared !== 'global' && declared !== 'emitter') {
        return { ...parameter, sampleScope: declared }
    }
    if (placement === 'emitter' && declared === 'global') return { ...parameter, sampleScope: 'playback' }
    return { ...parameter, sampleScope: placement }
}

const isLayerList = (particles: EmitterSpec['particles']): particles is RandomValueList<LayerSpec> =>
    'values' in particles

const layersOf = (particles: EmitterSpec['particles']): LayerSpec[] =>
    isLayerList(particles) ? particles.values.map((entry) => entry.value) : [particles]

const localsOfEmitter = ({ particles, localParameters = [] }: EmitterSpec): CustomParameterOption[] => [
    ...localParameters.map((parameter) => toParameter(parameter, 'emitter')),
    ...layersOf(particles).flatMap((layerSpec) =>
        (layerSpec.localParameters ?? []).map((parameter) => toParameter(parameter, 'particle')),
    ),
]

const toLayer = ({ localParameters: _hoisted, ...rest }: LayerSpec): ParticleLayerOptions => rest

const toEmitter = ({ particles, localParameters: _hoisted, ...rest }: EmitterSpec): EmitterOptions => ({
    ...rest,
    particles: isLayerList(particles)
        ? { ...particles, values: particles.values.map((entry) => ({ ...entry, value: toLayer(entry.value) })) }
        : toLayer(particles),
})
