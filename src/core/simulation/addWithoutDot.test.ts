import { afterEach, describe, expect, test } from 'vitest'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { PerseonPlayback } from './PerseonPlayback'
import { FakeRenderer, FakeTicker } from '../testing'
import type { PointForceConfig, RegionOptions } from '../types'

/**
 * The id of a point force or a region is one segment of an `option()`
 * path, so `addPointForce` and `addRegion` reject one with a dot, with a `PerseonConfigError`,
 * instead of reading `'a.position'` as the field `position` of the force `a`.
 */

const POINT_FORCE: PointForceConfig = {
    id: 'pull',
    name: 'Pull',
    position: { x: 0, y: 100 },
    mode: 'attract',
    strength: 100,
    radius: 500,
    falloff: 'none',
    enabled: true,
}

const REGION: RegionOptions = { id: 'water', area: { center: { x: 0, y: 0 }, width: 10, height: 10 } }

let playbacks: PerseonPlayback[] = []
const playbackOf = (): PerseonPlayback => {
    const playback = new PerseonPlayback(
        animation({ emitters: [emitter({ id: 'a', particles: layer({ id: 'main' }) })] }),
        new FakeRenderer(),
        new FakeTicker(),
    )
    playbacks.push(playback)
    return playback
}

afterEach(() => {
    playbacks.forEach((playback) => playback.destroy())
    playbacks = []
})

const errorOf = (run: () => void): unknown => {
    try {
        run()
    } catch (error) {
        return error
    }
    return undefined
}

describe('addPointForce and addRegion take no id with a dot', () => {
    test("addPointForce({ id: 'a.position' }) throws a PerseonConfigError and adds nothing", () => {
        const playback = playbackOf()
        playback.addPointForce({ ...POINT_FORCE, id: 'a' })

        const error = errorOf(() => playback.addPointForce({ ...POINT_FORCE, id: 'a.position' }))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect(String((error as Error).message)).toContain('The id of a region or a point force takes no dot')
        expect(playback.getPointForces().map(({ id }) => id)).toEqual(['a'])
        expect(playback.getPointForce('a')?.position).toEqual(POINT_FORCE.position)
    })

    test("addRegion({ id: 'water.area' }) throws a PerseonConfigError and adds nothing", () => {
        const playback = playbackOf()

        const error = errorOf(() => playback.addRegion({ ...REGION, id: 'water.area' }))

        expect(error).toBeInstanceOf(PerseonConfigError)
        expect(String((error as Error).message)).toContain('The id of a region or a point force takes no dot')
        expect([...playback.regionIds]).toEqual([])
    })

    test('an id with no dot is still added', () => {
        const playback = playbackOf()

        playback.addPointForce(POINT_FORCE)
        playback.addRegion(REGION)

        expect(playback.getPointForce('pull')).toBeDefined()
        expect(playback.regionIds.has('water')).toBe(true)
    })
})
