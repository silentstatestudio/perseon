import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { animation, emitter, layer, type LayerSpec } from '../../characterization/fixtures'
import { describeAllocation, settledGrowth } from '../../testSupport/allocation'
import { SimulationOnlyRenderer } from '../../testSupport/SimulationOnlyRenderer'
import { FakeTicker } from '../testing'
import type {
    IParticleGroup,
    IParticleGroupOptions,
    IParticleVisualState,
    IRenderNode,
    IRenderRootNode,
    IRenderer,
    ITextureRef,
} from '../rendering'
import type { ParticleAnimationOptions, ParticleLimitStrategy, PerseonEvent } from '../types'
import { PerseonAnimation } from './PerseonAnimation'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * What a step does to each particle, now that particles are born at their own instant inside it. What these
 * tests SUPPOSE is the following declaration:
 *
 *  - A particle born inside a step is born with an age: the part of the step left after its instant. It moves
 *    for that age only, so the births of a step are spread over the whole step and nobody is born a whole step
 *    old. Particles that die by age or by a kill region do it in the step in which they cross the line, and a
 *    group the host draws never holds one that has lived its whole life or sits inside a kill region.
 *  - The steps of a particle are: the live ones first (they move, and those that are over their life or inside
 *    a region die), then the births (each one moves for its age and is checked the same way), then one sync.
 *    So the events of the deaths of the live particles come before the events of the births of that step.
 *  - The live particles move during the start delay as well.
 *  - A full limit makes room with the deaths of the same step: the population holds at its maximum.
 *  - The warm-up is the same path as a step, so the population it leaves is spread over its ages.
 *  - How many particles are alive does not depend on how the time is cut into steps.
 */

const WORLD = { name: 'world' }
const FRAME_MS = 1000 / 60

let warn: MockInstance
let animations: PerseonAnimation[] = []
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    animations.forEach((anim) => anim.destroy())
    animations = []
    warn.mockRestore()
})

// ── Rig ─────────────────────────────────────────────────────────────────────

/** What a drawn particle shows to the host. */
interface Drawn {
    x: number
    y: number
    currentLife: number
    lifetime: number
}

/** A group of the host's own: it keeps what it is given and tells what it holds at every sync. */
class HostGroup implements IParticleGroup {
    public visible = true
    public readonly held: IParticleVisualState[] = []
    constructor(protected readonly _onSync: (held: readonly Drawn[]) => void) {}
    get size(): number {
        return this.held.length
    }
    addParticle(particle: IParticleVisualState, index: number): void {
        this.held.splice(index, 0, particle)
    }
    removeParticle(particle: IParticleVisualState): void {
        const at = this.held.indexOf(particle)
        if (at >= 0) this.held.splice(at, 1)
    }
    removeAll(): void {
        this.held.length = 0
    }
    syncFrame(): void {
        this._onSync(this.held as unknown as readonly Drawn[])
    }
    destroy(): void {
        this.held.length = 0
    }
}

class HostNode implements IRenderRootNode {
    public visible = true
    public x = 0
    public y = 0
    public readonly hostDestroyed = false
    constructor(protected readonly _onSync: (held: readonly Drawn[]) => void) {}
    mount(): void {}
    unmount(): void {}
    createChildNode(): IRenderNode {
        return new HostNode(this._onSync)
    }
    createParticleGroup(_options: IParticleGroupOptions): IParticleGroup {
        return new HostGroup(this._onSync)
    }
    setGroupIndex(): void {}
    destroyParticleGroup(group: IParticleGroup): void {
        group.destroy()
    }
    destroy(): void {}
}

class HostRenderer implements IRenderer {
    constructor(protected readonly _onSync: (held: readonly Drawn[]) => void) {}
    createRootNode(): IRenderRootNode {
        return new HostNode(this._onSync)
    }
    resolveTexture(): ITextureRef {
        return { width: 1, height: 1 }
    }
    clearTextureCache(): void {}
    destroy(): void {}
}

interface Rig {
    anim: PerseonAnimation
    playback: PerseonPlayback
    /** Steps taken so far. */
    steps: number
    /** What every particle the host's group held at each sync, in order. */
    syncs: { step: number; held: Drawn[] }[]
    /** The events heard, in order, with the step they came in. */
    events: { name: string; step: number; x: number; y: number; life: number }[]
    run: (ms: number, count?: number) => void
}

