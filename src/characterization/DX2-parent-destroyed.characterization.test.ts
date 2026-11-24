// DX2-parent-destroyed.characterization.test.ts — DX2 is the file's id.
import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, type Status } from './harness'
import { animation, emitter, layer } from './fixtures'

export const status: Status = 'changed'

const oneShot = () =>
    animation({ emitters: [emitter({ emission: { count: 1 }, particles: layer({ lifetime: 0.1 }) })] })

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    // The destruction is reported, so the default policy 'warn' prints once.
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

describe('[DX2] the host destroys the container a one-shot was mounted under', () => {
    test('[DX2] the playback is destroyed instead of going back to the pool and the next play() runs', () => {
        const stage = createStage(oneShot())
        const first = stage.play()
        stage.pump(20, 2)
        expect(stage.snapshot().particles).toHaveLength(1)

        // What destroying the parent does to the playback's root node in a host.
        const root = stage.renderer.nodes[0]
        root.destroy()
        expect(root.destroyed).toBe(true)
        expect(root.children).toHaveLength(0)

        stage.pump(20, 10)

        // formerly: `first.isDestroyed === false` and `stage.animation.idleCount === 1` (it went back to the pool).
        expect(first.isRunning).toBe(false)
        expect(first.alive).toBe(false)
        expect(first.isDestroyed).toBe(true)
        expect(stage.animation.idleCount).toBe(0)

        const second = stage.play()

        expect(second).not.toBe(first)
        expect(second.isRunning).toBe(true)
        expect(second.isDestroyed).toBe(false)
    })

    test('[DX2] the next play() is a new instance that draws, not the pooled one that drew nothing', () => {
        const stage = createStage(oneShot())
        stage.play()
        stage.pump(20, 2)
        stage.renderer.nodes[0].destroy()
        stage.pump(20, 10)

        const reused = stage.play()
        const frame = stage.pump(20, 2)

        // formerly: `stage.renderer.nodes` empty and `frame.particles` empty (it simulated but drew nothing).
        expect(reused.numberOfParticles).toBe(1)
        expect(stage.renderer.nodes).toHaveLength(1)
        expect(frame.particles).toHaveLength(1)
    })
})
