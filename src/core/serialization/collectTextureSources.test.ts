import { describe, expect, test } from 'vitest'
import {
    collectLayerTextureSources,
    collectTextureSources,
    collectTextureSourcesByLayer,
    findMissingTextureSources,
} from './collectTextureSources'
import type { ParticleAnimationOptions } from '../types'

const sceneWith = (particles: unknown): ParticleAnimationOptions => ({ emitters: [{ particles }] }) as never

describe('collectTextureSources', () => {
    test('reads a single layer with a single texture id', () => {
        expect(collectTextureSources(sceneWith({ texture: 'spark' }))).toEqual(['spark'])
    })

    test('reads every layer of a weighted list', () => {
        const animation = sceneWith({
            selectionMode: 'random',
            values: [
                { value: { texture: 'spark' }, weight: 1 },
                { value: { texture: 'smoke' }, weight: 2 },
            ],
        })

        expect(collectTextureSources(animation)).toEqual(['spark', 'smoke'])
    })

    test('reads every option of a random texture list', () => {
        const animation = sceneWith({
            texture: {
                selectionMode: 'random',
                values: [
                    { value: 'spark', weight: 1 },
                    { value: 'ember', weight: 1 },
                ],
            },
        })

        expect(collectTextureSources(animation)).toEqual(['spark', 'ember'])
    })

    // A sprite animation names one id per frame, and any single missing frame is
    // enough to leave a hole in the animation.
    test('reads every frame of a sprite animation', () => {
        const animation = sceneWith({
            texture: { textures: ['walk-0', 'walk-1', 'walk-2'], animationFPS: 12 },
        })

        expect(collectTextureSources(animation)).toEqual(['walk-0', 'walk-1', 'walk-2'])
    })

    test('spans every emitter and reports each id once', () => {
        const animation = {
            emitters: [
                { particles: { texture: 'shared' } },
                { particles: { texture: 'shared' } },
                { particles: { texture: 'other' } },
            ],
        } as never

        expect(collectTextureSources(animation)).toEqual(['shared', 'other'])
    })

    test('ignores layers that declare no usable texture', () => {
        expect(collectTextureSources(sceneWith({}))).toEqual([])
        expect(collectTextureSources(sceneWith({ texture: '' }))).toEqual([])
        expect(collectTextureSources({ emitters: [] } as never)).toEqual([])
    })
})

describe('findMissingTextureSources', () => {
    // The point of the whole module: a missing id resolves to an empty texture
    // in silence, so the only way a host can warn is to ask first.
    test('names the ids the host cannot resolve', () => {
        const animation = {
            emitters: [{ particles: { texture: 'present' } }, { particles: { texture: 'absent' } }],
        } as never
        const available = new Set(['present'])

        expect(findMissingTextureSources(animation, (id) => available.has(id))).toEqual(['absent'])
        expect(findMissingTextureSources(animation, () => true)).toEqual([])
    })
})

describe('collectTextureSourcesByLayer', () => {
    test('keeps each layer\u2019s ids apart, in declaration order', () => {
        const animation = {
            emitters: [
                {
                    particles: {
                        selectionMode: 'ordered',
                        values: [{ value: { texture: 'spark' } }, { value: { texture: 'smoke' } }],
                    },
                },
                { particles: { texture: { textures: ['walk-0', 'walk-1'], animationFPS: 12 } } },
            ],
        } as never

        expect(collectTextureSourcesByLayer(animation)).toEqual([['spark'], ['smoke'], ['walk-0', 'walk-1']])
    })

    // The grouping is the whole point: two layers naming the same id are two
    // entries, because what the caller packs is a layer, not an id.
    test('repeats an id shared by two layers, once per layer', () => {
        const animation = {
            emitters: [{ particles: { texture: 'shared' } }, { particles: { texture: 'shared' } }],
        } as never

        expect(collectTextureSourcesByLayer(animation)).toEqual([['shared'], ['shared']])
        expect(collectTextureSources(animation)).toEqual(['shared'])
    })

    test('a layer with no usable texture is still a layer, with no ids', () => {
        const animation = { emitters: [{ particles: { texture: '' } }] } as never
        expect(collectTextureSourcesByLayer(animation)).toEqual([[]])
    })
})

describe('collectLayerTextureSources', () => {
    test('reads one layer on its own, without an animation around it', () => {
        expect(collectLayerTextureSources({ texture: 'spark' } as never)).toEqual(['spark'])
        expect(collectLayerTextureSources({ texture: { textures: ['a', 'b', 'a'] } } as never)).toEqual(['a', 'b'])
    })
})