/** Builds the animation, lists to its events, and takes the host's own group when `host` is true. */
const rigOf = (config: ParticleAnimationOptions, options: { host?: boolean; listen?: string[] } = {}): Rig => {
    const { host = true, listen = [] } = options
    const rig = {
        steps: 0,
        syncs: [] as Rig['syncs'],
        events: [] as Rig['events'],
    } as Rig
    const onSync = (held: readonly Drawn[]) => {
        rig.syncs.push({
            step: rig.steps,
            held: held.map(({ x, y, currentLife, lifetime }) => ({ x, y, currentLife, lifetime })),
        })
    }
    rig.anim = new PerseonAnimation(
        config,
        host ? new HostRenderer(onSync) : new SimulationOnlyRenderer(),
        new FakeTicker(),
    )
    animations.push(rig.anim)
    rig.playback = rig.anim.play({ parent: WORLD })
    for (const name of listen) {
        rig.playback.on(name, (event: PerseonEvent) => {
            const snapshot = event.particle
            rig.events.push({
                name,
                step: rig.steps,
                x: snapshot?.x ?? NaN,
                y: snapshot?.y ?? NaN,
                life: snapshot?.currentLife ?? NaN,
            })
        })
    }
    rig.run = (ms, count = 1) => {
        for (let i = 0; i < count; i++) {
            rig.steps += 1
            rig.playback.update(ms)
        }
    }
    return rig
}

const particlesOf = (rig: Rig) => rig.playback.instance.emitters[0].particles

