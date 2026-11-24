// DX3-wind-getter.characterization.test.ts — DX3 is the file's id.
import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Status } from './harness'
import { singleLayer } from './fixtures'
import { readWind } from './surface'

// The `wind` getter returns a copy. Every case that changed carries a `formerly` comment.
export const status: Status = 'changed'

describe('[DX3] the wind getter hands out a copy', () => {
    beforeEach(() => expect.hasAssertions())

    test('[DX3] two reads return two objects with the same value', () => {
        const playback = createStage(singleLayer()).play()

        // formerly: `toBe` (the same reference).
        expect(readWind(playback)).not.toBe(readWind(playback))
        expect(readWind(playback)).toEqual(readWind(playback))
    })

    test('[DX3] writing to what a read returned does not change the wind of the playback', () => {
        const playback = createStage(singleLayer()).play()
        expect(readWind(playback)).toEqual({ x: 0, y: 0 })

        const wind = readWind(playback)
        wind.x = 5
        wind.y = -3

        // formerly: { x: 5, y: -3 } (writing to what was read changed the wind).
        expect(readWind(playback)).toEqual({ x: 0, y: 0 })
    })
})
