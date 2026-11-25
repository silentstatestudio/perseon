import { describe, expect, test } from 'vitest'
import {
    assertCustomParameterOption,
    assertGlobalParameterOption,
    assertParticleAnimationOptions,
} from './parameterValidation'
import { LINKED_SOURCE_CATALOG } from './linkedSourceCatalog'
import { PerseonPlayback } from '../simulation/PerseonPlayback'
import { PerseonIntegration } from '../simulation/PerseonIntegration'
import { ParticleItem } from '../simulation/ParticleItem'
import { FakeRenderer } from '../testing'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { ParticleAnimationOptions } from '../types'

// ---------------------------------------------------------------------------
// Format 2: globals, root locals and names (D18, D19)
// ---------------------------------------------------------------------------

const identity = {
    points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
    ],
    segmentBends: [0],
}
const global = (id: string, overrides: Record<string, unknown> = {}) =>
    ({ id, type: 'continuous', label: id, domain: { min: 0, max: 10 }, value: 1, ...overrides }) as never
const local = (id: string, overrides: Record<string, unknown> = {}) =>
    ({ id, type: 'continuous', label: id, domain: { min: 0, max: 10 }, value: 1, ...overrides }) as never
const linked = (id: string, sourceParameterId: string, overrides: Record<string, unknown> = {}) =>
    local(id, { value: { sourceParameterId, transferFunction: identity }, ...overrides })

const file = (root: Record<string, unknown> = {}) =>
    ({
        formatVersion: 3,
        emitters: [{ particles: { texture: '__test_texture__' } }],
        ...root,
    }) as unknown as ParticleAnimationOptions

// The constructor and createAnimation share one validation: both are exercised.
const viaPlayback = (root: Record<string, unknown>) => () => new PerseonPlayback(file(root), new FakeRenderer())
const viaCreateAnimation = (root: Record<string, unknown>) => () =>
    new PerseonIntegration(new FakeRenderer()).createAnimation(file(root))
const bothReject = (root: Record<string, unknown>, message: RegExp) => {
    expect(viaPlayback(root)).toThrow(message)
    expect(viaCreateAnimation(root)).toThrow(message)
}

describe('assertGlobalParameterOption', () => {
    test('accepts a continuous global with a plain numeric value', () => {
        expect(() => assertGlobalParameterOption('G', global('playerHealth', { value: 5 }))).not.toThrow()
    })

    test('accepts a label global whose value is an index into its labels', () => {
        expect(() =>
            assertGlobalParameterOption('G', global('mood', { type: 'label', domain: ['calm', 'angry'], value: 1 })),
        ).not.toThrow()
    })

    test('rejects a global with modes: a Range value', () => {
        expect(() => assertGlobalParameterOption('G', global('g', { value: { min: 0, max: 1 } }))).toThrow(/G/)
    })

    test('rejects a global whose value is a Linked, a list or a string', () => {
        expect(() => assertGlobalParameterOption('G', linked('g', 'alpha'))).toThrow(/G/)
        const list = { values: [{ value: 1, weight: 1 }], selectionMode: 'random' }
        expect(() => assertGlobalParameterOption('G', global('g', { value: list }))).toThrow(/G/)
        expect(() => assertGlobalParameterOption('G', global('g', { value: '1' }))).toThrow(/G/)
    })

    test('rejects a NaN value and a value outside its domain', () => {
        expect(() => assertGlobalParameterOption('G', global('g', { value: NaN }))).toThrow(/G/)
        expect(() => assertGlobalParameterOption('G', global('g', { value: 11 }))).toThrow(/G/)
    })

    test('rejects an empty name and one over 50 characters', () => {
        expect(() => assertGlobalParameterOption('G', global(''))).toThrow(/G/)
        expect(() => assertGlobalParameterOption('G', global('x'.repeat(51)))).toThrow(/G/)
    })

    test('accepts a name of exactly 50 characters, with dots and spaces', () => {
        expect(() => assertGlobalParameterOption('G', global('x'.repeat(50)))).not.toThrow()
        expect(() => assertGlobalParameterOption('G', global('boss.hp left'))).not.toThrow()
    })
})

describe('sampleScope', () => {
    test('accepts playback, emitter and particle', () => {
        for (const sampleScope of ['playback', 'emitter', 'particle']) {
            expect(() => assertCustomParameterOption('L', local('l', { sampleScope }))).not.toThrow()
        }
    })

    test('rejects a value outside the enum, with the list of valid ones', () => {
        expect(() => assertCustomParameterOption('L', local('l', { sampleScope: 'bogus' }))).toThrow(
            /L.*sampleScope.*must be one of.*playback.*emitter.*particle/,
        )
    })

    test('rejects the old name global', () => {
        expect(() => assertCustomParameterOption('L', local('l', { sampleScope: 'global' }))).toThrow(/sampleScope/)
    })

    test('a root local with an invalid sampleScope is rejected on load', () => {
        bothReject({ localParameters: [local('l', { sampleScope: 'bogus' })] }, /sampleScope/)
    })

    test('a local without sampleScope loads (it defaults to playback)', () => {
        expect(viaPlayback({ localParameters: [local('l')] })).not.toThrow()
    })
})

