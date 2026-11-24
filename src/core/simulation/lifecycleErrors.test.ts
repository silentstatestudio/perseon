import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { WORLD } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { FakeRenderer, FakeTicker } from '../testing'
import { FakeRenderNode } from '../testing/FakeRenderNode'
import type { IRenderRootNode } from '../rendering'
import type { ParticleAnimationOptions } from '../types'
import { createDiagnostics, type DiagnosticsPolicy } from '../utils/diagnostics'
import { PerseonAnimation } from './PerseonAnimation'
import { PerseonPlayback } from './PerseonPlayback'
import type { PlaybackFinishedResult } from './PlaybackInstance'

/**
 * A lifecycle step that throws half-way must not leave an instance behind: a diagnostic of a
 * destroyed container under `'throw'` still lets the instance be destroyed and taken off the
 * ticker, a `mount` or a `start` that throws gives the instance back to its pool, and a
 * playback built with no ticker creates no render node before it throws.
 */

const oneShot = () =>
    animation({ emitters: [emitter({ emission: { count: 1 }, particles: layer({ lifetime: 0.1 }) })] })

const endless = () =>
    animation({ emitters: [emitter({ emission: { rate: 50 }, particles: layer({ lifetime: 100 }) })] })

/** The animation with how many instances it holds, idle or in flight. */
class ProbeAnimation extends PerseonAnimation {
    public get built(): number {
        return this._instances.length
    }
}

interface Rig {
    renderer: FakeRenderer
    ticker: FakeTicker
    animation: ProbeAnimation
    pump: (times?: number) => void
}

const rig = (
    config: ParticleAnimationOptions,
    policy: DiagnosticsPolicy,
    renderer: FakeRenderer = new FakeRenderer(),
): Rig => {
    const ticker = new FakeTicker()
    const probe = new ProbeAnimation(config, renderer, ticker, undefined, createDiagnostics(policy))
    return {
        renderer,
        ticker,
        animation: probe,
        pump: (times = 1) => {
            for (let i = 0; i < times; i++) ticker.pump(20)
        },
    }
}

/** Whether `promise` has settled by the end of the current microtasks. */
const settled = async (promise: Promise<unknown>): Promise<boolean> =>
    Promise.race([promise.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 0))])

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    warn.mockRestore()
})

describe("under 'throw', a destroyed container still takes the instance down", () => {
    test('in a tick: the first update throws once, the instance is destroyed and off the ticker', () => {
        const { renderer, ticker, animation: probe, pump } = rig(endless(), 'throw')
        const playback = probe.play({ parent: WORLD })
        const results: PlaybackFinishedResult[] = []
        playback.onFinished((result) => results.push(result))
        pump(2)

        renderer.nodes[0].destroy()

        expect(() => pump()).toThrow(/destroyed by its host/)
        expect(playback.isDestroyed).toBe(true)
        expect(ticker.callbacks).toHaveLength(0)
        expect(() => pump()).not.toThrow()
        expect(results).toEqual([{ reason: 'hostDestroyed' }])
        expect(probe.built).toBe(0)
        expect(probe.playbacks).toHaveLength(0)
    })

    test('at a natural end in the very tick the container went: it throws once, the instance is destroyed', () => {
        const config = animation({
            events: ['born'],
            emitters: [
                emitter({
                    emission: { count: 1 },
                    particles: layer({ lifetime: 0.001, events: { born: { particleTrigger: 'onSpawn' } } }),
                }),
            ],
        })
        const { renderer, ticker, animation: probe, pump } = rig(config, 'throw')
        probe.on('born', () => renderer.nodes[0]?.destroy())
        const playback = probe.play({ parent: WORLD })
        const results: PlaybackFinishedResult[] = []
        playback.onFinished((result) => results.push(result))

        let thrown = 0
        for (let i = 0; i < 5; i++) {
            try {
                pump()
            } catch {
                thrown += 1
            }
        }

        expect(thrown).toBe(1)
        expect(playback.isDestroyed).toBe(true)
        expect(ticker.callbacks).toHaveLength(0)
        expect(results).toEqual([{ reason: 'hostDestroyed' }])
        expect(probe.built).toBe(0)
    })

    test('in prepare(): it throws once, the idle instance is dropped, and the next prepare() works', () => {
        const { renderer, animation: probe, pump } = rig(oneShot(), 'throw')
        probe.play({ parent: WORLD })
        pump(10)
        expect(probe.idleCount).toBe(1)

        // The host destroyed it while it was idle.
        renderer.nodes[0].destroy()

        expect(() => probe.prepare({ parent: WORLD })).toThrow(/destroyed by its host/)
        expect(probe.built).toBe(0)
        expect(probe.idleCount).toBe(0)
        expect(probe.playbacks).toHaveLength(0)

        const next = probe.prepare({ parent: WORLD })
        expect(next.alive).toBe(true)
        expect(probe.built).toBe(1)
    })

    test('in release(): it throws once, the instance is destroyed and off the ticker, its end is told', () => {
        const { renderer, ticker, animation: probe, pump } = rig(endless(), 'throw')
        const playback = probe.prepare({ parent: WORLD })
        playback.start()
        const results: PlaybackFinishedResult[] = []
        playback.onFinished((result) => results.push(result))
        pump(2)

        renderer.nodes[0].destroy()

        expect(() => playback.release()).toThrow(/destroyed by its host/)
        expect(playback.isDestroyed).toBe(true)
        expect(probe.built).toBe(0)
        expect(probe.idleCount).toBe(0)
        expect(probe.playbacks).toHaveLength(0)
        expect(ticker.callbacks).toHaveLength(0)
        expect(() => pump()).not.toThrow()
        expect(results).toEqual([{ reason: 'released' }])
    })
})

