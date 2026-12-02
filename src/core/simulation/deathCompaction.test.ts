import { describe, expect, test, vi } from 'vitest'
import { FakeRenderer, createTestAnimation } from '../testing'
import type { FakeParticleGroup } from '../testing'
import { ParticleItem } from './ParticleItem'
import type { Emitter } from './Emitter'
import type {
    ModulatableNumber,
    ParameterInitOptions,
    ParameterUpdateOptions,
    ParticleLayerOptions,
    ParticleLimitStrategy,
    ParticleSpawnStrategy,
    PerseonEvent,
} from '../types'

/**
 * Deaths leave the emitter's live list in birth order, whatever order they come in and however the
 * limit strategy makes room. What these tests SUPPOSE:
 *
 *  - `emitter.particles` is the live particles in birth order, with no gaps, and its length is
 *    `numberOfParticles`; each particle appears once, and so does each in the render groups.
 *  - A death listener is called while the dying particle is still live and counted; it is taken out
 *    right after the listener returns, even if the listener throws.
 *  - `killOldest` evicts the live particle with the highest `currentLife`; on a tie, the one born
 *    first. Hosts may rewrite `currentLife`, and the eviction follows what is written.
 *
 * Particles are told apart by their spawn x, drawn from a wide range and constant afterwards (no
 * velocity, no forces), so the events and the live list can be compared without the engine's internals.
 */

const STEP_MS = 20
const TEXTURE = '__test_texture__'

const LIMITS: readonly ParticleLimitStrategy[] = ['preventNew', 'killOldest', 'killRandom']
const INSERTIONS: readonly ParticleSpawnStrategy[] = ['back', 'front', 'random']
const COMBINATIONS = INSERTIONS.flatMap((insertion) => LIMITS.map((limit) => ({ insertion, limit })))

// ── Rig ─────────────────────────────────────────────────────────────────────

interface LogEntry {
    readonly name: 'born' | 'gone'
    /** The particle's spawn x: its identity. */
    readonly key: number
    readonly currentLife: number
    readonly lifetime: number
    readonly x: number
    readonly y: number
    readonly step: number
}

interface ModelEntry {
    readonly key: number
}

interface RigOptions {
    seed?: number
    limit?: ParticleLimitStrategy
    insertion?: ParticleSpawnStrategy
    maxAlive?: number
    rate?: number
    lifetime?: ModulatableNumber
    /** A second layer, with the same settings but `lifetime2` when given. */
    twoLayers?: boolean
    lifetime2?: ModulatableNumber
    layer?: Partial<ParticleLayerOptions>
    ParticleClass?: new () => ParticleItem
    startDelay?: number
    initialState?: { ensureAliveCount: number }
}

const createRig = (options: RigOptions = {}) => {
    const {
        seed = 1,
        limit = 'preventNew',
        insertion = 'back',
        maxAlive = 20,
        rate = 300,
        lifetime = { min: 0.05, max: 0.4 },
    } = options
    const renderer = new FakeRenderer()

    const layerOf = (life: ModulatableNumber): ParticleLayerOptions => ({
        texture: TEXTURE,
        lifetime: life,
        kinetics: { position: { x: { min: 0, max: 100_000 }, y: 0 } },
        events: { born: { particleTrigger: 'onSpawn' }, gone: { particleTrigger: 'onDeath' } },
        ...options.layer,
    })
    const emitter: Emitter = createTestAnimation({
        renderer,
        events: ['born', 'gone'],
        randomness: { seed },
        capacity: { maxAlive, limitStrategy: limit },
        emission: { rate, spawnStrategy: insertion },
        ...(options.startDelay === undefined ? {} : { playback: { startDelay: options.startDelay } }),
        ...(options.initialState === undefined ? {} : { initialState: options.initialState }),
        ...(options.ParticleClass === undefined ? {} : { ParticleClass: options.ParticleClass }),
        particles:
            options.twoLayers === true
                ? {
                      selectionMode: 'random',
                      values: [{ value: layerOf(lifetime) }, { value: layerOf(options.lifetime2 ?? lifetime) }],
                  }
                : layerOf(lifetime),
    })

    const log: LogEntry[] = []
    /** The live list as the events alone tell it: births appended, deaths removed. Never read from the emitter. */
    const model: ModelEntry[] = []
    const problems: string[] = []
    let step = 0

    const rig = {
        emitter,
        renderer,
        log,
        model,
        problems,
        /** Called inside the listener of each event; for `gone`, before the model drops the particle. */
        onEvent: undefined as ((entry: LogEntry, event: PerseonEvent) => void) | undefined,
        get step() {
            return step
        },
        get groups(): FakeParticleGroup[] {
            return renderer.groups
        },
        /** One step. */
        run() {
            step += 1
            emitter.playback.update(STEP_MS)
        },
        start() {
            emitter.playback.start(true)
        },
    }

    const listen = (name: 'born' | 'gone') =>
        emitter.playback.listen(name, (event) => {
            const snapshot = event.particle
            if (snapshot === undefined) throw new Error('a particle event without a particle')
            const entry: LogEntry = {
                name,
                key: snapshot.x,
                currentLife: snapshot.currentLife,
                lifetime: snapshot.lifetime,
                x: snapshot.x,
                y: snapshot.y,
                step,
            }
            log.push(entry)
            if (name === 'born') {
                model.push({ key: entry.key })
                rig.onEvent?.(entry, event)
                return
            }
            // The particle is retired even if the listener throws, so the model drops it either way.
            try {
                rig.onEvent?.(entry, event)
            } finally {
                const at = model.findIndex((live) => live.key === entry.key)
                if (at === -1) problems.push(`step ${step}: a death of ${entry.key}, which the model does not hold`)
                else model.splice(at, 1)
            }
        })
    listen('born')
    listen('gone')
    rig.start()
    return rig
}

