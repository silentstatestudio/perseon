import { PixiSpriteRenderer, type PixiV7RendererOptions } from './PixiSpriteRenderer'
import { textureFromSource } from './textureLoader'

export type { PixiV7RendererOptions } from './PixiSpriteRenderer'

/**
 * PixiJS v7 implementation of `IRenderer`. Same architecture as the v8
 * adapter: one detached root `PixiV7RenderNode` per playback, which the host
 * mounts; each emitter gets a child node holding its layer groups
 * (`ParticleContainer`s of `Sprite`s).
 *
 * A scene's texture ids resolve against Pixi's `Assets.cache`, through
 * `textureFromSource`: publish them there first, with `PixiV7ParticleAtlas`.
 */
export class PixiV7Renderer extends PixiSpriteRenderer {
    /**
     * Creates the renderer, wrapping `options.ticker` (or Pixi's shared ticker) in an adapter.
     *
     * @param options - Optional settings; see `PixiV7RendererOptions`.
     */
    constructor(options: PixiV7RendererOptions = {}) {
        super(textureFromSource, options)
    }
}
