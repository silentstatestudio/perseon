import { describe, expect, test } from 'vitest'
import { PhaserTickerAdapter } from './PhaserTickerAdapter'
import { bootHeadless } from './phaserTestSupport'

/**
 * The clock the engine runs on, against a real Phaser scene stepped by hand: the adapter listens to the scene's
 * `postupdate`, which Phaser emits after the scene's own `update` (and after the physics have copied their bodies
 * to the objects), so the engine sees where the game left things in the frame it is about to draw. It hands the
 * engine the loop's delta in milliseconds, as Phaser gives it.
 */
const POSTUPDATE = 'postupdate'

describe('PhaserTickerAdapter speaks milliseconds to the engine', () => {
    test('a subscriber gets the delta of every step', async () => {
        const { scene, step } = await bootHeadless()
        const adapter = new PhaserTickerAdapter(scene)
        const deltas: number[] = []

        adapter.add((deltaMS) => deltas.push(deltaMS))
        step(1, 16)
        step(1, 50)

        expect(deltas).toEqual([16, 50])
    })

    test('runs after the update of the scene in the same step, not before', async () => {
        const order: string[] = []
        const { scene, step } = await bootHeadless({
            scene: {
                update() {
                    order.push('update')
                },
            },
        })
        new PhaserTickerAdapter(scene).add(() => order.push('ticker'))

        step(2)

        expect(order).toEqual(['update', 'ticker', 'update', 'ticker'])
    })

    test('subscribing the same function twice registers one listener', async () => {
        const { scene, step } = await bootHeadless()
        const before = scene.sys.events.listenerCount(POSTUPDATE)
        const adapter = new PhaserTickerAdapter(scene)
        let calls = 0
        const fn = (): void => {
            calls += 1
        }

        adapter.add(fn)
        adapter.add(fn)

        expect(scene.sys.events.listenerCount(POSTUPDATE)).toBe(before + 1)
        step(1)
        expect(calls).toBe(1)
    })

    test('remove takes the listener off the scene, and the function is not called again', async () => {
        const { scene, step } = await bootHeadless()
        const before = scene.sys.events.listenerCount(POSTUPDATE)
        const adapter = new PhaserTickerAdapter(scene)
        let calls = 0
        const fn = (): void => {
            calls += 1
        }

        adapter.add(fn)
        adapter.remove(fn)

        expect(scene.sys.events.listenerCount(POSTUPDATE)).toBe(before)
        step(2)
        expect(calls).toBe(0)
    })

    test('removing a function that was never added changes nothing', async () => {
        const { scene } = await bootHeadless()
        const adapter = new PhaserTickerAdapter(scene)
        adapter.add(() => undefined)
        const before = scene.sys.events.listenerCount(POSTUPDATE)

        adapter.remove(() => undefined)

        expect(scene.sys.events.listenerCount(POSTUPDATE)).toBe(before)
    })

    test('functions added again after being removed are called again', async () => {
        const { scene, step } = await bootHeadless()
        const adapter = new PhaserTickerAdapter(scene)
        let calls = 0
        const fn = (): void => {
            calls += 1
        }

        adapter.add(fn)
        adapter.remove(fn)
        adapter.add(fn)
        step(3)

        expect(calls).toBe(3)
    })

    test('several functions are called in the order they were added', async () => {
        const { scene, step } = await bootHeadless()
        const adapter = new PhaserTickerAdapter(scene)
        const order: string[] = []

        adapter.add(() => order.push('first'))
        adapter.add(() => order.push('second'))
        step(1)

        expect(order).toEqual(['first', 'second'])
    })

    test('a function that removes itself while it is called does not skip the next one', async () => {
        const { scene, step } = await bootHeadless()
        const adapter = new PhaserTickerAdapter(scene)
        const calls: string[] = []
        const once = (): void => {
            calls.push('once')
            adapter.remove(once)
        }

        adapter.add(once)
        adapter.add(() => calls.push('steady'))
        step(2)

        expect(calls).toEqual(['once', 'steady', 'steady'])
    })
})

describe('the clock follows the scene', () => {
    test('a paused scene does not step, and resumes with the delta of the next step, not the time it was stopped', async () => {
        const { scene, step } = await bootHeadless()
        const deltas: number[] = []
        new PhaserTickerAdapter(scene).add((deltaMS) => deltas.push(deltaMS))

        step(1, 16)
        scene.sys.pause()
        step(3, 1000)
        expect(deltas).toEqual([16])

        scene.sys.resume()
        step(1, 16)

        expect(deltas).toEqual([16, 16])
    })

    test('a sleeping scene does not step either', async () => {
        const { scene, step } = await bootHeadless()
        let calls = 0
        new PhaserTickerAdapter(scene).add(() => {
            calls += 1
        })

        scene.sys.sleep()
        step(3)

        expect(calls).toBe(0)
    })

    // Documented limit: the delta is the loop's. To slow an effect down, `play({ timeScale })` or a ticker of the host's.
    test('the time scale of the scene clock does not change the delta', async () => {
        const { scene, step } = await bootHeadless()
        const deltas: number[] = []
        new PhaserTickerAdapter(scene).add((deltaMS) => deltas.push(deltaMS))
        scene.time.timeScale = 0.25

        step(1, 40)

        expect(deltas).toEqual([40])
    })

    test('leaves no listener behind once every function has been removed', async () => {
        const { scene } = await bootHeadless()
        const before = scene.sys.events.listenerCount(POSTUPDATE)
        const adapter = new PhaserTickerAdapter(scene)
        const fns = [() => undefined, () => undefined, () => undefined]

        for (const fn of fns) adapter.add(fn)
        for (const fn of fns) adapter.remove(fn)

        expect(scene.sys.events.listenerCount(POSTUPDATE)).toBe(before)
    })
})