type Rig = ReturnType<typeof createRig>

const rawSlots = (emitter: Emitter): unknown[] => (emitter as unknown as { _liveParticles: unknown[] })._liveParticles

/**
 * What must hold after every step: the list has no gaps (read raw, before the public getter can pack
 * it), counts what `numberOfParticles` says, holds each particle once, and every render group holds
 * exactly the particles of the list.
 */
const expectCoherent = (rig: Rig) => {
    const { emitter } = rig
    expect(rawSlots(emitter).some((slot) => slot === null || slot === undefined)).toBe(false)
    const list = emitter.particles
    expect(list.length).toBe(emitter.numberOfParticles)
    expect(new Set(list).size).toBe(list.length)

    const grouped = rig.groups.flatMap((group) => group.particles)
    expect(new Set(grouped).size).toBe(grouped.length)
    expect(grouped.length).toBe(list.length)
    const inList = new Set<unknown>(list)
    expect(grouped.every((particle) => inList.has(particle))).toBe(true)
    for (const group of rig.groups) expect(group.size).toBe(group.particles.length)
}

/** The order of the list is the one the events tell: births in order, without the dead ones. */
const expectOrderOfModel = (rig: Rig) => {
    expect(rig.emitter.particles.map((particle) => particle.x)).toEqual(rig.model.map((entry) => entry.key))
}

/** With one layer the group draws in the order the insertion strategy gives: oldest first, newest first, or any. */
const expectGroupOrder = (rig: Rig, insertion: ParticleSpawnStrategy) => {
    if (insertion === 'random') return
    const list = rig.emitter.particles
    const drawn = rig.groups[0].particles
    expect(drawn).toEqual(insertion === 'back' ? [...list] : [...list].reverse())
}

const lcg = (seed: number) => {
    let state = seed >>> 0
    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        return state / 0x1_0000_0000
    }
}

// ── 1 and 2. The list after every step ──────────────────────────────────────

describe.each(COMBINATIONS)('insertion $insertion, limit $limit: the list after every step', ({ insertion, limit }) => {
    const runs = [1, 2, 3].flatMap((seed) =>
        [100, 300].flatMap((rate) => [false, true].map((twoLayers) => ({ seed, rate, twoLayers }))),
    )

    test.each(runs)(
        'seed $seed, rate $rate, two layers $twoLayers: no gaps, one entry each, the order of the model',
        (run) => {
            const rig = createRig({ ...run, insertion, limit })
            let fullSteps = 0
            let deaths = 0
            for (let i = 0; i < 300; i++) {
                rig.run()
                expectCoherent(rig)
                expectOrderOfModel(rig)
                if (!run.twoLayers) expectGroupOrder(rig, insertion)
                if (rig.emitter.numberOfParticles === 20) fullSteps += 1
                deaths = rig.log.filter((entry) => entry.name === 'gone').length
            }
            expect(rig.problems).toEqual([])
            // The cases are real: the limit was reached again and again, and particles died.
            expect(fullSteps).toBeGreaterThan(20)
            expect(deaths).toBeGreaterThan(100)
            if (limit !== 'preventNew' && run.rate === 300) {
                const evictions = rig.log.filter((entry) => entry.name === 'gone' && entry.currentLife < entry.lifetime)
                expect(evictions.length).toBeGreaterThan(20)
            }
        },
    )
})

