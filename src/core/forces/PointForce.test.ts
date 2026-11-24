import { afterEach, describe, expect, test, vi } from 'vitest'
import type { Emitter } from '../simulation/Emitter'
import { ParticleItem } from '../simulation/ParticleItem'
import { ParameterCompiler } from '../parameters/ParameterCompiler'
import { createTestAnimation } from '../testing'
import type { ModulatableNumber, PointForceConfig } from '../types'

const textureSource = '__test_texture__'

const makePointForce = (overrides: Partial<PointForceConfig> = {}): PointForceConfig => ({
    id: 'force',
    name: 'Force',
    position: { x: 100, y: 0 },
    mode: 'attract',
    strength: 200,
    radius: 200,
    falloff: 'none',
    enabled: true,
    ...overrides,
})

/**
 * Spawn a single particle (at the origin, no kinetics) optionally carrying a
 * point-force factor, advance one 1s tick, and return the live particle so the
 * test can read the velocity the force imparted.
 */
const spawnWithForces = (options: {
    pointForces?: PointForceConfig[]
    pointForceFactors?: Record<string, ModulatableNumber>
}): { engine: Emitter; particle: ParticleItem } => {
    const engine = createTestAnimation({
        emission: { count: 1 },
        pointForces: options.pointForces,
        particles: {
            texture: textureSource,
            lifetime: 100,
            ...(options.pointForceFactors ? { externalForces: { pointForceFactors: options.pointForceFactors } } : {}),
        },
    })
    engine.playback.start(true)
    engine.playback.update(1000)
    return { engine, particle: engine.particles[0] as ParticleItem }
}

afterEach(() => {
    vi.restoreAllMocks()
})

describe('compilePointForce', () => {
    const applyOnce = (force: PointForceConfig, factor = 1) => {
        const compiled = ParameterCompiler.compilePointForce(force)
        const particle = new ParticleItem()
        particle.x = 0
        particle.y = 0
        compiled.apply(particle, factor, 1)
        return particle
    }

    test('attract pulls velocity toward the force position', () => {
        const particle = applyOnce(makePointForce({ mode: 'attract' }))
        expect(particle.velocityX).toBeCloseTo(200)
        expect(particle.velocityY).toBeCloseTo(0)
    })

    test('repel pushes velocity away from the force position', () => {
        const particle = applyOnce(makePointForce({ mode: 'repel' }))
        expect(particle.velocityX).toBeCloseTo(-200)
    })

    test('no contribution beyond the radius', () => {
        const particle = applyOnce(makePointForce({ position: { x: 1000, y: 0 }, radius: 200 }))
        expect(particle.velocityX).toBe(0)
        expect(particle.velocityY).toBe(0)
    })

    test('no contribution at zero distance (no NaN)', () => {
        const particle = applyOnce(makePointForce({ position: { x: 0, y: 0 } }))
        expect(particle.velocityX).toBe(0)
        expect(particle.velocityY).toBe(0)
    })

    test('none falloff ignores distance within the radius', () => {
        const near = applyOnce(makePointForce({ position: { x: 50, y: 0 }, falloff: 'none' }))
        const far = applyOnce(makePointForce({ position: { x: 150, y: 0 }, falloff: 'none' }))
        // Full strength regardless of distance → same speed magnitude.
        expect(Math.abs(near.velocityX)).toBeCloseTo(200)
        expect(Math.abs(far.velocityX)).toBeCloseTo(200)
    })

    test('linear falloff decreases strength with distance', () => {
        // distance 100, radius 200 → t = 0.5 → factor 0.5 → 200 * 0.5 = 100.
        const particle = applyOnce(makePointForce({ position: { x: 100, y: 0 }, falloff: 'linear' }))
        expect(particle.velocityX).toBeCloseTo(100)
    })

    test('smooth falloff is flatter than linear near the center', () => {
        // distance 50, radius 200 → t = 0.25. smooth > linear at t < 0.5.
        const linear = applyOnce(makePointForce({ position: { x: 50, y: 0 }, falloff: 'linear' }))
        const smooth = applyOnce(makePointForce({ position: { x: 50, y: 0 }, falloff: 'smooth' }))
        expect(smooth.velocityX).toBeGreaterThan(linear.velocityX)
        // linear: 200 * (1 - 0.25) = 150; smooth: 200 * (1 - 0.25^2 * (3 - 0.5)) = 168.75
        expect(linear.velocityX).toBeCloseTo(150)
        expect(smooth.velocityX).toBeCloseTo(168.75)
    })
})

