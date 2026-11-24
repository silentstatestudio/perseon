import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, type Stage } from '../../characterization/harness'
import { animation, emitter, layer, type LayerSpec } from '../../characterization/fixtures'
import { countModulatorEvaluations } from '../../characterization/surface'
import type { Emitter } from '../simulation/Emitter'
import type { ParticleItem } from '../simulation/ParticleItem'
import type { ParticleLayer } from '../simulation/ParticleLayer'
import type { PerseonPlayback } from '../simulation/PerseonPlayback'
import type { ModulatorOptions, ParameterModifier } from '../types'
import { expectedNoise, noiseOptions, noiseSalt, sineOptions } from './noiseTestSupport'

/**
 * Hot recompilation with Noise, in the three paths that compile a stack. The risk is that
 * switching Sine ↔ Noise displaces the clock slots (see `unitProgram.ts` and
 * `ParticleLayer.ts`):
 *
 *   - scalar: `rotation.value` with nothing below it (`compileModulatedNumber`);
 *   - composed: `rotation.value` over `rotation.velocity` (`compileComposedNumber`);
 *   - polar: `kinetics.velocity.angle` with an acceleration below it (`kinetics.ts`).
 *
 * Stack: two different clock sines (A and B) and, between them, an oscillator X that goes
 * from Sine to Noise and back, with strength 0 so that the value is exactly A + B and it
 * shows whether each sine still reads its own slot.
 *
 * SPECIFICATION: with X in Noise, the DX5 spy (`countModulatorEvaluations`, over
 * `Modulator.prototype.evaluate`) counts only the two sines per tick: X is not a
 * `Modulator`. The noise of live particles must be per particle, survive a recompilation
 * that touches neither its path nor its index, and change (a declared limit) when an
 * earlier modifier is deleted.
 *
 * CHARACTERIZATION (must stay green): the A + B values are not displaced by recompiling.
 */

const SINE_A = sineOptions({ frequency: 1, amplitude: 0.1 })
const SINE_B = sineOptions({ frequency: 3, amplitude: 0.05 })
const sineAt = (options: ModulatorOptions, time: number) =>
    options.offset + options.amplitude * Math.sin(2 * Math.PI * (options.phase + time * options.frequency))

const modifier = (modulator: ModulatorOptions, strength = 1): ParameterModifier => ({
    source: { type: 'modulator', modulator },
    blend: 'add',
    strength,
})

/** A, X (strength 0) and B: the value is A + B whatever X is. */
const stack = (x: ModulatorOptions) => ({
    base: 0,
    modifiers: [modifier(SINE_A), modifier(x, 0), modifier(SINE_B)],
})

interface Route {
    name: string
    /** The option set on the layer. */
    path: 'rotation.value' | 'kinetics.velocity.angle'
    layer: (value: unknown) => Partial<LayerSpec>
    /** What the stack gives, read back from the particle. */
    read: (p: ParticleItem) => number
}

const ROUTES: Route[] = [
    {
        name: 'scalar (rotation.value with nothing below)',
        path: 'rotation.value',
        layer: (value) => ({ rotation: { value: value as never } }),
        read: (p) => p.rotation,
    },
    {
        name: 'composed (rotation.value over rotation.velocity)',
        path: 'rotation.value',
        layer: (value) => ({ rotation: { value: value as never, velocity: 0 } }),
        read: (p) => p.rotation,
    },
    {
        name: 'polar (kinetics.velocity.angle with an acceleration below)',
        path: 'kinetics.velocity.angle',
        layer: (value) => ({
            kinetics: {
                velocity: { angle: value as never, magnitude: 100 },
                acceleration: { angle: 0, magnitude: 0 },
            },
        }),
        read: (p) => Math.atan2(p.velocityY, p.velocityX),
    },
]

/** Rotation stays inside (0, 2π) once the stack is offset: a wrap would hide nothing, but reads better. */
const OFFSET = 1

const stageFor = (route: Route, value: unknown) =>
    createStage(
        animation({
            emitters: [
                emitter({
                    id: 'e',
                    emission: { count: 6 },
                    particles: layer({ id: 'l', ...route.layer(value) }),
                }),
            ],
        }),
    )

