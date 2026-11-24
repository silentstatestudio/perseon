import { describe, expect, test } from 'vitest'
import { createAnimationData } from '../simulation/AnimationData'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { ParticleAnimationOptions } from '../types'
import { findOptionPathEntry } from './optionPaths'

/**
 * Small checks a file gets when it loads: each one has the invalid case, with the path it names, and a
 * control that is valid and must keep loading. Unknown keys stay ignored.
 */

const layer = (overrides: Record<string, unknown> = {}) => ({ texture: 't', lifetime: 1, ...overrides })

const pointForce = {
    id: 'p1',
    name: 'p',
    mode: 'attract',
    falloff: 'linear',
    strength: 1,
    radius: 1,
    position: { x: 0, y: 0 },
    enabled: true,
}

const fileWith = (emitter: Record<string, unknown> = {}, root: Record<string, unknown> = {}) =>
    ({
        formatVersion: 2,
        events: ['hit'],
        pointForces: [pointForce],
        ...root,
        emitters: [
            { emission: { rate: 1 }, particles: layer() },
            { emission: { rate: 1 }, particles: layer(), ...emitter },
        ],
    }) as unknown as ParticleAnimationOptions

const secondLayer = (overrides: Record<string, unknown>) => fileWith({ particles: layer(overrides) })

const load = (config: ParticleAnimationOptions) => createAnimationData(config, 'PerseonAnimation')

const pathOf = (config: ParticleAnimationOptions): string => {
    try {
        load(config)
    } catch (error) {
        expect(error).toBeInstanceOf(PerseonConfigError)
        return (error as PerseonConfigError).path
    }
    throw new Error('expected a PerseonConfigError, and nothing was thrown')
}

const P = 'emitters[1].particles'
const ROOT = 'ParticleAnimationOptions'

const modulated = (modulator: Record<string, unknown>) =>
    secondLayer({
        alpha: {
            value: {
                base: 1,
                modifiers: [{ blend: 'add', strength: 1, source: { type: 'modulator', modulator } }],
            },
        },
    })

const modulator = (overrides: Record<string, unknown> = {}) => ({
    shape: 'sine',
    frequency: 1,
    amplitude: 1,
    offset: 0,
    phase: 0,
    ...overrides,
})

describe('a modulator names a shape the engine knows', () => {
    const where = `${P}.alpha.value.modifiers[0].source.modulator.shape`

    test.each(['sine', 'square', 'sawtooth', 'triangle', 'noise', 'custom'])('%s still loads', (shape) => {
        expect(() => load(modulated(modulator({ shape })))).not.toThrow()
    })

    test('an unknown shape does not load', () => {
        expect(pathOf(modulated(modulator({ shape: 'bogus' })))).toBe(where)
    })

    test('a missing shape does not load: the type requires one and nothing documents a default', () => {
        const { shape: _shape, ...withoutShape } = modulator()
        expect(pathOf(modulated(withoutShape))).toBe(where)
    })

    test('the same rule holds when a value is set into a live animation', () => {
        const entry = findOptionPathEntry('layer', 'alpha.value')
        const value = (shape: string) => ({
            base: 1,
            modifiers: [{ blend: 'add', strength: 1, source: { type: 'modulator', modulator: modulator({ shape }) } }],
        })
        expect(() => entry?.validate(value('sine'))).not.toThrow()
        expect(() => entry?.validate(value('bogus'))).toThrow(PerseonConfigError)
    })
})

describe('a point force enabled flag is a boolean when it is given', () => {
    test('a string does not load', () => {
        const config = fileWith({}, { pointForces: [{ ...pointForce, enabled: 'false' }] })
        expect(pathOf(config)).toBe(`${ROOT}.pointForces['p1'].enabled`)
    })

    test('a boolean, or none, still loads', () => {
        const { enabled: _enabled, ...without } = pointForce
        expect(() => load(fileWith({}, { pointForces: [{ ...pointForce, enabled: false }] }))).not.toThrow()
        expect(() => load(fileWith({}, { pointForces: [without] }))).not.toThrow()
    })
})

describe('a sprite animation holds strings and a boolean loop', () => {
    const sprite = (overrides: Record<string, unknown>) =>
        secondLayer({ texture: { textures: ['a', 'b'], ...overrides } })

    test('a frame that is not a string does not load', () => {
        expect(pathOf(sprite({ textures: ['a', null] }))).toBe(`${P}.texture.textures[1]`)
        expect(pathOf(sprite({ textures: [1, 'a'] }))).toBe(`${P}.texture.textures[0]`)
    })

    test('an empty frame source does not load', () => {
        expect(pathOf(sprite({ textures: ['a', ''] }))).toBe(`${P}.texture.textures[1]`)
    })

    test('a loop that is not a boolean does not load', () => {
        expect(pathOf(sprite({ animationLoop: 'yes' }))).toBe(`${P}.texture.animationLoop`)
    })

    test('strings and a boolean loop still load', () => {
        expect(() => load(sprite({ animationLoop: false, animationFPS: 12 }))).not.toThrow()
        expect(() => load(sprite({}))).not.toThrow()
    })
})

