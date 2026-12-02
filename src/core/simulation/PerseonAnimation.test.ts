import { afterEach, describe, expect, test, vi } from 'vitest'
import { PerseonAnimation } from './PerseonAnimation'
import { createTestEmitters, FakeRenderer } from '../testing'
import { SeededRNG } from '../utils/SeededRNG'
import type { IRenderer } from '../rendering'
import type { ParticleAnimationOptions } from '../types'

const textureSource = '__test_texture__'
const world = { name: 'world' }

/** A one-shot: two particles, both dead well inside one second. */
const oneShot = (overrides: Partial<ParticleAnimationOptions> = {}): ParticleAnimationOptions => ({
    formatVersion: 3,
    emitters: [{ id: 'a', emission: { count: 2 }, particles: { texture: textureSource, lifetime: 0.2 } }],
    ...overrides,
})

const runToCompletion = (playback: { update: (ms: number) => void }) => {
    playback.update(1000)
    playback.update(500)
}

describe('PerseonAnimation compiles once and plays many times', () => {
    test('every playback shares one compilation', () => {
        const animation = new PerseonAnimation(oneShot(), new FakeRenderer())

        const first = animation.play({ parent: world })
        const second = animation.play({ parent: world })

        // Same compiled layer object, not an equal one: this is the whole point
        // of the split, and the reason the list memory had to move out of it.
        expect(first.instance.emitters[0].layers[0].compiledParameters).toBe(
            second.instance.emitters[0].layers[0].compiledParameters,
        )
        expect(first).not.toBe(second)

        animation.destroy()
    })

    // The end-to-end property that could not be exercised before: two
    // playbacks of ONE compilation must not share a list cursor.
    test('two playbacks of one compilation keep independent ordered cursors', () => {
        const seen: Record<string, string[]> = { first: [], second: [] }
        let current: 'first' | 'second' = 'first'

        // THREE layers and TWO spawns per playback, deliberately coprime: with a
        // shared cursor the second playback would start at layer-2, and with two
        // of each the wrap would hide it.
        const layer = (index: number) => ({
            value: {
                texture: textureSource,
                lifetime: 0.2,
                onInit: () => seen[current].push(`layer-${index}`),
            },
        })

        const animation = new PerseonAnimation(
            {
                formatVersion: 3,
                emitters: [
                    {
                        id: 'a',
                        emission: { count: 2 },
                        particles: { selectionMode: 'ordered', values: [layer(0), layer(1), layer(2)] },
                    },
                ],
            },
            new FakeRenderer(),
        )

        const first = animation.play({ parent: world })
        first.update(1000)

        current = 'second'
        const second = animation.play({ parent: world })
        second.update(1000)

        expect(seen.first).toEqual(['layer-0', 'layer-1'])
        expect(seen.second).toEqual(seen.first)

        animation.destroy()
    })

    // Every play runs on the animation's seed, so a seeded animation is the same
    // on every play; `play({ seed })` picks another.
    test('every play of a seeded animation is the same, and reproducible across animations', () => {
        const lifetimes = (animation: PerseonAnimation, count: number) => {
            const seen: number[] = []
            for (let i = 0; i < count; i++) {
                const playback = animation.play({ parent: world })
                playback.update(1000)
                playback.instance.emitters[0].particles.forEach((particle) => seen.push(particle.lifetime))
                playback.stop()
            }
            return seen
        }

        const build = () =>
            new PerseonAnimation(
                {
                    formatVersion: 3,
                    randomness: { seed: 4242 },
                    emitters: [
                        {
                            id: 'a',
                            emission: { count: 1 },
                            particles: { texture: textureSource, lifetime: { min: 1, max: 100 } },
                        },
                    ],
                },
                new FakeRenderer(),
            )

        const a = build()
        const first = lifetimes(a, 3)
        a.destroy()

        const b = build()
        const second = lifetimes(b, 3)
        b.destroy()

        // Reproducible across animations…
        expect(first).toEqual(second)
        // …and the same explosion on every play.
        expect(first).toHaveLength(3)
        expect(new Set(first).size).toBe(1)
    })
})

