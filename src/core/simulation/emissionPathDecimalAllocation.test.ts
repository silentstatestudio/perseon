import { expect, test } from 'vitest'
import { animation, emitter, layer } from '../../characterization/fixtures'
import { describeAllocation, settledGrowth } from '../../testSupport/allocation'
import { SimulationOnlyRenderer } from '../../testSupport/SimulationOnlyRenderer'
import { FakeTicker } from '../testing'
import { PerseonAnimation } from './PerseonAnimation'

/**
 * How much the path of the emission origin allocates when a game follows a sprite: `traceTo` with coordinates
 * that are not whole numbers, at each of the three levels, every frame. Unlike writing `x` and `y`, where a
 * fraction is boxed on its way into the setter, the call allocates nothing, and neither does a birth placed on
 * the path.
 *
 * In a file of its own and with one measurement, for the reason `emissionPathAllocation.test.ts` gives: how many
 * numbers the JavaScript engine boxes depends on what the process compiled before.
 */

const FRAME_MS = 1000 / 60
const FRAMES = 3_000
/** Notices a frame at each level. */
const CALLS = 8

describeAllocation('traceTo with fractions in every frame', () => {
    // The floor of a step of the neighbouring tests: a few boxed numbers a frame, whatever the notices.
    const BOUND = 64

    test(`${FRAMES} frames of ${CALLS} notices with fractions at each level allocate nothing per notice or birth`, () => {
        const anim = new PerseonAnimation(
            animation({
                performance: { maxUpdateRate: 60 },
                randomness: { seed: 3 },
                emitters: [
                    emitter({
                        id: 'a',
                        emission: { rate: 600 },
                        capacity: { maxAlive: 200 },
                        particles: layer({
                            id: 'main',
                            lifetime: 0.1,
                            kinetics: { position: { x: 5, y: 5 }, velocity: { angle: 1, magnitude: 50 } },
                        }),
                    }),
                ],
            }),
            new SimulationOnlyRenderer(),
            new FakeTicker(),
        )
        const playback = anim.play({ parent: { name: 'world' } })
        const levels = [
            playback.transform,
            playback.getEmitter('a')!.transform,
            playback.getEmitter('a')!.getLayer('main')!.transform,
        ]
        const update = playback.instance.update.bind(playback.instance)
        let tick = 0
        const run = () => {
            for (let frame = 0; frame < FRAMES; frame++) {
                for (let call = 0; call < CALLS; call++) {
                    for (let level = 0; level < 3; level++) {
                        levels[level].traceTo(((tick + call) & 63) + 0.37, (call & 15) - 0.61)
                    }
                }
                tick += 1
                update(FRAME_MS)
            }
        }
        const growth = settledGrowth(run, BOUND * FRAMES) / FRAMES
        const alive = playback.instance.emitters[0].numberOfParticles
        anim.destroy()
        expect(alive).toBeGreaterThan(20)
        expect(growth).toBeLessThan(BOUND)
    })
})
