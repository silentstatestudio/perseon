import { describe, expect, test } from 'vitest'
import * as entry from './index'
import { PerseonConfigError } from '../core/utils/PerseonConfigError'
import { parseAnimationOptions } from '../core/serialization'
import { PixiV7ParticleGroup } from '../pixi-v7/PixiV7ParticleGroup'
import { PixiV7RenderNode } from '../pixi-v7/PixiV7RenderNode'
import { PixiV7RendererCapabilities } from '../pixi-v7/PixiV7RendererCapabilities'
import { PixiV7TickerAdapter } from '../pixi-v7/PixiV7TickerAdapter'
import { PixiSpriteRenderer } from '../pixi-v7/PixiSpriteRenderer'
import { PixiV6Renderer } from './PixiV6Renderer'
import { PixiV6ParticleAtlas } from './PixiV6ParticleAtlas'
import { Perseon } from './Perseon'
import { textureFromSource } from './textureLoader'

/**
 * What `@silentstatestudio/perseon/pixi-v6` exports, against real PixiJS 6: the same names as the
 * PixiJS 7 entry under PixiJS 6 names, where the classes the two share are the same classes.
 */
describe('the pixi-v6 entry point', () => {
    test('exports exactly its own names, the shared parts and what Perseon hands back', () => {
        expect(Object.keys(entry).sort()).toEqual(
            [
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
                'PixiV6ParticleAtlas',
                'PixiV6ParticleGroup',
                'PixiV6RenderNode',
                'PixiV6Renderer',
                'PixiV6RendererCapabilities',
                'PixiV6TickerAdapter',
                'parseAnimationOptions',
                'textureFromSource',
            ].sort(),
        )
    })

    test('its own classes are the ones of this folder', () => {
        expect(entry.Perseon).toBe(Perseon)
        expect(entry.PixiV6Renderer).toBe(PixiV6Renderer)
        expect(entry.PixiV6ParticleAtlas).toBe(PixiV6ParticleAtlas)
        expect(entry.textureFromSource).toBe(textureFromSource)
    })

    // The draw path is one code base for PixiJS 6 and 7: the names differ, the classes do not.
    test('the draw classes are the PixiJS 7 ones under PixiJS 6 names', () => {
        expect(entry.PixiV6RenderNode).toBe(PixiV7RenderNode)
        expect(entry.PixiV6ParticleGroup).toBe(PixiV7ParticleGroup)
        expect(entry.PixiV6TickerAdapter).toBe(PixiV7TickerAdapter)
        expect(entry.PixiV6RendererCapabilities).toBe(PixiV7RendererCapabilities)
    })

    test('the renderer is built on the renderer base the two entries share', () => {
        expect(Object.getPrototypeOf(PixiV6Renderer)).toBe(PixiSpriteRenderer)
    })

    test('the engine names are the ones every entry exports', () => {
        expect(entry.PerseonConfigError).toBe(PerseonConfigError)
        expect(entry.parseAnimationOptions).toBe(parseAnimationOptions)
    })

    // PixiJS 6 has nowhere to file a sheet by name, and the PixiJS 8 helpers do not apply.
    test('has no atlas cache key and none of the PixiJS 8 helpers', () => {
        for (const name of ['PARTICLE_ATLAS_CACHE_KEY', 'createPixiApplication', 'resolveRendererBackend']) {
            expect(name in entry, name).toBe(false)
        }
        expect(Object.keys(entry).filter((name) => name.startsWith('PixiV7') || name.startsWith('PixiV8'))).toEqual([])
    })
})
