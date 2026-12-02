import type { ParticleItem } from './ParticleItem'
import type { ParticleSpawnStrategy } from '../types'

/**
 * Index inside its own layer group where a newly spawned particle is inserted.
 * The strategy decides where in that layer's container it draws — `front` in
 * front of its siblings, `back` behind them, `random` anywhere between.
 * @param draw a number in [0, 1) taken from the seed of the birth, not from any
 * generator: only `random` reads it.
 */
export const spawnInsertIndex = (strategy: ParticleSpawnStrategy, groupSize: number, draw: number): number => {
    if (strategy === 'back') return groupSize
    if (strategy === 'random') return Math.floor(draw * (groupSize + 1))
    return 0
}

/**
 * Which of `aliveCount` live particles `killRandom` evicts, as its rank among
 * them in birth order.
 * @param birthSeed the seed of the birth that needs the room (`streamSeed`): the rank
 * comes from it, so no generator moves.
 */
export const randomEvictionRank = (aliveCount: number, birthSeed: number): number =>
    Math.floor(((birthSeed >>> 0) / 0x100000000) * aliveCount)

/**
 * Slot of the particle that has been alive the longest: the highest
 * `currentLife`, and on a tie the lowest slot. Empty slots (`null`, a particle
 * retired in the current step) are skipped.
 * @param from a slot that holds a live particle, with none before it.
 */
export const oldestParticleIndex = (slots: readonly (ParticleItem | null)[], from: number): number => {
    let oldestIndex = from
    let maxLife = (slots[from] as ParticleItem).currentLife
    for (let i = from + 1; i < slots.length; i++) {
        const particle = slots[i]
        if (particle !== null && particle.currentLife > maxLife) {
            maxLife = particle.currentLife
            oldestIndex = i
        }
    }
    return oldestIndex
}
