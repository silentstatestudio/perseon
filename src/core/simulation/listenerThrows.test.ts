import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { WORLD } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { FakeRenderer, FakeTicker } from '../testing'
import type { ParticleAnimationOptions, PerseonEvent } from '../types'
import { PerseonIntegration } from './PerseonIntegration'

/**
 * A host listener that throws must not make the same event come back on the next frame: the particle
 * is retired (death) or the crossing is written down (region) before the error leaves the loop.
 */

const BOOM = new Error('listener failed')

const rigOf = (config: ParticleAnimationOptions) => {
    const ticker = new FakeTicker()
    const perseon = new PerseonIntegration(new FakeRenderer(), ticker, 'warn')
    const created = perseon.createAnimation(config)
    return {
        perseon,
        animation: created,
        play: () => created.play({ parent: WORLD }),
        /** One 20 ms tick; the error a listener threw, if any, is handed back instead of thrown. */
        tick: (): unknown => {
            try {
                ticker.pump(20)
            } catch (error) {
                return error
            }
            return undefined
        },
    }
}

/** Fails the first time it is called, then records. Counts every call, thrown or not. */
const failsOnce = () => {
    const events: PerseonEvent[] = []
    let calls = 0
    return {
        events,
        get calls() {
            return calls
        },
        listener: (event: PerseonEvent) => {
            calls++
            events.push(event)
            if (calls === 1) throw BOOM
        },
    }
}

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

describe('onDeath listener that throws', () => {
    /** `count` particles of 0.05 s, so they all expire on the third tick. */
    const dying = (count: number): ParticleAnimationOptions =>
        animation({
            events: ['gone'],
            emitters: [
                emitter({
                    id: 'a',
                    emission: { count },
                    capacity: { maxAlive: 10 },
                    particles: layer({ lifetime: 0.05, events: { gone: { particleTrigger: 'onDeath' } } }),
                }),
            ],
        })

    test('the event comes out once and the error reaches the caller', () => {
        const rig = rigOf(dying(1))
        const spy = failsOnce()
        rig.perseon.on('gone', spy.listener)
        const pb = rig.play()

        const errors = Array.from({ length: 6 }, () => rig.tick())

        expect(errors.filter((error) => error === BOOM)).toHaveLength(1)
        expect(spy.calls).toBe(1)
        expect(pb.numberOfParticles).toBe(0)
    })

    test('the other particles of the tick are left for the next one: the throw costs them that frame, not their event', () => {
        const rig = rigOf(dying(3))
        const spy = failsOnce()
        rig.perseon.on('gone', spy.listener)
        const pb = rig.play()

        const log: { error: unknown; alive: number }[] = []
        for (let i = 0; i < 6; i++) {
            const error = rig.tick()
            log.push({ error, alive: pb.numberOfParticles })
        }

        // The tick that throws retires the particle that threw and stops the loop: the other two stay
        // live, unprocessed, and are announced once each by the following tick.
        const thrown = log.findIndex((entry) => entry.error === BOOM)
        expect(thrown).toBeGreaterThanOrEqual(0)
        expect(log[thrown].alive).toBe(2)
        expect(log[thrown + 1].alive).toBe(0)
        expect(log.filter((entry) => entry.error === BOOM)).toHaveLength(1)
        expect(spy.calls).toBe(3)
    })
})

describe('region crossing listener that throws', () => {
    const crossing = (trigger: 'onRegionEnter' | 'onRegionExit'): ParticleAnimationOptions =>
        animation({
            events: ['crossed'],
            // The particle starts at the origin and moves along +x: it either leaves a zone around the
            // origin or enters a zone ahead of it.
            regions: [
                trigger === 'onRegionExit'
                    ? { id: 'zone', area: { center: { x: 0, y: 0 }, width: 200, height: 200 } }
                    : { id: 'zone', area: { center: { x: 100, y: 0 }, width: 20, height: 20 } },
            ],
            emitters: [
                emitter({
                    id: 'a',
                    emission: { count: 1 },
                    particles: layer({
                        lifetime: 100,
                        kinetics: { velocity: { angle: 0, magnitude: 1000 } },
                        region: {
                            regionId: 'zone',
                            behavior: trigger === 'onRegionExit' ? 'killOutside' : 'killInside',
                        },
                        events: { crossed: { particleTrigger: trigger } },
                    }),
                }),
            ],
        })

    test.each(['onRegionEnter', 'onRegionExit'] as const)(
        '%s comes out once and the error reaches the caller',
        (trigger) => {
            const rig = rigOf(crossing(trigger))
            const spy = failsOnce()
            rig.perseon.on('crossed', spy.listener)
            rig.play()

            const errors = Array.from({ length: 12 }, () => rig.tick())

            expect(errors).toContain(BOOM)
            expect(spy.calls).toBe(1)
        },
    )
})
