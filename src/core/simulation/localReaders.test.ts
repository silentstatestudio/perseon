import { beforeEach, describe, expect, test } from 'vitest'
import { runTrace } from '../../characterization/harness'
import { animation, emitter, layer, type ParameterSpec } from '../../characterization/fixtures'
import type { Emitter } from './Emitter'

/**
 * Who draws a local.
 * Observed through what the particles hold, where a local read by `rotation`
 * shows its drawn value, and through the state of the emitter's generator,
 * which a draw it consumed moves. A particle draws from a generator of its
 * own, which no local draw moves.
 */

const SPAN = { min: 0, max: 100 }
const range = (id: string, sampleScope: 'playback' | 'emitter'): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 100 },
    value: SPAN,
    sampleScope,
})
/** Maps the local's 0-100 onto 0-1, inside every field domain it feeds. */
const identity = (sourceParameterId: string) => ({
    sourceParameterId,
    transferFunction: {
        points: [
            { x: 0, y: 0 },
            { x: 100, y: 1 },
        ],
        segmentBends: [0],
    },
})
const linkedTo = (id: string, sourceParameterId: string, sampleScope: 'playback' | 'emitter'): ParameterSpec => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 100 },
    value: identity(sourceParameterId),
    sampleScope,
})

/** Particles of emitter `index` on the first frame. */
const first = (config: Parameters<typeof runTrace>[0], index: number) =>
    runTrace(config, { frames: 1 }).last.particles.filter((particle) => particle.emitter === index)

const randomX = { kinetics: { position: { x: SPAN, y: 0 } } }

/** The state of the generator of emitter `id` after the first frame: what the emitter itself has drawn. */
const emitterRngState = (config: Parameters<typeof runTrace>[0], id: string) =>
    Array.from((runTrace(config, { frames: 1 }).playback.instance.getEmitter(id) as Emitter).getRng().getState())

describe('who draws a local', () => {
    beforeEach(() => expect.hasAssertions())

    describe('a playback local', () => {
        const secondOf = (readBy: 'emitter' | 'layer' | 'nobody') =>
            first(
                animation({
                    globalParameters: [range('unread', 'playback'), range('second', 'playback')],
                    emitters: [
                        emitter({
                            id: 'a',
                            ...(readBy === 'emitter' ? { startDelay: identity('unread') } : {}),
                            particles: layer({
                                rotation: { value: identity('second') },
                                ...(readBy === 'layer' ? { scale: { value: identity('unread') } } : {}),
                            }),
                        }),
                    ],
                }),
                0,
            )[0].rotation

        test('is drawn in the session whoever reads it: an emitter, a layer or nobody', () => {
            const byNobody = secondOf('nobody')
            expect(secondOf('layer')).toBeCloseTo(byNobody, 9)
            expect(secondOf('emitter')).toBeCloseTo(byNobody, 9)
        })

        test('an unread one still consumes its draw: the next local is the second of the playback stream', () => {
            const alone = first(
                animation({
                    globalParameters: [range('second', 'playback')],
                    emitters: [emitter({ id: 'a', particles: layer({ rotation: { value: identity('second') } }) })],
                }),
                0,
            )[0].rotation
            expect(secondOf('nobody')).not.toBeCloseTo(alone, 6)
        })
    })

    describe('an emitter local', () => {
        /** Each of `reads` reads a local `<id>Local` through its rotation; the others read nothing. */
        const config = (ids: string[], reads: string[]) =>
            animation({
                emitters: ids.map((id) =>
                    emitter({
                        id,
                        emission: { count: 2 },
                        localParameters: reads.includes(id) ? [range(`${id}Local`, 'emitter')] : [],
                        particles: layer({
                            ...(reads.includes(id) ? { rotation: { value: identity(`${id}Local`) } } : {}),
                            ...randomX,
                        }),
                    }),
                ),
            })
        const of = (cfg: ReturnType<typeof config>, index: number) =>
            first(cfg, index).map((particle) => [particle.rotation, particle.x])

        test('is drawn by each reading emitter with its own RNG, whatever its position', () => {
            const ab = config(['a', 'b'], ['a', 'b'])
            const ba = config(['b', 'a'], ['a', 'b'])
            expect(of(ba, 1)).toEqual(of(ab, 0))
            expect(of(ba, 0)).toEqual(of(ab, 1))
            // Two streams, two values.
            expect(of(ab, 0)[0][0]).not.toBeCloseTo(of(ab, 1)[0][0], 6)
        })

        test('is drawn once per cycle: both particles of a burst see the same value', () => {
            const [one, two] = of(config(['a'], ['a']), 0)
            expect(one[0]).toBeCloseTo(two[0], 9)
            expect(one[1]).not.toBeCloseTo(two[1], 6)
        })

        test('an emitter that does not read it consumes no RNG for it', () => {
            const readers = config(['a', 'b'], ['a'])
            const nobody = config(['a', 'b'], [])
            expect(emitterRngState(readers, 'b')).toEqual(emitterRngState(nobody, 'b'))
            // Control: the generator of the reading emitter did move.
            expect(emitterRngState(readers, 'a')).not.toEqual(emitterRngState(nobody, 'a'))
        })

        // The emitter's generator keeps its own draws and each particle has its own.
        test("a reader's draw moves none of its particles: they draw from generators of their own", () => {
            expect(of(config(['a', 'b'], ['a']), 0).map(([, x]) => x)).toEqual(
                of(config(['a', 'b'], []), 0).map(([, x]) => x),
            )
        })

        describe('read only through another local', () => {
            // The layer reads `linked`; `source` is read only by it, and `later` is read directly.
            const through = (declaration: string[]) => {
                const specs: Record<string, ParameterSpec> = {
                    linked: linkedTo('linked', 'source', 'emitter'),
                    source: range('source', 'emitter'),
                    later: range('later', 'emitter'),
                }
                return animation({
                    emitters: [
                        emitter({
                            id: 'a',
                            localParameters: declaration.map((id) => specs[id]),
                            particles: layer({
                                rotation: { value: identity('linked') },
                                scale: { value: identity('later') },
                                ...randomX,
                            }),
                        }),
                        emitter({ id: 'b', particles: layer(randomX) }),
                    ],
                })
            }
            const reader = (declaration: string[]) => {
                const [particle] = first(through(declaration), 0)
                return [particle.rotation, particle.scaleX, particle.x]
            }

            test('is drawn by the emitter that reads the Linked: its value reaches the particle', () => {
                const [rotation] = reader(['linked', 'source', 'later'])
                expect(rotation).toBeGreaterThan(0)
                expect(rotation).toBeLessThanOrEqual(1)
            })

            test('is drawn in topological order, not in declaration order', () => {
                const topological = reader(['source', 'linked', 'later'])
                expect(reader(['linked', 'source', 'later'])).toEqual(topological)
                expect(reader(['later', 'linked', 'source'])).not.toEqual(topological)
            })

            test('draws nothing in an emitter that reads none of them', () => {
                const plain = animation({
                    emitters: [
                        emitter({ id: 'a', particles: layer(randomX) }),
                        emitter({ id: 'b', particles: layer(randomX) }),
                    ],
                })
                const all = through(['linked', 'source', 'later'])
                expect(emitterRngState(all, 'b')).toEqual(emitterRngState(plain, 'b'))
                expect(first(all, 1)[0].x).toBeCloseTo(first(plain, 1)[0].x, 9)
                // Control: the generator of the reading emitter did move.
                expect(emitterRngState(all, 'a')).not.toEqual(emitterRngState(plain, 'a'))
            })
        })
    })
})
