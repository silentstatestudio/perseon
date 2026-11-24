import { describe, expect, test } from 'vitest'
import { PerseonIntegration } from '../simulation/PerseonIntegration'
import { FakeRenderer } from '../testing'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { createDiagnostics } from '../utils/diagnostics'
import type { ParticleAnimationOptions } from '../types'
import { assertSpawnPoint } from './parameterValidation'
import { checkSetShape, prepareSet, type SetContext } from './setValidation'

/**
 * What the load and `set` refuse: an empty list anywhere a list can be written, a number-typed field that
 * is written as anything but a plain number, and a modulated wrapper where only the layers understand it.
 */

// Every y sits inside the narrowest domain a test writes it into, so that a Linked is refused for being a Linked.
const identity = {
    points: [
        { x: 0, y: 1 },
        { x: 1, y: 3 },
    ],
    segmentBends: [0],
}
const global = { id: 'g', type: 'continuous', label: 'g', domain: { min: 0, max: 10 }, value: 1 }

const range = { min: 1, max: 4 }
const list = { selectionMode: 'ordered', values: [{ value: 1, weight: 1 }] }
const linked = { sourceParameterId: 'g', transferFunction: identity }
const modulated = { base: 1, modifiers: [] }

const animationOf = (root: Record<string, unknown> = {}, emitter: Record<string, unknown> = {}) =>
    ({
        formatVersion: 2,
        globalParameters: [global],
        emitters: [{ particles: { texture: 't' }, ...emitter }],
        ...root,
    }) as unknown as ParticleAnimationOptions

const layerOf = (layer: Record<string, unknown>) => animationOf({}, { particles: { texture: 't', ...layer } })

const load = (config: ParticleAnimationOptions) => () =>
    new PerseonIntegration(new FakeRenderer()).createAnimation(config)

/** The error `run` throws, or a failed assertion if it does not throw a PerseonConfigError. */
const configError = (run: () => unknown): PerseonConfigError => {
    try {
        run()
    } catch (error) {
        expect(error).toBeInstanceOf(PerseonConfigError)
        return error as PerseonConfigError
    }
    throw new Error('expected a PerseonConfigError, nothing was thrown')
}

const rejects = (run: () => unknown, pathFragment: string) => {
    expect(configError(run).path).toContain(pathFragment)
}

describe('an empty random list', () => {
    const MODES = ['ordered', 'shuffle', 'random']
    const empty = (selectionMode: string) => ({ selectionMode, values: [] })

    const LISTS: [string, (list: unknown) => ParticleAnimationOptions, string][] = [
        ['number', (value) => layerOf({ lifetime: value }), 'lifetime'],
        ['position', (value) => layerOf({ kinetics: { position: value } }), 'kinetics.position'],
        ['vector', (value) => layerOf({ kinetics: { velocity: value } }), 'kinetics.velocity'],
        ['point', (value) => layerOf({ scale: { value } }), 'scale.value'],
        ['color', (value) => layerOf({ color: { value } }), 'color.value'],
        ['texture', (value) => layerOf({ texture: value }), 'texture'],
    ]

    test.each(LISTS.flatMap(([type, build, path]) => MODES.map((mode) => [type, mode, build, path] as const)))(
        'a %s list with no values and selection mode %s is a config error at load',
        (_type, mode, build, path) => {
            rejects(load(build(empty(mode))), path)
        },
    )

    test.each(['position', 'vector'] as const)('a %s list with no values is a config error in set', (kind) => {
        const target = {
            scope: 'layer' as const,
            path: kind === 'position' ? 'kinetics.position' : 'kinetics.velocity',
        }
        const context: SetContext = { options: animationOf(), diagnostics: createDiagnostics('warn') }
        rejects(() => prepareSet(target, empty('ordered'), context), target.path)
    })

    test('a point list with no values is refused where a point is validated', () => {
        for (const mode of MODES)
            rejects(() => assertSpawnPoint('P', empty(mode) as never, { x: domain, y: domain }), 'P')
    })

    test('a list with a selection mode that does not exist is still refused', () => {
        rejects(load(layerOf({ kinetics: { position: { selectionMode: 'sorted', values: [] } } })), 'selectionMode')
    })

    test('a list with a single value loads, whatever its type', () => {
        const one = (value: unknown, mode = 'ordered') => ({ selectionMode: mode, values: [{ value, weight: 1 }] })
        const point = { x: 1, y: 2 }
        const vector = { angle: 1, magnitude: 2 }
        for (const mode of MODES) {
            expect(load(layerOf({ lifetime: one(2, mode) }))).not.toThrow()
            expect(load(layerOf({ kinetics: { position: one(point, mode) } }))).not.toThrow()
            expect(load(layerOf({ kinetics: { velocity: one(vector, mode) } }))).not.toThrow()
            expect(load(layerOf({ scale: { value: one(point, mode) } }))).not.toThrow()
            expect(load(layerOf({ color: { value: one(0xff0000, mode) } }))).not.toThrow()
            expect(load(layerOf({ texture: one('other', mode) }))).not.toThrow()
        }
    })
})

