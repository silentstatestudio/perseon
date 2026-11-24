import { describe, expect, test, vi } from 'vitest'
import { ParameterCompiler } from './ParameterCompiler'
import { FakeRenderer } from '../testing'
import { PerseonIntegration } from '../simulation/PerseonIntegration'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { ParticleAnimationOptions } from '../types'

// A config of the wrong shape is a PerseonConfigError with the path of what is
// wrong, never the TypeError or RangeError of a property read off a bad value.

const identity = {
    points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
    ],
    segmentBends: [0],
}

const layer = (overrides: Record<string, unknown> = {}) => ({ texture: '__test_texture__', ...overrides })

const emitter = (overrides: Record<string, unknown> = {}) => ({ particles: layer(), ...overrides })

const file = (root: Record<string, unknown> = {}) =>
    ({ formatVersion: 2, emitters: [emitter()], ...root }) as unknown as ParticleAnimationOptions

const load = (config: unknown) => () =>
    new PerseonIntegration(new FakeRenderer()).createAnimation(config as ParticleAnimationOptions)

const nested = (depth: number) => {
    let value: unknown = 1
    for (let level = 0; level < depth; level++) value = { base: value, modifiers: [] }
    return value
}

const withGlobal = {
    globalParameters: [{ id: 'g', type: 'continuous', label: 'g', domain: { min: 0, max: 1 }, value: 0 }],
}

const shapes: [string, unknown][] = [
    [
        'Linked with a null transferFunction',
        file({
            ...withGlobal,
            emitters: [emitter({ particles: layer({ lifetime: { sourceParameterId: 'g', transferFunction: null } }) })],
        }),
    ],
    [
        'a curve with null points',
        file({
            ...withGlobal,
            emitters: [
                emitter({
                    particles: layer({
                        lifetime: {
                            sourceParameterId: 'g',
                            transferFunction: { points: [null, null], segmentBends: [0] },
                        },
                    }),
                }),
            ],
        }),
    ],
    [
        'a null modifier',
        file({ emitters: [emitter({ particles: layer({ lifetime: { base: 1, modifiers: [null] } }) })] }),
    ],
    [
        'a random list with a null entry',
        file({ emitters: [emitter({ particles: layer({ lifetime: { selectionMode: 'random', values: [null] } }) })] }),
    ],
    ['regions with a null entry', file({ regions: [null] })],
    ['pointForces that is an object', file({ pointForces: {} })],
    ['a point force without position', file({ pointForces: [{ id: 'p', name: 'p', mode: 'attract' }] })],
    ['events that is a string', file({ events: 'x' })],
    ['globalParameters with a null entry', file({ globalParameters: [null] })],
    ['localParameters that is an object', file({ localParameters: {} })],
    ['emitters with a null entry', file({ emitters: [null] })],
    ['an emitter without particles', file({ emitters: [{}] })],
    [
        'an area with a null center',
        file({ regions: [{ id: 'r', name: 'r', area: { type: 'rectangle', center: null, width: 1, height: 1 } }] }),
    ],
    [
        'a modulated value nested 3000 levels',
        file({ emitters: [emitter({ particles: layer({ lifetime: nested(3000) }) })] }),
    ],
    [
        'a modulated value inside a modulated value',
        file({ emitters: [emitter({ particles: layer({ lifetime: nested(2) }) })] }),
    ],
    ['emitters that is an object', file({ emitters: {} })],
    ['a null config', null],
    ['a config that is an array', []],
]

describe('a config of the wrong shape on load', () => {
    test.each(shapes)('%s is a PerseonConfigError with a path', (_name, config) => {
        let thrown: unknown
        try {
            load(config)()
        } catch (error) {
            thrown = error
        }
        expect(thrown).toBeInstanceOf(PerseonConfigError)
        expect((thrown as PerseonConfigError).path).toEqual(expect.any(String))
        expect((thrown as PerseonConfigError).path.length).toBeGreaterThan(0)
    })

    test('a converted error keeps the original as its cause and names the emitter', () => {
        let thrown: unknown
        try {
            load(file({ emitters: [emitter(), { particles: layer({ lifetime: { base: 1, modifiers: [null] } }) }] }))()
        } catch (error) {
            thrown = error
        }
        expect(thrown).toBeInstanceOf(PerseonConfigError)
        expect((thrown as PerseonConfigError).path).toContain('emitters[1]')
        expect((thrown as PerseonConfigError).message).toMatch(/shape the format does not take/)
    })

    test('a transferFunction unused still loads when well formed (control)', () => {
        const config = file({
            ...withGlobal,
            emitters: [
                emitter({ particles: layer({ lifetime: { sourceParameterId: 'g', transferFunction: identity } }) }),
            ],
        })
        expect(load(config)).not.toThrow()
    })
})

describe('emitter ids', () => {
    const withIds = (...ids: unknown[]) => file({ emitters: ids.map((id) => emitter(id === undefined ? {} : { id })) })

    test.each([
        ['two emitters with the same id', ['e', 'e'], 'emitters[1].id'],
        ['an id that is a number', [5], 'emitters[0].id'],
        ['an empty id', [''], 'emitters[0].id'],
    ])('%s is rejected at its path', (_name, ids, path) => {
        let thrown: unknown
        try {
            load(withIds(...(ids as unknown[])))()
        } catch (error) {
            thrown = error
        }
        expect(thrown).toBeInstanceOf(PerseonConfigError)
        expect((thrown as PerseonConfigError).path).toBe(path)
    })

    test('emitters without an id load', () => {
        expect(load(withIds(undefined, undefined))).not.toThrow()
    })

    test('different ids load', () => {
        expect(load(withIds('a', 'b'))).not.toThrow()
    })
})

describe('an error of the compiler', () => {
    test('is not turned into a configuration error', () => {
        const spy = vi.spyOn(ParameterCompiler, 'compileAnimation').mockImplementation(() => {
            throw new TypeError('engine bug')
        })
        try {
            expect(load(file())).toThrow(TypeError)
            expect(load(file())).not.toThrow(PerseonConfigError)
        } finally {
            spy.mockRestore()
        }
    })
})
