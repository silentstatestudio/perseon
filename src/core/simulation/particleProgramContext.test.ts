import { describe, expect, test } from 'vitest'
import type { Emitter } from './Emitter'
import { ParticleItem } from './ParticleItem'
import type { ParameterInitOptions, ParameterUpdateOptions, ParticleLayerOptions } from '../types'
import { createTestAnimation } from '../testing'

const texture = '__test_texture__'

/** Positions of the live particles, in the emitter's order, to three decimals. */
const xs = (emitter: Emitter) =>
    (emitter as unknown as { _liveParticles: ParticleItem[] })._liveParticles.map((p) => Math.round(p.x * 1000) / 1000)

// One context per emitter, shared by every particle. These pin what the host
// observes to what it observed before the context existed.
describe('particle program context', () => {
    test('a host onUpdate that restarts the playback with a warm-up leaves the outer tick as it was', () => {
        // The nested warm-up steps the same emitter with a shorter step; the rest of
        // the outer tick, and the forces of the particle whose callback re-entered,
        // must keep the outer step. Values are the ones of the dispatch before the context existed.
        let armed = false
        let restarted = false
        const particles: ParticleLayerOptions = {
            texture,
            lifetime: 10,
            kinetics: { velocity: { angle: 0, magnitude: 0 } },
            externalForces: { windFactor: 1 },
            onUpdate: ({ emitter }) => {
                if (!armed || restarted) return
                restarted = true
                emitter.playback.stop()
                emitter.playback.start(true)
            },
        }
        const emitter = createTestAnimation({
            emission: { count: 3 },
            initialState: { simulateTime: 0.025 },
            externalForces: { wind: { angle: 0, magnitude: 100 } },
            particles,
        })

        emitter.playback.start(true)
        armed = true
        emitter.playback.update(100)
        emitter.playback.update(100)

        expect(restarted).toBe(true)
        // The forces go inside the program, before the callback, and integrate
        // semi-implicitly; nothing of the particle that re-entered runs after it. Wind a = 100, steps
        // h = 1/60 (warm-up) and H = 0.1083 (outer): the two reborn particles the outer loop still steps
        // get h, H, H: v = 1.667, 12.5, 23.333 and x = 0.0278, 1.3819, 1.3819 + 23.333 · H = 3.9097; the
        // other gets h, H: x = 1.382. Before: [3.882, 1.535, 0.181] (explicit Euler, plus the forces
        // of the re-entered particle applied with the outer step after its callback).
        // The stop and the start asked from onUpdate wait for the end of the outer tick, so no
        // particle of the outer loop is stepped after the restart: the three are reborn by the warm-up and
        // take the same steps (h, then H on the next update), x = 1.382 each.
        expect(xs(emitter)).toEqual([1.382, 1.382, 1.382])
        emitter.playback.destroy()
    })

    test('the config callbacks get a new options object per call, naming their own particle', () => {
        const inits: ParameterInitOptions[] = []
        const updates: ParameterUpdateOptions[] = []
        const emitter = createTestAnimation({
            emission: { count: 2 },
            particles: {
                texture,
                lifetime: 10,
                onInit: (options) => inits.push(options),
                onUpdate: (options) => updates.push(options),
            },
        })

        emitter.playback.start(true)
        emitter.playback.update(100)

        expect(inits).toHaveLength(2)
        expect(inits[0]).not.toBe(inits[1])
        expect(inits[0].particle).not.toBe(inits[1].particle)
        expect(updates).toHaveLength(2)
        expect(updates[0]).not.toBe(updates[1])
        expect(updates[0].particle).not.toBe(updates[1].particle)
        expect(updates[0]).toHaveProperty('listState')
        emitter.playback.destroy()
    })

    // The three ways a host overrides the hooks: a prototype method, a subclass
    // of that subclass, and an instance field holding an arrow (not on any prototype).
    const overrides = (inits: ParameterInitOptions[], updates: ParameterUpdateOptions[]) => {
        class Method extends ParticleItem {
            public override onInit(options: ParameterInitOptions) {
                inits.push(options)
            }
            public override onUpdate(options: ParameterUpdateOptions) {
                updates.push(options)
            }
        }
        class SubOfMethod extends Method {}
        class ArrowField extends ParticleItem {
            public override onInit = (options: ParameterInitOptions) => {
                inits.push(options)
            }
            public override onUpdate = (options: ParameterUpdateOptions) => {
                updates.push(options)
            }
        }
        return { Method, SubOfMethod, ArrowField }
    }

    test.each(['Method', 'SubOfMethod', 'ArrowField'] as const)(
        'a ParticleClass override (%s) of onInit / onUpdate is called with the same options as before: no listState',
        (kind) => {
            const inits: ParameterInitOptions[] = []
            const updates: ParameterUpdateOptions[] = []
            const emitter = createTestAnimation({
                ParticleClass: overrides(inits, updates)[kind],
                emission: { count: 2 },
                particles: { texture, lifetime: 10 },
            })

            emitter.playback.start(true)
            emitter.playback.update(100)

            expect(inits).toHaveLength(2)
            expect(Object.keys(inits[0]).sort()).toEqual(['emitter', 'particle', 'rng'])
            expect(updates).toHaveLength(2)
            expect(updates[0]).not.toBe(updates[1])
            expect(Object.keys(updates[0]).sort()).toEqual(['elapsedSec', 'emitter', 'particle', 'rng'])
            expect(updates[0].elapsedSec).toBeCloseTo(0.1, 9)
            emitter.playback.destroy()
        },
    )
})