// ── 3. killOldest ───────────────────────────────────────────────────────────

describe('killOldest evicts the live particle that has the highest age', () => {
    /**
     * A death before its lifetime is an eviction (no region, no other way to die early). It must be the
     * live particle with the highest age and, among equals, the first of the list. The ages are read live,
     * at the eviction: the births of a step come after the live particles have advanced, and each one has
     * advanced by its own age before the next birth. Reading the list packs it, which a listener may do; the
     * choice was made before.
     */
    const watchEvictions = (rig: Rig) => {
        let evictions = 0
        rig.onEvent = (entry) => {
            if (entry.name !== 'gone' || entry.currentLife >= entry.lifetime) return
            evictions += 1
            const live = rig.emitter.particles
            let oldest = 0
            live.forEach((particle, index) => {
                if (particle.currentLife > live[oldest].currentLife) oldest = index
            })
            const expected = live[oldest]
            if (expected.x !== entry.key || expected.currentLife !== entry.currentLife) {
                rig.problems.push(
                    `step ${rig.step}: evicted age ${entry.currentLife}, expected the particle at ${oldest} with age ${expected.currentLife}`,
                )
            }
        }
        return () => evictions
    }

    const everyStep = (rig: Rig, steps: number) => {
        for (let i = 0; i < steps; i++) {
            rig.run()
            expectCoherent(rig)
            expectOrderOfModel(rig)
        }
    }

    test.each([2, 3, 8])('only the engine writes ages, limit %i: the first of the list', (maxAlive) => {
        const rig = createRig({ limit: 'killOldest', maxAlive, rate: 400, lifetime: 1000 })
        const evictions = watchEvictions(rig)
        everyStep(rig, 120)
        expect(rig.problems).toEqual([])
        expect(evictions()).toBeGreaterThan(100)
    })

    test('with natural deaths mixed in', () => {
        const rig = createRig({ limit: 'killOldest', maxAlive: 12, rate: 200, lifetime: { min: 0.05, max: 0.3 } })
        const evictions = watchEvictions(rig)
        everyStep(rig, 200)
        expect(rig.problems).toEqual([])
        expect(evictions()).toBeGreaterThan(20)
    })

    test('the layer onInit and onUpdate rewrite ages: the highest written age goes, ties to the first born', () => {
        const next = lcg(7)
        // Quantized, so that ties are common.
        const written = () => Math.floor(next() * 4) * 0.5
        const rig = createRig({
            limit: 'killOldest',
            maxAlive: 8,
            rate: 400,
            lifetime: 1000,
            layer: {
                onInit: ({ particle }: ParameterInitOptions) => {
                    particle.currentLife = written()
                },
                onUpdate: ({ particle }: ParameterUpdateOptions) => {
                    if (next() < 0.5) particle.currentLife = written()
                },
            },
        })
        const evictions = watchEvictions(rig)
        everyStep(rig, 120)
        expect(rig.problems).toEqual([])
        expect(evictions()).toBeGreaterThan(100)
    })

    test('a ParticleClass that rewrites ages: the same', () => {
        const next = lcg(11)
        const written = () => Math.floor(next() * 4) * 0.5
        class AgeWriter extends ParticleItem {
            public override onInit() {
                this.currentLife = written()
            }
            public override onUpdate() {
                if (next() < 0.5) this.currentLife = written()
            }
        }
        const rig = createRig({ limit: 'killOldest', maxAlive: 8, rate: 400, lifetime: 1000, ParticleClass: AgeWriter })
        const evictions = watchEvictions(rig)
        everyStep(rig, 120)
        expect(rig.problems).toEqual([])
        expect(evictions()).toBeGreaterThan(100)
    })

    test('after a step a listener broke off, where the ages are no longer in birth order', () => {
        // Layer one dies by age, layer two never does. The first natural death of step 30 or later
        // throws: the particles the loop had not reached are one step younger than the ones after them.
        const rig = createRig({
            limit: 'killOldest',
            maxAlive: 30,
            rate: 300,
            twoLayers: true,
            lifetime: 0.06,
            lifetime2: 1000,
        })
        const evictions = watchEvictions(rig)
        const watching = rig.onEvent
        let thrown = 0
        rig.onEvent = (entry, event) => {
            watching?.(entry, event)
            if (entry.name === 'gone' && entry.currentLife >= entry.lifetime && entry.step >= 30 && thrown < 2) {
                thrown += 1
                throw new Error('listener failed')
            }
        }
        let errors = 0
        for (let i = 0; i < 150; i++) {
            try {
                rig.run()
            } catch {
                errors += 1
            }
            expectCoherent(rig)
            expectOrderOfModel(rig)
        }
        expect(errors).toBe(2)
        expect(rig.problems).toEqual([])
        expect(evictions()).toBeGreaterThan(20)
    })
})

