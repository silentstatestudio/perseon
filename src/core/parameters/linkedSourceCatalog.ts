/**
 * Paths a Linked parameter may read, per scope. Each scope lists only the
 * fields it owns; a wider context (an emitter, a particle) also sees the outer
 * scopes. Every path resolves to a number.
 */
export const LINKED_SOURCE_CATALOG = {
    /** Paths of the playback-wide values: gravity, damping and the wind's magnitude and angle. */
    playback: ['gravity', 'damping', 'windMagnitude', 'windAngle'],
    /** Paths of the emitter values: spawn rate, spawn count and spawn duration. */
    emitter: ['spawnRate', 'spawnCount', 'spawnDuration'],
    /** Paths of the per-particle values: life progress, lifetime, time lived, position, velocity, acceleration, scale, rotation and alpha, plus their rates of change. */
    particle: [
        'lifeProgress',
        'lifetime',
        'lifeElapsed',
        'positionX',
        'positionY',
        'velocityX',
        'velocityY',
        'velocityMagnitude',
        'velocityAngle',
        'accelerationX',
        'accelerationY',
        'accelerationMagnitude',
        'accelerationAngle',
        'scaleX',
        'scaleY',
        'scaleVelocityX',
        'scaleVelocityY',
        'scaleAccelerationX',
        'scaleAccelerationY',
        'rotation',
        'rotationVelocity',
        'rotationAcceleration',
        'alpha',
        'alphaVelocity',
        'alphaAcceleration',
    ],
} as const satisfies Record<'playback' | 'emitter' | 'particle', readonly string[]>
