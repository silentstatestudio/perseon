import { describe, expect, test, vi } from 'vitest'
import type { Emitter } from '../simulation/Emitter'
import { ParticleItem } from '../simulation/ParticleItem'
import {
    EMITTER_EVENT_TRIGGERS,
    EMPTY_PARTICLE_EVENTS,
    PARTICLE_EVENT_TRIGGERS,
    createEmptyParticleEventsByTrigger,
    groupEmitterEventNamesByTrigger,
    groupParticleEventNamesByTrigger,
    isEmitterEventTrigger,
    isEventTrigger,
    isParticleEventTrigger,
    isValidEventName,
} from './eventTriggers'
import type { PerseonPlayback } from '../simulation/PerseonPlayback'
import type { PerseonEvent } from '../types'
import { createTestAnimation } from '../testing'
import type { TestAnimationOptions } from '../testing'
import type { ParticleLayerOptions } from '../types'

const textureSource = '__test_texture__'

type CreateEngineOptions = Omit<TestAnimationOptions, 'particles'> & {
    particle?: Partial<ParticleLayerOptions>
}

const createEngine = (options: CreateEngineOptions = {}) => {
    const { particle, ...rest } = options
    return createTestAnimation({
        ...rest,
        particles: {
            texture: textureSource,
            lifetime: 10,
            ...particle,
        } as ParticleLayerOptions,
    })
}

const tick = (engine: Emitter, deltaMS = 1000) => engine.playback.update(deltaMS)

/** The handle a host holds of the engine's playback: the one `on` is called on. */
const playbackOf = (engine: Emitter) => engine.playback.handle as PerseonPlayback

describe('event trigger guards', () => {
    test('particle triggers are recognised, emitter triggers are not', () => {
        PARTICLE_EVENT_TRIGGERS.forEach((trigger) => {
            expect(isParticleEventTrigger(trigger)).toBe(true)
            expect(isEmitterEventTrigger(trigger)).toBe(false)
            expect(isEventTrigger(trigger)).toBe(true)
        })
    })

    test('emitter triggers are recognised, particle triggers are not', () => {
        EMITTER_EVENT_TRIGGERS.forEach((trigger) => {
            expect(isEmitterEventTrigger(trigger)).toBe(true)
            expect(isParticleEventTrigger(trigger)).toBe(false)
            expect(isEventTrigger(trigger)).toBe(true)
        })
    })

    test('unknown values are not triggers', () => {
        ;['onWhatever', '', null, undefined, 3, {}].forEach((value) => {
            expect(isEventTrigger(value)).toBe(false)
        })
    })

    test('an event name must be a non-blank string', () => {
        expect(isValidEventName('hit')).toBe(true)
        expect(isValidEventName(' hit ')).toBe(true)
        ;['', '   ', null, undefined, 7, {}].forEach((value) => {
            expect(isValidEventName(value)).toBe(false)
        })
    })
})

describe('grouping bindings by trigger', () => {
    test('an undefined binding map yields every trigger, all empty', () => {
        expect(groupParticleEventNamesByTrigger(undefined)).toEqual({
            onSpawn: [],
            onDeath: [],
            onRegionEnter: [],
            onRegionExit: [],
        })
        expect(groupEmitterEventNamesByTrigger(undefined)).toEqual({ onEmitStart: [], onEmitStop: [], onFinished: [] })
    })

    test('names are grouped under their trigger', () => {
        const grouped = groupParticleEventNamesByTrigger({
            born: { particleTrigger: 'onSpawn' },
            puff: { particleTrigger: 'onDeath' },
            alsoBorn: { particleTrigger: 'onSpawn' },
        })

        expect(grouped.onSpawn).toEqual(['born', 'alsoBorn'])
        expect(grouped.onDeath).toEqual(['puff'])
        expect(grouped.onRegionEnter).toEqual([])
    })

    test('bindings with an unknown trigger or a blank name are dropped', () => {
        const grouped = groupParticleEventNamesByTrigger({
            good: { particleTrigger: 'onSpawn' },
            bad: { particleTrigger: 'onEmitStart' as never },
            '   ': { particleTrigger: 'onSpawn' },
        })

        expect(grouped.onSpawn).toEqual(['good'])
    })
})