// ── 4. Reuse inside one step ────────────────────────────────────────────────

describe('a particle the pool reuses in the same step it was evicted in', () => {
    test.each(INSERTIONS)(
        'insertion %s: the object is in the list and the group once, at its new place',
        (insertion) => {
            const rig = createRig({ limit: 'killOldest', insertion, maxAlive: 2, rate: 500, lifetime: 1000 })
            const objects = new Set<unknown>()
            for (let i = 0; i < 60; i++) {
                rig.run()
                for (const particle of rig.emitter.particles) objects.add(particle)
                expectCoherent(rig)
                expectOrderOfModel(rig)
                if (insertion !== 'random') expectGroupOrder(rig, insertion)
                expect(rig.emitter.numberOfParticles).toBe(2)
            }
            // Ten births a step into two places: the two objects were reused over and over.
            expect(objects.size).toBe(2)
            expect(rig.log.filter((entry) => entry.name === 'born').length).toBeGreaterThan(500)
            expect(rig.problems).toEqual([])
        },
    )
})

// ── 5. A death listener that throws ─────────────────────────────────────────

describe('a death listener that throws in the middle of a step', () => {
    const BOOM = new Error('listener failed')

    const syncCalls = (rig: Rig) => rig.groups.map((group) => group.syncFrameCalls)

    /** Throws on the `nth` death, once. */
    const throwOnDeath = (rig: Rig, nth: number) => {
        let deaths = 0
        rig.onEvent = (entry) => {
            if (entry.name !== 'gone') return
            deaths += 1
            if (deaths === nth) throw BOOM
        }
    }

    const cases = [
        {
            title: 'an expiry in the particle loop',
            options: { limit: 'preventNew', maxAlive: 30, rate: 200, lifetime: { min: 0.06, max: 0.1 } },
        },
        {
            title: 'an eviction while the births are placed',
            options: { limit: 'killOldest', maxAlive: 5, rate: 300, lifetime: 1000 },
        },
    ] as const

    test.each(cases)('$title: the error leaves, and the list, the count and the groups agree', ({ options }) => {
        const rig = createRig({ ...options, twoLayers: true })
        throwOnDeath(rig, 3)

        let thrownAt = -1
        for (let i = 0; i < 80 && thrownAt === -1; i++) {
            const before = syncCalls(rig)
            try {
                rig.run()
            } catch (error) {
                expect(error).toBe(BOOM)
                thrownAt = i
                // A particle left the groups in the broken step, so every group is synced for it.
                expect(syncCalls(rig)).toEqual(before.map((calls) => calls + 1))
                expectCoherent(rig)
                expectOrderOfModel(rig)
            }
        }
        expect(thrownAt).toBeGreaterThanOrEqual(0)

        for (let i = 0; i < 60; i++) {
            const before = syncCalls(rig)
            expect(() => rig.run()).not.toThrow()
            expect(syncCalls(rig)).toEqual(before.map((calls) => calls + 1))
            expectCoherent(rig)
            expectOrderOfModel(rig)
        }
        expect(rig.problems).toEqual([])
        // Nobody is announced twice: the particle that threw was retired.
        const gone = rig.log.filter((entry) => entry.name === 'gone').map((entry) => entry.key)
        expect(new Set(gone).size).toBe(gone.length)
        expect(rig.emitter.numberOfParticles).toBeGreaterThan(0)
    })

    test('a throw on every death still leaves each step coherent', () => {
        const rig = createRig({ limit: 'killRandom', maxAlive: 10, rate: 300, lifetime: { min: 0.05, max: 0.2 } })
        rig.onEvent = (entry) => {
            if (entry.name === 'gone') throw BOOM
        }
        let errors = 0
        for (let i = 0; i < 100; i++) {
            try {
                rig.run()
            } catch (error) {
                expect(error).toBe(BOOM)
                errors += 1
            }
            expectCoherent(rig)
            expectOrderOfModel(rig)
        }
        expect(errors).toBeGreaterThan(20)
        expect(rig.problems).toEqual([])
    })
})