/**
 * Building the animation is the load-time gate. A config error that waited for
 * the first `play()` would surface in the middle of a game, at the frame least
 * able to deal with it, and the walk would then be repeated for every playback
 * the pool has to build.
 */
describe('where a playback is mounted', () => {
    test('the host container is carried through to the root node', () => {
        const renderer = new FakeRenderer()
        const animation = new PerseonAnimation(oneShot(), renderer)

        animation.play({ parent: world, x: 4, y: 5 })

        expect(renderer.nodes[0].parent).toBe(world)
        animation.destroy()
    })

    // A backend with no scene graph — Canvas 2D, say — types its containers as
    // `undefined`, and then `parent` is ceremony: there is nothing to mount
    // under, so the key may be left out entirely. This is a type-level contract
    // as much as a runtime one; it stops compiling if `parent` goes back to
    // being required for every host.
    test('a host with no scene graph plays without naming a parent', () => {
        const renderer: IRenderer<undefined> = new FakeRenderer()
        const animation = new PerseonAnimation(oneShot(), renderer)

        const playback = animation.play({ x: 7 })

        expect(playback.x).toBe(7)
        animation.destroy()
    })
})

describe('an animation is validated when it is built', () => {
    test('a particle naming a region that does not exist is rejected at build', () => {
        const withMissingRegion = (): ParticleAnimationOptions => ({
            formatVersion: 3,
            emitters: [
                {
                    id: 'a',
                    emission: { count: 1 },
                    particles: {
                        texture: textureSource,
                        kill: { regionId: 'nowhere', behavior: 'outside' },
                    },
                },
            ],
        })

        expect(() => new PerseonAnimation(withMissingRegion(), new FakeRenderer())).toThrow(
            /does not match any declared region/,
        )
    })

    test('an out-of-domain particle parameter is rejected at build', () => {
        const badLifetime = (): ParticleAnimationOptions => ({
            formatVersion: 3,
            emitters: [
                {
                    id: 'a',
                    emission: { count: 1 },
                    // A particle that dies before it is born: the kind of thing
                    // an exporter can emit and no amount of running will fix.
                    particles: { texture: textureSource, lifetime: -5 },
                },
            ],
        })

        expect(() => new PerseonAnimation(badLifetime(), new FakeRenderer())).toThrow()
    })

    test('a declared region is accepted, and the animation plays', () => {
        const animation = new PerseonAnimation(
            {
                formatVersion: 3,
                regions: [{ id: 'box', area: { center: { x: 0, y: 0 }, width: 100, height: 100 } }],
                emitters: [
                    {
                        id: 'a',
                        emission: { count: 1 },
                        particles: {
                            texture: textureSource,
                            lifetime: 0.2,
                            kill: { regionId: 'box', behavior: 'outside' },
                        },
                    },
                ],
            },
            new FakeRenderer(),
        )

        expect(() => animation.play({ parent: world })).not.toThrow()

        animation.destroy()
    })
})