const seeded = (seed: number): (() => number) => {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = state
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

/** Steps of 4 to 50 ms from a seeded generator. */
const irregularSteps = (seed: number, count: number): number[] => {
    const next = seeded(seed)
    return Array.from({ length: count }, () => 4 + next() * 46)
}

const BORN_AND_GONE = { born: { particleTrigger: 'onSpawn' as const }, gone: { particleTrigger: 'onDeath' as const } }

// ── 21. Memory ──────────────────────────────────────────────────────────────
// First in the file: how many numbers the engine boxes depends on what the process has already compiled.

describeAllocation('births and deaths without a pause', () => {
    const FRAMES = 3_000
    /** Particles born (and dying) a frame: 600 a second at 60 steps a second. */
    const PER_FRAME = 10

    const churning = (): ParticleAnimationOptions =>
        animation({
            performance: { maxUpdateRate: 60 },
            randomness: { seed: 3 },
            emitters: [
                emitter({
                    id: 'a',
                    emission: { rate: PER_FRAME * 60 },
                    capacity: { maxAlive: 200 },
                    particles: layer({
                        lifetime: 0.1,
                        kinetics: { position: { x: 5, y: 5 }, velocity: { angle: 1, magnitude: 50 } },
                        scale: { value: 1 },
                        rotation: { value: 1 },
                    }),
                }),
            ],
        })

    /** Bytes a frame grows the heap by, once settled, and the live count that shows the path was the one asked for. */
    const perFrame = (config: ParticleAnimationOptions, limit: number) => {
        const anim = new PerseonAnimation(config, new SimulationOnlyRenderer(), new FakeTicker())
        const playback = anim.play({ parent: WORLD })
        const update = playback.instance.update.bind(playback.instance)
        const run = () => {
            for (let i = 0; i < FRAMES; i++) update(FRAME_MS)
        }
        const growth = settledGrowth(run, limit * FRAMES) / FRAMES
        const alive = playback.instance.emitters[0].numberOfParticles
        anim.destroy()
        return { growth, alive }
    }

    // The same limit the births of a step of the neighbouring tests use: a step is a few boxed numbers across
    // calls (35 to 60 B), and a birth, with its own age and its advance, must add nothing to that. Only values that
    // draw nothing are measured here: with drawn values, what the earlier tests of this file leave compiled boxes
    // a number in every particle's update, whatever the engine, and that scene is watched in `playbackSeeds.test.ts`.
    test(`${FRAMES} frames of ${PER_FRAME} births and ${PER_FRAME} deaths, with values that draw nothing, allocate nothing per birth`, () => {
        const BOUND = 64
        const { growth, alive } = perFrame(churning(), BOUND)
        expect(alive).toBeGreaterThan(20)
        expect(growth).toBeLessThan(BOUND)
    })
})

// ── 11. Age and position at birth ───────────────────────────────────────────

describe('a particle born inside a step is as old as the part of the step left to it', () => {
    const ORIGIN = { x: 50, y: 20 }
    const SPEED = 100

    const scene = (): ParticleAnimationOptions =>
        animation({
            performance: { maxUpdateRate: 1000 },
            randomness: { seed: 9 },
            emitters: [
                emitter({
                    id: 'a',
                    emission: { rate: 200 },
                    capacity: { maxAlive: 10_000 },
                    particles: layer({
                        lifetime: 100,
                        kinetics: { position: ORIGIN, velocity: { angle: 0, magnitude: SPEED } },
                    }),
                }),
            ],
        })

    /** Runs `stepsMs` and, after each, hands over the particles that did not exist before it. */
    const eachStep = (stepsMs: readonly number[], check: (fresh: Drawn[], dt: number) => void) => {
        const rig = rigOf(scene(), { host: false })
        let known = new Set<unknown>()
        for (const ms of stepsMs) {
            rig.run(ms)
            const now = [...particlesOf(rig)]
            const fresh = now.filter((particle) => !known.has(particle))
            known = new Set(now)
            check(fresh as unknown as Drawn[], ms / 1000)
        }
    }

    test.each([
        ['30 steps a second', Array.from({ length: 60 }, () => 1000 / 30)],
        ['irregular steps', irregularSteps(3, 80)],
    ])('%s: age between 0 and the step, and the position of having moved for that age only', (_name, steps) => {
        const ages: number[] = []
        const shares: number[] = []
        eachStep(steps, (fresh, dt) => {
            for (const particle of fresh) {
                expect(particle.currentLife).toBeGreaterThanOrEqual(-1e-12)
                expect(particle.currentLife).toBeLessThanOrEqual(dt + 1e-12)
                expect(Math.abs(particle.x - (ORIGIN.x + SPEED * particle.currentLife))).toBeLessThan(1e-6)
                expect(Math.abs(particle.y - ORIGIN.y)).toBeLessThan(1e-6)
                ages.push(particle.currentLife)
                shares.push(particle.currentLife / dt)
            }
        })
        expect(ages.length).toBeGreaterThan(100)
        // Not born a whole step old: most of them are younger than the step by a clear margin.
        const wholeStep = shares.filter((share) => share > 1 - 1e-6).length
        expect(wholeStep / shares.length).toBeLessThan(0.3)
        // Spread over the step: on average, half of it.
        const mean = shares.reduce((sum, share) => sum + share, 0) / shares.length
        expect(mean).toBeGreaterThan(0.35)
        expect(mean).toBeLessThan(0.65)
    })
})

// ── 12 and 13. No rings, and a population that does not depend on the steps ─

describe('the distance from the emitter at a constant velocity', () => {
    const RATE = 5000
    // Half a second plus 30 µs: no birth falls on the line between alive and dead, in any way of cutting the time.
    const LIFE = 0.50003
    const SPEED = 200

    const ringScene = (): ParticleAnimationOptions =>
        animation({
            performance: { maxUpdateRate: 1000 },
            randomness: { seed: 4 },
            emitters: [
                emitter({
                    id: 'a',
                    emission: { rate: RATE },
                    capacity: { maxAlive: 10_000 },
                    particles: layer({
                        lifetime: LIFE,
                        kinetics: { position: { x: 0, y: 0 }, velocity: { angle: 0, magnitude: SPEED } },
                    }),
                }),
            ],
        })

    const afterOneSecond = (hz: number): Rig => {
        const rig = rigOf(ringScene(), { host: false })
        rig.run(1000 / hz, hz)
        return rig
    }

    test('60 steps a second, a second in: no empty bar of 0.5 px between the emitter and the farthest particle', () => {
        const rig = afterOneSecond(60)
        const alive = [...particlesOf(rig)]
        expect(alive.length).toBeGreaterThan(2000)
        const bars = new Map<number, number>()
        let nearest = Infinity
        let farthest = -Infinity
        for (const particle of alive) {
            const bar = Math.floor(particle.x / 0.5)
            bars.set(bar, (bars.get(bar) ?? 0) + 1)
            nearest = Math.min(nearest, particle.x)
            farthest = Math.max(farthest, particle.x)
        }
        // They fill the span they should: half a second at 200 px/s.
        expect(farthest - nearest).toBeGreaterThan(95)
        const first = Math.floor(nearest / 0.5)
        const last = Math.floor(farthest / 0.5)
        let empty = 0
        for (let bar = first; bar <= last; bar++) if (!bars.has(bar)) empty += 1
        expect(empty).toBe(0)
    })

    test('the live ones have about as many different ages as there are live ones, not as many as there were steps', () => {
        const rig = afterOneSecond(60)
        const alive = [...particlesOf(rig)]
        const ages = new Set(alive.map((particle) => Math.round(particle.currentLife * 1e9)))
        expect(ages.size).toBeGreaterThan(alive.length * 0.9)
        expect(ages.size).toBeGreaterThan(200)
    })

    test('the same scene at 30, 60 and 144 steps a second has the same number alive, give or take the edge', () => {
        const counts = [30, 60, 144].map((hz) => afterOneSecond(hz).playback.instance.numberOfParticles)
        for (const count of counts) {
            // 5000 a second for half a second.
            expect(count).toBeGreaterThanOrEqual(2499)
            expect(count).toBeLessThanOrEqual(2502)
        }
        expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1)
    })
})

