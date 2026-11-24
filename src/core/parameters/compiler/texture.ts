import type {
    CompiledParticleParameters,
    ParticleLayerOptions,
    RandomValueList,
    SingleTextureOption,
    SpriteAnimationTexturesOptions,
    TextureElement,
} from '../../types'
import { ParameterTypeChecker } from '../ParameterTypeChecker'
import { compileRandomValueList } from './lists'

export function compileTexture(options: ParticleLayerOptions, setters: CompiledParticleParameters) {
    const { onSpawnSetters } = setters
    const textureOptions = options.texture

    if (ParameterTypeChecker.isRandomValueList(textureOptions)) {
        const randomList = textureOptions as RandomValueList<TextureElement>
        const getRandomTexture = compileRandomValueList(randomList, setters, 'texture')

        onSpawnSetters.push((p, ctx) => {
            const textureElement = getRandomTexture(ctx.rng, ctx.listState)

            if (ParameterTypeChecker.isSpriteAnimationOptions(textureElement)) {
                p.setSpriteAnimation(textureElement as SpriteAnimationTexturesOptions, ctx.emitter.renderer, ctx.rng)
            } else {
                p.texture = ctx.emitter.renderer.resolveTexture(textureElement as SingleTextureOption)
            }
        })
    } else if (ParameterTypeChecker.isSpriteAnimationOptions(textureOptions)) {
        onSpawnSetters.push((p, ctx) =>
            p.setSpriteAnimation(textureOptions as SpriteAnimationTexturesOptions, ctx.emitter.renderer, ctx.rng),
        )
    } else {
        onSpawnSetters.push((p, ctx) => {
            p.texture = ctx.emitter.renderer.resolveTexture(textureOptions as SingleTextureOption)
        })
    }
}
