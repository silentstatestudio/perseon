import { afterEach, describe, expect, test, vi } from 'vitest'
import { compileParticleSource, compileScopeSource } from './sourceAccessors'
import { createDiagnostics } from '../utils/diagnostics'
import { createTestAnimation } from '../testing'

// Assumed API (the idea is a direct accessor resolved at compile time):
//   compileParticleSource(sourceId, declared, diagnostics?) => (particle, emitter) => number
//   compileScopeSource(sourceId, declared, diagnostics?)    => (scope) => number
// `declared` is the set of parameter names the config declares (locals and globals).
// An unresolved source warns once, at compile time, and is still read as a path: 0 where there is none.
//
// The "no reduce, no Map.get" checks run on a real `ParticleItem` and `Emitter`. Catalog fields and paths
// are free of `Map.get`, and so are the globals and the 'playback' and 'emitter' locals of an
// animation, read by slot. A 'particle' local is read off its slot of the particle's `mem`.

/** A real emitter with one live particle, so the reads below pay what the engine pays. */
const live = () => {
    const realEmitter = createTestAnimation({
        emission: { count: 1, rate: 5, duration: 3 },
        externalForces: { gravity: 10, wind: { angle: 1, magnitude: 20 } },
        particles: { texture: '__test_texture__', lifetime: 100, kinetics: { velocity: { angle: 0, magnitude: 3 } } },
    })
    realEmitter.playback.start(true)
    realEmitter.playback.update(1000)
    return { realEmitter, realParticle: realEmitter.particles[0] }
}

const declared = new Set(['boss.hp', 'speedBoost', 'gameLevel'])

const particle = () => ({
    lifeProgress: 0.25,
    position: { x: 7, y: 9 },
})
const emitter = (globals: Record<string, number> = {}) => ({
    elapsedTotal: 3,
    readParameter: (name: string) => globals[name],
})
const scope = (fields: Record<string, unknown> = {}, globals: Record<string, number> = {}) => ({
    ...fields,
    readParameter: (name: string) => globals[name],
})

afterEach(() => vi.restoreAllMocks())

describe('particle-scope source accessor', () => {
    test('reads a built-in particle field', () => {
        const read = compileParticleSource('lifeProgress', declared)
        expect(read(particle() as never, emitter() as never)).toBe(0.25)
    })

    test('reads a dotted built-in path', () => {
        const read = compileParticleSource('position.x', declared)
        expect(read(particle() as never, emitter() as never)).toBe(7)
    })

    test('reads a particle-scope local parameter off its slot of mem', () => {
        // The slot the layer's layout gives it, not the particle's `Map`.
        const layout = {
            slotOf: (node: string, role: string) =>
                node === 'localParameters.speedBoost' && role === 'local' ? 1 : undefined,
        }
        const read = compileParticleSource('speedBoost', declared, undefined, 0, undefined, layout as never)
        expect(read({ ...particle(), mem: new Float64Array([0, 4]) } as never, emitter() as never)).toBe(4)
    })

    test('reads an emitter or game parameter through the emitter', () => {
        const read = compileParticleSource('gameLevel', declared)
        expect(read(particle() as never, emitter({ gameLevel: 9 }) as never)).toBe(9)
    })

    test('a declared name with a dot wins over the path of the same text (D20)', () => {
        const read = compileParticleSource('boss.hp', declared)
        const p = { ...particle(), boss: { hp: 111 } }
        expect(read(p as never, emitter({ 'boss.hp': 50 }) as never)).toBe(50)
    })

    test('a catalog field or a path does not call Array.prototype.reduce nor Map.prototype.get on a read', () => {
        const { realEmitter, realParticle } = live()
        const reads = [
            compileParticleSource('lifeProgress', declared),
            compileParticleSource('velocityX', declared),
            compileParticleSource('velocityMagnitude', declared),
            compileParticleSource('x', declared),
            compileParticleSource('texture.width', declared),
        ]
        expect(reads[1](realParticle, realEmitter)).toBe(realParticle.velocityX)
        const reduce = vi.spyOn(Array.prototype, 'reduce')
        const mapGet = vi.spyOn(Map.prototype, 'get')
        for (let i = 0; i < 100; i++) for (const read of reads) read(realParticle, realEmitter)
        expect(reduce).not.toHaveBeenCalled()
        expect(mapGet).not.toHaveBeenCalled()
    })

    test('a declared name does not call Array.prototype.reduce on a read (its Map.get stays)', () => {
        const { realEmitter, realParticle } = live()
        const reads = [compileParticleSource('speedBoost', declared), compileParticleSource('boss.hp', declared)]
        const reduce = vi.spyOn(Array.prototype, 'reduce')
        for (let i = 0; i < 100; i++) for (const read of reads) read(realParticle, realEmitter)
        expect(reduce).not.toHaveBeenCalled()
    })

    test('an unresolved source reads 0 without throwing and warns once at compile time', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const read = compileParticleSource('nope.nothing', declared, createDiagnostics('warn'))
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toContain('nope.nothing')
        for (let i = 0; i < 5; i++) expect(read(particle() as never, emitter() as never)).toBe(0)
        expect(warn).toHaveBeenCalledTimes(1)
    })

    test('an unresolved source throws at compile time under the throw policy', () => {
        expect(() => compileParticleSource('nope', declared, createDiagnostics('throw'))).toThrow(/nope/)
    })
})