// ── 6. A death listener that reads the emitter ──────────────────────────────

describe('a listener that reads the live list while the step runs', () => {
    /**
     * At a death the particle is still live and counted: it leaves right after the listener (the same
     * as when the list was shifted by `splice` after the event). The list is never seen with a gap.
     */
    const readsTheList = (rig: Rig) => {
        let reads = 0
        rig.onEvent = (entry) => {
            reads += 1
            const seen = rig.emitter.particles
            if (seen.some((particle) => particle === null || particle === undefined)) {
                rig.problems.push(`step ${entry.step}: a gap in particles during a ${entry.name}`)
                return
            }
            if (rig.emitter.numberOfParticles !== rig.model.length) {
                rig.problems.push(
                    `step ${entry.step}: ${rig.emitter.numberOfParticles} alive during a ${entry.name}, expected ${rig.model.length}`,
                )
            }
            if (seen.map((particle) => particle.x).join() !== rig.model.map((live) => live.key).join()) {
                rig.problems.push(`step ${entry.step}: particles differ from the model during a ${entry.name}`)
            }
        }
        return () => reads
    }

    test.each(COMBINATIONS)(
        'insertion $insertion, limit $limit: it sees the right particles, and the run is the same as unobserved',
        ({ insertion, limit }) => {
            const options = { insertion, limit, seed: 5, rate: 250, maxAlive: 15 } as const
            const observed = createRig(options)
            const reads = readsTheList(observed)
            const control = createRig(options)
            for (let i = 0; i < 200; i++) {
                observed.run()
                control.run()
                expectCoherent(observed)
            }
            expect(observed.problems).toEqual([])
            expect(reads()).toBeGreaterThan(300)
            expect(observed.log.map((entry) => [entry.name, entry.key, entry.step])).toEqual(
                control.log.map((entry) => [entry.name, entry.key, entry.step]),
            )
            expect(observed.emitter.particles.map((particle) => [particle.x, particle.currentLife])).toEqual(
                control.emitter.particles.map((particle) => [particle.x, particle.currentLife]),
            )
        },
    )

    test('a list kept from an earlier read is whole again at the end of every step', () => {
        const rig = createRig({
            limit: 'preventNew',
            seed: 3,
            rate: 200,
            maxAlive: 40,
            lifetime: { min: 0.05, max: 0.1 },
        })
        const kept = rig.emitter.particles
        for (let i = 0; i < 100; i++) {
            rig.run()
            expect(kept.every((particle) => particle !== null)).toBe(true)
        }
    })
})

// ── 7. Operations asked from a death listener ───────────────────────────────

