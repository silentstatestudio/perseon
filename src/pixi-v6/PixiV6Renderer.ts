import { PixiSpriteRenderer, type PixiV7RendererOptions } from '../pixi-v7/PixiSpriteRenderer'
import { textureFromSource } from './textureLoader'

/** Options for `PixiV6Renderer`: the same as the PixiJS 7 renderer's. */
export type PixiV6RendererOptions = PixiV7RendererOptions

/**
 * PixiJS v6 implementation of `IRenderer`. It draws exactly as the PixiJS 7 renderer does,
 * with the same classes: one detached root `PixiV6RenderNode` per playback, which the host
 * mounts; each emitter gets a child node holding its layer groups (`ParticleContainer`s of
 * `Sprite`s).
 *
 * A scene's texture ids resolve against PixiJS 6's texture cache (`utils.TextureCache`),
 * through `textureFromSource`: publish them there first, with `PixiV6ParticleAtlas`.
 */
export class PixiV6Renderer extends PixiSpriteRenderer {
    /**
     * Creates the renderer, wrapping `options.ticker` (or Pixi's shared ticker) in an adapter.
     *
     * @param options - Optional settings; see `PixiV6RendererOptions`.
     */
    constructor(options: PixiV6RendererOptions = {}) {
        super(textureFromSource, options)
    }
}
