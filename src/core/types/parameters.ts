import type { CustomParameterSampleScope } from './compiled'
import type { CurveDefinition, ProbabilityCurveKind } from './curves'
import type { NumericDomain } from './domains'
import type { PointValue, ShapeArea, VectorValue } from './geometry'

/** Range: a number drawn between `min` and `max` each time the value is sampled. */
export interface RandomValueRange {
    /** Lower end of the range, inclusive. */
    min: number
    /** Upper end of the range; a uniform draw stays below it. */
    max: number
    /**
     * How likely each part of the range is: a curve whose x runs from `min` (0)
     * to `max` (1) and whose y is the relative probability. Absent, every value
     * is as likely as any other.
     */
    distribution?: CurveDefinition
    /** Which preset `distribution` is, or `custom`. For the tool that wrote the file: the engine reads `distribution`. */
    distributionKind?: ProbabilityCurveKind
}

/**
 * How a list hands out its values:
 * - `'ordered'`: one after another, starting again after the last.
 * - `'shuffle'`: in a random order, each value once before any repeats.
 * - `'random'`: any value each time, by `weight`.
 */
export type RandomValueListMode = 'ordered' | 'shuffle' | 'random'
/** One entry of a list. `weight` (1 when absent) is its share of the draws in `'random'` mode. */
export type ValueProbability<T> = {
    /** The value the entry hands out. */
    value: T
    /** Relative share of the draws in `'random'` mode: an entry of weight 2 comes up twice as often as one of weight 1. In `'shuffle'` mode it only makes an entry likelier to come out earlier in each round; `'ordered'` ignores it. At least 1. */
    weight?: number
}

/** List: one of `values`, picked by `selectionMode` each time the value is sampled. */
export interface RandomValueList<T> {
    /** The entries to pick from. */
    values: ValueProbability<T>[]
    /** How the next entry is chosen. */
    selectionMode: RandomValueListMode
}

/**
 * Linked: the value follows another parameter. The live value of the source is
 * passed through `transferFunction` and what comes out is the value.
 */
export interface ParameterLinkRelation {
    /** The source: a built-in parameter of the scope (`lifeProgress`, `spawnRate`…) or the id of a local or a global. */
    sourceParameterId: string
    /**
     * A curve from source values (x) to values of this parameter (y), both in
     * their own units. A source below the first point or above the last one
     * gives the y of that point.
     */
    transferFunction: CurveDefinition
}

/** A number in any of its four modes: Fixed, Range, List or Linked. */
export type SpawnNumber = number | RandomValueRange | RandomValueList<number> | ParameterLinkRelation

/**
 * Blend operations a modifier applies to the running parameter value `v`
 * with its source sample `s` and signed strength `k`:
 *   - `add`:      v_next = v + k * s
 *   - `multiply`: v_next = v * (1 + k * (s - 1))
 *
 * The `multiply` form is deliberate (NOT `v * (k * s)`): it keeps `k = 0`
 * meaning "no effect" in BOTH blends, so a single strength slider reads the
 * same way for the artist regardless of blend.
 */
export type ModifierBlendMode = 'add' | 'multiply'

/**
 * Where a modifier reads its per-tick source value `s` from. Both kinds are
 * CONTINUOUS — sampled every tick, unlike the (possibly spawn-frozen) base.
 *   - `paramRef`:  the live value of another parameter (same resolution as a
 *     Linked relation's source, minus the transfer curve).
 *   - `modulator`: a waveform owned by this modifier, declared inline.
 */
export type ParameterModifierSource =
    | {
          /** `'paramRef'`: the source is another parameter. */
          type: 'paramRef'
          /** The parameter to read: a built-in parameter of the scope (`lifeProgress`, `spawnRate`...) or the id of a local or a global. */
          sourceParameterId: string
      }
    | {
          /** `'modulator'`: the source is a waveform declared inline. */
          type: 'modulator'
          /** The waveform. */
          modulator: ModulatorOptions
      }

/**
 * A single entry in a parameter's ordered modifier stack. Each modifier takes
 * the previous step's value as its `v`, samples its `source` for `s`, and
 * blends them by `strength` (`k`), whose range is `MODIFIER_DOMAINS.strength`.
 */
export interface ParameterModifier {
    /** Where the modifier reads its value from, every tick. */
    source: ParameterModifierSource
    /** How the source is combined with the running value: `'add'` or `'multiply'`. */
    blend: ModifierBlendMode
    /** How much the source counts, from -10 to 10. 0 means no effect in both blends; a negative value inverts its direction. */
    strength: number
}

/**
 * A numeric parameter wrapped with an ordered modifier stack on top of its
 * base value type. Backwards compatible: a bare `SpawnNumber` (no wrapper) is
 * unchanged. The base resolves with the usual timing (Range/List frozen at
 * spawn, Fixed/Linked as before); the modifiers run every tick.
 */
export interface ModulatedValue {
    /** The value before any modifier: a fixed number, a range, a list or a linked parameter. */
    base: SpawnNumber
    /** The modifiers, applied in order: each one takes the value the previous one left. */
    modifiers: ParameterModifier[]
}

/** A numeric slot that may optionally carry a modifier stack. */
export type ModulatableNumber = SpawnNumber | ModulatedValue

/**
 * Where a particle is born: a point given by `x` and `y`, a random point inside
 * an area, or a point drawn from a list of points. Coordinates are in pixels.
 */
export type SpawnPosition =
    | {
          /** Horizontal coordinate, in pixels. */
          x: ModulatableNumber
          /** Vertical coordinate, in pixels. */
          y: ModulatableNumber
      }
    | ShapeArea
    | RandomValueList<PointValue>

/**
 * A pair of numbers: `x` and `y` each given as a number in any of its modes, or
 * a point drawn from a list. The unit is that of the field that holds it.
 */
