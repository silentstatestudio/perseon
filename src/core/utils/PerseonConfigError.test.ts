import { beforeEach, describe, expect, test } from 'vitest'
import { PerseonConfigError } from './PerseonConfigError'
import {
    assertColorValue,
    assertCurveDefinition,
    assertCustomParameterOption,
    assertEventBindings,
    assertFormatVersion,
    assertLocalScopes,
    assertName,
    assertNoGlobalParameterCycles,
    assertOneOf,
    assertParameterDomain,
    assertParameterLinkRelation,
    assertParticleAnimationOptions,
    assertParticleRegionRef,
    assertParticleTexture,
    assertShapeArea,
    assertSpawnNumber,
} from '../parameters/parameterValidation'
import { createAnimationData } from '../simulation/AnimationData'
import type { CustomParameterOption, ParticleAnimationOptions } from '../types'

/**
 * `PerseonConfigError` extends `Error` and carries `path`.
 * The load asserts throw it too, with the same messages they had.
 *
 * Assumed: the message of an assert already names where it failed, and that is
 * what `path` holds. For the asserts that receive a `name`, the path starts with
 * it (a failure inside the value may extend it: `area.width`); for the ones that
 * build their own (`ParticleAnimationOptions.…`), it contains the offending segment.
 */

const caught = (run: () => unknown): PerseonConfigError => {
    try {
        run()
    } catch (error) {
        expect(error).toBeInstanceOf(PerseonConfigError)
        return error as PerseonConfigError
    }
    throw new Error('expected a PerseonConfigError, nothing was thrown')
}

const identity = {
    points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
    ],
    segmentBends: [0],
}
const parameter = (id: string, value: unknown, sampleScope?: string): CustomParameterOption =>
    ({
        id,
        type: 'continuous',
        label: id,
        domain: { min: 0, max: 100 },
        value,
        ...(sampleScope && { sampleScope }),
    }) as CustomParameterOption
const link = (sourceParameterId: string) => ({ sourceParameterId, transferFunction: identity })

describe('PerseonConfigError', () => {
    beforeEach(() => expect.hasAssertions())

    test('is an Error', () => {
        const error = caught(() => assertOneOf('mode', 'x', ['a', 'b']))
        expect(error).toBeInstanceOf(Error)
        expect(Object.getPrototypeOf(PerseonConfigError.prototype)).toBe(Error.prototype)
    })

    test('has a stack and a name that identifies it', () => {
        const error = caught(() => assertOneOf('mode', 'x', ['a', 'b']))
        expect(typeof error.stack).toBe('string')
        expect(error.name).toBe('PerseonConfigError')
    })

    test('carries a path, a string', () => {
        const error = caught(() => assertOneOf('mode', 'x', ['a', 'b']))
        expect(typeof error.path).toBe('string')
        expect(error.path.length).toBeGreaterThan(0)
    })
})