describe('names of globals and locals', () => {
    test('an empty local name is rejected on load', () => {
        bothReject({ localParameters: [local('')] }, /name|id/i)
    })

    test('an empty global name is rejected on load', () => {
        bothReject({ globalParameters: [global('')] }, /name|id/i)
    })

    test('a name over 50 characters is rejected, one of exactly 50 loads', () => {
        bothReject({ localParameters: [local('x'.repeat(51))] }, /50|characters or fewer/)
        bothReject({ globalParameters: [global('x'.repeat(51))] }, /50|characters or fewer/)
        expect(viaPlayback({ localParameters: [local('x'.repeat(50))] })).not.toThrow()
    })

    test('a name with dots and spaces loads', () => {
        expect(
            viaPlayback({ globalParameters: [global('boss.hp')], localParameters: [local('fire rate')] }),
        ).not.toThrow()
    })

    test('two locals with the same name are rejected, naming it', () => {
        bothReject({ localParameters: [local('dup'), local('dup')] }, /dup/)
    })

    test('two globals with the same name are rejected, naming it', () => {
        bothReject({ globalParameters: [global('dup'), global('dup')] }, /dup/)
    })

    test('a global and a local share one namespace: the same name in both is rejected', () => {
        bothReject({ globalParameters: [global('shared')], localParameters: [local('shared')] }, /shared/)
    })

    test('the comparison is exact: names differing only in case are different', () => {
        expect(viaPlayback({ globalParameters: [global('Speed')], localParameters: [local('speed')] })).not.toThrow()
    })

    const catalogPaths: string[] = Object.values(LINKED_SOURCE_CATALOG).flat()

    test('a local named like any path of the source catalog is rejected', () => {
        expect(catalogPaths.length).toBeGreaterThan(20)
        for (const path of catalogPaths) {
            expect(viaPlayback({ localParameters: [local(path)] })).toThrow(new RegExp(path))
        }
    })

    test('a global named like a catalog path is rejected', () => {
        for (const path of ['alpha', 'gravity', 'spawnRate', 'lifeProgress']) {
            bothReject({ globalParameters: [global(path)] }, new RegExp(path))
        }
    })
})

describe('localParameters is gone from emitter and layer', () => {
    test('a local declared on an emitter is rejected, saying it moved to the root', () => {
        const emitters = [{ localParameters: [local('l')], particles: { texture: '__test_texture__' } }]
        bothReject({ emitters }, /localParameters.*root/i)
    })

    test('a local declared on a layer is rejected, saying it moved to the root', () => {
        const emitters = [{ particles: { texture: '__test_texture__', localParameters: [local('l')] } }]
        bothReject({ emitters }, /localParameters.*root/i)
    })

    test('a local declared on a layer inside a layer list is rejected too', () => {
        const layerWithLocal = { texture: '__test_texture__', localParameters: [local('l')] }
        const emitters = [{ particles: { values: [{ value: layerWithLocal, weight: 1 }], selectionMode: 'random' } }]
        bothReject({ emitters }, /localParameters.*root/i)
    })

    test('an empty localParameters array on an emitter is rejected as well: the field is gone', () => {
        const emitters = [{ localParameters: [], particles: { texture: '__test_texture__' } }]
        bothReject({ emitters }, /localParameters/)
    })
})

describe('Linked cycles over the root locals', () => {
    test('a two-parameter cycle among root locals is rejected', () => {
        bothReject({ localParameters: [linked('a', 'b'), linked('b', 'a')] }, /cycle.*a.*b/i)
    })

    test('a Linked to itself is rejected', () => {
        bothReject({ localParameters: [linked('a', 'a')] }, /cycle/i)
    })

    test('a local linked to a global is not a cycle', () => {
        expect(viaPlayback({ globalParameters: [global('g')], localParameters: [linked('a', 'g')] })).not.toThrow()
    })

    test('a chain without a loop loads', () => {
        expect(viaPlayback({ localParameters: [linked('a', 'b'), linked('b', 'c'), local('c')] })).not.toThrow()
    })
})

describe('assertParticleAnimationOptions checks formatVersion', () => {
    const base = () =>
        ({
            formatVersion: 3,
            renderer: new FakeRenderer(),
            ParticleClass: ParticleItem,
            particles: { texture: '__test_texture__', lifetime: 1 },
        }) as unknown as ParticleAnimationOptions

    test('rejects a missing one and a different one, with the found and expected versions', () => {
        const { formatVersion: _omitted, ...rest } = base()
        expect(() => assertParticleAnimationOptions(rest as ParticleAnimationOptions)).toThrow(
            /formatVersion: expected 3, the file declares none/,
        )
        expect(() => assertParticleAnimationOptions({ ...base(), formatVersion: 1 })).toThrow(
            /formatVersion: expected 3, the file declares 1/,
        )
    })

    test('accepts version 3', () => {
        expect(() => assertParticleAnimationOptions(base())).not.toThrow()
    })
})

describe('cycles between locals', () => {
    const readsOf = (id: string, sourceParameterId: string) => linked(id, sourceParameterId)

    test('a cycle through a dotted id is rejected on load as a configuration error', () => {
        const config = { localParameters: [readsOf('a.b', 'c'), readsOf('c', 'a.b')] }
        expect(viaCreateAnimation(config)).toThrow(PerseonConfigError)
        expect(viaCreateAnimation(config)).toThrow(/cycle/)
    })

    test('a local reading a dotted source that is not its head loads', () => {
        const config = { localParameters: [readsOf('a', 'b.x'), readsOf('b', 'a')] }
        expect(viaCreateAnimation(config)).not.toThrow()
    })
})