describe('the engine event registry', () => {
    test('options.events registers names at construction', () => {
        const engine = createEngine({ events: ['hit', 'miss'] })

        expect(engine.playback.hasEvent('hit')).toBe(true)
        expect(engine.playback.hasEvent('miss')).toBe(true)
        expect(engine.playback.hasEvent('absent')).toBe(false)
        expect(engine.playback.getEventNames()).toEqual(['hit', 'miss'])

        engine.playback.destroy()
    })

    test('addEventName is idempotent and rejects blank names', () => {
        const engine = createEngine()

        engine.playback.addEventName('hit')
        engine.playback.addEventName('hit')
        engine.playback.addEventName('  ')

        expect(engine.playback.getEventNames()).toEqual(['hit'])

        engine.playback.destroy()
    })

    test('removeEventName reports whether the name was registered', () => {
        const engine = createEngine({ events: ['hit'] })

        expect(engine.playback.removeEventName('hit')).toBe(true)
        expect(engine.playback.removeEventName('hit')).toBe(false)
        expect(engine.playback.hasEvent('hit')).toBe(false)

        engine.playback.destroy()
    })
})

describe('the shared empty events group', () => {
    test('a fresh particle defaults to the shared instance', () => {
        expect(new ParticleItem().events).toBe(EMPTY_PARTICLE_EVENTS)
    })

    test('reset() rebinds to the shared instance instead of allocating a group', () => {
        // `_pool.return()` resets on every kill; building a group there would be
        // an object plus four arrays of garbage per particle, in the hot path of
        // the very pool that exists to avoid allocating. A live particle still
        // carries its compiled group (allocated once per particle TYPE); this is
        // strictly the return path.
        const item = new ParticleItem()
        item.events = createEmptyParticleEventsByTrigger() // stand in for a spawned group
        item.reset()

        expect(item.events).toBe(EMPTY_PARTICLE_EVENTS)
    })

    test('the shared group is frozen, so a stray write cannot leak across particles', () => {
        expect(Object.isFrozen(EMPTY_PARTICLE_EVENTS)).toBe(true)
        expect(Object.isFrozen(EMPTY_PARTICLE_EVENTS.onSpawn)).toBe(true)
    })

    test('createEmptyParticleEventsByTrigger still returns a fresh mutable group', () => {
        // The compiler pushes into what it gets back, so this one must not be shared.
        const a = createEmptyParticleEventsByTrigger()
        const b = createEmptyParticleEventsByTrigger()
        a.onSpawn.push('hit')

        expect(b.onSpawn).toEqual([])
        expect(EMPTY_PARTICLE_EVENTS.onSpawn).toEqual([])
    })
})

describe('destroy', () => {
    test('clears the registry and leaves the playback with no event a late call could reach', () => {
        const engine = createEngine({ events: ['hit'] })
        const pb = playbackOf(engine)
        const off = pb.on('hit', vi.fn())

        engine.playback.destroy()

        // Listeners are host closures: a destroyed engine holding them keeps whatever they captured alive.
        // The bus is not reachable: what a host sees is that the names are gone and a late `off()` is harmless.
        expect(pb.getEventNames()).toEqual([])
        expect(pb.hasEvent('hit')).toBe(false)
        expect(() => off()).not.toThrow()
    })
})