describe('PerseonPlayback point forces', () => {
    test('an enabled force with a factor accelerates the particle', () => {
        const { particle } = spawnWithForces({
            pointForces: [makePointForce()],
            pointForceFactors: { force: 1 },
        })
        expect(particle.velocityX).toBeCloseTo(200)
    })

    test('a disabled force does not affect particles', () => {
        const { particle } = spawnWithForces({
            pointForces: [makePointForce({ enabled: false })],
            pointForceFactors: { force: 1 },
        })
        expect(particle.velocityX).toBe(0)
    })

    test('a particle without a factor is not affected', () => {
        const { particle } = spawnWithForces({ pointForces: [makePointForce()] })
        expect(particle.velocityX).toBe(0)
        expect(particle.pointForceFactors.size).toBe(0)
    })

    test('factor 0 disables the force influence', () => {
        const { particle } = spawnWithForces({
            pointForces: [makePointForce()],
            pointForceFactors: { force: 0 },
        })
        expect(particle.velocityX).toBe(0)
    })

    test('factor scales the force contribution', () => {
        const { particle } = spawnWithForces({
            pointForces: [makePointForce()],
            pointForceFactors: { force: 0.5 },
        })
        expect(particle.velocityX).toBeCloseTo(100)
    })

    test('multiple point forces combine additively', () => {
        const { particle } = spawnWithForces({
            pointForces: [
                makePointForce({ id: 'a', position: { x: 100, y: 0 }, strength: 200 }),
                makePointForce({ id: 'b', position: { x: 0, y: 100 }, strength: 200 }),
            ],
            pointForceFactors: { a: 1, b: 1 },
        })
        expect(particle.velocityX).toBeCloseTo(200)
        expect(particle.velocityY).toBeCloseTo(200)
    })

    test('removePointForce clears the factor from live particles', () => {
        const { engine, particle } = spawnWithForces({
            pointForces: [makePointForce()],
            pointForceFactors: { force: 1 },
        })
        expect(particle.pointForceFactors.has('force')).toBe(true)
        engine.playback.removePointForce('force')
        expect(particle.pointForceFactors.has('force')).toBe(false)
        expect(engine.playback.getPointForce('force')).toBeUndefined()
    })

    test('updatePointForce is reflected on the next tick without recompiling particles', () => {
        // D05: a force factor moves the position too. The 1 s attract tick leaves the particle at
        // x = 200 · 1 = 200, still short of the force at x = 300, so the repel tick pushes it back:
        // vx = 200 - 200 = 0. (Before, the force sat at x = 100 and the particle stayed at the origin.)
        const { engine, particle } = spawnWithForces({
            pointForces: [makePointForce({ mode: 'attract', position: { x: 300, y: 0 }, radius: 400 })],
            pointForceFactors: { force: 1 },
        })
        const velocityAfterAttract = particle.velocityX
        expect(velocityAfterAttract).toBeGreaterThan(0)
        engine.playback.updatePointForce('force', { mode: 'repel' })
        engine.playback.update(1000)
        // The repel tick subtracts from the previous attract velocity.
        expect(particle.velocityX).toBeLessThan(velocityAfterAttract)
    })

    test('getPointForces / getPointForce round-trip with sanitized values', () => {
        const engine = createTestAnimation({
            particles: { texture: textureSource, lifetime: 100 },
        })
        engine.playback.addPointForce(makePointForce({ id: 'x', strength: -50, radius: -10 }))
        expect(engine.playback.getPointForces()).toHaveLength(1)
        const stored = engine.playback.getPointForce('x')
        expect(stored?.strength).toBe(0)
        expect(stored?.radius).toBe(0)
    })

    test('invalid point force config throws at construction', () => {
        expect(() =>
            createTestAnimation({
                pointForces: [makePointForce({ strength: -5 })],
                particles: { texture: textureSource, lifetime: 100 },
            }),
        ).toThrow()
    })

    test('config round-trips through engine options (export/import)', () => {
        const forces = [makePointForce({ id: 'a' }), makePointForce({ id: 'b', mode: 'repel' })]
        const engine = createTestAnimation({
            pointForces: forces,
            particles: { texture: textureSource, lifetime: 100 },
        })
        const exported = engine.playback.getPointForces()
        expect(exported.map((force) => force.id)).toEqual(['a', 'b'])
        expect(exported.find((force) => force.id === 'b')?.mode).toBe('repel')
    })
})
