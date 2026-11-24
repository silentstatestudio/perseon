import { beforeEach, describe, expect, test } from 'vitest'
import { createStage, runTrace, type TraceFrame } from '../../characterization/harness'
import {
    animation,
    emitter,
    layer,
    singleLayer,
    type LayerSpec,
    type ParameterSpec,
} from '../../characterization/fixtures'
import { setParameter } from '../../characterization/surface'

/**
 * Locals of scope 'particle'.
 * Observed only through what the particles hold: a local read by `rotation`
 * shows its value there (identity curve, 0-100 onto 0-1).
 */

const SPAN = { min: 0, max: 100 }
const curve = (top: number) => ({
    points: [
        { x: 0, y: 0 },
        { x: top, y: top === 100 ? 1 : top },
    ],
    segmentBends: [0],
})
const identity = (sourceParameterId: string, top = 100) => ({ sourceParameterId, transferFunction: curve(top) })
const local = (id: string, value: ParameterSpec['value']): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 100 },
    value,
})
const list = (selectionMode: 'ordered' | 'shuffle', values = [10, 20, 30]) => ({
    values: values.map((value) => ({ value })),
    selectionMode,
})

/** A layer whose rotation is the local `p` (0-100 shown as 0-1). */
const reading = (value: ParameterSpec['value'], extra: Partial<LayerSpec> = {}, id = 'p') =>
    layer({ rotation: { value: identity(id) }, localParameters: [local(id, value)], ...extra })

const rotations = (frame: TraceFrame) => frame.particles.map((particle) => particle.rotation)
const percents = (frame: TraceFrame) => rotations(frame).map((rotation) => Math.round(rotation * 100))
const xs = (frame: TraceFrame) => frame.particles.map((particle) => particle.x)

