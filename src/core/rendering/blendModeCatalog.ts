import type { ParticleBlendMode } from '../types'

/**
 * Single source of truth for particle blend modes.
 *
 * The `ParticleBlendMode` type is the union of all valid blend mode ids. This
 * catalog is the single source of truth for the set of valid modes; adapters exhaustively map these in their backend
 * implementations (pixi-v8 / pixi-v7).
 *
 * Blend is a container-level property (the GPU sets it per draw call, not per
 * instance); the engine renders one container per Particle Layer, so each layer
 * carries a fixed mode from this catalog.
 *
 * What a mode COSTS, and whether a backend can honor it at all, is deliberately
 * not here. It is not a property of the mode: `overlay` is a shader pass on the
 * v8 adapter and plain `normal` on the v7 one, and `subtract` is the reverse —
 * fixed-function on v7, a shader pass on v8. A renderer answers that about
 * itself through `IRendererCapabilities.blendModeSupport`.
 */

/**
 * Ordered catalog. Order is the display order; the cheap, universal modes first.
 * Each entry is an object whose `id` is one blend mode, a valid `ParticleBlendMode`.
 *
 * What a mode costs, and whether a backend can honor it at all, is not part of
 * the catalog: it depends on the renderer, which answers it about itself through
 * `IRendererCapabilities.blendModeSupport`.
 */
export const BLEND_MODE_CATALOG = [
    { id: 'normal' },
    { id: 'add' },
    { id: 'screen' },
    { id: 'multiply' },
    { id: 'subtract' },
    { id: 'overlay' },
    { id: 'darken' },
    { id: 'lighten' },
    { id: 'color-dodge' },
    { id: 'color-burn' },
    { id: 'hard-light' },
    { id: 'soft-light' },
    { id: 'difference' },
    { id: 'exclusion' },
] as const satisfies readonly { id: ParticleBlendMode }[]

/** Default applied when a layer omits a blend mode. */
export const DEFAULT_BLEND_MODE: ParticleBlendMode = 'normal'

const BLEND_MODE_IDS: ReadonlySet<string> = new Set(BLEND_MODE_CATALOG.map((entry) => entry.id))

/** Narrows an unknown value to a catalog blend mode (used to validate configs). */
export const isParticleBlendMode = (value: unknown): value is ParticleBlendMode =>
    typeof value === 'string' && BLEND_MODE_IDS.has(value)