describe('emitter and animation scope source accessor', () => {
    test('reads a built-in field of the scope', () => {
        const read = compileScopeSource('elapsedTotal', declared)
        expect(read(scope({ elapsedTotal: 3 }) as never)).toBe(3)
    })

    test('reads a dotted built-in path of the scope', () => {
        const read = compileScopeSource('wind.x', declared)
        expect(read(scope({ wind: { x: 50 } }) as never)).toBe(50)
    })

    test('reads a declared parameter through the scope', () => {
        const read = compileScopeSource('gameLevel', declared)
        expect(read(scope({}, { gameLevel: 6 }) as never)).toBe(6)
    })

    test('a declared name with a dot wins over the path of the same text (D20)', () => {
        const read = compileScopeSource('boss.hp', declared)
        expect(read(scope({ boss: { hp: 1 } }, { 'boss.hp': 80 }) as never)).toBe(80)
    })

    test('a catalog field or a path does not call Array.prototype.reduce nor Map.prototype.get on a read', () => {
        const { realEmitter } = live()
        const reads = [
            compileScopeSource('spawnRate', declared),
            compileScopeSource('windMagnitude', declared),
            compileScopeSource('elapsedTotal', declared),
            compileScopeSource('windVector.magnitude', declared),
        ]
        expect(reads[0](realEmitter)).toBe(5)
        const reduce = vi.spyOn(Array.prototype, 'reduce')
        const mapGet = vi.spyOn(Map.prototype, 'get')
        for (let i = 0; i < 100; i++) for (const read of reads) read(realEmitter)
        expect(reduce).not.toHaveBeenCalled()
        expect(mapGet).not.toHaveBeenCalled()
    })

    test('a declared name does not call Array.prototype.reduce on a read (its Map.get stays)', () => {
        const { realEmitter } = live()
        const read = compileScopeSource('gameLevel', declared)
        const reduce = vi.spyOn(Array.prototype, 'reduce')
        for (let i = 0; i < 100; i++) read(realEmitter)
        expect(reduce).not.toHaveBeenCalled()
    })

    test('an unresolved source reads 0 and warns once at compile time', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const read = compileScopeSource('ghost', declared, createDiagnostics('warn'))
        expect(read(scope() as never)).toBe(0)
        expect(read(scope() as never)).toBe(0)
        expect(warn).toHaveBeenCalledTimes(1)
    })
})
