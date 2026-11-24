import type { ParticleItem } from '../simulation/ParticleItem'

/** Writes one numeric field of a particle. */
export type FieldWriter = (p: ParticleItem, value: number) => void

/**
 * Every numeric field of `ParticleItem` the compiler can write. Closed on
 * purpose: a field added to the particle without a writer here fails the
 * `fieldWriters` test.
 */
export type ParticleNumericField =
    | 'x'
    | 'y'
    | 'scaleX'
    | 'scaleY'
    | 'rotation'
    | 'alpha'
    | 'tint'
    | 'anchorX'
    | 'anchorY'
    | 'velocityX'
    | 'velocityY'
    | 'accelerationX'
    | 'accelerationY'
    | 'scaleVelocityX'
    | 'scaleVelocityY'
    | 'scaleAccelerationX'
    | 'scaleAccelerationY'
    | 'rotationVelocity'
    | 'rotationAcceleration'
    | 'alphaVelocity'
    | 'alphaAcceleration'
    | 'maxVelocityX'
    | 'maxVelocityY'
    | 'maxScaleVelocityX'
    | 'maxScaleVelocityY'
    | 'maxRotationVelocity'
    | 'maxAlphaVelocity'
    | 'lifetime'
    | 'currentLife'
    | 'lifeProgress'
    | 'gravityFactor'
    | 'dampingFactor'
    | 'windFactor'
    | 'bornX'
    | 'bornY'

const WRITERS = {
    x: (p, v) => {
        p.x = v
    },
    y: (p, v) => {
        p.y = v
    },
    scaleX: (p, v) => {
        p.scaleX = v
    },
    scaleY: (p, v) => {
        p.scaleY = v
    },
    rotation: (p, v) => {
        p.rotation = v
    },
    alpha: (p, v) => {
        p.alpha = v
    },
    tint: (p, v) => {
        p.tint = v
    },
    anchorX: (p, v) => {
        p.anchorX = v
    },
    anchorY: (p, v) => {
        p.anchorY = v
    },
    velocityX: (p, v) => {
        p.velocityX = v
    },
    velocityY: (p, v) => {
        p.velocityY = v
    },
    accelerationX: (p, v) => {
        p.accelerationX = v
    },
    accelerationY: (p, v) => {
        p.accelerationY = v
    },
    scaleVelocityX: (p, v) => {
        p.scaleVelocityX = v
    },
    scaleVelocityY: (p, v) => {
        p.scaleVelocityY = v
    },
    scaleAccelerationX: (p, v) => {
        p.scaleAccelerationX = v
    },
    scaleAccelerationY: (p, v) => {
        p.scaleAccelerationY = v
    },
    rotationVelocity: (p, v) => {
        p.rotationVelocity = v
    },
    rotationAcceleration: (p, v) => {
        p.rotationAcceleration = v
    },
    alphaVelocity: (p, v) => {
        p.alphaVelocity = v
    },
    alphaAcceleration: (p, v) => {
        p.alphaAcceleration = v
    },
    maxVelocityX: (p, v) => {
        p.maxVelocityX = v
    },
    maxVelocityY: (p, v) => {
        p.maxVelocityY = v
    },
    maxScaleVelocityX: (p, v) => {
        p.maxScaleVelocityX = v
    },
    maxScaleVelocityY: (p, v) => {
        p.maxScaleVelocityY = v
    },
    maxRotationVelocity: (p, v) => {
        p.maxRotationVelocity = v
    },
    maxAlphaVelocity: (p, v) => {
        p.maxAlphaVelocity = v
    },
    lifetime: (p, v) => {
        p.lifetime = v
    },
    currentLife: (p, v) => {
        p.currentLife = v
    },
    lifeProgress: (p, v) => {
        p.lifeProgress = v
    },
    gravityFactor: (p, v) => {
        p.gravityFactor = v
    },
    dampingFactor: (p, v) => {
        p.dampingFactor = v
    },
    windFactor: (p, v) => {
        p.windFactor = v
    },
    bornX: (p, v) => {
        p['bornX'] = v
    },
    bornY: (p, v) => {
        p['bornY'] = v
    },
} satisfies Record<ParticleNumericField, FieldWriter>

/**
 * One writer per numeric field of `ParticleItem`, written by hand. An operation picks its writer once, when it is
 * compiled, so the hot path writes a field through a monomorphic store instead
 * of a keyed write on a `Record<string, number>`.
 *
 * Indexed by any string so a caller holding a name from outside the compiler
 * (a test, a lookup) can probe it; the compiler goes through `fieldWriter`.
 */
export const FIELD_WRITERS: Readonly<Record<string, FieldWriter>> = WRITERS

/** The writer of `field`, picked at compile time. */
export function fieldWriter(field: ParticleNumericField): FieldWriter {
    return WRITERS[field]
}
