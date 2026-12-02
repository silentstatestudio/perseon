import type { NumericDomain, TextDomain } from '../types'

/**
 * The bound most numeric domains are built from (`signedInteger`, `nonNegativeDecimal`…), often divided down.
 * Some domains go past it, such as `uint32` and `COLOR_DOMAIN`.
 */
export const MAX_PARAMETER_VALUE = 1_000_000
/** Lowest value a numeric parameter may take by default (the negative of `MAX_PARAMETER_VALUE`). */
export const MIN_PARAMETER_VALUE = -1_000_000

/**
 * Shared upper bound for every user-facing name that travels through a config —
 * point forces, event names, custom parameter labels, and (editor-side) emitter,
 * particle and region names. 50 sits in the sweet spot for name-type inputs:
 * comfortably above real-world names yet short enough not to truncate in a narrow
 * layers panel. The single source of truth; the editor imports it rather than
 * redeclaring its own.
 */
export const NAME_MAX_LENGTH = 50

export const PI_2 = 2 * Math.PI

export const DAMPING_CONFIG = {
    // Internal scale applied once to user damping at setter time (not in the hot loop).
    // Tuned so user-facing damping ~0.5 yields moderate fluid drag with the quadratic
    // drag law; without this, useful slider values would sit below 0.05.
    coefficientScale: 0.02,
    // Speed (pixels/sec) below which damping is skipped — fluid drag is physically
    // negligible at very low velocities, and skipping avoids accumulating denormals.
    minSpeed: 1,
}

const defineNumericDomains = <T extends Record<string, NumericDomain>>(domains: T) => domains

const defineTextDomains = <T extends Record<string, TextDomain>>(domains: T) => domains

/**
 * Domains of name-like text values. `name` bounds the length of any user-facing name to `NAME_MAX_LENGTH` characters
 * and trims surrounding whitespace.
 */
export const TEXT_DOMAINS = defineTextDomains({
    // `minLength: 0` keeps this lenient — an empty name is not rejected here.
    // Where a name is an identity (events) or otherwise required, the caller
    // enforces non-emptiness; this domain only governs the shared max length.
    name: { minLength: 0, maxLength: NAME_MAX_LENGTH, trim: true },
})

/**
 * Reusable numeric domains the other catalogs are built from: integers, decimals, normalized `0..1` values,
 * a percentage, an angle in radians (a full turn either way) and an unsigned 32-bit integer.
 * Each entry is a numeric domain: `min`, `max`, and optionally the `step` and `decimals` an authoring tool should use for it.
 */
export const COMMON_NUMERIC_DOMAINS = defineNumericDomains({
    signedInteger: {
        min: MIN_PARAMETER_VALUE,
        max: MAX_PARAMETER_VALUE,
        step: 1,
        decimals: 0,
    },
    nonNegativeInteger: {
        min: 0,
        max: MAX_PARAMETER_VALUE,
        step: 1,
        decimals: 0,
    },
    positiveInteger: {
        min: 1,
        max: MAX_PARAMETER_VALUE,
        step: 1,
        decimals: 0,
    },
    signedDecimal: {
        min: MIN_PARAMETER_VALUE,
        max: MAX_PARAMETER_VALUE,
        step: 0.01,
        decimals: 2,
    },
    nonNegativeDecimal: {
        min: 0,
        max: MAX_PARAMETER_VALUE,
        step: 0.01,
        decimals: 2,
    },
    normalized: {
        min: 0,
        max: 1,
        step: 0.01,
        decimals: 2,
    },
    normalizedPrecise: {
        min: 0,
        max: 1,
        step: 0.001,
        decimals: 3,
    },
    signedNormalizedPrecise: {
        min: -1,
        max: 1,
        step: 0.001,
        decimals: 3,
    },
    percentage: {
        min: 0,
        max: 100,
        step: 1,
        decimals: 0,
    },
    angleRadians: {
        min: -PI_2,
        max: PI_2,
        step: 0.01,
        decimals: 4,
    },
    uint32: {
        min: 0,
        max: 0xffffffff,
        step: 1,
        decimals: 0,
    },
})

