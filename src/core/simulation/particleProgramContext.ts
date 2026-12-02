import type { ParticleProgramContext, RandomListState } from '../types'
import type { Emitter } from './Emitter'

const NO_LIST_STATE: RandomListState = []

/**
 * The context an emitter hands every operation of its particles. Built once
 * per emitter; the dispatch only rewrites `listState` (per particle) and
 * `elapsedSec` (per tick). `rng` is the playback's generator of the births,
 * which each birth reseeds with the seed of its particle; `pointForces` is
 * the playback's table, `env` its uniform forces and `particlePins` its pins
 * of the `'particle'` locals: none changes identity.
 */
export function createParticleProgramContext(emitter: Emitter): ParticleProgramContext {
    return {
        emitter,
        rng: emitter.playback.birthRng,
        elapsedSec: 0,
        listState: NO_LIST_STATE,
        pointForces: emitter.playback.compiledPointForces,
        env: emitter.playback.environment,
        particlePins: emitter.playback.particlePins,
    }
}
