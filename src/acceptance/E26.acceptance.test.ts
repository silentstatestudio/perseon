import { Container } from 'pixi.js'
import { describe, expect, test } from 'vitest'
import { Perseon } from '../pixi-v8'
import { FakeTicker } from '../core/testing'
import { animation, emitter, layer } from '../characterization/fixtures'

/** E26 · Manual time: `new Perseon({ ticker: fake })` and `fake.pump(1000 / 60)`. */

const fx = (perseon: Perseon) =>
    perseon.createAnimation(
        animation({ emitters: [emitter({ emission: { rate: 60 }, particles: layer({ lifetime: 100 }) })] }),
    )

describe('E26: manual time', () => {
    test('the fake ticker is the only clock: nothing moves until it is pumped', () => {
        const fake = new FakeTicker()
        const perseon = new Perseon({ ticker: fake })
        const playback = fx(perseon).play({ parent: new Container() })

        expect(playback.numberOfParticles).toBe(0)
        fake.pump(1000 / 60)
        fake.pump(1000 / 60)

        expect(playback.numberOfParticles).toBeGreaterThan(0)
    })

    test('a frame of 1000 / 60 ms advances the simulated time by that much', () => {
        const fake = new FakeTicker()
        const perseon = new Perseon({ ticker: fake })
        const playback = fx(perseon).play({ parent: new Container() })

        for (let frame = 0; frame < 60; frame++) fake.pump(1000 / 60)

        expect(playback.elapsedTotal).toBeCloseTo(1, 6)
    })
})