/**
 * Domains for custom parameters declared by the animation: `continuous` (decimal), `discrete` (integer)
 * and `labelIndex` (a non-negative integer).
 * Each entry is a numeric domain: `min`, `max`, and optionally the `step` and `decimals` an authoring tool should use for it.
 */
export const CUSTOM_PARAMETER_DOMAINS = defineNumericDomains({
    continuous: COMMON_NUMERIC_DOMAINS.signedDecimal,
    discrete: COMMON_NUMERIC_DOMAINS.signedInteger,
    labelIndex: COMMON_NUMERIC_DOMAINS.nonNegativeInteger,
})

/**
 * Domains of the per-particle parameters: life, position, velocity, acceleration, scale, rotation and alpha,
 * including their rates of change. Keyed by parameter name.
 * Each entry is a numeric domain: `min`, `max`, and optionally the `step` and `decimals` an authoring tool should use for it.
 */
export const PARTICLE_PARAMETER_DOMAINS = defineNumericDomains({
    lifeProgress: COMMON_NUMERIC_DOMAINS.normalized,
    lifetime: COMMON_NUMERIC_DOMAINS.nonNegativeDecimal,
    lifeElapsed: COMMON_NUMERIC_DOMAINS.nonNegativeDecimal,
    positionX: {
        min: MIN_PARAMETER_VALUE / 10,
        max: MAX_PARAMETER_VALUE / 10,
        step: 1,
        decimals: 0,
    },
    positionY: {
        min: MIN_PARAMETER_VALUE / 10,
        max: MAX_PARAMETER_VALUE / 10,
        step: 1,
        decimals: 0,
    },
    velocityX: {
        min: MIN_PARAMETER_VALUE / 100,
        max: MAX_PARAMETER_VALUE / 100,
        step: 1,
        decimals: 0,
    },
    velocityY: {
        min: MIN_PARAMETER_VALUE / 100,
        max: MAX_PARAMETER_VALUE / 100,
        step: 1,
        decimals: 0,
    },
    velocityMagnitude: {
        min: 0,
        max: MAX_PARAMETER_VALUE / 100,
        step: 1,
        decimals: 0,
    },
    velocityAngle: COMMON_NUMERIC_DOMAINS.angleRadians,
    accelerationX: {
        min: MIN_PARAMETER_VALUE / 1_000,
        max: MAX_PARAMETER_VALUE / 1_000,
        step: 1,
        decimals: 0,
    },
    accelerationY: {
        min: MIN_PARAMETER_VALUE / 1_000,
        max: MAX_PARAMETER_VALUE / 1_000,
        step: 1,
        decimals: 0,
    },
    accelerationMagnitude: {
        min: 0,
        max: MAX_PARAMETER_VALUE / 1_000,
        step: 1,
        decimals: 0,
    },
    accelerationAngle: COMMON_NUMERIC_DOMAINS.angleRadians,
    scaleX: {
        min: 0,
        max: MAX_PARAMETER_VALUE / 1_000,
        step: 0.01,
        decimals: 2,
    },
    scaleY: {
        min: 0,
        max: MAX_PARAMETER_VALUE / 1_000,
        step: 0.01,
        decimals: 2,
    },
    scaleVelocityX: {
        min: MIN_PARAMETER_VALUE / 10_000,
        max: MAX_PARAMETER_VALUE / 10_000,
        step: 0.01,
        decimals: 2,
    },
    scaleVelocityY: {
        min: MIN_PARAMETER_VALUE / 10_000,
        max: MAX_PARAMETER_VALUE / 10_000,
        step: 0.01,
        decimals: 2,
    },
    scaleAccelerationX: {
        min: MIN_PARAMETER_VALUE / 100_000,
        max: MAX_PARAMETER_VALUE / 100_000,
        step: 0.01,
        decimals: 2,
    },
    scaleAccelerationY: {
        min: MIN_PARAMETER_VALUE / 100_000,
        max: MAX_PARAMETER_VALUE / 100_000,
        step: 0.01,
        decimals: 2,
    },
    rotation: COMMON_NUMERIC_DOMAINS.angleRadians,
    rotationVelocity: COMMON_NUMERIC_DOMAINS.angleRadians,
    rotationAcceleration: COMMON_NUMERIC_DOMAINS.angleRadians,
    alpha: COMMON_NUMERIC_DOMAINS.normalizedPrecise,
    alphaVelocity: COMMON_NUMERIC_DOMAINS.signedNormalizedPrecise,
    alphaAcceleration: COMMON_NUMERIC_DOMAINS.signedNormalizedPrecise,
})