describe('what a death listener asks of the playback', () => {
    const streaming = (options: RigOptions = {}) =>
        createRig({ limit: 'killOldest', maxAlive: 10, rate: 200, lifetime: { min: 0.05, max: 0.15 }, ...options })

    test('stop() waits for the end of the tick, then leaves nothing alive and nothing drawn', () => {
        const rig = streaming()
        let deaths = 0
        let stopped = false
        rig.onEvent = (entry) => {
            if (entry.name !== 'gone') return
            deaths += 1
            if (deaths === 3) {
                rig.emitter.playback.stop()
                // Still running inside the listener, and the list is whole.
                stopped = !rig.emitter.playback.isRunning
            }
        }
        for (let i = 0; i < 30 && rig.emitter.playback.isRunning; i++) rig.run()
        expect(stopped).toBe(false)
        expect(rig.emitter.playback.isRunning).toBe(false)
        expect(rig.emitter.numberOfParticles).toBe(0)
        expect(rig.emitter.particles).toHaveLength(0)
        expect(rig.groups.every((group) => group.size === 0)).toBe(true)
        expectCoherent(rig)
    })

    test('reset() waits, the session begins again and the next steps are coherent', () => {
        const rig = streaming()
        let resets = 0
        rig.onEvent = (entry) => {
            if (entry.name === 'gone' && resets < 2 && entry.step > 5 * (resets + 1)) {
                resets += 1
                rig.emitter.playback.reset()
            }
        }
        for (let i = 0; i < 80; i++) {
            rig.run()
            expect(rawSlots(rig.emitter).includes(null)).toBe(false)
            expect(rig.emitter.numberOfParticles).toBe(rig.emitter.particles.length)
            const grouped = rig.groups.reduce((total, group) => total + group.size, 0)
            expect(grouped).toBe(rig.emitter.numberOfParticles)
        }
        expect(resets).toBe(2)
        expect(rig.emitter.playback.isRunning).toBe(true)
        expect(rig.emitter.numberOfParticles).toBeGreaterThan(0)
    })

    test('a reset that refills to ensureAliveCount leaves a coherent list', () => {
        const rig = streaming({ initialState: { ensureAliveCount: 6 } })
        let resets = 0
        rig.onEvent = (entry) => {
            if (entry.name === 'gone' && entry.step % 7 === 0 && resets < 5) {
                resets += 1
                rig.emitter.playback.reset()
            }
        }
        for (let i = 0; i < 80; i++) {
            rig.run()
            expect(rawSlots(rig.emitter).includes(null)).toBe(false)
            const list = rig.emitter.particles
            expect(new Set(list).size).toBe(list.length)
            expect(rig.groups.reduce((total, group) => total + group.size, 0)).toBe(list.length)
        }
        expect(resets).toBeGreaterThan(0)
    })

    test.each(LIMITS)(
        'a birth asked from the listener (limit %s) lands after the live ones and the list stays coherent',
        (limit) => {
            // A death listener that makes a particle of its own: the emitter's birth, run from where a
            // listener can reach it. With a full pool it makes room by the limit strategy, nested.
            // The seed is one under which the listener gets room for more than 3 births of its own
            // under every limit strategy, which is what the case needs to say anything.
            const rig = createRig({ limit, maxAlive: 6, rate: 60, lifetime: { min: 0.05, max: 0.15 }, seed: 6 })
            const spawn = () => (rig.emitter as unknown as { _spawnParticle(): void })._spawnParticle()
            let asked = 0
            rig.onEvent = (entry) => {
                // Only while there is room: a listener that makes the full pool evict could pick the
                // particle that is dying, which is a different case.
                if (entry.name === 'gone' && asked < 40 && rig.emitter.numberOfParticles < 6) {
                    asked += 1
                    spawn()
                }
            }
            for (let i = 0; i < 120; i++) {
                rig.run()
                expectCoherent(rig)
                expectOrderOfModel(rig)
                expect(rig.emitter.numberOfParticles).toBeLessThanOrEqual(6)
            }
            expect(asked).toBeGreaterThan(3)
            expect(rig.problems).toEqual([])
        },
    )
})

// ── 8. reset() and starting again ───────────────────────────────────────────

describe('reset() after steps with deaths', () => {
    test.each(LIMITS)('limit %s: nothing is left, and the run that follows is the first one again', (limit) => {
        const options = { limit, seed: 4, rate: 250, maxAlive: 12 } as const
        const fresh = createRig(options)
        for (let i = 0; i < 60; i++) fresh.run()

        const rig = createRig(options)
        for (let i = 0; i < 25; i++) rig.run()
        expect(rig.emitter.numberOfParticles).toBeGreaterThan(0)
        rig.emitter.playback.reset()

        expect(rig.emitter.numberOfParticles).toBe(0)
        expect(rig.emitter.particles).toHaveLength(0)
        expect(rawSlots(rig.emitter)).toHaveLength(0)
        expect(rig.groups.every((group) => group.size === 0)).toBe(true)

        // The same seed, so the same particles, deaths and evictions as the fresh emitter.
        rig.log.length = 0
        rig.model.length = 0
        for (let i = 0; i < 60; i++) {
            rig.run()
            expectCoherent(rig)
        }
        const events = (entries: readonly LogEntry[]) => entries.map((entry) => [entry.name, entry.key])
        expect(events(rig.log)).toEqual(events(fresh.log))
        expect(rig.emitter.particles.map((particle) => particle.x)).toEqual(
            fresh.emitter.particles.map((particle) => particle.x),
        )
    })

    test('after a step a listener broke off, a reset gives the first run again', () => {
        const options = {
            limit: 'killOldest',
            seed: 6,
            rate: 300,
            maxAlive: 8,
            lifetime: { min: 0.05, max: 0.2 },
        } as const
        const fresh = createRig(options)
        for (let i = 0; i < 50; i++) fresh.run()

        const rig = createRig(options)
        let thrown = false
        rig.onEvent = (entry) => {
            if (entry.name === 'gone' && !thrown && entry.step > 10) {
                thrown = true
                throw new Error('listener failed')
            }
        }
        for (let i = 0; i < 30; i++) {
            try {
                rig.run()
            } catch {
                // The step is left there; the next one goes on.
            }
        }
        expect(thrown).toBe(true)
        rig.emitter.playback.reset()
        rig.log.length = 0
        rig.model.length = 0
        for (let i = 0; i < 50; i++) rig.run()
        const events = (entries: readonly LogEntry[]) => entries.map((entry) => [entry.name, entry.key])
        expect(events(rig.log)).toEqual(events(fresh.log))
    })

    test('stop() and start() again: the pool is whole and each step coherent', () => {
        const rig = createRig({ limit: 'killOldest', maxAlive: 8, rate: 300, lifetime: { min: 0.05, max: 0.2 } })
        for (let round = 0; round < 3; round++) {
            for (let i = 0; i < 30; i++) {
                rig.run()
                expectCoherent(rig)
            }
            rig.emitter.playback.stop()
            expect(rig.emitter.numberOfParticles).toBe(0)
            expect(rig.groups.every((group) => group.size === 0)).toBe(true)
            rig.emitter.playback.start(true)
        }
    })
})