// ── 14. Nothing is drawn past its life ──────────────────────────────────────

describe('a group of the host’s own never holds a particle that has lived its whole life', () => {
    const lifetimes: [string, LayerSpec['lifetime']][] = [
        ['a random life', { min: 0.01, max: 0.2 }],
        ['a life that is a whole number of steps', 1 / 30],
        ['a life shorter than a step', 0.005],
    ]

    test.each(lifetimes)('%s', (_name, lifetime) => {
        const rig = rigOf(
            animation({
                performance: { maxUpdateRate: 1000 },
                randomness: { seed: 8 },
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 3000 },
                        capacity: { maxAlive: 10_000 },
                        particles: layer({
                            lifetime,
                            kinetics: { position: { x: 0, y: 0 }, velocity: { angle: 0, magnitude: 100 } },
                        }),
                    }),
                ],
            }),
        )
        rig.run(FRAME_MS, 120)
        expect(rig.syncs).toHaveLength(120)
        let drawn = 0
        for (const { held } of rig.syncs) {
            for (const particle of held) {
                drawn += 1
                expect(particle.currentLife).toBeLessThan(particle.lifetime)
            }
        }
        expect(drawn).toBeGreaterThan(0)
    })
})

// ── 15. A life shorter than a step ──────────────────────────────────────────

describe('particles that live less than a step', () => {
    test('they are born and die with their events in that order, and most are never drawn', () => {
        const rig = rigOf(
            animation({
                performance: { maxUpdateRate: 1000 },
                randomness: { seed: 2 },
                events: ['born', 'gone'],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 300 },
                        capacity: { maxAlive: 1000 },
                        particles: layer({
                            // A random position tells the particles apart in the events.
                            lifetime: 0.005,
                            kinetics: { position: { x: 0, y: { min: 0, max: 90_000 } } },
                            events: BORN_AND_GONE,
                        }),
                    }),
                ],
            }),
            { listen: ['born', 'gone'] },
        )
        rig.run(1000 / 30, 60)

        const born = rig.events.filter((event) => event.name === 'born')
        const gone = rig.events.filter((event) => event.name === 'gone')
        expect(born.length).toBeGreaterThan(150)
        // Every birth is announced, and every particle that is no longer alive has died, once.
        expect(born.length).toBe(gone.length + rig.playback.instance.numberOfParticles)
        // The first thing heard about a particle is that it was born, and its death comes after that.
        const bornAt = new Map<number, number>()
        rig.events.forEach((event, at) => {
            if (event.name === 'born') bornAt.set(event.y, at)
            else expect(bornAt.get(event.y)).toBeLessThan(at)
        })
        expect(bornAt.size).toBe(born.length)

        // Few of them are ever drawn: only those left with less than 5 ms of the step to go.
        const sightings = rig.syncs.reduce((sum, sync) => sum + sync.held.length, 0)
        expect(sightings).toBeLessThan(born.length * 0.5)
    })
})