describe('a layer id is a non-empty string when it is given', () => {
    test('an empty or non-string id does not load', () => {
        expect(pathOf(secondLayer({ id: '' }))).toBe(`${P}.id`)
        expect(pathOf(secondLayer({ id: 7 }))).toBe(`${P}.id`)
    })

    test('an id, or none, still loads, dots included: a layer id is never part of a path', () => {
        expect(() => load(secondLayer({ id: 'a.b' }))).not.toThrow()
        expect(() => load(secondLayer({}))).not.toThrow()
    })

    const twoLayers = (first: string, second: string) =>
        fileWith({
            particles: {
                selectionMode: 'ordered',
                values: [
                    { value: layer({ id: first }), weight: 1 },
                    { value: layer({ id: second }), weight: 1 },
                ],
            },
        })

    test('two layers of one emitter with the same id do not load: a lookup by id finds only the first', () => {
        expect(pathOf(twoLayers('same', 'same'))).toBe(`${P}.values[1].value.id`)
    })

    test('the same id in two emitters, or two different ids, still loads', () => {
        expect(() => load(twoLayers('a', 'b'))).not.toThrow()
        expect(() => load(fileWith({ particles: layer({ id: 'x' }) }, {}))).not.toThrow()
    })
})

describe('an event is declared once', () => {
    test('a repeated name does not load', () => {
        expect(pathOf(fileWith({}, { events: ['hit', 'miss', 'hit'] }))).toBe(`${ROOT}.events[2]`)
    })

    test('distinct names still load', () => {
        expect(() => load(fileWith({}, { events: ['hit', 'miss'] }))).not.toThrow()
    })
})

describe('the labels of a label parameter are strings', () => {
    const global = (domain: unknown[]) =>
        fileWith({}, { globalParameters: [{ id: 'g', type: 'label', label: 'g', domain, value: 0 }] })

    test('a label that is not a string does not load', () => {
        expect(pathOf(global(['a', 1]))).toBe(`${ROOT}.globalParameters['g'].domain[1]`)
        expect(pathOf(global([{}]))).toBe(`${ROOT}.globalParameters['g'].domain[0]`)
    })

    test('strings, and an empty list, still load', () => {
        expect(() => load(global(['a', 'b']))).not.toThrow()
        expect(() => load(global([]))).not.toThrow()
    })
})

describe('the stops of a gradient run in order', () => {
    const gradient = (stops: unknown[]) =>
        secondLayer({ color: { value: { sourceParameterId: 'lifeProgress', stops } } })
    const randomRange = (stops: unknown[]) => secondLayer({ color: { value: { stops } } })

    test('a stop before the one that precedes it does not load', () => {
        expect(
            pathOf(
                gradient([
                    [1, 0xff0000],
                    [0, 0x00ff00],
                ]),
            ),
        ).toBe(`${P}.color.value.stops[1].position`)
        expect(
            pathOf(
                randomRange([
                    [0, 0xff0000],
                    [0.8, 0x00ff00],
                    [0.2, 0x0000ff],
                ]),
            ),
        ).toBe(`${P}.color.value.stops[2].position`)
    })

    test('ordered stops, equal positions included, still load', () => {
        expect(() =>
            load(
                gradient([
                    [0, 0xff0000],
                    [0.5, 0x00ff00],
                    [0.5, 0x0000ff],
                    [1, 0xffffff],
                ]),
            ),
        ).not.toThrow()
    })
})

describe('a polygon has at least three points', () => {
    const region = (points: { x: number; y: number }[]) => fileWith({}, { regions: [{ id: 'r', area: { points } }] })

    test('the same rule holds when a region is set into a live animation', () => {
        const entry = findOptionPathEntry('playback', 'regions.water.area')
        expect(() => entry?.validate({ points: [{ x: 0, y: 0 }] })).toThrow(PerseonConfigError)
    })

    test('fewer than three points do not load', () => {
        expect(pathOf(region([]))).toBe(`${ROOT}.regions['r'].area.points`)
        expect(pathOf(region([{ x: 0, y: 0 }]))).toBe(`${ROOT}.regions['r'].area.points`)
        expect(
            pathOf(
                region([
                    { x: 0, y: 0 },
                    { x: 1, y: 1 },
                ]),
            ),
        ).toBe(`${ROOT}.regions['r'].area.points`)
    })

    test('three points still load', () => {
        expect(() =>
            load(
                region([
                    { x: 0, y: 0 },
                    { x: 1, y: 0 },
                    { x: 0, y: 1 },
                ]),
            ),
        ).not.toThrow()
    })
})
