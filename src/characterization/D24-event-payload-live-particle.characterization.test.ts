// D24-event-payload-live-particle.characterization.test.ts — D24 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Status } from './harness'
import { animation, emitter, layer } from './fixtures'
import { subscribe } from './surface'
import type { ParticleSnapshot, PerseonEvent } from '../core/types'

export const status: Status = 'changed'

// One particle of 0.1 s moving at 100 px/s along +x, announcing its birth and its death.
const config = () =>
    animation({
        events: ['born', 'gone'],
        emitters: [
            emitter({
                emission: { count: 1 },
                particles: layer({
                    lifetime: 0.1,
                    kinetics: { velocity: { angle: 0, magnitude: 100 } },
                    events: { born: { particleTrigger: 'onSpawn' }, gone: { particleTrigger: 'onDeath' } },
                }),
            }),
        ],
    })

const SNAPSHOT_FIELDS = [
    'alpha',
    'currentLife',
    'lifetime',
    'parentX',
    'parentY',
    'rotation',
    'scaleX',
    'scaleY',
    'tint',
    'velocityX',
    'velocityY',
    'x',
    'y',
]

const snapshotOf = (event: PerseonEvent): ParticleSnapshot => {
    expect(event.particle).toBeDefined()
    return event.particle as ParticleSnapshot
}

describe('[D24] the payload of a particle event is a copy of the particle', () => {
    beforeEach(() => expect.hasAssertions())

    test('[D24] onSpawn hands out a copy that is not the object the render group holds', () => {
        const stage = createStage(config())
        const playback = stage.play()
        const born: PerseonEvent[] = []
        subscribe(playback, 'born', (event) => born.push(event))

        stage.pump()

        expect(born).toHaveLength(1)
        const group = stage.renderer.nodes[0].children[0].groups[0]
        expect(group.particles).toHaveLength(1)
        // formerly: `expect(group.particles[0]).toBe(born[0].particle)`, the live pooled particle.
        expect(group.particles[0]).not.toBe(born[0].particle)
        // formerly: `Object.keys(...)` and `Object.values(...)`, a plain object. Now the fields are
        // getters of its class, with no setter.
        const prototype = Object.getPrototypeOf(snapshotOf(born[0])) as object
        const getters = Object.entries(Object.getOwnPropertyDescriptors(prototype))
            .filter(([, descriptor]) => descriptor.get !== undefined)
            .map(([name]) => name)
        expect(getters.sort()).toEqual(SNAPSHOT_FIELDS)
        expect(
            SNAPSHOT_FIELDS.every((field) => typeof snapshotOf(born[0])[field as keyof ParticleSnapshot] === 'number'),
        ).toBe(true)
    })

    test('[D24] a retained payload particle keeps the values of the trigger while the simulation moves on', () => {
        const stage = createStage(config())
        const playback = stage.play()
        const born: PerseonEvent[] = []
        const xAtTrigger: number[] = []
        subscribe(playback, 'born', (event) => {
            born.push(event)
            xAtTrigger.push(snapshotOf(event).x)
        })

        stage.pump()
        const retained = snapshotOf(born[0])
        expect(retained.x).toBe(xAtTrigger[0])

        stage.pump(20, 2)
        // formerly: `expect(retained.x).toBeCloseTo(6, 6)`, the retained object moved with the simulation.
        expect(retained.x).toBe(xAtTrigger[0])
        expect(stage.snapshot().particles[0].x).toBeCloseTo(6, 6)
    })

    test('[D24] the copy delivered on death is not the one of the birth, and the pooled particle is not handed out again', () => {
        const stage = createStage(config())
        const playback = stage.play()
        const born: PerseonEvent[] = []
        const gone: PerseonEvent[] = []
        subscribe(playback, 'born', (event) => born.push(event))
        subscribe(playback, 'gone', (event) => gone.push(event))

        stage.pump(20, 12)
        expect(gone).toHaveLength(1)
        // formerly: `expect(gone[0].particle).toBe(born[0].particle)`, the same object in both payloads.
        expect(gone[0].particle).not.toBe(born[0].particle)
        expect(snapshotOf(gone[0]).lifetime).toBeCloseTo(0.1, 6)
        expect(snapshotOf(gone[0]).currentLife).toBeGreaterThanOrEqual(snapshotOf(gone[0]).lifetime)
        expect(snapshotOf(born[0]).currentLife).toBeLessThan(snapshotOf(gone[0]).currentLife)

        // The one-shot ran out and went back to the pool: the next play reuses its particle, and the copy
        // of the first life is not the object the second one reads. Returning to the pool discards
        // the listeners (D26), so the next owner subscribes.
        const next = stage.play()
        const reborn: PerseonEvent[] = []
        subscribe(next, 'born', (event) => reborn.push(event))
        stage.pump()

        expect(reborn).toHaveLength(1)
        // formerly: `expect(born[1].particle).toBe(born[0].particle)`.
        expect(reborn[0].particle).not.toBe(born[0].particle)
    })
})
