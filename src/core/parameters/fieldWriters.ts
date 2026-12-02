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

/**
 * Copies a number out of a typed array into one numeric field of a particle: `from[at]`. What a draw at a
 * birth writes through (`SpawnDraw`): the number goes from the draw to the particle without crossing a call as
 * an argument or a return value, where the JavaScript engine boxes a fractional one unless it inlines the call,
 * and a typed array stores it without boxing.
 */
export type FieldCopier = (p: ParticleItem, from: Float64Array, at: number) => void

const COPIERS = {
    x: (p, from, at) => {
        p.x = from[at]
    },
    y: (p, from, at) => {
        p.y = from[at]
    },
    scaleX: (p, from, at) => {
        p.scaleX = from[at]
    },
    scaleY: (p, from, at) => {
        p.scaleY = from[at]
    },
    rotation: (p, from, at) => {
        p.rotation = from[at]
    },
    alpha: (p, from, at) => {
        p.alpha = from[at]
    },
    tint: (p, from, at) => {
        p.tint = from[at]
    },
    anchorX: (p, from, at) => {
        p.anchorX = from[at]
    },
    anchorY: (p, from, at) => {
        p.anchorY = from[at]
    },
    velocityX: (p, from, at) => {
        p.velocityX = from[at]
    },
    velocityY: (p, from, at) => {
        p.velocityY = from[at]
    },
    accelerationX: (p, from, at) => {
        p.accelerationX = from[at]
    },
    accelerationY: (p, from, at) => {
        p.accelerationY = from[at]
    },
    scaleVelocityX: (p, from, at) => {
        p.scaleVelocityX = from[at]
    },
    scaleVelocityY: (p, from, at) => {
        p.scaleVelocityY = from[at]
    },
    scaleAccelerationX: (p, from, at) => {
        p.scaleAccelerationX = from[at]
    },
    scaleAccelerationY: (p, from, at) => {
        p.scaleAccelerationY = from[at]
    },
    rotationVelocity: (p, from, at) => {
        p.rotationVelocity = from[at]
    },
    rotationAcceleration: (p, from, at) => {
        p.rotationAcceleration = from[at]
    },
    alphaVelocity: (p, from, at) => {
        p.alphaVelocity = from[at]
    },
    alphaAcceleration: (p, from, at) => {
        p.alphaAcceleration = from[at]
    },
    maxVelocityX: (p, from, at) => {
        p.maxVelocityX = from[at]
    },
    maxVelocityY: (p, from, at) => {
        p.maxVelocityY = from[at]
    },
    maxScaleVelocityX: (p, from, at) => {
        p.maxScaleVelocityX = from[at]
    },
    maxScaleVelocityY: (p, from, at) => {
        p.maxScaleVelocityY = from[at]
    },
    maxRotationVelocity: (p, from, at) => {
        p.maxRotationVelocity = from[at]
    },
    maxAlphaVelocity: (p, from, at) => {
        p.maxAlphaVelocity = from[at]
    },
    lifetime: (p, from, at) => {
        p.lifetime = from[at]
    },
    currentLife: (p, from, at) => {
        p.currentLife = from[at]
    },
    lifeProgress: (p, from, at) => {
        p.lifeProgress = from[at]
    },
    gravityFactor: (p, from, at) => {
        p.gravityFactor = from[at]
    },
    dampingFactor: (p, from, at) => {
        p.dampingFactor = from[at]
    },
    windFactor: (p, from, at) => {
        p.windFactor = from[at]
    },
    bornX: (p, from, at) => {
        p['bornX'] = from[at]
    },
    bornY: (p, from, at) => {
        p['bornY'] = from[at]
    },
} satisfies Record<ParticleNumericField, FieldCopier>

/**
 * One copier per numeric field of `ParticleItem`, written by hand for the same reason as `FIELD_WRITERS`.
 * Indexed by any string, as that table; the compiler goes through `fieldCopier`.
 */
export const FIELD_COPIERS: Readonly<Record<string, FieldCopier>> = COPIERS

/** The copier of `field`, picked at compile time. */
export function fieldCopier(field: ParticleNumericField): FieldCopier {
    return COPIERS[field]
}
