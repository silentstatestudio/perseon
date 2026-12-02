import { describe, expect, test } from 'vitest'
import { parseAnimationOptions } from '../core/serialization'
import * as simulation from '../core/simulation'
import { PerseonConfigError } from '../core/utils/PerseonConfigError'
import { AnimationFrameTicker as WebGLAnimationFrameTicker } from '../webgl/AnimationFrameTicker'
import * as entry from './index'

/**
 * What `@silentstatestudio/perseon/dom` exports: the classes of this folder, the names every entry of the package
 * shares, and nothing else. The types leave with the declarations, so they are checked by the tests of the built
 * package; the values are checked here.
 */
describe('the dom entry point', () => {
    test('exports exactly its own names, the shared parts and what Perseon hands back', () => {
        expect(Object.keys(entry).sort()).toEqual(
            [
                'AnimationFrameTicker',
                'DomParticleAtlas',
                'DomParticleGroup',
                'DomParticleRenderer',
                'DomRenderNode',
                'DomRendererCapabilities',
                'DomStage',
                'DomTextureRef',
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
                'parseAnimationOptions',
            ].sort(),
        )
    })

    test('every export is a class or a function', () => {
        for (const [name, value] of Object.entries(entry)) expect(typeof value, name).toBe('function')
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

    test('the clock is the one of the WebGL adapter, not a second copy of it', () => {
        expect(entry.AnimationFrameTicker).toBe(WebGLAnimationFrameTicker)
    })

    test('has no name of the PixiJS, Phaser or WebGL adapters, and none of their helpers', () => {
        expect(Object.keys(entry).filter((name) => /^(Pixi|Phaser|WebGL)/.test(name))).toEqual([])
        for (const name of ['textureFromSource', 'PARTICLE_ATLAS_CACHE_KEY', 'PARTICLE_ATLAS_TEXTURE_KEY']) {
            expect(name in entry, name).toBe(false)
        }
    })

    test('exports nothing that exists only for the tests', () => {
        expect(Object.keys(entry).filter((name) => /^(Fake|DomEnvironment|StyleWrites)/.test(name))).toEqual([])
    })

    test('Perseon is the integration for a page: it builds the renderer of this folder, whose clock is its own', () => {
        const perseon = new entry.Perseon()

        expect(perseon.renderer).toBeInstanceOf(entry.DomParticleRenderer)
        expect(perseon.renderer.ticker).toBeInstanceOf(entry.AnimationFrameTicker)
        expect(perseon.renderer.capabilities).toBeInstanceOf(entry.DomRendererCapabilities)
        perseon.destroy()
    })
})
