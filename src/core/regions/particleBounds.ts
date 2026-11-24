import type { IParticleVisualState, IShape } from '../rendering'

/**
 * Whether a particle touches `shape`: true when its center or any of its four
 * AABB corners is inside the area. The AABB comes from the particle's texture
 * size scaled by its current scale and offset by its anchor.
 *
 * The `||` short-circuits at the first hit, so this is no costlier than a single
 * bounds test for particles well inside the area.
 */
export const particleTouchesShape = (particle: IParticleVisualState, shape: IShape): boolean => {
    const width = particle.texture.width * Math.abs(particle.scaleX)
    const height = particle.texture.height * Math.abs(particle.scaleY)
    const left = particle.x - width * particle.anchorX
    const top = particle.y - height * particle.anchorY
    const right = left + width
    const bottom = top + height

    return (
        shape.contains(particle.x, particle.y) ||
        shape.contains(left, top) ||
        shape.contains(right, top) ||
        shape.contains(right, bottom) ||
        shape.contains(left, bottom)
    )
}