// ── 9. Determinism ──────────────────────────────────────────────────────────

describe.each(COMBINATIONS)('insertion $insertion, limit $limit: twin emitters', ({ insertion, limit }) => {
    test('the same seed gives the same particles, positions and ages, step by step', () => {
        const options = { insertion, limit, seed: 21, rate: 300, maxAlive: 20, twoLayers: true } as const
        const a = createRig(options)
        const b = createRig(options)
        const other = createRig({ ...options, seed: 22 })
        let differs = false
        for (let i = 0; i < 400; i++) {
            a.run()
            b.run()
            other.run()
            const view = (rig: Rig) =>
                rig.emitter.particles.map((particle) => [particle.x, particle.y, particle.currentLife])
            expect(view(a)).toEqual(view(b))
            if (view(a).join() !== view(other).join()) differs = true
        }
        expect(a.emitter.numberOfParticles).toBeGreaterThan(0)
        expect(a.log.length).toBe(b.log.length)
        expect(differs).toBe(true)
    })
})

// ── 6. A render group that throws while the layers are synced ───────────────

describe('a render group whose syncFrame throws', () => {
    const SYNC_FAILED = new Error('syncFrame failed')
    const LISTENER_FAILED = new Error('listener failed')

    test('the other layers are still synced, and the error leaves the step', () => {
        const rig = createRig({ twoLayers: true, limit: 'preventNew', maxAlive: 30, rate: 200, lifetime: 1000 })
        const [first, second] = rig.groups
        expect(rig.groups).toHaveLength(2)
        vi.spyOn(first, 'syncFrame').mockImplementationOnce(() => {
            throw SYNC_FAILED
        })
        const before = second.syncFrameCalls

        expect(() => rig.run()).toThrow(SYNC_FAILED)
        expect(second.syncFrameCalls).toBe(before + 1)

        // The next step runs as usual: both groups are synced again.
        const firstBefore = first.syncFrameCalls
        expect(() => rig.run()).not.toThrow()
        expect(first.syncFrameCalls).toBe(firstBefore + 1)
        expect(second.syncFrameCalls).toBe(before + 2)
    })

    test('when a death listener throws first, its error is the one that leaves the step', () => {
        const rig = createRig({ twoLayers: true, limit: 'preventNew', maxAlive: 30, rate: 200, lifetime: 0.08 })
        const [first] = rig.groups
        let armed = false
        const original = first.syncFrame.bind(first)
        vi.spyOn(first, 'syncFrame').mockImplementation(() => {
            if (armed) throw SYNC_FAILED
            original()
        })
        rig.onEvent = (entry) => {
            if (entry.name !== 'gone') return
            armed = true
            throw LISTENER_FAILED
        }

        let caught: unknown
        for (let i = 0; i < 80 && caught === undefined; i++) {
            try {
                rig.run()
            } catch (error) {
                caught = error
            }
        }
        expect(armed).toBe(true)
        expect(caught).toBe(LISTENER_FAILED)
    })
})