describe('emitter event triggers', () => {
    test('onEmitStart fires when emission turns on', () => {
        const engine = createEngine({
            events: ['started'],
            eventBindings: { started: { emitterTrigger: 'onEmitStart' } },
        })
        const listener = vi.fn()
        playbackOf(engine).on('started', listener)

        engine.playback.start(true)

        expect(listener).toHaveBeenCalledTimes(1)
        const event = listener.mock.calls[0][0] as PerseonEvent
        expect(event).toMatchObject({ name: 'started', trigger: 'onEmitStart' })
        expect(event.emitter).toEqual({ id: undefined, index: 0 })
        expect(event.target).toBe(engine.playback.handle)
        expect(event.layer).toBeUndefined()
        expect(event.particle).toBeUndefined()
        expect(event.regionId).toBeUndefined()

        engine.playback.destroy()
    })

    test('onEmitStop fires when emission turns off', () => {
        const engine = createEngine({
            events: ['stopped'],
            eventBindings: { stopped: { emitterTrigger: 'onEmitStop' } },
        })
        const listener = vi.fn()
        playbackOf(engine).on('stopped', listener)

        engine.playback.start(true)
        expect(listener).not.toHaveBeenCalled()

        engine.spawn = false

        expect(listener).toHaveBeenCalledTimes(1)
        expect(listener.mock.calls[0][0]).toMatchObject({ trigger: 'onEmitStop' })

        engine.playback.destroy()
    })

    test('setting spawn to its current value fires nothing', () => {
        const engine = createEngine({
            events: ['started'],
            eventBindings: { started: { emitterTrigger: 'onEmitStart' } },
        })
        const listener = vi.fn()
        playbackOf(engine).on('started', listener)

        engine.playback.start(true)
        engine.spawn = true

        expect(listener).toHaveBeenCalledTimes(1)

        engine.playback.destroy()
    })
})

/**
 * `onFinished` is the emitter's own end, not its emission's: it needs both that
 * no cycle can run again and that nothing it spawned is still on screen. The
 * tests below are mostly about the gap between those two — the stretch where
 * emission is over and the emitter is very much not.
 */
