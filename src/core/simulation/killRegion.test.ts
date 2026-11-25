import { afterEach, describe, expect, test, vi } from 'vitest'
import type { Emitter } from './Emitter'
import type { PerseonPlayback } from './PerseonPlayback'
import type { ParticleLayerOptions, PerseonEvent } from '../types'
import { createTestAnimation } from '../testing'
import type { TestAnimationOptions } from '../testing'

const textureSource = '__test_texture__'

/** One tick is 20 ms, so a particle moving at 100 px/s advances 2 px per tick. */
const TICK_MS = 20

afterEach(() => {
    vi.restoreAllMocks()
})

const layer = (options: Partial<ParticleLayerOptions>): ParticleLayerOptions => ({
    texture: textureSource,
    lifetime: 10,
    ...options,
})

const createEmitter = (particles: TestAnimationOptions['particles'], rest: TestAnimationOptions = {}) =>
    createTestAnimation({ emission: { count: 1 }, ...rest, particles })

const tick = (emitter: Emitter) => emitter.playback.update(TICK_MS)

/** The handle a host holds of the animation: the one `on` and `option` are called on. */
const playbackOf = (emitter: Emitter) => emitter.playback.handle as PerseonPlayback

/**
 * Starts the emitter and runs ticks until `total` ticks have been performed. Tick 1 is the one
 * that spawns the single particle; spawning is turned off right after it.
 */
const startAndRun = (emitter: Emitter, total: number) => {
    emitter.playback.start(true)
    tick(emitter)
    emitter.spawn = false
    for (let done = 1; done < total; done++) tick(emitter)
}

// Region centered at (100, 0), 20 wide: x from 90 to 110. The fake texture is 1×1, so a
// particle's box reaches 0.5 px to each side of its position.
const regionArea = { center: { x: 100, y: 0 }, width: 20, height: 20 }

describe('region kill timing', () => {
    test('inside: a particle moving toward the region dies on the tick its box first touches the area', () => {
        const build = () =>
            createEmitter(
                layer({
                    kinetics: { position: { x: 0, y: 0 }, velocity: { angle: 0, magnitude: 100 } },
                    kill: { regionId: 'r1', behavior: 'inside' },
                }),
                { regions: [{ id: 'r1', area: regionArea }] },
            )

        // Measured on the current code: the particle is born on tick 1 and advances 2 px per tick from
        // tick 2 on, so it sits at x 90 after 45 steps. Its right edge (x + 0.5) first reaches the area's
        // left edge (x 90) at x 89.5, the position of tick 46; one tick earlier it is still clear.
        const KILL_TICK = 46

        const before = build()
        startAndRun(before, KILL_TICK - 1)
        expect(before.numberOfParticles).toBe(1)
        before.playback.destroy()

        const at = build()
        startAndRun(at, KILL_TICK)
        expect(at.numberOfParticles).toBe(0)
        at.playback.destroy()
    })

    test('outside: a particle leaving from the center lives while one corner is inside and dies once fully outside', () => {
        const build = () =>
            createEmitter(
                layer({
                    kinetics: { position: { x: 100, y: 0 }, velocity: { angle: 0, magnitude: 100 } },
                    kill: { regionId: 'r1', behavior: 'outside' },
                }),
                { regions: [{ id: 'r1', area: regionArea }] },
            )

        // Measured on the current code: the particle starts at x 100 and advances 2 px per tick from tick 2
        // on. Its left edge (x - 0.5) passes the area's right edge (x 110) at x 112, the position of
        // tick 7; at x 110 (tick 6) a corner is still inside.
        const KILL_TICK = 7

        const before = build()
        startAndRun(before, KILL_TICK - 1)
        expect(before.numberOfParticles).toBe(1)
        before.playback.destroy()

        const at = build()
        startAndRun(at, KILL_TICK)
        expect(at.numberOfParticles).toBe(0)
        at.playback.destroy()
    })
})

describe('region kill with events, layers and live changes', () => {
    test('outside: onRegionExit and onDeath arrive on the same tick, exit first', () => {
        const emitter = createEmitter(
            layer({
                kinetics: { position: { x: 100, y: 0 }, velocity: { angle: 0, magnitude: 100 } },
                kill: { regionId: 'r1', behavior: 'outside' },
                events: {
                    left: { particleTrigger: 'onRegionExit' },
                    died: { particleTrigger: 'onDeath' },
                },
            }),
            { regions: [{ id: 'r1', area: regionArea }], events: ['left', 'died'] },
        )
        const playback = playbackOf(emitter)
        const heard: { name: string; tick: number }[] = []
        let currentTick = 0
        playback.on('left', (event: PerseonEvent) => heard.push({ name: event.name, tick: currentTick }))
        playback.on('died', (event: PerseonEvent) => heard.push({ name: event.name, tick: currentTick }))

        emitter.playback.start(true)
        for (currentTick = 1; currentTick <= 10; currentTick++) {
            tick(emitter)
            emitter.spawn = false
        }

        // The particle is born on tick 1 and is gone on tick 7 (see the timing test above).
        expect(heard).toEqual([
            { name: 'left', tick: 7 },
            { name: 'died', tick: 7 },
        ])
        expect(emitter.numberOfParticles).toBe(0)

        emitter.playback.destroy()
    })

    test('two layers sharing a region and a position: only the one whose behavior matches loses its particle', () => {
        const at = { kinetics: { position: { x: 100, y: 0 } } }
        const emitter = createEmitter(
            {
                selectionMode: 'ordered',
                values: [
                    { value: layer({ ...at, kill: { regionId: 'r1', behavior: 'inside' } }) },
                    { value: layer({ ...at, kill: { regionId: 'r1', behavior: 'outside' } }) },
                ],
            },
            { emission: { count: 2 }, regions: [{ id: 'r1', area: regionArea }] },
        )

        emitter.playback.start(true)
        tick(emitter)

        // Both particles sit at the center of the area: the inside one is touching it and dies,
        // the outside one is inside and stays.
        expect(emitter.layers[0].aliveCount).toBe(0)
        expect(emitter.layers[1].aliveCount).toBe(1)
        expect(emitter.numberOfParticles).toBe(1)

        emitter.playback.destroy()
    })

    test('moving a region onto a live inside-kill particle kills it on the next tick', () => {
        const emitter = createEmitter(
            layer({
                kinetics: { position: { x: 0, y: 0 } },
                kill: { regionId: 'r1', behavior: 'inside' },
            }),
            { regions: [{ id: 'r1', area: regionArea }] },
        )

        emitter.playback.start(true)
        tick(emitter)
        emitter.spawn = false
        tick(emitter)
        expect(emitter.numberOfParticles).toBe(1)

        playbackOf(emitter)
            .option('regions.r1.area')
            .set({ center: { x: 0, y: 0 }, width: 20, height: 20 })
        expect(emitter.numberOfParticles).toBe(1)

        tick(emitter)
        expect(emitter.numberOfParticles).toBe(0)

        emitter.playback.destroy()
    })
})