/**
 * Domains of the particle options: `lifetime` and the gravity, damping, wind and point-force factors.
 * Each entry is a numeric domain: `min`, `max`, and optionally the `step` and `decimals` an authoring tool should use for it.
 */
export const PARTICLE_OPTION_DOMAINS = defineNumericDomains({
    lifetime: COMMON_NUMERIC_DOMAINS.nonNegativeDecimal,
    gravityFactor: COMMON_NUMERIC_DOMAINS.nonNegativeDecimal,
    dampingFactor: COMMON_NUMERIC_DOMAINS.nonNegativeDecimal,
    windFactor: COMMON_NUMERIC_DOMAINS.nonNegativeDecimal,
    pointForceFactor: COMMON_NUMERIC_DOMAINS.nonNegativeDecimal,
})

/**
 * Domains of a point force: `strength`, `radius` and the `positionX` / `positionY` of its center.
 * Each entry is a numeric domain: `min`, `max`, and optionally the `step` and `decimals` an authoring tool should use for it.
 */
export const POINT_FORCE_DOMAINS = defineNumericDomains({
    strength: COMMON_NUMERIC_DOMAINS.nonNegativeDecimal,
    radius: COMMON_NUMERIC_DOMAINS.nonNegativeDecimal,
    positionX: {
        min: MIN_PARAMETER_VALUE / 10,
        max: MAX_PARAMETER_VALUE / 10,
        step: 1,
        decimals: 0,
    },
    positionY: {
        min: MIN_PARAMETER_VALUE / 10,
        max: MAX_PARAMETER_VALUE / 10,
        step: 1,
        decimals: 0,
    },
})

/**
 * Domains of the emitter and playback parameters, such as gravity, damping, wind and the spawn values.
 * Each entry is a numeric domain: `min`, `max`, and optionally the `step` and `decimals` an authoring tool should use for it.
 */
export const EMITTER_PARAMETER_DOMAINS = defineNumericDomains({
    gravity: {
        min: MIN_PARAMETER_VALUE / 1_000,
        max: MAX_PARAMETER_VALUE / 1_000,
        step: 1,
        decimals: 0,
    },
    damping: COMMON_NUMERIC_DOMAINS.normalized,
    windX: {
        min: MIN_PARAMETER_VALUE / 100,
        max: MAX_PARAMETER_VALUE / 100,
        step: 1,
        decimals: 0,
    },
    windY: {
        min: MIN_PARAMETER_VALUE / 100,
        max: MAX_PARAMETER_VALUE / 100,
        step: 1,
        decimals: 0,
    },
    windMagnitude: {
        min: 0,
        max: MAX_PARAMETER_VALUE / 100,
        step: 1,
        decimals: 0,
    },
    windAngle: COMMON_NUMERIC_DOMAINS.angleRadians,
    spawnRate: COMMON_NUMERIC_DOMAINS.nonNegativeDecimal,
    spawnCount: COMMON_NUMERIC_DOMAINS.nonNegativeInteger,
    spawnDuration: COMMON_NUMERIC_DOMAINS.nonNegativeDecimal,
    numberOfParticles: COMMON_NUMERIC_DOMAINS.nonNegativeInteger,
})

/**
 * Domains of the emitter options: pool sizes, alive limits, delays, repeats, the random seed and update limits.
 * Each entry is a numeric domain: `min`, `max`, and optionally the `step` and `decimals` an authoring tool should use for it.
 */
export const EMITTER_OPTION_DOMAINS = defineNumericDomains({
    maxAlive: COMMON_NUMERIC_DOMAINS.positiveInteger,
    initialPoolSize: COMMON_NUMERIC_DOMAINS.nonNegativeInteger,
    simulateTime: COMMON_NUMERIC_DOMAINS.nonNegativeDecimal,
    ensureAliveCount: COMMON_NUMERIC_DOMAINS.nonNegativeInteger,
    startDelay: COMMON_NUMERIC_DOMAINS.nonNegativeDecimal,
    repeat: COMMON_NUMERIC_DOMAINS.nonNegativeInteger,
    repeatInterval: COMMON_NUMERIC_DOMAINS.nonNegativeDecimal,
    seed: COMMON_NUMERIC_DOMAINS.uint32,
    maxUpdateRate: COMMON_NUMERIC_DOMAINS.positiveInteger,
    warmUpMaxTicks: COMMON_NUMERIC_DOMAINS.positiveInteger,
})