describe('the load asserts throw PerseonConfigError with a path, one family each', () => {
    beforeEach(() => expect.hasAssertions())

    test('numeric domain: out of bounds keeps its message', () => {
        const error = caught(() => assertParameterDomain('lifetime', 5, { min: 0, max: 1 } as never))
        expect(error.message).toMatch(/Parameter lifetime: Value 5 is out of bounds for domain \[0, 1\]/)
        expect(error.path).toBe('lifetime')
    })

    test('numeric domain: a value that is not finite keeps its message', () => {
        const error = caught(() => assertParameterDomain('lifetime', Number.NaN, { min: 0, max: 1 } as never))
        expect(error.message).toMatch(/Parameter lifetime: Value must be a finite number \(got NaN\)/)
        expect(error.path).toBe('lifetime')
    })

    test('enum: lists the allowed members, as before', () => {
        const error = caught(() => assertOneOf('mode', 'x', ['a', 'b']))
        expect(error.message).toBe('Parameter mode must be one of a, b')
        expect(error.path).toBe('mode')
    })

    test('name: a non-string', () => {
        const error = caught(() => assertName('label', 5 as never))
        expect(error.message).toBe('Name label: must be a string')
        expect(error.path).toBe('label')
    })

    test('spawn number: a bad number inside a modulated value extends the path', () => {
        const error = caught(() =>
            assertSpawnNumber('alpha', { base: Number.NaN, modifiers: [] } as never, { min: 0, max: 1 } as never),
        )
        expect(error.path.startsWith('alpha')).toBe(true)
        expect(error.message).toContain(error.path)
    })

    test('curve: wrong number of bends', () => {
        const error = caught(() => assertCurveDefinition('curve', { points: identity.points, segmentBends: [] }))
        expect(error.message).toBe('Parameter curve: segmentBends length must be points.length - 1')
        expect(error.path).toBe('curve')
    })

    test('link relation: a parameter that links to itself', () => {
        const error = caught(() => assertParameterLinkRelation('rate', link('rate'), ['rate']))
        expect(error.message).toMatch(/a parameter cannot link to itself/)
        expect(error.path).toBe('rate')
    })

    test('shape area: a shape that is none of the five', () => {
        const error = caught(() => assertShapeArea('area', { nonsense: 1 } as never))
        expect(error.message).toBe('Parameter area: Invalid ShapeArea value')
        expect(error.path).toBe('area')
    })

    test('shape area: a ring whose inner radius exceeds the outer one', () => {
        const ring = { center: { x: 0, y: 0 }, innerRadius: 9, outerRadius: 2 }
        const error = caught(() => assertShapeArea('area', ring))
        expect(error.message).toMatch(/innerRadius \(9\) must not exceed outerRadius \(2\)/)
        expect(error.path.startsWith('area')).toBe(true)
    })

    test('color: a number outside the color domain', () => {
        const error = caught(() => assertColorValue('color', -1 as never))
        expect(error.path).toBe('color')
    })

    test('texture: a list with an unknown selection mode', () => {
        const list = { selectionMode: 'sideways', values: [{ value: { source: 'a' }, weight: 1 }] }
        const error = caught(() => assertParticleTexture('texture', list as never))
        expect(error.message).toMatch(/must be one of/)
        expect(error.path.startsWith('texture')).toBe(true)
    })

    test('region reference: a behavior that does not exist', () => {
        const error = caught(() => assertParticleRegionRef('region', { regionId: 'r', behavior: 'bounce' } as never))
        expect(error.message).toBe("region.behavior must be 'killInside' or 'killOutside'")
        expect(error.path.startsWith('region')).toBe(true)
    })

    test('event bindings: a trigger that does not exist', () => {
        const error = caught(() =>
            assertEventBindings('events', { hit: { particleTrigger: 'onNothing' } }, 'particleTrigger', ['onDeath']),
        )
        expect(error.message).toMatch(/events\['hit'\]\.particleTrigger must be one of onDeath/)
        expect(error.path).toContain('events')
    })

    test('format version: a file without one', () => {
        const error = caught(() => assertFormatVersion({}))
        expect(error.message).toMatch(/ParticleAnimationOptions\.formatVersion: expected 2, the file declares none/)
        expect(error.path).toContain('formatVersion')
    })

    test('custom parameter: an invalid sample scope', () => {
        const error = caught(() => assertCustomParameterOption("localParameters['x']", parameter('x', 1, 'galaxy')))
        expect(error.message).toMatch(/must be one of/)
        expect(error.path.startsWith("localParameters['x']")).toBe(true)
    })

    test('Linked cycle among the locals', () => {
        const error = caught(() =>
            assertNoGlobalParameterCycles([parameter('a', link('b')), parameter('b', link('a'))]),
        )
        expect(error.message).toMatch(/cycle/i)
        expect(error.path.length).toBeGreaterThan(0)
    })

    test('local scopes: a playback local that reads an emitter local', () => {
        const error = caught(() =>
            assertLocalScopes([parameter('a', link('e'), 'playback'), parameter('e', 1, 'emitter')]),
        )
        expect(error.message).toMatch(/reads sources of its scope or wider/)
        expect(error.path).toContain("localParameters['a']")
    })

    test('whole animation: an invalid region carries the region in its path', () => {
        const options = {
            formatVersion: 2,
            regions: [{ id: 'water', area: { nonsense: 1 } }],
            emitters: [{ emission: { rate: 1 }, particles: { texture: 't', lifetime: 1 } }],
        } as unknown as ParticleAnimationOptions
        const error = caught(() => assertParticleAnimationOptions(options))
        expect(error.message).toMatch(/Invalid ShapeArea/)
        expect(error.path).toContain("regions['water']")
    })
})

describe('load errors outside the asserts throw PerseonConfigError too', () => {
    beforeEach(() => expect.hasAssertions())

    const withLayer = (particles: unknown) =>
        ({
            formatVersion: 2,
            emitters: [{ emission: { rate: 1 }, particles }],
        }) as unknown as ParticleAnimationOptions

    test('a Linked cycle between the fields of a layer names a node of it', () => {
        const layer = { texture: 't', lifetime: 1, alpha: { value: link('scaleX') }, scale: { value: link('alpha') } }
        const error = caught(() => createAnimationData(withLayer(layer), 'PerseonAnimation'))
        expect(error.message).toMatch(/Linked cycle between the fields of a particle/)
        expect(['alpha.value', 'scale.value']).toContain(error.path)
    })

    test('an animation without emitters', () => {
        const error = caught(() =>
            createAnimationData({ formatVersion: 2, emitters: [] } as ParticleAnimationOptions, 'PerseonAnimation'),
        )
        expect(error.message).toMatch(/`emitters` must declare at least one/)
        expect(error.path).toBe('ParticleAnimationOptions.emitters')
    })
})