const layerOf = (playback: PerseonPlayback): ParticleLayer =>
    (playback.instance.getEmitter('e') as Emitter).getLayer('l') as ParticleLayer

const items = (stage: Stage): ParticleItem[] =>
    stage.renderer.nodes[0].children[0].groups[0].particles as unknown as ParticleItem[]

const withOffset = (value: { base: number; modifiers: ParameterModifier[] }) => ({ ...value, base: OFFSET })

beforeEach(() => expect.hasAssertions())

describe.each(ROUTES)('hot recompilation, route $name', (route) => {
    const set = (playback: PerseonPlayback, value: unknown) =>
        layerOf(playback)
            .option(route.path)
            .set(value as never)

    test('characterization: Sine ↔ Sine with other numbers does not displace A or B (value A + B)', () => {
        const stage = stageFor(route, withOffset(stack(sineOptions({ frequency: 2 }))))
        const playback = stage.play()
        stage.pump(20, 2)
        for (let round = 0; round < 4; round++) {
            set(playback, withOffset(stack(sineOptions({ frequency: 2 + round }))))
            stage.pump(20, 2)
            const time = playback.instance.elapsedTotal
            for (const p of items(stage))
                expect(route.read(p)).toBeCloseTo(OFFSET + sineAt(SINE_A, time) + sineAt(SINE_B, time), 9)
        }
    })

    test('spec: Sine → Noise → Sine several times; the neighboring sines read their slot and are evaluated once per tick', () => {
        const stage = stageFor(route, withOffset(stack(sineOptions({ frequency: 2 }))))
        const playback = stage.play()
        stage.pump(20, 2)
        const evaluationsPerTick: number[] = []
        for (let round = 0; round < 6; round++) {
            const x = round % 2 === 0 ? noiseOptions({ frequency: 2 }) : sineOptions({ frequency: 2 })
            set(playback, withOffset(stack(x)))
            evaluationsPerTick.push(countModulatorEvaluations(() => stage.pump(20, 3)) / 3)
            const time = playback.instance.elapsedTotal
            for (const p of items(stage))
                expect(route.read(p)).toBeCloseTo(OFFSET + sineAt(SINE_A, time) + sineAt(SINE_B, time), 9)
        }
        // Noise never reaches `Modulator`: 2 sines with X in Noise, 3 with X in Sine.
        expect(evaluationsPerTick).toEqual([2, 3, 2, 3, 2, 3])
    })
})