// ── 16. A kill region ───────────────────────────────────────────────────────

describe('a region that kills', () => {
    const AREA = { center: { x: 100, y: 0 }, width: 20, height: 20 }

    test('a particle dies in the step in which it enters the region, and is never drawn inside it', () => {
        const rig = rigOf(
            animation({
                performance: { maxUpdateRate: 1000 },
                events: ['gone'],
                regions: [{ id: 'r1', area: AREA }],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { count: 1 },
                        particles: layer({
                            lifetime: 100,
                            kinetics: { position: { x: 0, y: 0 }, velocity: { angle: 0, magnitude: 100 } },
                            kill: { regionId: 'r1', behavior: 'inside' },
                            events: { gone: { particleTrigger: 'onDeath' } },
                        }),
                    }),
                ],
            }),
            { listen: ['gone'] },
        )
        rig.run(FRAME_MS, 80)
        expect(rig.events).toHaveLength(1)
        // Its box (1 px wide) first touches the area (x from 90) at x 89.5: 100 px/s at 60 steps a second
        // gets there in step 54 (88.3 px after step 53, 90 px after step 54).
        expect(rig.events[0].step).toBe(54)
        expect(rig.playback.instance.numberOfParticles).toBe(0)
        let seen = 0
        for (const { held } of rig.syncs) {
            for (const particle of held) {
                seen += 1
                expect(particle.x + 0.5).toBeLessThan(AREA.center.x - AREA.width / 2)
            }
        }
        expect(seen).toBe(53)
    })

    // A tall region, so that a random y identifies each particle and no particle misses it by its height.
    const TALL = { center: { x: 100, y: 45_000 }, width: 20, height: 100_000 }

    const regionScene = (x: number, speed: number, rate: number): ParticleAnimationOptions =>
        animation({
            performance: { maxUpdateRate: 1000 },
            randomness: { seed: 6 },
            events: ['born', 'entered', 'gone'],
            regions: [{ id: 'r1', area: TALL }],
            emitters: [
                emitter({
                    id: 'a',
                    emission: { rate },
                    capacity: { maxAlive: 10_000 },
                    particles: layer({
                        lifetime: 100,
                        kinetics: {
                            position: { x, y: { min: 0, max: 90_000 } },
                            velocity: { angle: 0, magnitude: speed },
                        },
                        kill: { regionId: 'r1', behavior: 'inside' },
                        events: {
                            born: { particleTrigger: 'onSpawn' },
                            entered: { particleTrigger: 'onRegionEnter' },
                            gone: { particleTrigger: 'onDeath' },
                        },
                    }),
                }),
            ],
        })

    /** For each particle, the position in the heard events of its three announcements. */
    const sequences = (rig: Rig) => {
        const heard = new Map<number, Record<string, number[]>>()
        rig.events.forEach((event, at) => {
            const entry = heard.get(event.y) ?? {}
            ;(entry[event.name] ??= []).push(at)
            heard.set(event.y, entry)
        })
        return heard
    }

    test('born inside the region: born, then death at once (being born inside is not an entry), and never drawn', () => {
        const rig = rigOf(regionScene(100, 0, 600), { listen: ['born', 'entered', 'gone'] })
        rig.run(1000 / 30, 20)
        const heard = sequences(rig)
        expect(heard.size).toBeGreaterThan(200)
        for (const entry of heard.values()) {
            expect(entry.born).toHaveLength(1)
            expect(entry.entered).toBeUndefined()
            expect(entry.gone).toHaveLength(1)
            expect(entry.born[0]).toBeLessThan(entry.gone[0])
        }
        expect(rig.playback.instance.numberOfParticles).toBe(0)
        expect(rig.syncs.every((sync) => sync.held.length === 0)).toBe(true)
    })

    test('born outside and entering the region in its first advance: the same announcements, in the same step', () => {
        // 3000 px/s: a particle born with more than about 30 ms of the step left has reached the region.
        const rig = rigOf(regionScene(0, 3000, 600), { listen: ['born', 'entered', 'gone'] })
        rig.run(1000 / 30, 3)
        const heard = sequences(rig)
        const stepOf = (at: number) => rig.events[at].step
        let diedAtBirth = 0
        for (const entry of heard.values()) {
            expect(entry.born).toHaveLength(1)
            // It enters the region and dies, or it does neither.
            expect(entry.entered?.length ?? 0).toBe(entry.gone?.length ?? 0)
            if (entry.gone === undefined) continue
            expect(entry.born[0]).toBeLessThan(entry.entered[0])
            expect(entry.entered[0]).toBeLessThan(entry.gone[0])
            if (stepOf(entry.born[0]) === stepOf(entry.gone[0])) diedAtBirth += 1
        }
        expect(diedAtBirth).toBeGreaterThan(5)
        // Nobody is drawn inside the region at any sync (one that jumped clean over it is not inside).
        for (const { held } of rig.syncs) {
            for (const particle of held) expect(particle.x + 0.5 >= 90 && particle.x - 0.5 <= 110).toBe(false)
        }
    })
})