describe('the onFinished emitter trigger', () => {
    /** A single-shot emitter whose one particle lives a second. */
    const createFinishingEngine = () =>
        createEngine({
            events: ['done'],
            emission: { count: 1 },
            particle: { lifetime: 1, events: {} },
            eventBindings: { done: { emitterTrigger: 'onFinished' } },
        })

    test('fires once the last particle of a spent emitter has died', () => {
        const engine = createFinishingEngine()
        const listener = vi.fn()
        playbackOf(engine).on('done', listener)

        engine.playback.start(true)
        tick(engine, 100)

        // Emission is already spent — a burst of one — but its particle is
        // alive, which is exactly the state `onEmitStop` reports and this
        // trigger must not.
        expect(engine.isExhausted).toBe(true)
        expect(engine.numberOfParticles).toBe(1)
        expect(engine.isFinished).toBe(false)
        expect(listener).not.toHaveBeenCalled()

        // Ages the particle past its lifetime, then the frame whose kill check
        // collects it.
        tick(engine, 2000)
        tick(engine, 100)

        expect(engine.isFinished).toBe(true)
        expect(listener).toHaveBeenCalledTimes(1)
        const event = listener.mock.calls[0][0] as PerseonEvent
        expect(event).toMatchObject({ name: 'done', trigger: 'onFinished' })
        expect(event.emitter).toEqual({ id: undefined, index: 0 })
        expect(event.target).toBe(engine.playback.handle)
        expect(event.particle).toBeUndefined()

        engine.playback.destroy()
    })

    test('fires once, not on every frame after the end', () => {
        const engine = createFinishingEngine()
        const listener = vi.fn()
        playbackOf(engine).on('done', listener)

        engine.playback.start(true)
        tick(engine, 100)
        tick(engine, 2000)
        for (let frame = 0; frame < 5; frame++) tick(engine, 100)

        expect(listener).toHaveBeenCalledTimes(1)

        engine.playback.destroy()
    })

    // Warm-up runs `update` like any other frame, so a pre-roll longer than a
    // short burst would spend this edge before the animation had drawn anything
    // — delivered at load, and never again.
    test('a burst that ends inside the warm-up reports it on the first real frame', () => {
        const engine = createEngine({
            events: ['done'],
            emission: { count: 1 },
            particle: { lifetime: 0.2, events: {} },
            initialState: { simulateTime: 2 },
            eventBindings: { done: { emitterTrigger: 'onFinished' } },
        })
        const listener = vi.fn()
        playbackOf(engine).on('done', listener)

        // `start` runs the whole warm-up before it returns, and the burst is
        // long over by the end of it.
        engine.playback.start(true)
        expect(engine.isFinished).toBe(true)
        expect(listener).not.toHaveBeenCalled()

        tick(engine, 100)
        expect(listener).toHaveBeenCalledTimes(1)

        // And still exactly once: holding the edge back does not duplicate it.
        tick(engine, 100)
        expect(listener).toHaveBeenCalledTimes(1)

        engine.playback.destroy()
    })

    test('an emitter with an endless cycle never finishes', () => {
        const engine = createEngine({
            events: ['done'],
            // A rate with no duration: it emits for as long as it is played.
            emission: { rate: 10 },
            particle: { lifetime: 1 },
            eventBindings: { done: { emitterTrigger: 'onFinished' } },
        })
        const listener = vi.fn()
        playbackOf(engine).on('done', listener)

        engine.playback.start(true)
        for (let frame = 0; frame < 10; frame++) tick(engine, 500)

        expect(engine.isExhausted).toBe(false)
        expect(listener).not.toHaveBeenCalled()

        engine.playback.destroy()
    })

    test('closing emission by hand is not finishing', () => {
        const engine = createEngine({
            events: ['done'],
            emission: { rate: 10 },
            particle: { lifetime: 1 },
            eventBindings: { done: { emitterTrigger: 'onFinished' } },
        })
        const listener = vi.fn()
        playbackOf(engine).on('done', listener)

        engine.playback.start(true)
        tick(engine, 100)
        // A host can open this again, so the emitter is closed, not spent — and
        // letting every particle die does not change that.
        engine.spawn = false
        for (let frame = 0; frame < 10; frame++) tick(engine, 500)

        expect(engine.numberOfParticles).toBe(0)
        expect(listener).not.toHaveBeenCalled()

        engine.playback.destroy()
    })

    test('re-opening a spent emitter is an end it can reach a second time', () => {
        const engine = createFinishingEngine()
        const listener = vi.fn()
        playbackOf(engine).on('done', listener)

        engine.playback.start(true)
        tick(engine, 100)
        tick(engine, 2000)
        tick(engine, 100)
        expect(listener).toHaveBeenCalledTimes(1)

        // A host re-opening the emitter arms a fresh cycle, so it is no longer
        // spent — and running that one out is a second end, not a repeat of the
        // first. A latch held until `reset()` would swallow it.
        engine.spawn = true
        tick(engine, 100)
        expect(engine.isFinished).toBe(false)

        tick(engine, 2000)
        tick(engine, 100)

        expect(engine.isFinished).toBe(true)
        expect(listener).toHaveBeenCalledTimes(2)

        engine.playback.destroy()
    })

    test('a start() after the end opens a new session, which can finish again', () => {
        const engine = createFinishingEngine()
        const listener = vi.fn()
        playbackOf(engine).on('done', listener)

        engine.playback.start(true)
        tick(engine, 100)
        tick(engine, 2000)
        tick(engine, 100)
        expect(listener).toHaveBeenCalledTimes(1)

        // The natural end leaves it stopped, and start() plays it again.
        engine.playback.start(true)
        tick(engine, 100)
        tick(engine, 2000)
        tick(engine, 100)

        expect(listener).toHaveBeenCalledTimes(2)

        engine.playback.destroy()
    })

    test('it fires after onEmitStop, which is the moment it is not', () => {
        const engine = createEngine({
            events: ['stopped', 'done'],
            emission: { count: 1 },
            particle: { lifetime: 1 },
            eventBindings: {
                stopped: { emitterTrigger: 'onEmitStop' },
                done: { emitterTrigger: 'onFinished' },
            },
        })
        const order: string[] = []
        playbackOf(engine).on('stopped', () => order.push('stopped'))
        playbackOf(engine).on('done', () => order.push('done'))

        engine.playback.start(true)
        tick(engine, 100)
        expect(order).toEqual(['stopped'])

        tick(engine, 2000)
        tick(engine, 100)

        expect(order).toEqual(['stopped', 'done'])

        engine.playback.destroy()
    })
})

