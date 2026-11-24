import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, WORLD, type Stage } from '../../characterization/harness'
import { animation, emitter, layer } from '../../characterization/fixtures'
import type { ParticleAnimationOptions } from '../types'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * An instance that comes back from the pool starts its generation with its end pending: it does not
 * inherit the one the last generation had. The handle that went keeps answering with its own end.
 * Every observable is compared with that of an instance nobody ever played.
 */

/** One particle that lives 0.1 s: the session ends by itself after ~6 frames of 20 ms. */
const oneShot = (): ParticleAnimationOptions =>
    animation({
        externalForces: { gravity: 0 },
        emitters: [
            emitter({
                id: 'a',
                emission: { count: 1 },
                particles: layer({ id: 'main', lifetime: 0.1 }),
            }),
        ],
    })

let stages: Stage[] = []
const stageOf = (): Stage => {
    const stage = createStage(oneShot())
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

type Source = 'recycled' | 'fresh'
const SOURCES: Source[] = ['recycled', 'fresh']

interface Prepared {
    stage: Stage
    /** The handle of the `play()` that ended by itself, for a recycled instance. */
    first: PerseonPlayback | null
    next: PerseonPlayback
}

/** A prepared playback, on an instance that ran its course and went back to the pool, or on a new one. */
const prepared = (source: Source): Prepared => {
    const stage = stageOf()
    let first: PerseonPlayback | null = null
    if (source === 'recycled') {
        first = stage.play()
        stage.pump(20, 30)
        expect(first.alive).toBe(false)
        expect(stage.animation.idleCount).toBe(1)
    }
    const next = stage.animation.prepare({ parent: WORLD })
    if (first) expect(next.instance).toBe(first.instance)
    return { stage, first, next }
}

/** `'pending'` while the promise has not settled, its reason otherwise. */
const settled = async (promise: Promise<{ reason: string }>): Promise<string> => {
    let reason = 'pending'
    void promise.then((result) => {
        reason = result.reason
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    return reason
}

describe('an instance recycled after a natural end starts with its end pending', () => {
    test.each(SOURCES)('%s: finished stays pending before start()', async (source) => {
        const { next } = prepared(source)

        expect(await settled(next.finished)).toBe('pending')
    })

    test.each(SOURCES)('%s: autoRelease = true before start() does not hand it back', (source) => {
        const { stage, next } = prepared(source)

        next.autoRelease = true

        expect(next.alive).toBe(true)
        expect(stage.animation.idleCount).toBe(0)
    })

    test.each(SOURCES)('%s: release() before start() tells onFinished and finished', async (source) => {
        const { next } = prepared(source)
        const heard: string[] = []
        next.onFinished((result) => heard.push(result.reason))

        next.release()

        expect(heard).toEqual(['released'])
        expect(await settled(next.finished)).toBe('released')
    })

    test.each(SOURCES)('%s: destroy() before start() tells onFinished and finished', async (source) => {
        const { next } = prepared(source)
        const heard: string[] = []
        next.onFinished((result) => heard.push(result.reason))

        next.destroy()

        expect(heard).toEqual(['destroyed'])
        expect(await settled(next.finished)).toBe('destroyed')
    })

    test('the observables of a recycled instance are those of a new one', async () => {
        const observe = async (source: Source) => {
            const pending = prepared(source)
            const before = await settled(pending.next.finished)
            pending.next.autoRelease = true
            const kept = [pending.next.alive, pending.stage.animation.idleCount]
            pending.next.autoRelease = false

            const heard: string[] = []
            pending.next.onFinished((result) => heard.push(result.reason))
            pending.next.release()
            return { before, kept, heard, after: await settled(pending.next.finished) }
        }

        expect(await observe('recycled')).toEqual(await observe('fresh'))
    })

    test('the handle of the play() that ended keeps its own end, whatever the next generation does', async () => {
        const { first, next } = prepared('recycled')
        expect(await settled(first!.finished)).toBe('completed')

        next.release()

        expect(await settled(first!.finished)).toBe('completed')
        expect(await settled(next.finished)).toBe('released')
    })

    test('the next generation still ends with its own result once started', async () => {
        const { stage, first, next } = prepared('recycled')
        const heard: string[] = []
        next.onFinished((result) => heard.push(result.reason))

        next.start(true)
        expect(await settled(next.finished)).toBe('pending')
        stage.pump(20, 30)

        expect(heard).toEqual(['completed'])
        expect(await settled(next.finished)).toBe('completed')
        expect(await settled(first!.finished)).toBe('completed')
    })
})
