import { describe, expect, test } from 'vitest'
import { parseAnimationOptions } from '../core/serialization'
import * as simulation from '../core/simulation'
import { PerseonConfigError } from '../core/utils/PerseonConfigError'
import * as entry from './index'

/**
 * What `@silentstatestudio/perseon/webgl` exports: the classes of this folder, the names every entry of the
 * package shares, and nothing else. The types leave with the declarations, so they are checked by the tests of
 * the built package; the values are checked here. Nothing here needs a browser: the entry is imported in Node.
 */
describe('the webgl entry point', () => {
    test('exports exactly its own names, the shared parts and what Perseon hands back', () => {
        expect(Object.keys(entry).sort()).toEqual(
            [
                'AnimationFrameTicker',
                'Emitter',
                'LocalDefaultHandle',
                'LocalParameterHandle',
                'ParameterHandle',
                'ParticleItem',
                'ParticleLayer',
                'Perseon',
                'PerseonAnimation',
                'PerseonConfigError',
                'PerseonPlayback',
                'WebGLParticleAtlas',
                'WebGLParticleGroup',
                'WebGLParticleRenderer',
                'WebGLRenderNode',
                'WebGLRendererCapabilities',
                'WebGLStage',
                'WebGLTextureRef',
                'parseAnimationOptions',
            ].sort(),
        )
    })

    test('every export is a class or a function', () => {
        for (const [name, value] of Object.entries(entry)) expect(typeof value, name).toBe('function')
    })

    test('the renderer is not called WebGLRenderer, which PixiJS and Three have', () => {
        expect('WebGLRenderer' in entry).toBe(false)
        expect(typeof entry.WebGLParticleRenderer).toBe('function')
    })

    test('the engine names are the ones every entry exports', () => {
        expect(entry.PerseonConfigError).toBe(PerseonConfigError)
        expect(entry.parseAnimationOptions).toBe(parseAnimationOptions)
        for (const name of [
            'PerseonAnimation',
            'PerseonPlayback',
            'Emitter',
            'ParticleLayer',
            'ParticleItem',
            'ParameterHandle',
            'LocalDefaultHandle',
            'LocalParameterHandle',
        ] as const) {
            expect(entry[name], name).toBe(simulation[name])
        }
    })

    test('has no name of the PixiJS or Phaser adapters, and none of their helpers', () => {
        expect(Object.keys(entry).filter((name) => /^(Pixi|Phaser)/.test(name))).toEqual([])
        for (const name of ['textureFromSource', 'PARTICLE_ATLAS_CACHE_KEY', 'PARTICLE_ATLAS_TEXTURE_KEY']) {
            expect(name in entry, name).toBe(false)
        }
    })

    test('exports nothing that exists only for the tests', () => {
        expect(Object.keys(entry).filter((name) => /^(Fake|GLC|WebGLEnvironment)/.test(name))).toEqual([])
    })

    test('Perseon is the integration for a page: it builds the renderer of this folder', () => {
        expect(new entry.Perseon().renderer).toBeInstanceOf(entry.WebGLParticleRenderer)
    })
})