describe('PerseonAnimation pools its playbacks', () => {
    test('a one-shot returns to the pool and is reused', () => {
        const animation = new PerseonAnimation(oneShot(), new FakeRenderer())

        const first = animation.play({ parent: world, x: 10, y: 20 })
        expect(animation.idleCount).toBe(0)

        runToCompletion(first)

        // Reclaiming resets it, so `isFinished` is already false again by the
        // time the frame returns — going idle is the observable, not the flag.
        expect(animation.idleCount).toBe(1)
        expect(first.isRunning).toBe(false)

        const second = animation.play({ parent: world, x: 30, y: 40 })

        // The same instance, re-placed and running again — no second build —
        // under a new playback (the old one is over).
        expect(second).not.toBe(first)
        expect(second.instance).toBe(first.instance)
        expect(animation.playbacks).toHaveLength(1)
        expect(second.x).toBe(30)
        expect(second.isRunning).toBe(true)
        expect(animation.idleCount).toBe(0)

        animation.destroy()
    })

    // `stop()` is the host taking control; recycling it out from under the
    // reference it still holds is the classic pooling surprise.
    test('a playback the host stopped is not reclaimed', () => {
        const animation = new PerseonAnimation(oneShot(), new FakeRenderer())

        const held = animation.play({ parent: world })
        held.stop()

        expect(animation.idleCount).toBe(0)
        expect(animation.playbacks).toContain(held)

        animation.destroy()
    })

    test('concurrent one-shots each get their own playback', () => {
        const animation = new PerseonAnimation(oneShot(), new FakeRenderer())

        const a = animation.play({ parent: world })
        const b = animation.play({ parent: world })
        const c = animation.play({ parent: world })

        expect(new Set([a, b, c]).size).toBe(3)
        expect(animation.playbacks).toHaveLength(3)

        runToCompletion(a)
        runToCompletion(b)
        runToCompletion(c)

        expect(animation.idleCount).toBe(3)

        animation.destroy()
    })

    test('destroying the animation destroys every playback it built', () => {
        const renderer = new FakeRenderer()
        const animation = new PerseonAnimation(oneShot(), renderer)

        animation.play({ parent: world })
        animation.play({ parent: world })
        expect(renderer.nodes).toHaveLength(2)

        animation.destroy()

        expect(renderer.nodes).toHaveLength(0)
        expect(animation.playbacks).toHaveLength(0)
        expect(() => animation.play({ parent: world })).toThrow(/destroyed animation/)
    })
})

describe('what pooling must not break', () => {
    // A play without `seed` runs on the animation's, recycled or not; the seed
    // of an earlier `play({ seed })` must not stay with the instance.
    test("a reused playback runs on the seed of its own play, not on the last one's", () => {
        const animation = new PerseonAnimation(
            {
                formatVersion: 3,
                randomness: { seed: 4242 },
                emitters: [
                    {
                        id: 'a',
                        emission: { count: 1 },
                        particles: { texture: textureSource, lifetime: { min: 0.1, max: 0.5 } },
                    },
                ],
            },
            new FakeRenderer(),
        )

        const scales: number[] = []
        for (const seed of [undefined, 7, undefined, 7]) {
            const playback = animation.play({ parent: world, seed })
            // Shorter than the shortest lifetime: the particle born with the step as its age is still alive.
            playback.update(50)
            scales.push(playback.instance.emitters[0].particles[0].lifetime)
            expect(playback.seed).toBe(seed ?? 4242)
            playback.update(1000)
        }

        // One instance, reused (back in the pool: `playbacks` lists only those in play) —
        // and each seed gives its own explosion, the same every time.
        expect(animation.idleCount).toBe(1)
        expect(scales[2]).toBe(scales[0])
        expect(scales[3]).toBe(scales[1])
        expect(scales[1]).not.toBe(scales[0])

        animation.destroy()
    })

    // `await play().finished` on a pooled object: the promise has to belong to
    // the showing that was just started, not to the one this playback gave last
    // time it was handed out.
    test('a replayed playback is awaited on its own session', async () => {
        const animation = new PerseonAnimation(oneShot(), new FakeRenderer())

        const first = animation.play({ parent: world })
        const firstEnd = first.finished
        runToCompletion(first)
        expect(await firstEnd).toEqual({ reason: 'completed' })

        const second = animation.play({ parent: world })
        expect(second.instance).toBe(first.instance)

        const secondEnd = second.finished
        expect(secondEnd).not.toBe(firstEnd)
        expect(await Promise.race([secondEnd, Promise.resolve('pending' as const)])).toBe('pending')

        runToCompletion(second)
        expect(await secondEnd).toEqual({ reason: 'completed' })

        animation.destroy()
    })

    test('a destroyed playback is dropped from the animation', () => {
        const animation = new PerseonAnimation(oneShot(), new FakeRenderer())

        for (let i = 0; i < 5; i++) {
            const playback = animation.play({ parent: world })
            playback.stop()
            playback.destroy()
        }

        // Nothing retained: each one held emitters, pools and render nodes.
        expect(animation.playbacks).toHaveLength(0)

        animation.destroy()
    })

    test('destroy tells the finished listeners a host attached its end, once, and then releases them', () => {
        const animation = new PerseonAnimation(oneShot(), new FakeRenderer())
        const playback = animation.play({ parent: world })

        const heard: string[] = []
        playback.onFinished(({ reason }) => {
            heard.push(reason)
        })
        playback.destroy()

        // Before, destroy() told them nothing. Nothing reclaims a destroyed
        // playback, and its listeners are not told a second end.
        runToCompletion(playback)
        expect(heard).toEqual(['destroyed'])
        expect(animation.idleCount).toBe(0)

        animation.destroy()
    })

    // `isExhausted` said spent while `spawn` said emitting: the machine has to
    // close a cycle it can never fill, not just report it.
    test('an emitter that can never emit closes its cycle', () => {
        const [a] = createTestEmitters([{ id: 'a', particles: { texture: textureSource, lifetime: 1 } }])
        const playback = a.playback

        playback.start(true)
        playback.update(1000)

        expect(a.isExhausted).toBe(true)
        expect(a.spawn).toBe(false)
        expect(playback.isEmitting).toBe(false)

        playback.destroy()
    })
})