describe('particle event triggers', () => {
    test('onSpawn fires per particle, with a copy of the particle in the payload', () => {
        const engine = createEngine({
            events: ['born'],
            emission: { count: 2 },
            particle: { events: { born: { particleTrigger: 'onSpawn' } } },
        })
        const listener = vi.fn()
        playbackOf(engine).on('born', listener)

        engine.playback.start(true)
        tick(engine)

        expect(listener).toHaveBeenCalledTimes(2)
        const event = listener.mock.calls[0][0] as PerseonEvent
        expect(event).toMatchObject({ name: 'born', trigger: 'onSpawn' })
        expect(event.emitter).toEqual({ id: undefined, index: 0 })
        expect(event.layer).toEqual({ id: undefined, index: 0 })
        expect(event.target).toBe(engine.playback.handle)
        expect(event.particle).toBeDefined()
        expect(engine.particles).not.toContain(event.particle)
        expect(event.particle?.lifetime).toBe(10)

        engine.playback.destroy()
    })

    test('onDeath fires when lifetime runs out, before the particle is pooled', () => {
        const engine = createEngine({
            events: ['gone'],
            emission: { count: 1 },
            particle: { lifetime: 1, events: { gone: { particleTrigger: 'onDeath' } } },
        })
        let lifetimeAtDeath: number | null = null
        playbackOf(engine).on('gone', (event) => {
            // The pool's `return()` resets lifetime to Infinity; reading the
            // configured value here proves we fired before the particle was pooled.
            lifetimeAtDeath = event.particle?.lifetime ?? null
        })

        engine.playback.start(true)
        tick(engine, 100)
        // The frame that pushes currentLife past lifetime only ages the particle;
        // the kill check runs at the top of the next one.
        tick(engine, 2000)
        tick(engine, 100)

        expect(engine.numberOfParticles).toBe(0)
        expect(lifetimeAtDeath).toBe(1)

        engine.playback.destroy()
    })

    test('a binding to an unregistered name is rejected at load', () => {
        expect(() =>
            createEngine({
                emission: { count: 1 },
                particle: { events: { ghost: { particleTrigger: 'onSpawn' } } },
            }),
        ).toThrow(/emitters\[0\]\.particles\.events.*ghost/)
    })

    test('removeEventName silences an already-compiled binding without recompiling', () => {
        const engine = createEngine({
            events: ['born'],
            emission: { count: 1 },
            particle: { events: { born: { particleTrigger: 'onSpawn' } } },
        })
        const listener = vi.fn()
        playbackOf(engine).on('born', listener)

        engine.playback.start(true)
        tick(engine)
        expect(listener).toHaveBeenCalledTimes(1)

        engine.playback.removeEventName('born')
        // A name that is not registered is refused by `on`.
        expect(() => playbackOf(engine).on('born', listener)).toThrow(/born/)
        tick(engine)

        expect(listener).toHaveBeenCalledTimes(1)

        engine.playback.destroy()
    })

    test('removeEventName drops the listeners of the name: registering it again does not bring them back', () => {
        const engine = createEngine({
            events: ['born'],
            emission: { rate: 1 },
            particle: { events: { born: { particleTrigger: 'onSpawn' } } },
        })
        const listener = vi.fn()
        playbackOf(engine).on('born', listener)
        engine.playback.start(true)
        tick(engine)
        // The tick right after start may hold more than one birth: what counts is that none is heard after.
        const heard = listener.mock.calls.length
        expect(heard).toBeGreaterThan(0)

        engine.playback.removeEventName('born')
        engine.playback.addEventName('born')
        tick(engine)
        tick(engine)

        expect(listener).toHaveBeenCalledTimes(heard)

        engine.playback.destroy()
    })
})