export type SpawnPoint =
    | {
          /** The horizontal component. */
          x: ModulatableNumber
          /** The vertical component. */
          y: ModulatableNumber
      }
    | RandomValueList<PointValue>

/**
 * A direction and a size: `angle` and `magnitude` each given as a number in any
 * of its modes, or a vector drawn from a list.
 */
export type SpawnVector =
    | {
          /** Direction, in radians: 0 points along +x, and a positive angle turns toward +y (down, on screen). */
          angle: ModulatableNumber
          /** The size of the vector, in the unit of the field that holds it (for example pixels per second for a velocity). */
          magnitude: ModulatableNumber
      }
    | RandomValueList<VectorValue>

/**
 * The waveform of a modulator, each normalized to run from -1 to 1 over one
 * cycle: `'sine'`, `'square'` (1 for the first half of the cycle, -1 for the
 * second), `'sawtooth'` (a ramp from -1 to 1), `'triangle'`, `'noise'` (smooth
 * random values) or `'custom'` (drawn with `curve`).
 */
export type ModulatorShape = 'sine' | 'square' | 'sawtooth' | 'triangle' | 'noise' | 'custom'

/**
 * A cyclic value source: a waveform owned by a single parameter modifier and
 * declared inline in its `source`. Sampled every tick against a driving value
 * `t` chosen by `timeSource`.
 *
 * Output per tick: `offset + amplitude * shape(phase + t * frequency)`,
 * looping indefinitely.
 *
 * `'noise'` is smooth value noise that repeats every cycle like the other
 * shapes: 4 random values per cycle, joined smoothly, the last one back to the
 * first, so it loops without a jump. It is per particle (derived from the
 * particle's seed, so a fixed animation seed reproduces it), each particle read
 * from its own point within the cycle, and stays in `offset ± |amplitude|`.
 */
export interface ModulatorOptions {
    /** The waveform, normalized to run from -1 to 1 before `amplitude` and `offset` apply. */
    shape: ModulatorShape
    /**
     * What drives the waveform's `t`:
     *   - `'timeElapsed'` (default): the engine's total elapsed seconds — one
     *     shared value per tick, so every particle sees the same output. The
     *     exception is `'noise'`: each particle keeps its own noise.
     *   - any particle parameter path accepted by a `paramRef` source
     *     (`'lifeProgress'`, `'velocity.x'`, a custom local parameter id...):
     *     `t` is that particle's live value, so the output is per-particle.
     */
    timeSource?: string
    /** Cycles per unit of `timeSource` (per second for `'timeElapsed'`). */
    frequency: number
    /** How far the output swings from `offset`: it stays within `offset ± |amplitude|`. A negative value flips the wave. */
    amplitude: number
    /** Centre value of the oscillation. */
    offset: number
    /** Initial phase as a fraction of one cycle, for every shape (`'noise'` too). */
    phase: number
    /**
     * Custom waveform — only used when `shape === 'custom'`. The curve maps a
     * cycle fraction x∈[0,1] to y∈[0,1]; y is remapped to [-1,1] so amplitude
     * and offset keep the same meaning as the analytic shapes.
     */
    curve?: CurveDefinition
}

/**
 * What a custom parameter holds: `'continuous'` (any number of its domain),
 * `'discrete'` (whole numbers) or `'label'` (one of a list of names).
 *
 * A `'discrete'` value with decimals is rounded to the nearest whole number and
 * clipped to the domain. A `'label'` is stored in the config as the index of its
 * name in `domain`; the game sets it by name, never by number.
 */
export type CustomParameterType = 'continuous' | 'discrete' | 'label'

/**
 * A value the game sets (`setGlobalParameter`). Just one value, without modes:
 * anything that draws or follows a source is a local linked to it.
 */
export type GlobalParameterOption = {
    /** Public name: what the game and every `sourceParameterId` address it by. */
    id: string
    /** `'continuous'` (any number of the domain), `'discrete'` (whole numbers) or `'label'` (one of a list of names). */
    type: CustomParameterType
    /** The name a tool shows for it. */
    label: string
    /** The range of a number, or the names of a `'label'` parameter. */
    domain: NumericDomain | string[]
    /** Default value; the label index for a `'label'` global. */
    value: number
}

/**
 * Allowed shapes for `CustomParameterOption.value`.
 *
 * - `number` (Fixed): a constant scalar. Backwards-compatible with
 *   the original API; existing callers passing a plain number keep
 *   working unchanged.
 * - `RandomValueRange` (Range): min / max with optional distribution
 *   curve. Sampled at the scope's re-sample moment (see
 *   `CustomParameterSampleScope`).
 * - `RandomValueList<number>` (Random list): weighted list with a
 *   selection mode (ordered / shuffle / random). Same sampling
 *   timing as Range.
 * - `ParameterLinkRelation` (Linked): expression tying this
 *   parameter's value to another source through a transfer curve.
 *   Evaluated per frame against the live source.
 */
export type CustomParameterValue = number | RandomValueRange | RandomValueList<number> | ParameterLinkRelation

/** A local parameter: a value declared by the animation that other values can follow. */
export type CustomParameterOption = {
    /** Public name, unique among the animation's globals and locals. */
    id: string
    /** `'continuous'` (any number of the domain), `'discrete'` (whole numbers) or `'label'` (one of a list of names). */
    type: CustomParameterType
    /** The name a tool shows for it. */
    label: string
    /** The range of a number, or the names of a `'label'` parameter. */
    domain: NumericDomain | string[]
    /** The value, in any of the four modes: Fixed, Range, List or Linked. */
    value: CustomParameterValue
    /** Sampling scope for Range / Random list values. Default `'playback'`. */
    sampleScope?: CustomParameterSampleScope
}
