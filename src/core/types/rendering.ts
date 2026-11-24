/**
 * Fixed compositing/blend mode for a Particle Layer. A static rendering setting,
 * not a dynamic parameter — no randomness, curves, or animation. Adapters map
 * these onto their backend's blend modes, and what each one costs there — or
 * whether it degrades to `normal` — is the renderer's own answer, through
 * `IRendererCapabilities.blendModeSupport`.
 */
export type ParticleBlendMode =
    | 'normal'
    | 'add'
    | 'screen'
    | 'multiply'
    | 'subtract'
    | 'overlay'
    | 'darken'
    | 'lighten'
    | 'color-dodge'
    | 'color-burn'
    | 'hard-light'
    | 'soft-light'
    | 'difference'
    | 'exclusion'
