import { describe, expect, test } from 'vitest'
import { createTestAnimation } from '../testing'
import { compileParticleSource, compileScopeSource } from './sourceAccessors'
import type { LinkedSourceScope } from '../types'
import { LINKED_SOURCE_CATALOG } from './linkedSourceCatalog'
import * as authoring from '../../authoring'

/**
 * Expectations copied from the editor's catalog of built-in linked-source descriptors,
 * as it stood before the catalog moved into the engine. Each scope lists only the fields
 * that scope owns; the editor's emitter and particle contexts see the outer ones too.
 */
const EDITOR_PLAYBACK_PATHS = ['gravity', 'damping', 'windMagnitude', 'windAngle']

const EDITOR_EMITTER_PATHS = ['spawnRate', 'spawnCount', 'spawnDuration']

const EDITOR_PARTICLE_PATHS = [
    'lifeProgress',
    'lifetime',
    'lifeElapsed',
    'positionX',
    'positionY',
    'velocityX',
    'velocityY',
    'velocityMagnitude',
    'velocityAngle',
    'accelerationX',
    'accelerationY',
    'accelerationMagnitude',
    'accelerationAngle',
    'scaleX',
    'scaleY',
    'scaleVelocityX',
    'scaleVelocityY',
    'scaleAccelerationX',
    'scaleAccelerationY',
    'rotation',
    'rotationVelocity',
    'rotationAcceleration',
    'alpha',
    'alphaVelocity',
    'alphaAcceleration',
]

describe('linked source catalog', () => {
    test('playback scope lists exactly the fields the editor offers for the scene', () => {
        expect(LINKED_SOURCE_CATALOG.playback).toEqual(EDITOR_PLAYBACK_PATHS)
    })

    test('emitter scope lists exactly the fields the editor offers for an emitter', () => {
        expect(LINKED_SOURCE_CATALOG.emitter).toEqual(EDITOR_EMITTER_PATHS)
    })

    test('particle scope lists exactly the fields the editor offers for a particle', () => {
        expect(LINKED_SOURCE_CATALOG.particle).toEqual(EDITOR_PARTICLE_PATHS)
    })

    test('no path is repeated within or across scopes', () => {
        const all = [
            ...LINKED_SOURCE_CATALOG.playback,
            ...LINKED_SOURCE_CATALOG.emitter,
            ...LINKED_SOURCE_CATALOG.particle,
        ]
        expect(new Set(all).size).toBe(all.length)
    })

    test('is exported from perseon/authoring, not from the package root', () => {
        expect((authoring as Record<string, unknown>).LINKED_SOURCE_CATALOG).toBe(LINKED_SOURCE_CATALOG)
    })

    describe('every advertised path is readable by the engine', () => {
        const emitter = createTestAnimation({
            emission: { count: 1, rate: 5, duration: 3 },
            externalForces: { gravity: 10, wind: { angle: 1, magnitude: 20 } },
            particles: { texture: '__test_texture__', lifetime: 100 },
        })
        emitter.playback.start(true)
        emitter.playback.update(1000)
        const particle = emitter.particles[0]

        test('there is a live particle to read from', () => {
            expect(particle).toBeDefined()
        })

        // The readers the engine compiles for a source are the ones that read a path: a field that does not resolve to
        // a number gives back the fallback each reader is handed (NaN here, so that it cannot pass for a value).
        const scopeOf = (target: object) => target as unknown as LinkedSourceScope

        test.each([...LINKED_SOURCE_CATALOG.particle])(
            'particle path %s resolves to a number on ParticleItem',
            (path) => {
                const read = compileParticleSource(path, new Set(), undefined, Number.NaN)
                const value = read(particle, emitter)
                expect(typeof value).toBe('number')
                expect(Number.isNaN(value)).toBe(false)
            },
        )

        test.each([...LINKED_SOURCE_CATALOG.emitter])('emitter path %s resolves to a number on Emitter', (path) => {
            const field = (emitter as unknown as Record<string, unknown>)[path]
            expect(typeof field).toBe('number')
            expect(compileScopeSource(path, new Set())(scopeOf(emitter))).toBe(field)
        })

        test.each([...LINKED_SOURCE_CATALOG.playback])(
            'playback path %s resolves to a number on PerseonPlayback',
            (path) => {
                const field = (emitter.playback as unknown as Record<string, unknown>)[path]
                expect(typeof field).toBe('number')
                expect(compileScopeSource(path, new Set())(scopeOf(emitter.playback))).toBe(field)
            },
        )

        test('a path that is not a field of the target reads as the fallback', () => {
            expect(
                Number.isNaN(compileParticleSource('noSuchField', new Set(), undefined, Number.NaN)(particle, emitter)),
            ).toBe(true)
            expect(compileScopeSource('noSuchField', new Set())(scopeOf(emitter))).toBe(0)
        })
    })
})