// ── 17. The order inside a step ─────────────────────────────────────────────

describe('inside a step', () => {
    test('the deaths of the live particles are announced before the births of that step', () => {
        const rig = rigOf(
            animation({
                performance: { maxUpdateRate: 1000 },
                randomness: { seed: 1 },
                events: ['born', 'gone'],
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 200 },
                        capacity: { maxAlive: 1000 },
                        particles: layer({ lifetime: 0.1, events: BORN_AND_GONE }),
                    }),
                ],
            }),
            { listen: ['born', 'gone'] },
        )
        rig.run(FRAME_MS, 120)
        let stepsWithBoth = 0
        for (let step = 1; step <= 120; step++) {
            const inStep = rig.events.filter((event) => event.step === step)
            const firstBorn = inStep.findIndex((event) => event.name === 'born')
            let lastGone = -1
            inStep.forEach((event, at) => {
                if (event.name === 'gone') lastGone = at
            })
            if (firstBorn < 0 || lastGone < 0) continue
            stepsWithBoth += 1
            expect(lastGone).toBeLessThan(firstBorn)
        }
        expect(stepsWithBoth).toBeGreaterThan(40)
    })
})

// ── 18. The live ones move during the start delay ───────────────────────────

describe('a minimum of live particles during the start delay', () => {
    test('they move in every step, by the step alone', () => {
        const rig = rigOf(
            animation({
                performance: { maxUpdateRate: 1000 },
                randomness: { seed: 3 },
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 50 },
                        capacity: { maxAlive: 100 },
                        initialState: { ensureAliveCount: 10 },
                        playback: { startDelay: 0.5 },
                        particles: layer({
                            lifetime: 100,
                            kinetics: { position: { x: 0, y: 0 }, velocity: { angle: 0, magnitude: 100 } },
                        }),
                    }),
                ],
            }),
            { host: false },
        )
        expect(rig.playback.instance.numberOfParticles).toBe(10)
        let before = particlesOf(rig).map((particle) => particle.x)
        for (let step = 0; step < 10; step++) {
            rig.run(FRAME_MS)
            const after = particlesOf(rig).map((particle) => particle.x)
            expect(after).toHaveLength(10)
            // Well inside the delay of 0.5 s: nothing new is born, and everything moved.
            for (let i = 0; i < after.length; i++) expect(Math.abs(after[i] - before[i] - 100 / 60)).toBeLessThan(1e-6)
            before = after
        }
    })
})

// ── 19. A full limit ────────────────────────────────────────────────────────

