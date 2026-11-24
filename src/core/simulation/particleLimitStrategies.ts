import type { ParticleItem } from './ParticleItem'
import type { ParticleLimitStrategy, ParticleSpawnStrategy } from '../types'

/**
 * Index inside its own layer group where a newly spawned particle is inserted.
 * The strategy decides where in that layer's container it draws — `front` in
 * front of its siblings, `back` behind them, `random` anywhere between.
 */
export const spawnInsertIndex = (strategy: ParticleSpawnStrategy, groupSize: number, random: () => number): number => {
    if (strategy === 'back') return groupSize
    if (strategy === 'random') return Math.floor(random() * (groupSize + 1))
    return 0
}

/**
 * Which live particle to evict so a spawn can proceed with a full pool, or
 * `null` when the strategy is to drop the spawn instead (`preventNew`).
 */
export const particleIndexToEvict = (
    strategy: ParticleLimitStrategy,
    particles: ParticleItem[],
    random: () => number,
): number | null => {
    if (particles.length === 0) return null
    if (strategy === 'killOldest') return oldestParticleIndex(particles)
    if (strategy === 'killRandom') return Math.floor(random() * particles.length)
    return null
}

/** Index of the particle that has been alive the longest. */
export const oldestParticleIndex = (particles: ParticleItem[]): number => {
    let oldestIndex = 0
    let maxLife = particles[0].currentLife
    for (let i = 1; i < particles.length; i++) {
        if (particles[i].currentLife > maxLife) {
            maxLife = particles[i].currentLife
            oldestIndex = i
        }
    }
    return oldestIndex
}