describe("under 'warn', a destroyed container is told in the same order as before", () => {
    /** What is told, in order: the warning, the ends, and whether the instance was destroyed by then. */
    const recorder = (playback: PerseonPlayback) => {
        const log: string[] = []
        warn.mockImplementation(() => log.push(`warn destroyed=${playback.isDestroyed}`))
        playback.onFinished((result) => log.push(`finished ${result.reason} destroyed=${playback.isDestroyed}`))
        return log
    }

    test('in a tick', () => {
        const { renderer, animation: probe, pump } = rig(endless(), 'warn')
        const playback = probe.play({ parent: WORLD })
        const log = recorder(playback)
        pump(2)

        renderer.nodes[0].destroy()
        pump(2)

        expect(log).toEqual(['warn destroyed=false', 'finished hostDestroyed destroyed=true'])
    })

    test('in release()', () => {
        const { renderer, animation: probe, pump } = rig(endless(), 'warn')
        const playback = probe.prepare({ parent: WORLD })
        playback.start()
        const log = recorder(playback)
        pump(2)

        renderer.nodes[0].destroy()
        playback.release()

        expect(log).toEqual(['warn destroyed=false', 'finished released destroyed=true'])
    })

    test('in prepare()', () => {
        const { renderer, animation: probe, pump } = rig(oneShot(), 'warn')
        probe.play({ parent: WORLD })
        pump(10)
        renderer.nodes[0].destroy()

        const next = probe.prepare({ parent: WORLD })

        expect(warn).toHaveBeenCalledTimes(1)
        expect(next.alive).toBe(true)
        expect(probe.built).toBe(1)
        expect(probe.idleCount).toBe(0)
    })
})

/** A renderer whose root nodes throw from `mount` while `failing` is set. */
class FailingMountRenderer extends FakeRenderer {
    public failing = true

    override createRootNode(): IRenderRootNode {
        const node = super.createRootNode() as FakeRenderNode
        const mount = node.mount.bind(node)
        node.mount = (parent) => {
            if (this.failing) throw new Error('mount failed')
            mount(parent)
        }
        return node
    }
}

describe('a mount or a start that throws gives the instance back to its pool', () => {
    test('mount throws in prepare(): the error reaches the caller and the pool takes the instance back', async () => {
        const renderer = new FailingMountRenderer()
        const { animation: probe } = rig(endless(), 'warn', renderer)

        expect(() => probe.prepare({ parent: WORLD })).toThrow('mount failed')
        expect(probe.idleCount).toBe(1)
        expect(probe.built).toBe(1)
        expect(probe.playbacks).toHaveLength(0)

        renderer.failing = false
        const next = probe.prepare({ parent: WORLD })
        expect(next.alive).toBe(true)
        expect(probe.idleCount).toBe(0)
        expect(probe.built).toBe(1)
        expect((renderer.nodes[0] as FakeRenderNode).parent).toBe(WORLD)
        expect(next.isFinished).toBe(false)
        expect(await settled(next.finished)).toBe(false)
    })

    test('start throws in play(): the error reaches the caller and the pool takes the instance back', async () => {
        const config = animation({
            events: ['born'],
            emitters: [
                emitter({
                    emission: { rate: 50 },
                    initialState: { simulateTime: 0.1 },
                    particles: layer({ lifetime: 100, events: { born: { particleTrigger: 'onSpawn' } } }),
                }),
            ],
        })
        const { ticker, animation: probe, pump } = rig(config, 'warn')
        let armed = true
        probe.on('born', () => {
            if (!armed) return
            armed = false
            throw new Error('listener failed')
        })

        expect(() => probe.play({ parent: WORLD })).toThrow('listener failed')
        expect(probe.idleCount).toBe(1)
        expect(probe.built).toBe(1)
        expect(probe.playbacks).toHaveLength(0)
        expect(ticker.callbacks).toHaveLength(0)

        const next = probe.play({ parent: WORLD })
        expect(next.alive).toBe(true)
        expect(next.isRunning).toBe(true)
        expect(probe.idleCount).toBe(0)
        expect(probe.built).toBe(1)
        expect(ticker.callbacks).toHaveLength(1)
        pump(2)
        expect(next.isFinished).toBe(false)
        expect(await settled(next.finished)).toBe(false)
    })
})

describe('a playback with no ticker', () => {
    test('throws before it creates any node or group', () => {
        const renderer = new FakeRenderer()
        Object.defineProperty(renderer, 'ticker', { value: undefined })
        const created = { roots: 0, children: 0, groups: 0 }
        const createRootNode = renderer.createRootNode.bind(renderer)
        renderer.createRootNode = () => {
            created.roots += 1
            const root = createRootNode() as FakeRenderNode
            const createParticleGroup = root.createParticleGroup.bind(root)
            root.createParticleGroup = (options) => {
                created.groups += 1
                return createParticleGroup(options)
            }
            const createChildNode = root.createChildNode.bind(root)
            root.createChildNode = () => {
                created.children += 1
                const child = createChildNode() as FakeRenderNode
                const createChildGroup = child.createParticleGroup.bind(child)
                child.createParticleGroup = (options) => {
                    created.groups += 1
                    return createChildGroup(options)
                }
                return child
            }
            return root
        }

        expect(() => new PerseonPlayback(endless(), renderer)).toThrow(/no ticker/)
        expect(created).toEqual({ roots: 0, children: 0, groups: 0 })
        expect(renderer.nodes).toHaveLength(0)
    })
})