/**
 * Domains of the numbers inside a parameter definition: random-list weights, curve axes and bends,
 * color stop positions and area coordinates, sizes and rotation.
 * Each entry is a numeric domain: `min`, `max`, and optionally the `step` and `decimals` an authoring tool should use for it.
 */
export const PARAMETER_OPTION_DOMAINS = defineNumericDomains({
    randomListWeight: COMMON_NUMERIC_DOMAINS.positiveInteger,
    curveAxis: COMMON_NUMERIC_DOMAINS.normalizedPrecise,
    curveSegmentBend: COMMON_NUMERIC_DOMAINS.signedNormalizedPrecise,
    colorStopPosition: COMMON_NUMERIC_DOMAINS.normalizedPrecise,
    areaCoordinate: COMMON_NUMERIC_DOMAINS.signedInteger,
    areaSize: COMMON_NUMERIC_DOMAINS.nonNegativeInteger,
    areaRotation: COMMON_NUMERIC_DOMAINS.angleRadians,
})

/**
 * Domains of the numbers of a modifier. `strength` ranges from -10 to 10.
 * Each entry is a numeric domain: `min`, `max`, and optionally the `step` and `decimals` an authoring tool should use for it.
 */
export const MODIFIER_DOMAINS = defineNumericDomains({
    strength: {
        min: -10,
        max: 10,
        step: 0.01,
        decimals: 2,
    },
})

/**
 * Domains of a modulator's numbers: `frequency`, `amplitude`, `offset` and `phase` (a fraction of one cycle).
 * Each entry is a numeric domain: `min`, `max`, and optionally the `step` and `decimals` an authoring tool should use for it.
 */
export const MODULATOR_DOMAINS = defineNumericDomains({
    frequency: {
        min: 0,
        max: 100,
        step: 0.01,
        decimals: 2,
    },
    amplitude: {
        min: -1_000,
        max: 1_000,
        step: 0.01,
        decimals: 3,
    },
    offset: {
        min: -1_000,
        max: 1_000,
        step: 0.01,
        decimals: 3,
    },
    // Phase is a fraction of one cycle, so a full turn is [0, 1].
    phase: COMMON_NUMERIC_DOMAINS.normalizedPrecise,
})

/**
 * The fields that are counts of whole things, by the key of their domain: a
 * file gives each of them a whole number (a fixed value, the bounds of a
 * Range, the values of a List; a Linked one is worked out while it plays), and
 * a Range of one of them draws a whole number. The `decimals: 0` of the other
 * domains is a hint for an authoring tool, not this rule.
 *
 * @internal
 */
export const WHOLE_NUMBER_FIELDS: ReadonlySet<string> = new Set([
    'spawnCount',
    'ensureAliveCount',
    'repeat',
    'maxAlive',
    'initialPoolSize',
    'maxUpdateRate',
    'warmUpMaxTicks',
    'animationFPS',
    'startFrame',
])

/**
 * Domains of a sprite animation: `animationFPS` (a positive integer) and `startFrame`,
 * a zero-based frame index where -1 means a random start frame.
 * Each entry is a numeric domain: `min`, `max`, and optionally the `step` and `decimals` an authoring tool should use for it.
 */
export const SPRITE_ANIMATION_DOMAINS = defineNumericDomains({
    animationFPS: COMMON_NUMERIC_DOMAINS.positiveInteger,
    // Zero-based frame index, with -1 meaning "start on a random frame".
    // The upper bound is per-sprite (`textures.length - 1`) and is enforced by
    // `assertParticleOptions`, which is the only place the frame count is known.
    startFrame: {
        min: -1,
        max: MAX_PARAMETER_VALUE,
        step: 1,
        decimals: 0,
    },
})