/** A 'playback'-scope Range that the particle rotation reads, so a session has something to draw. */
const playbackRangeConfig = (overrides: Record<string, unknown> = {}) => ({
    formatVersion: 3 as const,
    localParameters: [
        {
            id: 'p',
            type: 'continuous' as const,
            label: 'p',
            domain: { min: 0, max: 100 },
            value: { min: 0, max: 100 },
            sampleScope: 'playback' as const,
        },
    ],
    ...overrides,
})

const readsP = {
    texture: textureSource,
    lifetime: 0.2,
    rotation: {
        value: {
            sourceParameterId: 'p',
            transferFunction: {
                points: [
                    { x: 0, y: 0 },
                    { x: 100, y: 6 },
                ],
                segmentBends: [0],
            },
        },
    },
}

describe('PerseonAnimation: the pool does not draw (D15)', () => {
    afterEach(() => vi.restoreAllMocks())

    test('returning a finished playback to the pool consumes no RNG', () => {
        const animation = new PerseonAnimation(
            playbackRangeConfig({
                randomness: { seed: 5 },
                emitters: [{ id: 'a', emission: { count: 1 }, particles: readsP }],
            }) as ParticleAnimationOptions,
            new FakeRenderer(),
        )
        const playback = animation.play({ parent: world })
        // The birth is over: nothing left to draw until the playback ends and is reclaimed.
        playback.update(20)

        const next = vi.spyOn(SeededRNG.prototype, 'next')
        runToCompletion(playback)

        expect(animation.idleCount).toBe(1)
        expect(next).not.toHaveBeenCalled()
        animation.destroy()
    })

    test('a pooled playback draws its session on the next play, once', () => {
        const animation = new PerseonAnimation(
            playbackRangeConfig({
                randomness: { seed: 5 },
                emitters: [{ id: 'a', emission: { count: 1 }, particles: readsP }],
            }) as ParticleAnimationOptions,
            new FakeRenderer(),
        )
        runToCompletion(animation.play({ parent: world }))
        expect(animation.idleCount).toBe(1)

        const next = vi.spyOn(SeededRNG.prototype, 'next')
        animation.play({ parent: world })

        // Births happen on update, so what `play` draws is the session's: the one 'playback' Range.
        expect(next).toHaveBeenCalledTimes(1)
        animation.destroy()
    })
})
