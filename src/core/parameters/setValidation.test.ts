import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { checkSetShape, prepareSet, type SetContext, type SetTarget } from './setValidation'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { createDiagnostics, type DiagnosticsPolicy } from '../utils/diagnostics'
import type { ParticleAnimationOptions } from '../types'

/**
 * Validating a whole node config for `set`.
 *
 * Contract assumed here (the behavior is fixed; the module's shape is not):
 *
 *   prepareSet(target, config, context): unknown
 *
 * - `target` is `{ scope, path }`: `scope` is `'playback' | 'emitter' | 'layer'`
 *   with the concrete path relative to it (`'regions.water.area'`), or `'local'`
 *   with the local's id as `path` (`param(id).set(config)`).
 * - `context` is `{ options, diagnostics }`: the animation's config, which holds
 *   what sources, references, ids and locals resolve against, and the channel
 *   the clips are reported through.
 * - It validates the whole config and its effects before anything else, never
 *   mutates `context` nor `config`, and returns the copy a handle keeps: points
 *   normalized, numbers clipped to their domain, deeply copied and deeply frozen.
 * - A failure throws `PerseonConfigError` with the concrete `path`.
 */

const identity = {
    points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
    ],
    segmentBends: [0],
}
const link = (sourceParameterId: string) => ({ sourceParameterId, transferFunction: identity })

const local = (id: string, value: unknown, sampleScope?: 'playback' | 'emitter' | 'particle') => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 100 },
    value,
    ...(sampleScope && { sampleScope }),
})

const pointForce = (overrides: Record<string, unknown> = {}) => ({
    id: 'pull',
    name: 'Pull',
    position: { x: 10, y: 20 },
    mode: 'attract',
    strength: 100,
    radius: 100,
    falloff: 'none',
    enabled: true,
    ...overrides,
})

const water = (overrides: Record<string, unknown> = {}) => ({
    id: 'water',
    area: { center: { x: 0, y: 0 }, width: 100, height: 50 },
    ...overrides,
})

const baseOptions = (): ParticleAnimationOptions =>
    ({
        formatVersion: 2,
        globalParameters: [local('g', 1)],
        localParameters: [
            local('a', 1, 'playback'),
            local('b', link('a'), 'playback'),
            local('e1', 1, 'emitter'),
            local('p1', 1, 'particle'),
        ],
        events: ['hit'],
        pointForces: [pointForce()],
        regions: [water()],
        emitters: [{ id: 'em', emission: { rate: 5 }, particles: { texture: 'tex', lifetime: 1 } }],
    }) as unknown as ParticleAnimationOptions

const deepFreeze = <T>(value: T): T => {
    if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
        Object.freeze(value)
        Object.values(value).forEach(deepFreeze)
    }
    return value
}

const contextOf = (
    options: ParticleAnimationOptions = baseOptions(),
    policy: DiagnosticsPolicy = 'warn',
): SetContext => ({ options, diagnostics: createDiagnostics(policy) })

const playback = (path: string): SetTarget => ({ scope: 'playback', path })
const emitter = (path: string): SetTarget => ({ scope: 'emitter', path })
const layer = (path: string): SetTarget => ({ scope: 'layer', path })
const localTarget = (id: string): SetTarget => ({ scope: 'local', path: id })

/** The error `run` throws, or a failed assertion if it does not throw one. */
const configError = (run: () => unknown): PerseonConfigError => {
    try {
        run()
    } catch (error) {
        expect(error).toBeInstanceOf(PerseonConfigError)
        return error as PerseonConfigError
    }
    throw new Error('expected a PerseonConfigError, nothing was thrown')
}

