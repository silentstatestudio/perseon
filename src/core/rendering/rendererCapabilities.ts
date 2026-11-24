import type { ParticleBlendMode } from '../types'

/**
 * What a renderer does with one blend mode.
 *
 * - `fixed-function` — a GPU blend state. Free: it costs nothing beyond the
 *   draw the particles were already going to make.
 * - `filter-pass` — correct, but the group is rendered into an off-screen
 *   target and composited with a shader, which breaks the batch and costs one
 *   pass per Particle Layer that uses it.
 * - `unsupported` — the backend cannot honor it and will draw the layer with
 *   `normal` instead. Not an error and not a crash: a silent difference between
 *   what the config says and what the screen shows, which is exactly the thing
 *   a host has to be able to say out loud.
 */
export type BlendModeSupport = 'fixed-function' | 'filter-pass' | 'unsupported'

/**
 * What a concrete renderer can actually do — asked of the renderer, never
 * declared in a table beside the feature.
 *
 * Blend modes are the case that forced this. `BLEND_MODE_CATALOG` lists the
 * modes an animation may name, and it is renderer-agnostic by construction, so
 * it cannot know what any of them costs: the same `overlay` is a shader pass on
 * the PixiJS v8 adapter and plain `normal` on the v7 one, whose fixed-function
 * table has no entry for it. A static "advanced, best-effort" tag beside the id
 * could only ever be right for one of them.
 *
 * Optional on `IRenderer` on purpose. A renderer that draws nothing — a test
 * double, a headless benchmark — has no capabilities to report, and inventing
 * an answer for it would put a fiction where a host expects a fact. A host that
 * finds none asks nothing and assumes nothing.
 *
 * Deliberately not "which backend is this": the graphics backend is a fact
 * about the host's renderer, which the host already holds (`resolveRendererBackend`
 * for the Pixi adapters), and it turns out not to decide
 * any of the answers here. What decides them is the adapter — see each
 * implementation. Reporting it a second time from a place that would sometimes
 * have to guess would make this interface less trustworthy, not more complete.
 */
export interface IRendererCapabilities {
    /** What this renderer does with `mode` — see `BlendModeSupport`. */
    blendModeSupport(mode: ParticleBlendMode): BlendModeSupport
}
