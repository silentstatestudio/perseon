import type { ParticleBlendMode } from '../core/types'

/**
 * The engine's blend modes as Phaser numbers them (its `BlendModes`, the same in Phaser 3 and 4 and for both
 * renderers): the engine's first thirteen are Phaser's first thirteen. Phaser has no subtraction (its `ERASE`
 * removes the destination instead of darkening it), so `subtract` draws as `normal`.
 */
export const PHASER_BLEND_MODES: Readonly<Record<ParticleBlendMode, number>> = {
    normal: 0,
    add: 1,
    multiply: 2,
    screen: 3,
    overlay: 4,
    darken: 5,
    lighten: 6,
    'color-dodge': 7,
    'color-burn': 8,
    'hard-light': 9,
    'soft-light': 10,
    difference: 11,
    exclusion: 12,
    subtract: 0,
}

/**
 * Phaser's `SKIP_CHECK` blend mode: a container with it leaves each child its own mode. In WebGL a container with
 * any other mode imposes it on every child, `NORMAL` included. `new Container` (and `scene.add.container`) starts
 * with `SKIP_CHECK`, but `scene.make.container` gives it `NORMAL`, so the nodes ask for this one by hand: otherwise a
 * root or an emitter's node would draw every layer under it as `normal`.
 */
export const PHASER_SKIP_BLEND_CHECK = -1

/** The modes Phaser's WebGL renderer blends with a blend function of their own; the rest draw as `normal` there. */
export const WEBGL_FIXED_FUNCTION: ReadonlySet<ParticleBlendMode> = new Set<ParticleBlendMode>([
    'normal',
    'add',
    'multiply',
    'screen',
])