const domain = { min: -1000, max: 1000 }

describe('a field typed number', () => {
    // Where each field is written, and what the error's path has to name.
    const FIELDS: [string, (value: unknown) => ParticleAnimationOptions, string, unknown][] = [
        ['capacity.maxAlive', (value) => animationOf({}, { capacity: { maxAlive: value } }), 'maxAlive', 50],
        [
            'capacity.initialPoolSize',
            (value) => animationOf({}, { capacity: { maxAlive: 50, initialPoolSize: value } }),
            'initialPoolSize',
            5,
        ],
        [
            'emitter randomness.seed',
            (value) => animationOf({}, { randomness: { seedMode: 'fixed', seed: value } }),
            'seed',
            7,
        ],
        ['animation randomness.seed', (value) => animationOf({ randomness: { seed: value } }), 'seed', 7],
        [
            'emitter performance.maxUpdateRate',
            (value) => animationOf({}, { performance: { maxUpdateRate: value } }),
            'maxUpdateRate',
            30,
        ],
        [
            'animation performance.maxUpdateRate',
            (value) => animationOf({ performance: { maxUpdateRate: value } }),
            'maxUpdateRate',
            30,
        ],
        [
            'emitter performance.warmUpMaxTicks',
            (value) => animationOf({}, { performance: { warmUpMaxTicks: value } }),
            'warmUpMaxTicks',
            100,
        ],
        [
            'animation performance.warmUpMaxTicks',
            (value) => animationOf({ performance: { warmUpMaxTicks: value } }),
            'warmUpMaxTicks',
            100,
        ],
    ]

    const WRONG: [string, unknown][] = [
        ['a Range', range],
        ['a List', list],
        ['a Linked', linked],
        ['a Modulated', modulated],
        ['a string', 'x'],
        ['NaN', NaN],
    ]

    test.each(
        FIELDS.flatMap(([field, build, path]) =>
            WRONG.map(([kind, value]) => [field, kind, build, path, value] as const),
        ),
    )('%s as %s is a config error at load', (_field, _kind, build, path, value) => {
        rejects(load(build(value)), path)
    })

    test.each(FIELDS)('%s: a plain number in its domain loads', (_field, build, _path, valid) => {
        expect(load(build(valid))).not.toThrow()
    })

    test.each([
        ['a negative number', -5],
        ['Infinity', Infinity],
        ['zero', 0],
    ])('the animation warmUpMaxTicks as %s is a config error at load', (_kind, value) => {
        rejects(load(animationOf({ performance: { warmUpMaxTicks: value } })), 'warmUpMaxTicks')
    })
})

