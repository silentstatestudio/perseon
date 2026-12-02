import { describe, expect, test } from 'vitest'
import { bootHeadless } from './phaserTestSupport'

/**
 * Characterization of Phaser, not of this package. The adapter works around the way
 * `Container.remove` behaves in Phaser 3.80 and later, which is the same in 4.2.1: it
 * puts the removed child back on the scene's display list, and it leaves the `destroy`
 * listener that `Container.add` registered on the child.
 *
 * These tests pass while Phaser has that behavior. The day Phaser fixes it they fail,
 * and that is their purpose: the adapter's `detachFromParent` can then lose its extra
 * steps, and its own tests should be read again with the fix in mind.
 *
 * Phaser objects are compared through booleans and counts: a failed matcher on one
 * prints the whole game.
 */
describe('Phaser Container.remove, as the adapter has to work around it', () => {
    test('the removed child goes back onto the display list of the scene', async () => {
        const { scene } = await bootHeadless()
        const parent = scene.make.container({}, false)
        const child = scene.make.container({}, false)
        const onList = (): boolean => scene.sys.displayList.list.includes(child)

        parent.add(child)
        expect(onList()).toBe(false)

        parent.remove(child)

        expect(onList()).toBe(true)
    })

    test('the destroy listener that add registered stays on the child, and a second add stacks another', async () => {
        const { scene } = await bootHeadless()
        const parent = scene.make.container({}, false)
        const child = scene.make.container({}, false)
        const before = child.listenerCount('destroy')

        parent.add(child)
        expect(child.listenerCount('destroy')).toBe(before + 1)

        parent.remove(child)
        expect(child.listenerCount('destroy')).toBe(before + 1)

        parent.add(child)
        parent.remove(child)
        expect(child.listenerCount('destroy')).toBe(before + 2)
    })

    // The steps the adapter takes instead, so the characterization above is the whole story.
    test('taking the listener off by hand and leaving the list clears both', async () => {
        const { scene } = await bootHeadless()
        const parent = scene.make.container({}, false) as unknown as {
            add(child: unknown): void
            remove(child: unknown): void
            onChildDestroyed: (...args: never[]) => void
        }
        const child = scene.make.container({}, false)
        const before = child.listenerCount('destroy')

        parent.add(child)
        parent.remove(child)
        child.off('destroy', parent.onChildDestroyed, parent)
        child.removeFromDisplayList()

        expect(child.listenerCount('destroy')).toBe(before)
        expect(scene.sys.displayList.list.includes(child)).toBe(false)
    })
})