describe('a particle-scope local', () => {
    beforeEach(() => expect.hasAssertions())

    describe('a Range', () => {
        const burst = (count: number) =>
            runTrace(singleLayer(reading(SPAN), { emission: { count } }), { frames: 1 }).last
        /** The emitter stream seen through a plain Range on x: draw i is `x_i / 100`. */
        const stream = (count: number) =>
            xs(
                runTrace(singleLayer({ kinetics: { position: { x: SPAN, y: 0 } } }, { emission: { count } }), {
                    frames: 1,
                }).last,
            ).map((x) => x / 100)

        test('is drawn by each particle at birth, with the emitter stream: particle i takes draw i', () => {
            const born = rotations(burst(4))
            stream(4).forEach((draw, i) => expect(born[i]).toBeCloseTo(draw, 9))
            expect(new Set(born).size).toBe(4)
        })

        // Indices of the draws the nodes see, as an x and y Range lay them out (2 per particle). The RNG's
        // own are 3i+1 and 3i+2: each birth first draws the particle's `seed`.
        test('is drawn before the fields: with a Range on x, particle i takes the draws an x and y Range see, 2i (local) and 2i+1 (x)', () => {
            const frame = runTrace(
                singleLayer(
                    { ...reading(SPAN), kinetics: { position: { x: SPAN, y: 0 } } },
                    { emission: { count: 3 } },
                ),
                { frames: 1 },
            ).last
            const draws = runTrace(
                singleLayer({ kinetics: { position: { x: SPAN, y: SPAN } } }, { emission: { count: 3 } }),
                { frames: 1 },
            ).last.particles.flatMap((p) => [p.x / 100, p.y / 100])
            frame.particles.forEach((particle, i) => {
                expect(particle.rotation).toBeCloseTo(draws[2 * i], 9)
                expect(particle.x / 100).toBeCloseTo(draws[2 * i + 1], 9)
            })
        })

        test('is stored: a particle keeps its value while it lives and later births do not touch it', () => {
            const trace = runTrace(singleLayer(reading(SPAN), { emission: { rate: 150 } }), { frames: 4 })
            const first = rotations(trace.frames[1])
            expect(first).toHaveLength(3)
            expect(rotations(trace.last).slice(0, 3)).toEqual(first)
            expect(new Set(rotations(trace.last)).size).toBe(12)
        })

        test('consumes no RNG when the layer does not read it', () => {
            const plain = singleLayer({ kinetics: { position: { x: SPAN, y: 0 } } }, { emission: { count: 4 } })
            const unread = singleLayer(
                { kinetics: { position: { x: SPAN, y: 0 } }, localParameters: [local('p', SPAN)] },
                { emission: { count: 4 } },
            )
            expect(xs(runTrace(unread, { frames: 1 }).last)).toEqual(xs(runTrace(plain, { frames: 1 }).last))
        })
    })

    describe('a List', () => {
        test('ordered walks its list through the particles of the layer, births and frames included', () => {
            const trace = runTrace(singleLayer(reading(list('ordered')), { emission: { rate: 150 } }), { frames: 4 })
            expect(trace.frames.map((frame) => frame.particles.length)).toEqual([0, 3, 6, 9, 12])
            expect(percents(trace.last)).toEqual([10, 20, 30, 10, 20, 30, 10, 20, 30, 10, 20, 30])
        })

        test('the memory belongs to the layer: each emitter walks its own list of the same local from the start', () => {
            // One root local, read by the layers of both emitters (the fixtures hoist it from the first).
            const trace = runTrace(
                animation({
                    emitters: [
                        emitter({ id: 'a', emission: { count: 2 }, particles: reading(list('ordered')) }),
                        emitter({
                            id: 'b',
                            emission: { count: 2 },
                            particles: layer({ rotation: { value: identity('p') } }),
                        }),
                    ],
                }),
                { frames: 1 },
            )
            const of = (index: number) =>
                trace.last.particles
                    .filter((particle) => particle.emitter === index)
                    .map((particle) => Math.round(particle.rotation * 100))
            expect(of(0)).toEqual([10, 20])
            expect(of(1)).toEqual([10, 20])
        })

        test('shuffle deals bags: every run of three births holds each item once, however the births are spread', () => {
            const spread = runTrace(singleLayer(reading(list('shuffle')), { emission: { rate: 150 } }), { frames: 3 })
            const burst = runTrace(singleLayer(reading(list('shuffle')), { emission: { count: 9 } }), { frames: 1 })
            const bags = (values: number[]) => [0, 3, 6].map((at) => values.slice(at, at + 3).sort((a, b) => a - b))

            bags(percents(burst.last)).forEach((bag) => expect(bag).toEqual([10, 20, 30]))
            expect(percents(spread.last)).toEqual(percents(burst.last))
        })
    })

    describe('a Linked', () => {
        test('is evaluated in the values phase of every tick: a change of its source reaches particles already alive', () => {
            const trace = runTrace(
                animation({
                    globalParameters: [local('c', 20)],
                    emitters: [
                        emitter({ emission: { rate: 50 }, particles: reading(identity('c'), { lifetime: 10 }) }),
                    ],
                }),
                {
                    frames: 4,
                    beforeFrame: (frame, playback) => {
                        if (frame === 3) setParameter(playback, 'c', 60)
                    },
                },
            )
            expect(rotations(trace.frames[2])[0]).toBeCloseTo(0.002, 9)
            const after = rotations(trace.frames[4])
            // One particle per 20 ms frame: the ones alive follow, not only the new ones.
            expect(after.length).toBeGreaterThan(1)
            after.forEach((rotation) => expect(rotation).toBeCloseTo(0.006, 9))
        })

        test('reads the fields of its own particle: each one follows its own life progress', () => {
            const trace = runTrace(
                animation({
                    emitters: [
                        emitter({
                            emission: { rate: 50 },
                            particles: layer({
                                lifetime: 1,
                                rotation: { value: identity('p', 1) },
                                localParameters: [
                                    { ...local('p', identity('lifeProgress', 1)), domain: { min: 0, max: 1 } },
                                ],
                            }),
                        }),
                    ],
                }),
                { frames: 5 },
            )
            const alive = rotations(trace.last)
            expect(alive.length).toBeGreaterThan(1)
            expect(alive[0]).toBeGreaterThan(0)
            // Born one after another: the older, the further along (the first frame bears two of the same age).
            alive.slice(1).forEach((rotation, i) => expect(rotation).toBeLessThanOrEqual(alive[i]))
            expect(alive[0]).toBeGreaterThan(alive.at(-1) as number)
        })

        test('a cycle between a field and a local (rotation <- p <- rotation) is rejected on load', () => {
            const config = singleLayer(
                layer({
                    rotation: { value: identity('p', 1) },
                    localParameters: [{ ...local('p', identity('rotation', 1)), domain: { min: 0, max: 1 } }],
                }),
            )
            expect(() => createStage(config)).toThrow(/cycle/i)
        })

        test('goes between the fields it reads and those that read it: p <- rotation <- c, alpha <- p is 0.3 from the first frame', () => {
            const trace = runTrace(
                animation({
                    globalParameters: [local('c', 30)],
                    emitters: [
                        emitter({
                            emission: { rate: 50 },
                            particles: layer({
                                lifetime: 10,
                                rotation: { value: identity('c') },
                                alpha: { value: identity('p', 1) },
                                localParameters: [
                                    { ...local('p', identity('rotation', 1)), domain: { min: 0, max: 1 } },
                                ],
                            }),
                        }),
                    ],
                }),
                { frames: 3 },
            )
            for (const frame of trace.frames.slice(1)) {
                expect(frame.particles.length).toBeGreaterThan(0)
                frame.particles.forEach((particle) => expect(particle.alpha).toBeCloseTo(0.3, 9))
            }
        })
    })
})
