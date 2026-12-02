import type { ParticleBlendMode } from '../core/types'

// WebGL 1 constants, by value: the blend state is chosen before any context exists.
const ONE = 1
const ONE_MINUS_SRC_COLOR = 0x0301
const ONE_MINUS_SRC_ALPHA = 0x0303
const DST_COLOR = 0x0306
const ONE_MINUS_DST_COLOR = 0x0307
const FUNC_ADD = 0x8006
const FUNC_REVERSE_SUBTRACT = 0x800b

/**
 * The GPU blend state of one mode over premultiplied color: the equations of color and alpha, then the factors
 * of `blendFuncSeparate` (source color, destination color, source alpha, destination alpha).
 */
export interface BlendState {
    /** The `blendEquationSeparate` of color. */
    readonly equationRGB: number
    /** The `blendEquationSeparate` of alpha. */
    readonly equationAlpha: number
    /** The source color factor. */
    readonly srcRGB: number
    /** The destination color factor. */
    readonly dstRGB: number
    /** The source alpha factor. */
    readonly srcAlpha: number
    /** The destination alpha factor. */
    readonly dstAlpha: number
}

const state = (
    equationRGB: number,
    srcRGB: number,
    dstRGB: number,
    srcAlpha: number = ONE,
    dstAlpha: number = ONE_MINUS_SRC_ALPHA,
): BlendState => Object.freeze({ equationRGB, equationAlpha: FUNC_ADD, srcRGB, dstRGB, srcAlpha, dstAlpha })

/** `normal`, which every mode without a fixed function draws as. */
export const NORMAL_BLEND: BlendState = state(FUNC_ADD, ONE, ONE_MINUS_SRC_ALPHA)

/**
 * The modes a fixed blend state draws exactly. Each is `mix(backdrop, f(backdrop, color), alpha)` written as
 * factors over a premultiplied source `a·s`:
 *
 * - `add`: `as + d`; `subtract`: `max(0, d − as)` (reverse subtraction clamps at 0);
 * - `multiply`: `d·as + d(1 − a)`; `screen`: `as + d(1 − as)`;
 * - `exclusion`: `as(1 − d) + d(1 − as)` = `as + d − 2asd`.
 *
 * `darken` and `lighten` are not here: `MIN` and `MAX` ignore the factors, so a transparent texel of the quad
 * (premultiplied black) would darken the backdrop. The six modes that read the backdrop in a formula
 * (`overlay`, `color-dodge`, `color-burn`, `hard-light`, `soft-light`, `difference`) need a composition pass.
 */
const FIXED_FUNCTION: ReadonlyMap<ParticleBlendMode, BlendState> = new Map<ParticleBlendMode, BlendState>([
    ['normal', NORMAL_BLEND],
    ['add', state(FUNC_ADD, ONE, ONE, ONE, ONE)],
    ['multiply', state(FUNC_ADD, DST_COLOR, ONE_MINUS_SRC_ALPHA)],
    ['screen', state(FUNC_ADD, ONE, ONE_MINUS_SRC_COLOR)],
    // Only color is subtracted: alpha adds, so the canvas stays as opaque as what was drawn on it.
    ['subtract', state(FUNC_REVERSE_SUBTRACT, ONE, ONE, ONE, ONE)],
    ['exclusion', state(FUNC_ADD, ONE_MINUS_DST_COLOR, ONE_MINUS_SRC_COLOR)],
])

/** Whether `mode` is drawn exactly, with a fixed blend state. */
export const isFixedFunction = (mode: ParticleBlendMode): boolean => FIXED_FUNCTION.has(mode)

/** The blend state `mode` is drawn with: its own when it has one, `normal` otherwise. */
export const blendStateOf = (mode: ParticleBlendMode | undefined): BlendState =>
    (mode === undefined ? undefined : FIXED_FUNCTION.get(mode)) ?? NORMAL_BLEND

/**
 * The Canvas 2D operations of the modes WebGL draws with a fixed state. `subtract` is not here: Canvas 2D has no
 * subtraction, so it draws as `normal`, like the modes WebGL does not have either (Canvas 2D has those, but the
 * fallback does not draw more than WebGL).
 */
const OPERATION_OF_MODE: Partial<Record<ParticleBlendMode, GlobalCompositeOperation>> = {
    add: 'lighter',
    multiply: 'multiply',
    screen: 'screen',
    exclusion: 'exclusion',
}

/** The operation of each blend state a group can have, found by the state itself: no string is built in a draw. */
const COMPOSITE_OPERATIONS: ReadonlyMap<BlendState, GlobalCompositeOperation> = new Map(
    [...FIXED_FUNCTION].map(([mode, blend]) => [blend, OPERATION_OF_MODE[mode] ?? 'source-over'] as const),
)

/** The `globalCompositeOperation` a group of `blend` is drawn with on Canvas 2D: `source-over` for `normal` and for `subtract`. */
export const compositeOperationOf = (blend: BlendState): GlobalCompositeOperation =>
    COMPOSITE_OPERATIONS.get(blend) ?? 'source-over'