describe('a full limit', () => {
    const STRATEGIES: ParticleLimitStrategy[] = ['preventNew', 'killOldest', 'killRandom']
    const MAX = 50

    const full = (limitStrategy: ParticleLimitStrategy, life: number, rate = 10_000): ParticleAnimationOptions =>
        animation({
            performance: { maxUpdateRate: 1000 },
            randomness: { seed: 12 },
            events: ['gone'],
            emitters: [
                emitter({
                    id: 'a',
                    emission: { rate },
                    capacity: { maxAlive: MAX, limitStrategy },
                    particles: layer({ lifetime: life, events: { gone: { particleTrigger: 'onDeath' } } }),
                }),
            ],
        })

    test.each(STRATEGIES)(
        '%s: the deaths of a step leave room for its births, so the population holds at its maximum',
        (strategy) => {
            const rig = rigOf(full(strategy, 0.2), { host: false })
            const counts: number[] = []
            for (let step = 0; step < 120; step++) {
                rig.run(FRAME_MS)
                counts.push(rig.playback.instance.numberOfParticles)
            }
            // From 0.5 s on, long after the limit filled up and the first lives ended.
            expect(counts.slice(30).every((count) => count === MAX)).toBe(true)
        },
    )

    test('killOldest evicts the particle with the greatest age', () => {
        const rig = rigOf(full('killOldest', 100, 2000), { host: false })
        const checked: boolean[] = []
        rig.playback.on('gone', (event) => {
            const evicted = event.particle?.currentLife ?? NaN
            const oldestAlive = Math.max(...particlesOf(rig).map((particle) => particle.currentLife))
            checked.push(evicted >= oldestAlive - 1e-9)
        })
        rig.run(FRAME_MS, 40)
        expect(checked.length).toBeGreaterThan(100)
        expect(checked.every(Boolean)).toBe(true)
    })
})

// ── 20. The warm-up ─────────────────────────────────────────────────────────

describe('the warm-up', () => {
    const base = (simulateTime: number | undefined, maxUpdateRate: number): ParticleAnimationOptions =>
        animation({
            performance: { maxUpdateRate },
            randomness: { seed: 7 },
            emitters: [
                emitter({
                    id: 'a',
                    emission: { rate: 100 },
                    capacity: { maxAlive: 1000 },
                    ...(simulateTime === undefined ? {} : { initialState: { simulateTime } }),
                    particles: layer({ lifetime: 100 }),
                }),
            ],
        })

    const agesOf = (rig: Rig): number[] =>
        particlesOf(rig)
            .map((particle) => particle.currentLife)
            .sort((a, b) => a - b)

    test('a second at 100 a second leaves 100 particles spread over their ages, not in layers of a step', () => {
        const rig = rigOf(base(1, 60), { host: false })
        const ages = agesOf(rig)
        // Born at 0, 0.01 … 0.99 (and perhaps at 1.0 itself, with no age).
        expect(ages.length).toBeGreaterThanOrEqual(100)
        expect(ages.length).toBeLessThanOrEqual(101)
        const distinct = new Set(ages.map((age) => Math.round(age * 1e9)))
        expect(distinct.size).toBe(ages.length)
        for (let i = 1; i < ages.length; i++) expect(Math.abs(ages[i] - ages[i - 1] - 0.01)).toBeLessThan(1e-6)
        expect(ages[ages.length - 1]).toBeLessThanOrEqual(1 + 1e-6)
    })

    test('it is the same as having given the same steps by hand', () => {
        const warm = agesOf(rigOf(base(1, 60), { host: false }))
        const byHand = rigOf(base(undefined, 1000), { host: false })
        byHand.run(FRAME_MS, 60)
        const manual = agesOf(byHand)
        expect(manual.length).toBe(warm.length)
        for (let i = 0; i < warm.length; i++) expect(Math.abs(warm[i] - manual[i])).toBeLessThan(1e-6)
    })
})

describe('an emitter with an update rate of its own, under the animation', () => {
    test('after a warm-up its births fall on their instants, as if it were stepped alone', () => {
        const rig = rigOf(
            animation({
                performance: { maxUpdateRate: 60 },
                randomness: { seed: 7 },
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 100 },
                        performance: { maxUpdateRate: 20 },
                        capacity: { maxAlive: 1000 },
                        initialState: { simulateTime: 1 },
                        particles: layer({ lifetime: 100 }),
                    }),
                ],
            }),
            { host: false },
        )
        const ages = particlesOf(rig)
            .map((particle) => particle.currentLife)
            .sort((a, b) => a - b)
        // Born at 0, 0.01 … 0.99 (and perhaps at 1.0 itself): a gap of 0.01 s between neighbours, not layers of
        // the emitter's 50 ms step.
        expect(ages.length).toBeGreaterThanOrEqual(100)
        expect(ages.length).toBeLessThanOrEqual(101)
        for (let i = 1; i < ages.length; i++) expect(Math.abs(ages[i] - ages[i - 1] - 0.01)).toBeLessThan(1e-6)
        expect(ages[ages.length - 1]).toBeLessThanOrEqual(1 + 1e-6)
    })
})
