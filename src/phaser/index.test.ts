import { describe, expect, test } from 'vitest'
import * as entry from './index'
import { PerseonConfigError } from '../core/utils/PerseonConfigError'
import { parseAnimationOptions } from '../core/serialization'
import * as simulation from '../core/simulation'
import { Perseon } from './Perseon'
import { PARTICLE_ATLAS_TEXTURE_KEY, PhaserParticleAtlas } from './PhaserParticleAtlas'
import { PhaserParticleGroup } from './PhaserParticleGroup'
import { PhaserRenderNode } from './PhaserRenderNode'
import { PhaserRenderer } from './PhaserRenderer'
import { PhaserRendererCapabilities } from './PhaserRendererCapabilities'
import { PhaserTextureRef } from './PhaserTextureRef'
import { PhaserTickerAdapter } from './PhaserTickerAdapter'

/**
 * What `@silentstatestudio/perseon/phaser` exports: one entry for Phaser 3 and 4, the classes of this folder, the
 * names every entry of the package shares, and nothing else. The types leave with the declarations, so they are
 * checked by the tests of the built package; the values are checked here, against real Phaser.
 */
describe('the phaser entry point', () => {
    test('exports exactly its own names, the shared parts and what Perseon hands back', () => {
        expect(Object.keys(entry).sort()).toEqual(
            [
                'Emitter',
                'LocalDefaultHandle',
                'LocalParameterHandle',
                'PARTICLE_ATLAS_TEXTURE_KEY',
                'ParameterHandle',
                'ParticleItem',
                'ParticleLayer',
                'Perseon',
                'PerseonAnimation',
                'PerseonConfigError',
                'PerseonPlayback',
                'PhaserParticleAtlas',
                'PhaserParticleGroup',
                'PhaserRenderNode',
                'PhaserRenderer',
                'PhaserRendererCapabilities',
                'PhaserTextureRef',
                'PhaserTickerAdapter',
                'parseAnimationOptions',
            ].sort(),
        )
    })

    test('its own classes are the ones of this folder', () => {
        expect(entry.Perseon).toBe(Perseon)
        expect(entry.PhaserRenderer).toBe(PhaserRenderer)
        expect(entry.PhaserRenderNode).toBe(PhaserRenderNode)
        expect(entry.PhaserParticleGroup).toBe(PhaserParticleGroup)
        expect(entry.PhaserTickerAdapter).toBe(PhaserTickerAdapter)
        expect(entry.PhaserRendererCapabilities).toBe(PhaserRendererCapabilities)
        expect(entry.PhaserTextureRef).toBe(PhaserTextureRef)
        expect(entry.PhaserParticleAtlas).toBe(PhaserParticleAtlas)
        expect(entry.PARTICLE_ATLAS_TEXTURE_KEY).toBe(PARTICLE_ATLAS_TEXTURE_KEY)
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

    test('has no name of the PixiJS adapters, and none of their helpers', () => {
        expect(Object.keys(entry).filter((name) => /^Pixi/.test(name))).toEqual([])
        for (const name of ['textureFromSource', 'PARTICLE_ATLAS_CACHE_KEY', 'createPixiApplication']) {
            expect(name in entry, name).toBe(false)
        }
    })

    test('does not export what is internal to the draw path', () => {
        for (const name of ['PHASER_BLEND_MODES', 'WEBGL_FIXED_FUNCTION', 'detachFromParent', 'frameRegistry']) {
            expect(name in entry, name).toBe(false)
        }
    })
})
