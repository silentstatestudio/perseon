import type {
    EmitterOptions,
    ParticleAnimationOptions,
    ParticleLayerOptions,
    RandomValueList,
    TextureElement,
} from '../types'

/**
 * Every texture id an animation will ask its renderer to resolve, in declaration
 * order and without duplicates.
 *
 * This exists so a host can answer the one question an animation file cannot answer
 * on its own: are the textures it names actually available? Ids are resolved
 * against whatever the renderer has been given — for the Pixi adapters, the
 * frames of a loaded atlas — and a missing one resolves to an empty texture
 * *silently*. The animation then runs perfectly and draws nothing, which is the
 * hardest failure in this pipeline to diagnose by eye.
 *
 * Walking the options tree belongs here rather than in each host: the shape of
 * `particles` (one layer or a weighted list) and of `texture` (an id or a sprite
 * animation) is the library's own vocabulary, and a host re-deriving it would be
 * a second definition to keep in sync.
 */
export const collectTextureSources = (options: ParticleAnimationOptions): string[] => {
    const sources = new Set<string>()

    for (const layerSources of collectTextureSourcesByLayer(options)) {
        for (const source of layerSources) sources.add(source)
    }

    return [...sources]
}

/**
 * The texture ids ONE Particle Layer names, in declaration order and without
 * duplicates.
 *
 * A layer draws through a single render group, and a render group draws from a
 * single texture source — so this is also the set that has to be packed
 * together, whatever else the animation names.
 */
export const collectLayerTextureSources = (layer: ParticleLayerOptions): string[] => {
    const sources = new Set<string>()

    for (const element of extractTextureElements(layer.texture)) {
        addSources(sources, element)
    }

    return [...sources]
}

/**
 * The same ids as {@link collectTextureSources}, kept GROUPED by the layer that
 * names them, in declaration order.
 *
 * A host packing those ids into atlases needs the grouping and not the flat
 * set: every id one layer names has to end up in the same atlas, while two
 * layers are free to come from different ones. Answering that from the flat set
 * is impossible, and re-deriving the grouping outside the library would be a
 * second definition of what `particles` and `texture` are shaped like.
 */
export const collectTextureSourcesByLayer = (options: ParticleAnimationOptions): string[][] => {
    const layers: string[][] = []

    for (const emitter of options.emitters ?? []) {
        for (const layer of extractLayers(emitter)) {
            layers.push(collectLayerTextureSources(layer))
        }
    }

    return layers
}

/** Ids the animation names that `isAvailable` does not know about. */
export const findMissingTextureSources = (
    options: ParticleAnimationOptions,
    isAvailable: (source: string) => boolean,
): string[] => collectTextureSources(options).filter((source) => !isAvailable(source))

const isRandomValueList = <T>(value: unknown): value is RandomValueList<T> =>
    typeof value === 'object' && value !== null && Array.isArray((value as RandomValueList<T>).values)

const extractLayers = (emitter: EmitterOptions): ParticleLayerOptions[] => {
    const { particles } = emitter
    if (!particles) return []

    return isRandomValueList<ParticleLayerOptions>(particles)
        ? particles.values.map((entry) => entry.value).filter(Boolean)
        : [particles]
}

const extractTextureElements = (texture: ParticleLayerOptions['texture']): TextureElement[] => {
    if (texture === undefined) return []

    return isRandomValueList<TextureElement>(texture)
        ? texture.values.map((entry) => entry.value).filter(Boolean)
        : [texture]
}

const addSources = (sources: Set<string>, element: TextureElement): void => {
    if (typeof element === 'string') {
        if (element.length > 0) sources.add(element)
        return
    }

    // A sprite animation names one id per frame.
    for (const frame of element?.textures ?? []) {
        if (typeof frame === 'string' && frame.length > 0) sources.add(frame)
    }
}
