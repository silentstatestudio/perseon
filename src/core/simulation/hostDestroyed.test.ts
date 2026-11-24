import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, type Stage } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { SimulationOnlyRenderer } from '../../testSupport/SimulationOnlyRenderer'
import { FakeRenderNode } from '../testing/FakeRenderNode'
import type { PlaybackFinishedResult } from './PlaybackInstance'

/**
 * The container destroyed by the host (DX2 of the characterization).
 * What these tests SUPPOSE is the following declaration:
 *
 *  - `IRenderRootNode.hostDestroyed` is the root's own "I was destroyed" (in Pixi, `destroyed`).
 *  - The instance looks at it at the start of every tick, when the pool claims it for a new play
 *    and in `prepare()`. If the root is destroyed the session ends with `onFinished({ reason:
 *    'hostDestroyed' })` (before, `{ stopped: true }`), the instance is destroyed (its handle's generation stops being valid) and it never
 *    goes back to the pool, and the host is told (a warning under the default policy).
 *  - The next `play()` builds a new instance: it runs and it draws.
 *
 * The two Pixi adapters are tested against a real `Container` in their own folders.
 */

const oneShot = () =>
    animation({ emitters: [emitter({ emission: { count: 1 }, particles: layer({ lifetime: 0.1 }) })] })

const endless = () =>
    animation({ emitters: [emitter({ emission: { rate: 50 }, particles: layer({ lifetime: 100 }) })] })

let stages: Stage[] = []
const stageOf = (config: ReturnType<typeof oneShot>): Stage => {
    const stage = createStage(config)
    stages.push(stage)
    return stage
}

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    warn.mockRestore()
    stages.forEach((stage) => stage.destroy())
    stages = []
})

describe('hostDestroyed in the render doubles', () => {
    test('FakeRenderNode starts alive and reports destroyed once destroyed', () => {
        const root = new FakeRenderNode()

        expect(root.hostDestroyed).toBe(false)

        root.destroy()

        expect(root.hostDestroyed).toBe(true)
    })

    test('SimulationOnlyRenderer root starts alive and reports destroyed once destroyed', () => {
        const root = new SimulationOnlyRenderer().createRootNode()

        expect(root.hostDestroyed).toBe(false)

        root.destroy()

        expect(root.hostDestroyed).toBe(true)
    })
})

describe('the instance looks at hostDestroyed at the start of each tick', () => {
    test("a running session ends with onFinished({ reason: 'hostDestroyed' }) on the next tick", () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        const results: PlaybackFinishedResult[] = []
        playback.onFinished((result) => results.push(result))
        stage.pump(20, 2)

        stage.renderer.nodes[0].destroy()
        stage.pump(20, 1)

        expect(results).toEqual([{ reason: 'hostDestroyed' }])
        expect(playback.isRunning).toBe(false)
    })

    test("the promise finished answers { reason: 'hostDestroyed' }", async () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        stage.pump(20, 2)

        stage.renderer.nodes[0].destroy()
        stage.pump(20, 1)

        await expect(playback.finished).resolves.toEqual({ reason: 'hostDestroyed' })
    })

    test('the instance is destroyed and not parked in the pool', () => {
        const stage = stageOf(oneShot())
        stage.play()
        stage.pump(20, 2)

        stage.renderer.nodes[0].destroy()
        stage.pump(20, 10)

        expect(stage.animation.idleCount).toBe(0)
        expect(stage.animation.playbacks).toHaveLength(0)
    })

    test('the host is told with a warning', () => {
        const stage = stageOf(endless())
        stage.play()
        stage.pump(20, 2)
        expect(warn).not.toHaveBeenCalled()

        stage.renderer.nodes[0].destroy()
        stage.pump(20, 1)

        expect(warn).toHaveBeenCalled()
    })

    test('a live handle of the destroyed instance is over: its generation is no longer valid', () => {
        const stage = stageOf(endless())
        const playback = stage.play()
        stage.pump(20, 2)
        expect(playback.alive).toBe(true)

        stage.renderer.nodes[0].destroy()
        stage.pump(20, 1)

        expect(playback.alive).toBe(false)
        expect(playback.isDestroyed).toBe(true)
    })

    test('the next play() builds a new instance that runs and draws', () => {
        const stage = stageOf(endless())
        const first = stage.play()
        stage.pump(20, 2)
        stage.renderer.nodes[0].destroy()
        stage.pump(20, 1)

        const second = stage.play()
        const frame = stage.pump(20, 2)

        expect(second).not.toBe(first)
        expect(second.alive).toBe(true)
        expect(second.isRunning).toBe(true)
        expect(stage.renderer.nodes).toHaveLength(1)
        expect(frame.particles.length).toBeGreaterThan(0)
    })

    test('a healthy neighbour of the destroyed instance keeps running', () => {
        const stage = stageOf(endless())
        const doomed = stage.play()
        const neighbour = stage.play()
        stage.pump(20, 2)

        stage.renderer.nodes[0].destroy()
        stage.pump(20, 2)

        expect(doomed.alive).toBe(false)
        expect(neighbour.alive).toBe(true)
        expect(neighbour.isRunning).toBe(true)
    })
})

describe('the instance looks at hostDestroyed when it is claimed from the pool', () => {
    test('a pooled instance whose root was destroyed is not handed out again', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        stage.pump(20, 10)
        expect(stage.animation.idleCount).toBe(1)
        expect(first.alive).toBe(false)

        // The host destroyed it while it was idle.
        stage.renderer.nodes[0].destroy()

        const second = stage.play()
        const frame = stage.pump(20, 2)

        expect(stage.animation.idleCount).toBe(0)
        expect(second.alive).toBe(true)
        expect(second.isRunning).toBe(true)
        expect(stage.renderer.nodes).toHaveLength(1)
        expect(frame.particles).toHaveLength(1)
    })
})

describe('a natural end over a root the host destroyed in the very last tick', () => {
    test("is told as { reason: 'hostDestroyed' }, warns, and the instance is destroyed instead of pooled", () => {
        const stage = stageOf(
            animation({
                events: ['born'],
                emitters: [
                    emitter({
                        emission: { count: 1 },
                        particles: layer({ lifetime: 0.001, events: { born: { particleTrigger: 'onSpawn' } } }),
                    }),
                ],
            }),
        )
        // The host destroys the container from inside the tick that runs the session out.
        stage.animation.on('born', () => stage.renderer.nodes[0].destroy())
        const playback = stage.play()
        const results: PlaybackFinishedResult[] = []
        playback.onFinished((result) => results.push(result))

        stage.pump(20, 5)

        expect(results).toEqual([{ reason: 'hostDestroyed' }])
        expect(warn).toHaveBeenCalled()
        expect(stage.animation.idleCount).toBe(0)
        expect(playback.isDestroyed).toBe(true)
    })
})