describe('prepareSet', () => {
    let warn: ReturnType<typeof vi.spyOn>
    beforeEach(() => {
        expect.hasAssertions()
        warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    })
    afterEach(() => vi.restoreAllMocks())

    describe('what a valid config comes back as', () => {
        test('a whole record node comes back equal to what was given', () => {
            const config = pointForce({ strength: 7 })
            expect(prepareSet(playback('pointForces.pull'), config, contextOf())).toEqual(config)
            expect(warn).not.toHaveBeenCalled()
        })

        test('a value node accepts each of its strategies', () => {
            const range = { min: 1, max: 4 }
            expect(prepareSet(emitter('emission.rate'), 3, contextOf())).toBe(3)
            expect(prepareSet(emitter('emission.rate'), range, contextOf())).toEqual(range)
            expect(prepareSet(emitter('emission.rate'), link('g'), contextOf())).toEqual(link('g'))
        })

        test('a constant node accepts a plain number and an enum member', () => {
            expect(prepareSet(playback('externalForces.gravity'), 40, contextOf())).toBe(40)
            expect(prepareSet(playback('pointForces.pull.mode'), 'repel', contextOf())).toBe('repel')
        })
    })

    describe('what is not touched', () => {
        test('neither the config given nor the animation options are mutated', () => {
            const options = deepFreeze(baseOptions())
            const config = deepFreeze(water({ area: { center: { x: 0, y: 0 }, width: 9e9, height: 50 } }))
            const before = structuredClone({ options, config })
            // Frozen inputs: writing to either would throw a TypeError.
            prepareSet(playback('regions.water'), config, contextOf(options))
            expect({ options, config }).toEqual(before)
        })

        test('a rejected config leaves the animation options as they were', () => {
            const options = baseOptions()
            const before = structuredClone(options)
            expect(() =>
                prepareSet(playback('pointForces.pull'), pointForce({ enabled: 'yes' }), contextOf(options)),
            ).toThrow(PerseonConfigError)
            expect(options).toEqual(before)
        })
    })

    describe('atomicity', () => {
        test('an error in the last field of a record rejects the whole config', () => {
            // `enabled` is the last field of a PointForceConfig.
            const config = pointForce({ enabled: 'yes' })
            const error = configError(() => prepareSet(playback('pointForces.pull'), config, contextOf()))
            expect(error.path).toContain('pointForces.pull')
            expect(error.message).toContain('enabled')
        })

        test('a field that would be clipped before a bad one is not reported either: nothing is half done', () => {
            const config = pointForce({ strength: 9e9, enabled: 'yes' })
            expect(() => prepareSet(playback('pointForces.pull'), config, contextOf())).toThrow(PerseonConfigError)
            expect(warn).not.toHaveBeenCalled()
        })

        test('a bad entry at the end of a layer record rejects the record', () => {
            const kinetics = {
                position: { x: 0, y: 0 },
                velocity: { angle: 0, magnitude: 10 },
                acceleration: { angle: 0, magnitude: Number.NaN },
            }
            expect(() => prepareSet(layer('kinetics'), kinetics, contextOf())).toThrow(PerseonConfigError)
        })
    })

    describe('a deep, frozen copy', () => {
        test('the result is a copy, even where nothing is clipped', () => {
            const config = water()
            const result = prepareSet(playback('regions.water'), config, contextOf()) as typeof config
            expect(result).not.toBe(config)
            expect(result.area).not.toBe(config.area)
            expect(result.area.center).not.toBe(config.area.center)
        })

        test('the result is frozen at every level', () => {
            const result = prepareSet(playback('regions.water'), water(), contextOf()) as ReturnType<typeof water>
            expect(Object.isFrozen(result)).toBe(true)
            expect(Object.isFrozen(result.area)).toBe(true)
            expect(Object.isFrozen(result.area.center)).toBe(true)
        })

        test('arrays inside the result (curve points, list values) are copied and frozen', () => {
            const config = { sourceParameterId: 'g', transferFunction: structuredClone(identity) }
            const result = prepareSet(emitter('emission.rate'), config, contextOf()) as typeof config
            expect(result.transferFunction.points).not.toBe(config.transferFunction.points)
            expect(Object.isFrozen(result.transferFunction.points)).toBe(true)
            expect(Object.isFrozen(result.transferFunction.points[0])).toBe(true)
            expect(Object.isFrozen(result.transferFunction.segmentBends)).toBe(true)
        })

        test('mutating the user object afterwards does not reach the result', () => {
            const config = water()
            const result = prepareSet(playback('regions.water'), config, contextOf()) as ReturnType<typeof water>
            ;(config.area as { width: number }).width = 1
            config.area.center.x = 999
            ;(config as { id: string }).id = 'other'
            expect(result.area.width).toBe(100)
            expect(result.area.center.x).toBe(0)
            expect(result.id).toBe('water')
        })

        test('mutating the user array afterwards does not reach the result', () => {
            const config = { sourceParameterId: 'g', transferFunction: structuredClone(identity) }
            const result = prepareSet(emitter('emission.rate'), config, contextOf()) as typeof config
            config.transferFunction.points.push({ x: 2, y: 2 })
            config.transferFunction.points[0].y = 0.5
            expect(result.transferFunction.points).toEqual(identity.points)
        })

        test('a frozen result cannot be written to', () => {
            const result = prepareSet(playback('regions.water'), water(), contextOf()) as ReturnType<typeof water>
            expect(() => {
                result.area.center.x = 5
            }).toThrow(TypeError)
        })
    })

    describe('point normalization', () => {
        /** What a Pixi `ObservablePoint` looks like to a spread: own `_x`/`_y`, `x`/`y` on the prototype. */
        class FakeObservablePoint {
            protected _x: number
            protected _y: number
            constructor(x: number, y: number) {
                this._x = x
                this._y = y
            }
            get x() {
                return this._x
            }
            get y() {
                return this._y
            }
        }

        test('a point force position given as an observable point becomes a plain {x, y}', () => {
            const config = pointForce({ position: new FakeObservablePoint(3, 4) })
            const result = prepareSet(playback('pointForces.pull'), config, contextOf()) as { position: object }
            expect(result.position).toEqual({ x: 3, y: 4 })
            expect(Object.keys(result.position)).toEqual(['x', 'y'])
        })

        test('the position node itself accepts an observable point', () => {
            const result = prepareSet(
                playback('pointForces.pull.position'),
                new FakeObservablePoint(-5, 8),
                contextOf(),
            )
            expect(result).toEqual({ x: -5, y: 8 })
            expect(Object.keys(result as object)).toEqual(['x', 'y'])
        })

        test('the center of an area given as an observable point becomes a plain {x, y}', () => {
            const area = { center: new FakeObservablePoint(6, 7), width: 10, height: 10 }
            const result = prepareSet(playback('regions.water.area'), area, contextOf()) as { center: object }
            expect(result.center).toEqual({ x: 6, y: 7 })
            expect(Object.keys(result.center)).toEqual(['x', 'y'])
        })

        test('a point is read by name before it is validated: a NaN behind a getter is still an error', () => {
            const config = pointForce({ position: new FakeObservablePoint(Number.NaN, 0) })
            expect(() => prepareSet(playback('pointForces.pull'), config, contextOf())).toThrow(PerseonConfigError)
        })

        test('a layer position given as an observable point becomes a plain {x, y}', () => {
            const result = prepareSet(layer('kinetics.position'), new FakeObservablePoint(1, 2), contextOf())
            expect(result).toEqual({ x: 1, y: 2 })
        })
    })

    describe('out of domain: clipped, reported once per node', () => {
        test('a number past its domain is clipped to it', () => {
            expect(prepareSet(playback('externalForces.damping'), 5, contextOf())).toBe(1)
            expect(prepareSet(layer('lifetime'), -3, contextOf())).toBe(0)
        })

        test('the report carries the Perseon - prefix and the concrete path', () => {
            prepareSet(playback('externalForces.damping'), 5, contextOf())
            expect(warn).toHaveBeenCalledTimes(1)
            expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - /)
            expect(String(warn.mock.calls[0][0])).toContain('externalForces.damping')
        })

        test('several numbers clipped in one config are one warning', () => {
            const area = { center: { x: 9e9, y: -9e9 }, width: 9e9, height: 9e9 }
            prepareSet(playback('regions.water.area'), area, contextOf())
            expect(warn).toHaveBeenCalledTimes(1)
            expect(String(warn.mock.calls[0][0])).toContain('regions.water.area')
        })

        test('the same node set again, out of domain again, is not warned again', () => {
            const context = contextOf()
            prepareSet(playback('externalForces.damping'), 5, context)
            prepareSet(playback('externalForces.damping'), 7, context)
            expect(warn).toHaveBeenCalledTimes(1)
        })

        test('another node warns on its own', () => {
            const context = contextOf()
            prepareSet(playback('externalForces.damping'), 5, context)
            prepareSet(playback('performance.maxUpdateRate'), 9e9, context)
            expect(warn).toHaveBeenCalledTimes(2)
        })

        test('a config inside the domain warns nothing', () => {
            prepareSet(playback('externalForces.damping'), 0.5, contextOf())
            expect(warn).not.toHaveBeenCalled()
        })

        test('every clipped number of a range ends up in the domain', () => {
            const result = prepareSet(layer('lifetime'), { min: -5, max: 5e9 }, contextOf()) as {
                min: number
                max: number
            }
            expect(result.min).toBe(0)
            expect(result.max).toBe(1_000_000)
        })
    })

    describe('NaN and Infinity are errors, never clipped', () => {
        test('NaN in a constant node', () => {
            const error = configError(() => prepareSet(playback('externalForces.gravity'), Number.NaN, contextOf()))
            expect(error.path).toBe('externalForces.gravity')
        })

        test('Infinity in a constant node', () => {
            expect(() => prepareSet(playback('externalForces.gravity'), Number.POSITIVE_INFINITY, contextOf())).toThrow(
                PerseonConfigError,
            )
        })

        test('-Infinity in a value node', () => {
            expect(() => prepareSet(layer('lifetime'), Number.NEGATIVE_INFINITY, contextOf())).toThrow(
                PerseonConfigError,
            )
        })

        test('NaN deep inside a composite', () => {
            const area = { center: { x: 0, y: 0 }, width: Number.NaN, height: 5 }
            const error = configError(() => prepareSet(playback('regions.water.area'), area, contextOf()))
            expect(error.path).toContain('regions.water.area')
        })

        test('a non-finite number is an error under every policy, and reports nothing', () => {
            for (const policy of ['warn', 'throw', 'silent'] as const) {
                expect(() =>
                    prepareSet(playback('externalForces.gravity'), Number.NaN, contextOf(baseOptions(), policy)),
                ).toThrow(PerseonConfigError)
            }
            expect(warn).not.toHaveBeenCalled()
        })

        test('a string where a number goes is an error', () => {
            expect(() => prepareSet(playback('externalForces.gravity'), '5', contextOf())).toThrow(PerseonConfigError)
        })
    })

    describe('the three diagnostics policies', () => {
        const clip = (policy: DiagnosticsPolicy) =>
            prepareSet(playback('externalForces.damping'), 5, contextOf(baseOptions(), policy))

        test("'warn' clips and warns once", () => {
            expect(clip('warn')).toBe(1)
            expect(warn).toHaveBeenCalledTimes(1)
        })

        test("'silent' clips and says nothing", () => {
            expect(clip('silent')).toBe(1)
            expect(warn).not.toHaveBeenCalled()
        })

        test("'throw' turns the clip into an error and keeps the Perseon - prefix", () => {
            expect(() => clip('throw')).toThrow(/^Perseon - .*externalForces\.damping/)
            expect(warn).not.toHaveBeenCalled()
        })
    })

    describe('sources that do not resolve are an error in set (D21)', () => {
        test('a Linked to a name nothing declares', () => {
            const error = configError(() => prepareSet(emitter('emission.rate'), link('nope'), contextOf()))
            expect(error.path).toBe('emission.rate')
            expect(error.message).toContain('nope')
        })

        test('the message lists the sources that do resolve', () => {
            const error = configError(() => prepareSet(emitter('emission.rate'), link('nope'), contextOf()))
            for (const declared of ['g', 'a', 'b', 'e1', 'p1']) expect(error.message).toContain(declared)
        })

        test('a Linked deep in a modulated value is checked too', () => {
            const modulated = { base: 1, modifiers: [] as unknown[] }
            expect(prepareSet(layer('alpha.value'), modulated, contextOf())).toEqual(modulated)
            const linkedBase = { base: link('nope'), modifiers: [] }
            expect(() => prepareSet(layer('alpha.value'), linkedBase, contextOf())).toThrow(PerseonConfigError)
        })

        test('a declared global, a declared local and a catalog field resolve', () => {
            expect(() => prepareSet(emitter('emission.rate'), link('g'), contextOf())).not.toThrow()
            expect(() => prepareSet(emitter('emission.rate'), link('a'), contextOf())).not.toThrow()
            expect(() => prepareSet(layer('alpha.value'), link('lifeProgress'), contextOf())).not.toThrow()
        })

        test('the source error does not depend on the diagnostics policy', () => {
            for (const policy of ['warn', 'throw', 'silent'] as const) {
                expect(() =>
                    prepareSet(emitter('emission.rate'), link('nope'), contextOf(baseOptions(), policy)),
                ).toThrow(PerseonConfigError)
            }
            expect(warn).not.toHaveBeenCalled()
        })
    })

    describe('locals: new cycles and the scope rule', () => {
        test('a local set to read itself is a cycle', () => {
            const error = configError(() => prepareSet(localTarget('a'), link('a'), contextOf()))
            expect(error.path).toBe('a')
        })

        test('a local set so that two locals read each other is a cycle', () => {
            // `b` already reads `a`.
            const error = configError(() => prepareSet(localTarget('a'), link('b'), contextOf()))
            expect(error.message).toMatch(/cycle/i)
            expect(error.message).toContain('b')
        })

        test('a local set to read something that does not close a cycle is accepted', () => {
            expect(prepareSet(localTarget('a'), link('g'), contextOf())).toEqual(link('g'))
            expect(prepareSet(localTarget('a'), 3, contextOf())).toBe(3)
        })

        test("a 'playback' local cannot read an emitter local", () => {
            const error = configError(() => prepareSet(localTarget('a'), link('e1'), contextOf()))
            expect(error.path).toBe('a')
            expect(error.message).toContain('e1')
        })

        test("a 'playback' local cannot read a field of the emitter or of the particle", () => {
            expect(() => prepareSet(localTarget('a'), link('spawnRate'), contextOf())).toThrow(PerseonConfigError)
            expect(() => prepareSet(localTarget('a'), link('lifeProgress'), contextOf())).toThrow(PerseonConfigError)
        })

        test("an 'emitter' local cannot read a particle local, and can read a playback local", () => {
            expect(() => prepareSet(localTarget('e1'), link('p1'), contextOf())).toThrow(PerseonConfigError)
            expect(() => prepareSet(localTarget('e1'), link('a'), contextOf())).not.toThrow()
        })

        test("a 'particle' local can read the wider scopes", () => {
            expect(() => prepareSet(localTarget('p1'), link('e1'), contextOf())).not.toThrow()
            expect(() => prepareSet(localTarget('p1'), link('lifeProgress'), contextOf())).not.toThrow()
        })

        test('setting a local that is not declared names the declared ones', () => {
            const options = {
                ...baseOptions(),
                localParameters: [local('intensity', 1), local('tint', 1), local('power', 1)],
            } as unknown as ParticleAnimationOptions
            const error = configError(() => prepareSet(localTarget('intesity'), 2, contextOf(options)))
            expect(error.path).toContain('intesity')
            expect(error.message).toContain('intesity')
            for (const declared of ['intensity', 'tint', 'power']) expect(error.message).toContain(declared)
        })
    })

    describe('references', () => {
        test('a layer region reference to a region that does not exist', () => {
            const ok = { regionId: 'water', behavior: 'killOutside' }
            expect(prepareSet(layer('region'), ok, contextOf())).toEqual(ok)
            const error = configError(() => prepareSet(layer('region'), { ...ok, regionId: 'lava' }, contextOf()))
            expect(error.message).toContain('lava')
            expect(error.message).toContain('water')
        })

        test('an event binding of an event the animation does not declare', () => {
            const ok = { hit: { particleTrigger: 'onDeath' } }
            expect(prepareSet(layer('events'), ok, contextOf())).toEqual(ok)
            const error = configError(() =>
                prepareSet(layer('events'), { miss: { particleTrigger: 'onDeath' } }, contextOf()),
            )
            expect(error.message).toContain('miss')
            expect(error.message).toContain('hit')
        })

        test('a point force factor for a point force the animation does not declare', () => {
            expect(prepareSet(layer('externalForces.pointForceFactors.pull'), 1, contextOf())).toBe(1)
            const error = configError(() => prepareSet(layer('externalForces.pointForceFactors.push'), 1, contextOf()))
            expect(error.path).toBe('externalForces.pointForceFactors.push')
            expect(error.message).toContain('pull')
        })

        test('a node of a point force or a region that does not exist names the declared ones', () => {
            const force = configError(() => prepareSet(playback('pointForces.push.strength'), 1, contextOf()))
            expect(force.path).toBe('pointForces.push.strength')
            expect(force.message).toContain('pull')
            const region = configError(() => prepareSet(playback('regions.lava.area'), water().area, contextOf()))
            expect(region.path).toBe('regions.lava.area')
            expect(region.message).toContain('water')
        })
    })

    describe('the id of regions.<id> and pointForces.<id>', () => {
        test('a region whose id is not the one in the path is an error', () => {
            const error = configError(() => prepareSet(playback('regions.water'), water({ id: 'lake' }), contextOf()))
            expect(error.path).toContain('regions.water')
            expect(error.message).toContain('lake')
            expect(error.message).toContain('water')
        })

        test('a point force whose id is not the one in the path is an error', () => {
            const error = configError(() =>
                prepareSet(playback('pointForces.pull'), pointForce({ id: 'push' }), contextOf()),
            )
            expect(error.path).toContain('pointForces.pull')
            expect(error.message).toContain('push')
        })

        test('a config without an id is an error too', () => {
            const { id: _id, ...withoutId } = pointForce()
            expect(() => prepareSet(playback('pointForces.pull'), withoutId, contextOf())).toThrow(PerseonConfigError)
        })
    })

    describe('an own "__proto__" key (JSON.parse) is refused, not turned into a prototype', () => {
        test('prepareSet throws a PerseonConfigError naming the key', () => {
            const config = JSON.parse(
                '{"id":"water","area":{"center":{"x":0,"y":0},"width":100,"height":50},"__proto__":{"polluted":true}}',
            )
            const error = configError(() => prepareSet(playback('regions.water'), config, contextOf()))
            expect(error.path).toBe('regions.water')
            expect(error.message).toContain('__proto__')
        })

        test('a nested key is refused as well', () => {
            const config = JSON.parse('{"center":{"x":0,"y":0},"width":100,"height":50,"__proto__":{"a":1}}')
            const error = configError(() => prepareSet(playback('regions.water.area'), config, contextOf()))
            expect(error.message).toContain('__proto__')
        })

        test('checkSetShape refuses it too', () => {
            const config = JSON.parse('{"__proto__":{"a":1},"strength":1}')
            expect(() => checkSetShape(playback('pointForces.pull'), config)).toThrow(PerseonConfigError)
        })
    })

    describe('errors carry the concrete path and the alternatives', () => {
        test('the message names regions.water.area, never the catalog path', () => {
            const error = configError(() => prepareSet(playback('regions.water.area'), { nonsense: 1 }, contextOf()))
            expect(error.path).toContain('regions.water.area')
            expect(error.message).toContain('regions.water.area')
            expect(error.message).not.toContain('<id>')
        })

        test('an unrecognized shape is an error, not a clip', () => {
            expect(() => prepareSet(layer('kinetics.position'), 'left', contextOf())).toThrow(PerseonConfigError)
        })

        test('an enum lists its members', () => {
            const error = configError(() => prepareSet(playback('pointForces.pull.mode'), 'orbit', contextOf()))
            expect(error.path).toBe('pointForces.pull.mode')
            expect(error.message).toContain('attract')
            expect(error.message).toContain('repel')
        })

        test('a path the scope does not have lists the paths it does', () => {
            const error = configError(() => prepareSet(emitter('emission.ratee'), 1, contextOf()))
            expect(error.path).toBe('emission.ratee')
            expect(error.message).toContain('emission.rate')
            expect(error.message).toContain('playback.startDelay')
        })

        test('a wrong type names the node', () => {
            const error = configError(() => prepareSet(playback('pointForces.pull.enabled'), 'yes', contextOf()))
            expect(error.path).toBe('pointForces.pull.enabled')
        })
    })
})

