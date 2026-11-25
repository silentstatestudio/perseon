import { describe, expect, test } from 'vitest'
import { readersOf } from './localDeclarations'
import type { CustomParameterOption, ParticleAnimationOptions } from '../types'

// `readersOf(options, id)`: which emitters and layers of a format-2
// animation read the local `id`, directly or through other locals.
// The signature is assumed here as
//   readersOf(options: ParticleAnimationOptions, id: string): { emitters: EmitterOptions[]; layers: ParticleLayerOptions[] }
// with the configs themselves (identified here by emitter `id` and layer `texture`).

const identity = {
    points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
    ],
    segmentBends: [0],
}
const fixed = (id: string, sampleScope: 'playback' | 'emitter' | 'particle' = 'playback'): CustomParameterOption => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 100 },
    value: 1,
    sampleScope,
})
const linkedTo = (
    id: string,
    sourceParameterId: string,
    sampleScope: 'playback' | 'emitter' | 'particle' = 'playback',
): CustomParameterOption => ({
    ...fixed(id, sampleScope),
    value: { sourceParameterId, transferFunction: identity },
})
const link = (sourceParameterId: string) => ({ sourceParameterId, transferFunction: identity })

const build = (
    localParameters: CustomParameterOption[],
    emitters: Record<string, unknown>[],
): ParticleAnimationOptions => ({ formatVersion: 3, localParameters, emitters }) as unknown as ParticleAnimationOptions

const names = (readers: { emitters: { id?: string }[]; layers: { texture?: unknown }[] }) => ({
    emitters: readers.emitters.map((emitter) => emitter.id),
    layers: readers.layers.map((layer) => layer.texture),
})

describe('readersOf(local)', () => {
    test('a local nobody names has no readers', () => {
        const options = build(
            [fixed('unused', 'emitter')],
            [{ id: 'e', emission: { rate: 5 }, particles: { texture: 'only' } }],
        )
        expect(names(readersOf(options, 'unused'))).toEqual({ emitters: [], layers: [] })
    })

    test('an emitter whose node names the local reads it; the layers do not', () => {
        const options = build(
            [fixed('rate', 'emitter')],
            [
                { id: 'reader', emission: { rate: link('rate') }, particles: { texture: 'a' } },
                { id: 'other', emission: { rate: 5 }, particles: { texture: 'b' } },
            ],
        )
        expect(names(readersOf(options, 'rate'))).toEqual({ emitters: ['reader'], layers: [] })
    })

    test('a layer whose node names the local reads it; its emitter does not', () => {
        const options = build(
            [fixed('size', 'particle')],
            [
                {
                    id: 'e',
                    emission: { rate: 5 },
                    particles: { texture: 'reader', scale: { value: link('size') } },
                },
                { id: 'f', emission: { rate: 5 }, particles: { texture: 'other' } },
            ],
        )
        expect(names(readersOf(options, 'size'))).toEqual({ emitters: [], layers: ['reader'] })
    })

    test('a layer inside a layer list is found', () => {
        const options = build(
            [fixed('size', 'particle')],
            [
                {
                    id: 'e',
                    emission: { rate: 5 },
                    particles: {
                        selectionMode: 'random',
                        values: [
                            { value: { texture: 'plain' }, weight: 1 },
                            { value: { texture: 'reader', scale: { value: link('size') } }, weight: 1 },
                        ],
                    },
                },
            ],
        )
        expect(names(readersOf(options, 'size'))).toEqual({ emitters: [], layers: ['reader'] })
    })

    test('reading through another local counts: a layer that names b, where b is linked to a, reads a', () => {
        const options = build(
            [fixed('a', 'emitter'), linkedTo('b', 'a', 'particle')],
            [
                {
                    id: 'e',
                    emission: { rate: 5 },
                    particles: { texture: 'reader', scale: { value: link('b') } },
                },
                { id: 'f', emission: { rate: 5 }, particles: { texture: 'other' } },
            ],
        )
        expect(names(readersOf(options, 'a')).layers).toEqual(['reader'])
        expect(names(readersOf(options, 'b')).layers).toEqual(['reader'])
    })

    test('a longer chain is followed: c reads b reads a', () => {
        const options = build(
            [fixed('a', 'playback'), linkedTo('b', 'a', 'emitter'), linkedTo('c', 'b', 'emitter')],
            [
                { id: 'reader', emission: { rate: link('c') }, particles: { texture: 'x' } },
                { id: 'other', emission: { rate: 1 }, particles: { texture: 'y' } },
            ],
        )
        expect(names(readersOf(options, 'a')).emitters).toEqual(['reader'])
    })

    test('a local that only another unread local names has no readers', () => {
        const options = build(
            [fixed('a', 'emitter'), linkedTo('b', 'a', 'emitter')],
            [{ id: 'e', emission: { rate: 5 }, particles: { texture: 'x' } }],
        )
        expect(names(readersOf(options, 'a'))).toEqual({ emitters: [], layers: [] })
    })

    test('readers come out in declaration order', () => {
        const options = build(
            [fixed('r', 'emitter')],
            [
                { id: 'first', emission: { rate: link('r') }, particles: { texture: 'x' } },
                { id: 'skipped', emission: { rate: 1 }, particles: { texture: 'y' } },
                { id: 'third', emission: { rate: link('r') }, particles: { texture: 'z' } },
            ],
        )
        expect(names(readersOf(options, 'r')).emitters).toEqual(['first', 'third'])
    })
})