describe('an emitter value (set and load)', () => {
    const VALUES: [string, (value: unknown) => Record<string, unknown>, string][] = [
        ['emission.rate', (value) => ({ emission: { rate: value } }), 'spawnRate'],
        ['emission.duration', (value) => ({ emission: { duration: value } }), 'spawnDuration'],
        ['emission.count', (value) => ({ emission: { count: value } }), 'spawnCount'],
        ['playback.startDelay', (value) => ({ playback: { startDelay: value } }), 'startDelay'],
        ['playback.interval', (value) => ({ playback: { interval: value } }), 'repeatInterval'],
        ['playback.repeat', (value) => ({ playback: { repeat: value } }), 'repeat'],
        ['initialState.simulateTime', (value) => ({ initialState: { simulateTime: value } }), 'simulateTime'],
        [
            'initialState.ensureAliveCount',
            (value) => ({ initialState: { ensureAliveCount: value } }),
            'ensureAliveCount',
        ],
    ]
    const context = (): SetContext => ({ options: animationOf(), diagnostics: createDiagnostics('warn') })

    test.each(VALUES)('%s with a Modulated is a config error at load', (path, build) => {
        rejects(load(animationOf({}, build(modulated))), `emitters[0].${path}`)
    })

    test.each(VALUES)('%s with a Modulated is a config error in set', (path, _build, _name) => {
        rejects(() => prepareSet({ scope: 'emitter', path }, modulated, context()), path)
        rejects(() => checkSetShape({ scope: 'emitter', path }, modulated), path)
    })

    test.each(VALUES)('%s still takes a Range, a List and a Linked, in load and in set', (path, build) => {
        for (const value of [3, range, list, linked]) {
            expect(load(animationOf({}, build(value)))).not.toThrow()
            expect(() => prepareSet({ scope: 'emitter', path }, value, context())).not.toThrow()
        }
    })
})

describe('a local', () => {
    const local = (value: unknown, overrides: Record<string, unknown> = {}) =>
        animationOf({
            localParameters: [
                { id: 'l', type: 'continuous', label: 'l', domain: { min: 0, max: 10 }, value, ...overrides },
            ],
        })
    const label = (value: unknown) => local(value, { type: 'label', domain: ['a', 'b'] })
    const context = (options: ParticleAnimationOptions): SetContext => ({
        options,
        diagnostics: createDiagnostics('warn'),
    })

    test('a numeric local with a Modulated value is a config error at load', () => {
        rejects(load(local({ base: 0.5, modifiers: [] })), "localParameters['l']")
    })

    test('a label local with a Modulated value is a config error at load', () => {
        rejects(load(label({ base: 0, modifiers: [] })), "localParameters['l']")
    })

    test('a local with a Modulated value is a config error in set', () => {
        const target = { scope: 'local' as const, path: 'l' }
        const options = local(1)
        rejects(() => prepareSet(target, { base: 0.5, modifiers: [] }, context(options)), 'l')
        rejects(() => checkSetShape(target, { base: 0.5, modifiers: [] }, { min: 0, max: 10 }), 'l')
    })

    test('a local still takes a number, a Range, a List and a Linked', () => {
        const target = { scope: 'local' as const, path: 'l' }
        for (const value of [0.5, { min: 1, max: 4 }, list, linked]) {
            expect(load(local(value))).not.toThrow()
            expect(() => prepareSet(target, value, context(local(1)))).not.toThrow()
        }
    })
})

describe('a layer value keeps its modulated wrapper', () => {
    test('lifetime, alpha and scale take { base, modifiers }', () => {
        const wrapped = { base: 1, modifiers: [] }
        expect(load(layerOf({ lifetime: wrapped }))).not.toThrow()
        expect(load(layerOf({ alpha: { value: { base: 0.5, modifiers: [] } } }))).not.toThrow()
        expect(load(layerOf({ scale: { value: wrapped } }))).not.toThrow()
        expect(load(layerOf({ rotation: { velocity: wrapped } }))).not.toThrow()
    })

    test('and it is still taken in set', () => {
        const context: SetContext = { options: animationOf(), diagnostics: createDiagnostics('warn') }
        expect(() =>
            prepareSet({ scope: 'layer', path: 'lifetime' }, { base: 1, modifiers: [] }, context),
        ).not.toThrow()
    })
})
