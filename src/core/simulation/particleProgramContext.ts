import type { ParticleProgramContext, RandomListState } from '../types'
import type { SeededRNG } from '../utils/SeededRNG'
import type { Emitter } from './Emitter'

const NO_LIST_STATE: RandomListState = []

/**
 * The context an emitter hands every operation of its particles. Built once
 * per emitter; the dispatch only rewrites `listState` (per particle) and
 * `elapsedSec` (per tick), and the emitter `rng` when it replaces its RNG.
 * `pointForces` is the playback's table, `env` its uniform forces and
 * `particlePins` its pins of the `'particle'` locals: none changes identity.
 */
export function createParticleProgramContext(emitter: Emitter, rng: SeededRNG): ParticleProgramContext {
    return {
        emitter,
        rng,
        elapsedSec: 0,
        listState: NO_LIST_STATE,
        pointForces: emitter.playback.compiledPointForces,
        env: emitter.playback.environment,
        particlePins: emitter.playback.particlePins,
    }
}
