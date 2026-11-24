import { describe, expect, test } from 'vitest'
import { createStage } from '../../characterization/harness'
import { singleLayer } from '../../characterization/fixtures'

/** What `Emitter.spawnRate` reads on an emitter that declares a burst and no rate: 0, "no rate emission". */
describe('spawnRate of a burst emitter', () => {
    const open = () => createStage(singleLayer({ lifetime: 10 }, { emission: { count: 3 } })).play({ emit: false })

    test('reads 0 when the emitter declares only a count', () => {
        expect(open().emitters[0].spawnRate).toBe(0)
    })

    test('reads 0 after the host sets it to 0', () => {
        const emitter = open().emitters[0]
        emitter.spawnRate = 0
        expect(emitter.spawnRate).toBe(0)
    })

    test('reads what it was given when it is a rate', () => {
        const emitter = open().emitters[0]
        emitter.spawnRate = 20
        expect(emitter.spawnRate).toBe(20)
    })
})