describe('prepareSet: scope, sources, domains and labels', () => {
    let warn: ReturnType<typeof vi.spyOn>
    beforeEach(() => {
        expect.hasAssertions()
        warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    })
    afterEach(() => vi.restoreAllMocks())

    /** A curve that drives its target up to `top`, out of most domains. */
    const reaching = (sourceParameterId: string, top: number) => ({
        sourceParameterId,
        transferFunction: {
            points: [
                { x: 0, y: 0 },
                { x: 1, y: top },
            ],
            segmentBends: [0],
        },
    })

    describe('the scope rule of a node', () => {
        test('an emitter option cannot read a field of the particle, nor a particle local', () => {
            const field = configError(() => prepareSet(emitter('emission.rate'), link('lifeProgress'), contextOf()))
            expect(field.path).toBe('emission.rate')
            expect(field.message).toContain('lifeProgress')
            expect(() => prepareSet(emitter('emission.rate'), link('p1'), contextOf())).toThrow(PerseonConfigError)
        })

        test('an emitter option reads the emitter and the playback', () => {
            expect(() => prepareSet(emitter('emission.rate'), link('spawnCount'), contextOf())).not.toThrow()
            expect(() => prepareSet(emitter('emission.rate'), link('e1'), contextOf())).not.toThrow()
            expect(() => prepareSet(emitter('emission.rate'), link('gravity'), contextOf())).not.toThrow()
        })
    })

    describe('a blank sourceParameterId reads the default source of its scope', () => {
        const blank = link('')

        test('an emitter option and a layer option accept it', () => {
            expect(prepareSet(emitter('emission.rate'), blank, contextOf())).toEqual(blank)
            expect(prepareSet(layer('alpha.value'), blank, contextOf())).toEqual(blank)
        })

        test("a 'playback' local reads spawnRate with it, a field of the emitter: an error", () => {
            const error = configError(() => prepareSet(localTarget('a'), blank, contextOf()))
            expect(error.message).toContain('spawnRate')
            expect(() => prepareSet(localTarget('e1'), blank, contextOf())).not.toThrow()
        })
    })

    describe("a modulator's timeSource is a source", () => {
        const modulated = (timeSource?: string) => ({
            base: 0.5,
            modifiers: [
                {
                    blend: 'add',
                    strength: 1,
                    source: {
                        type: 'modulator',
                        modulator: { shape: 'sine', frequency: 1, amplitude: 1, offset: 0, phase: 0, timeSource },
                    },
                },
            ],
        })

        test('one that does not resolve is an error naming it', () => {
            const error = configError(() => prepareSet(layer('alpha.value'), modulated('nope'), contextOf()))
            expect(error.path).toBe('alpha.value')
            expect(error.message).toContain('nope')
        })

        test('the clock and a field resolve', () => {
            expect(() => prepareSet(layer('alpha.value'), modulated('timeElapsed'), contextOf())).not.toThrow()
            expect(() => prepareSet(layer('alpha.value'), modulated('lifeProgress'), contextOf())).not.toThrow()
        })
    })

    describe('a local out of its domain', () => {
        test('is clipped to its declared domain and warned once, naming the local', () => {
            const context = contextOf()
            expect(prepareSet(localTarget('a'), 500, context)).toBe(100)
            expect(prepareSet(localTarget('a'), { min: -5, max: 50 }, context)).toEqual({ min: 0, max: 50 })
            expect(warn).toHaveBeenCalledTimes(1)
            expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - .*param\('a'\)/)
        })
    })

    describe("a label fixes a 'label' local", () => {
        const withLabels = () =>
            ({
                ...baseOptions(),
                localParameters: [
                    ...(baseOptions().localParameters ?? []),
                    { id: 'mood', type: 'label', label: 'mood', domain: ['calm', 'angry'], value: 0 },
                ],
            }) as unknown as ParticleAnimationOptions

        test('one of its labels is accepted as it is', () => {
            expect(prepareSet(localTarget('mood'), 'angry', contextOf(withLabels()))).toBe('angry')
        })

        test('a label it does not declare is an error listing the ones it does', () => {
            const error = configError(() => prepareSet(localTarget('mood'), 'happy', contextOf(withLabels())))
            expect(error.path).toBe('mood')
            expect(error.message).toContain('calm')
            expect(error.message).toContain('angry')
        })

        test("a label for a local that is not a 'label' one is an error", () => {
            expect(() => prepareSet(localTarget('a'), 'calm', contextOf(withLabels()))).toThrow(PerseonConfigError)
        })
    })

    describe("diagnostics: 'throw' turns a clip into a PerseonConfigError", () => {
        test('with the path of the node', () => {
            const error = configError(() =>
                prepareSet(playback('externalForces.damping'), 5, contextOf(baseOptions(), 'throw')),
            )
            expect(error.path).toBe('externalForces.damping')
        })
    })

    describe('cycles between the fields of a layer, before any warning', () => {
        const scaleReadsAlpha = { texture: 'tex', lifetime: 1, scale: { value: link('alpha') } }

        test('a layer node whose new config closes a cycle is an error, and the clip is not warned', () => {
            const context = { ...contextOf(), layer: scaleReadsAlpha } as SetContext
            // Its curve reaches 5, out of alpha's domain: it would be clipped.
            const error = configError(() => prepareSet(layer('alpha.value'), reaching('scaleX', 5), context))
            expect(error.path).toBe('alpha.value')
            expect(error.message).toMatch(/cycle/i)
            expect(warn).not.toHaveBeenCalled()
        })

        test('the same config without the cycle is clipped and warned', () => {
            const context = { ...contextOf(), layer: { texture: 'tex', lifetime: 1 } } as SetContext
            prepareSet(layer('alpha.value'), reaching('scaleX', 5), context)
            expect(warn).toHaveBeenCalledTimes(1)
        })

        test('a node under an open segment goes in its place, by its whole id', () => {
            const context = { ...contextOf(), layer: scaleReadsAlpha } as SetContext
            expect(prepareSet(layer('externalForces.pointForceFactors.pull'), link('alpha'), context)).toEqual(
                link('alpha'),
            )
        })

        test("a 'particle' local set to read a field written from it is an error, and the clip is not warned", () => {
            const options = baseOptions()
            options.emitters[0].particles = { texture: 'tex', lifetime: 1, alpha: { value: link('p1') } }
            // Its curve reaches 500, out of p1's domain: it would be clipped.
            const error = configError(() => prepareSet(localTarget('p1'), reaching('alpha', 500), contextOf(options)))
            expect(error.path).toBe('p1')
            expect(error.message).toMatch(/cycle/i)
            expect(warn).not.toHaveBeenCalled()
        })

        test('the same local without a layer reading it is clipped and warned', () => {
            prepareSet(localTarget('p1'), reaching('alpha', 500), contextOf())
            expect(warn).toHaveBeenCalledTimes(1)
        })
    })
})