describe('spec · the noise of live particles and recompilations', () => {
    const NOISE = noiseOptions({ frequency: 2, amplitude: 0.3 })
    /** rotation.value = 1 + A + N: N is what is left after A. */
    const value = (sineA: ModulatorOptions, ...rest: ParameterModifier[]) => ({
        base: OFFSET,
        modifiers: [modifier(sineA), ...rest],
    })
    const route = ROUTES[0]
    const noiseOf = (stage: Stage, sineA: ModulatorOptions | null, time: number) =>
        items(stage).map((p) => route.read(p) - OFFSET - (sineA === null ? 0 : sineAt(sineA, time)))

    /** Two stages from the same config: one edited, one left as it was, pumped in step. */
    const twin = () => {
        const edited = stageFor(route, value(SINE_A, modifier(NOISE)))
        const reference = stageFor(route, value(SINE_A, modifier(NOISE)))
        const playback = edited.play()
        const referencePlayback = reference.play()
        edited.pump(20, 3)
        reference.pump(20, 3)
        const pump = (ticks: number) => {
            edited.pump(20, ticks)
            reference.pump(20, ticks)
            return playback.instance.elapsedTotal
        }
        return { edited, reference, playback, referencePlayback, pump }
    }

    test('a recompilation that keeps path, index, seed and options does not change the noise of live particles', () => {
        const { edited, reference, playback, pump } = twin()
        const otherSineA = sineOptions({ frequency: 1, amplitude: 0.2 })
        layerOf(playback)
            .option('rotation.value')
            .set(value(otherSineA, modifier(NOISE)) as never)
        const time = pump(3)

        const mine = noiseOf(edited, otherSineA, time)
        const theirs = noiseOf(reference, SINE_A, time)
        mine.forEach((noise, index) => expect(noise).toBeCloseTo(theirs[index], 9))
        expect(new Set(theirs.map((noise) => noise.toFixed(9))).size, 'the noise is not per particle').toBe(
            theirs.length,
        )
    })

    test('deleting the previous modifier regenerates the noise (salt by index, a declared limit); undoing it brings it back', () => {
        const { edited, reference, playback, pump } = twin()
        // The Noise moves from index 1 to index 0: its salt changes.
        layerOf(playback)
            .option('rotation.value')
            .set({ base: OFFSET, modifiers: [modifier(NOISE)] } as never)
        let time = pump(2)
        const moved = noiseOf(edited, null, time)
        const kept = noiseOf(reference, SINE_A, time)
        moved.forEach((noise, index) =>
            expect(noise, 'the noise did not change when moving to another index').not.toBeCloseTo(kept[index], 6),
        )

        // Undo: the stack as it was gives the sequence of the reference again.
        layerOf(playback)
            .option('rotation.value')
            .set(value(SINE_A, modifier(NOISE)) as never)
        time = pump(2)
        const back = noiseOf(edited, SINE_A, time)
        const reference2 = noiseOf(reference, SINE_A, time)
        back.forEach((noise, index) => expect(noise).toBeCloseTo(reference2[index], 9))
        expect(new Set(reference2.map((noise) => noise.toFixed(9))).size, 'the noise is not per particle').toBe(
            reference2.length,
        )
    })

    test('a lone clock Noise is not counted as a Modulator evaluation (DX5 does not count the noise)', () => {
        const stage = stageFor(route, { base: OFFSET, modifiers: [modifier(NOISE)] })
        stage.play()
        stage.pump(20, 1)
        expect(countModulatorEvaluations(() => stage.pump(20, 4))).toBe(0)
    })
})

describe.each([ROUTES[1], ROUTES[2]])('noise value with non-zero strength, composed route $name', (route) => {
    const NOISE = noiseOptions({ frequency: 2, amplitude: 0.3, offset: 0.2 })
    const set = (playback: PerseonPlayback, value: unknown) =>
        layerOf(playback)
            .option(route.path)
            .set(value as never)

    /** The stack and what it must give: the noise takes the salt `${path}#${index}` of its own position. */
    const noiseSecond = { modifiers: [modifier(SINE_A), modifier(NOISE)], noiseIndex: 1 }
    const noiseFirst = { modifiers: [modifier(NOISE), modifier(SINE_B)], noiseIndex: 0 }
    const sineSecond = { modifiers: [modifier(SINE_A), modifier(sineOptions({ frequency: 2 }))], noiseIndex: -1 }

    const expectValues = (stage: Stage, playback: PerseonPlayback, config: typeof noiseSecond) => {
        const time = playback.instance.elapsedTotal
        for (const p of items(stage)) {
            let expected = OFFSET
            config.modifiers.forEach((m, index) => {
                const source = m.source as { modulator: ModulatorOptions }
                const options = source.modulator
                expected +=
                    options.shape === 'noise'
                        ? expectedNoise(options, p.seed, noiseSalt(route.path, index), time)
                        : sineAt(options, time)
            })
            expect(route.read(p)).toBeCloseTo(expected, 9)
        }
    }

    test('the value is the formula with the salt of its path, before and after recompiling and restoring the stack', () => {
        const stage = stageFor(route, { base: OFFSET, modifiers: noiseSecond.modifiers })
        const playback = stage.play()
        stage.pump(20, 3)
        expectValues(stage, playback, noiseSecond)
        expect(new Set(items(stage).map((p) => route.read(p).toFixed(9))).size, 'the noise is not per particle').toBe(
            items(stage).length,
        )

        // Sine ↔ Noise at the same index, then the noise moves to index 0 (its salt changes), then back.
        for (const config of [sineSecond, noiseSecond, noiseFirst, sineSecond, noiseSecond]) {
            set(playback, { base: OFFSET, modifiers: config.modifiers })
            stage.pump(20, 3)
            expectValues(stage, playback, config)
        }
    })
})