describe('region event triggers', () => {
    // Region centered at (100, 0); the fake texture is 1×1, so a particle sitting
    // at the center is fully inside and one at (0, 100) is fully outside.
    const regionArea = { center: { x: 100, y: 0 }, width: 20, height: 20 }

    test('a particle born inside its region does not report an entry', () => {
        const engine = createEngine({
            events: ['entered'],
            emission: { count: 1 },
            regions: [{ id: 'r1', area: regionArea }],
            particle: {
                kinetics: { position: { x: 100, y: 0 } },
                region: { regionId: 'r1', behavior: 'killOutside' },
                events: { entered: { particleTrigger: 'onRegionEnter' } },
            },
        })
        const listener = vi.fn()
        playbackOf(engine).on('entered', listener)

        engine.playback.start(true)
        tick(engine, 100)
        tick(engine, 100)

        expect(engine.numberOfParticles).toBe(1)
        expect(listener).not.toHaveBeenCalled()

        engine.playback.destroy()
    })

    test('crossing out fires onRegionExit once, with the region id', () => {
        const engine = createEngine({
            events: ['left'],
            emission: { count: 1 },
            regions: [{ id: 'r1', area: regionArea }],
            particle: {
                // Starts at the center, drifts right and leaves the 20-wide area.
                // killOutside, so it survives while inside — with killInside it
                // would be culled on its very first frame and never cross out.
                kinetics: { position: { x: 100, y: 0 }, velocity: { angle: 0, magnitude: 100 } },
                region: { regionId: 'r1', behavior: 'killOutside' },
                events: { left: { particleTrigger: 'onRegionExit' } },
            },
        })
        const listener = vi.fn()
        playbackOf(engine).on('left', listener)

        engine.playback.start(true)
        // 100 px/s: after ~1s it is well clear of the 20-wide area.
        tick(engine, 100)
        for (let i = 0; i < 12; i++) tick(engine, 100)

        expect(listener).toHaveBeenCalledTimes(1)
        const event = listener.mock.calls[0][0] as PerseonEvent
        expect(event).toMatchObject({ name: 'left', trigger: 'onRegionExit', regionId: 'r1' })
        expect(event.particle).toBeDefined()

        engine.playback.destroy()
    })

    test('with killInside, onRegionEnter and onDeath fire on the same frame, enter first', () => {
        const engine = createEngine({
            events: ['entered', 'died'],
            emission: { count: 1 },
            regions: [{ id: 'r1', area: regionArea }],
            particle: {
                // Starts outside, flies right into the region.
                kinetics: { position: { x: 0, y: 0 }, velocity: { angle: 0, magnitude: 100 } },
                region: { regionId: 'r1', behavior: 'killInside' },
                events: {
                    entered: { particleTrigger: 'onRegionEnter' },
                    died: { particleTrigger: 'onDeath' },
                },
            },
        })
        const order: string[] = []
        playbackOf(engine).on('entered', () => order.push('entered'))
        playbackOf(engine).on('died', () => order.push('died'))

        engine.playback.start(true)
        tick(engine, 100)
        engine.spawn = false
        // 100 px/s — after ~1s it reaches x≈100 and touches the area.
        for (let i = 0; i < 12; i++) tick(engine, 100)

        expect(order).toEqual(['entered', 'died'])
        expect(engine.numberOfParticles).toBe(0)

        engine.playback.destroy()
    })

    test('a particle with no region assigned never fires region events', () => {
        const engine = createEngine({
            events: ['entered'],
            emission: { count: 1 },
            regions: [{ id: 'r1', area: regionArea }],
            particle: {
                kinetics: { position: { x: 100, y: 0 } },
                events: { entered: { particleTrigger: 'onRegionEnter' } },
            },
        })
        const listener = vi.fn()
        playbackOf(engine).on('entered', listener)

        engine.playback.start(true)
        tick(engine, 100)
        tick(engine, 100)

        expect(listener).not.toHaveBeenCalled()

        engine.playback.destroy()
    })
})
