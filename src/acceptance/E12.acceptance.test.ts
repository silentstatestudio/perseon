import { afterEach, describe, expect, test } from 'vitest'
import { createStage, WORLD, type Stage } from '../characterization/harness'
import { animation, emitter, layer } from '../characterization/fixtures'
import { linkTo } from './support'

/**
 * E12 · Weather. `rain` is a global and `emission.rate` is Linked to it. The wind arrives as
 * a vector and `simulateTime` is a setter.
 */

let stage: Stage
afterEach(() => stage.destroy())

/** How many particles were born over `frames` frames. */
const birthsIn = (frames: number) => {
    const seen = new Set(stage.snapshot().particles.map((particle) => particle.id))
    let born = 0
    for (let frame = 0; frame < frames; frame++) {
        for (const particle of stage.pump(20, 1).particles) {
            if (seen.has(particle.id)) continue
            seen.add(particle.id)
            born++
        }
    }
    return born
}

describe('E12: the weather', () => {
    test('the host changes the rain and the wind: births follow the rain and the drops drift with the wind', () => {
        stage = createStage({
            ...animation({
                emitters: [
                    emitter({
                        id: 'drops',
                        emission: { rate: linkTo('rain', 100) },
                        particles: layer({ lifetime: 100, externalForces: { windFactor: 1 } }),
                    }),
                ],
            }),
            globalParameters: [
                { id: 'rain', type: 'continuous', label: 'rain', domain: { min: 0, max: 100 }, value: 5 },
            ],
        })
        const perseon = stage.perseon
        const rainFx = stage.animation
        const sky = WORLD
        const returningFromPause = true
        const weather = {
            rain: 20,
            handlers: [] as Array<(w: { rain: number; windAngle: number; windSpeed: number }) => void>,
            on: (_: 'change', handler: (w: { rain: number; windAngle: number; windSpeed: number }) => void) =>
                weather.handlers.push(handler),
        }

        // ── the scenario code ──
        perseon.setGlobalParameter('rain', weather.rain)
        const rain = rainFx.prepare({ parent: sky })
        if (returningFromPause) rain.getEmitter('drops')!.simulateTime = 0
        rain.start()
        weather.on('change', (w) => {
            perseon.setGlobalParameter('rain', w.rain)
            rain.windVector = { angle: w.windAngle, magnitude: w.windSpeed }
        })
        // ── end ──

        const bornCalm = birthsIn(10)
        const calm = stage.snapshot().particles
        expect(bornCalm).toBeGreaterThan(0)
        expect(calm.every((particle) => particle.x === 0)).toBe(true)

        weather.handlers.forEach((handler) => handler({ rain: 100, windAngle: 0, windSpeed: 60 }))
        const bornStorm = birthsIn(10)

        expect(rain.getEmitter('drops')!.simulateTime).toBe(0)
        expect(rain.getEmitter('drops')!.option('initialState.simulateTime').overridden).toBe(true)
        expect(stage.snapshot().particles.some((particle) => particle.x > 1)).toBe(true)
        expect(bornStorm).toBeGreaterThan(bornCalm)
        expect(rain.windVector).toEqual({ angle: 0, magnitude: 60 })
    })

    test('returning from a pause skips the warm-up: nothing is alive before the first step', () => {
        stage = createStage({
            ...animation({
                emitters: [
                    emitter({
                        id: 'drops',
                        emission: { rate: linkTo('rain', 100) },
                        initialState: { simulateTime: 2 },
                        particles: layer({ lifetime: 100 }),
                    }),
                ],
            }),
            globalParameters: [
                { id: 'rain', type: 'continuous', label: 'rain', domain: { min: 0, max: 100 }, value: 50 },
            ],
        })
        const warm = stage.animation.prepare({ parent: WORLD })
        warm.start()
        const paused = stage.animation.prepare({ parent: WORLD })
        paused.getEmitter('drops')!.simulateTime = 0
        paused.start()

        const particles = stage.snapshot().particles
        expect(particles.filter((particle) => particle.root === 0).length).toBeGreaterThan(0)
        expect(particles.filter((particle) => particle.root === 1)).toHaveLength(0)
    })
})
