import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { createStage, runTrace, type Stage, type TraceFrame } from '../../characterization/harness'
import { animation, emitter, layer, type EmitterSpec, type LayerSpec } from '../../characterization/fixtures'
import { assertEmitterOptions } from '../parameters/parameterValidation'
import { parseAnimationOptions } from '../serialization'
import type { FakeParticleGroup, FakeRenderNode } from '../testing'
import type { EmitterOptions, ParticleAnimationOptions, PerseonEvent } from '../types'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import type { PerseonPlayback } from './PerseonPlayback'

/**
 * `visible` in the engine config and in the API.
 *
 * What they pin down:
 *  - `EmitterOptions.visible` and `ParticleLayerOptions.visible`, optional and `true` by default, are
 *    the value the instance is born with and the one it goes back to in the pool. Live, `Emitter.visible`
 *    and `ParticleLayer.visible`, which respects the generation (`checkAlive`).
 *  - A layer is drawn if its group and its emitter's node are visible: that is the scene graph.
 *  - Hiding only stops drawing: births, the split between layers, counts and events do not change.
 *  - `reset()` and `stop()` keep the live value; the return to the pool gives back the config's; the
 *    rebuild of the group by an `option().set` keeps it, in its z-order place.
 *  - A view of a finished generation does not touch the reused instance and reports a diagnostic.
 *
 * Kinds of test:
 *  - CHARACTERIZATION: what the emitter already does, that without `visible` everything is as it
 *    was, and that hiding does not change the simulation.
 *  - SPECIFICATION: everything that reads `visible` of a group, the initial value from the config,
 *    the layer's setter and the validation.
 *
 * `visible` is read and written untyped (`visibleOf`, `setVisible`, the `hidden*` factories), so the same
 * helpers work on specs, render nodes and groups alike.
 */

// ── `visible`, without depending on the types ───────────────────────────────

type Visible = { visible?: unknown }
const visibleOf = (target: object): unknown => (target as Visible).visible
const setVisible = (target: object, value: boolean) => {
    ;(target as Visible).visible = value
}
const withVisible = <T extends object>(spec: T, visible: boolean): T => ({ ...spec, visible }) as T

/** Drawn = the group and its emitter's node visible. A group without the field counts as visible. */
const drawn = (node: FakeRenderNode, group: FakeParticleGroup) => node.visible && visibleOf(group) !== false

// ── Fixtures ────────────────────────────────────────────────────────────────

/** Two layers `a` and `b` in Random 1:1, 50/s, life 0.1 s: it is born, dies and fires `gone` on death. */
const twoLayers = (
    overrides: { a?: Partial<LayerSpec>; b?: Partial<LayerSpec>; emitter?: Partial<EmitterSpec> } = {},
) =>
    animation({
        externalForces: { gravity: 0 },
        events: ['gone'],
        emitters: [
            emitter({
                id: 'e',
                emission: { rate: 50 },
                ...overrides.emitter,
                particles: {
                    selectionMode: 'random',
                    values: [
                        {
                            value: layer({
                                id: 'a',
                                lifetime: 0.1,
                                events: { gone: { particleTrigger: 'onDeath' } },
                                ...overrides.a,
                            }),
                            weight: 1,
                        },
                        {
                            value: layer({
                                id: 'b',
                                lifetime: 0.1,
                                events: { gone: { particleTrigger: 'onDeath' } },
                                ...overrides.b,
                            }),
                            weight: 1,
                        },
                    ],
                },
            }),
        ],
    })

/** Three static layers (no rotation), to rebuild the middle one with `rotation.value`. */
const threeLayers = (middle: Partial<LayerSpec> = {}) =>
    animation({
        externalForces: { gravity: 0 },
        emitters: [
            emitter({
                id: 'e',
                emission: { rate: 50 },
                particles: {
                    selectionMode: 'ordered',
                    values: [
                        { value: layer({ id: 'first' }) },
                        { value: layer({ id: 'middle', ...middle }) },
                        { value: layer({ id: 'last' }) },
                    ],
                },
            }),
        ],
    })

let stages: Stage[] = []
const stageOf = (config: ParticleAnimationOptions): Stage => {
    const stage = createStage(config)
    stages.push(stage)
    return stage
}

const nodeOf = (stage: Stage, emitterIndex = 0) => stage.renderer.nodes[0].children[emitterIndex]
const groupsOf = (stage: Stage, emitterIndex = 0) => nodeOf(stage, emitterIndex).groups

let warn: MockInstance
beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    warn.mockRestore()
    stages.forEach((stage) => stage.destroy())
    stages = []
})

// ── validation and file ────────────────────────────────────────────────

describe('`visible` in the config: boolean, and a file that carries it loads', () => {
    const emitterOptions = (config: ParticleAnimationOptions): EmitterOptions => config.emitters[0]

    test('emitter with `visible: "no"` → PerseonConfigError with the path emitters[0].visible', () => {
        const options = withVisible(emitterOptions(twoLayers()), 'no' as unknown as boolean)
        const run = () => assertEmitterOptions(options, new Set(), undefined, 'emitters[0]')

        expect(run).toThrow(PerseonConfigError)
        try {
            run()
        } catch (error) {
            expect((error as PerseonConfigError).path).toBe('emitters[0].visible')
            expect((error as Error).message).toMatch(/emitters\[0\]\.visible must be a boolean/)
        }
    })

    test('layer 1 of two with `visible: "false"` → PerseonConfigError with the path emitters[0].particles.values[1].value.visible', () => {
        const config = twoLayers({ b: withVisible({}, 'false' as unknown as boolean) })
        const run = () => assertEmitterOptions(emitterOptions(config), new Set(), undefined, 'emitters[0]')

        expect(run).toThrow(PerseonConfigError)
        try {
            run()
        } catch (error) {
            expect((error as PerseonConfigError).path).toBe('emitters[0].particles.values[1].value.visible')
        }
    })

    test('single layer with `visible: 0` → PerseonConfigError with the path emitters[0].particles.visible', () => {
        const config = animation({
            emitters: [emitter({ particles: withVisible(layer(), 0 as unknown as boolean) })],
        })
        const run = () => assertEmitterOptions(emitterOptions(config), new Set(), undefined, 'emitters[0]')

        expect(run).toThrow(PerseonConfigError)
        try {
            run()
        } catch (error) {
            expect((error as PerseonConfigError).path).toBe('emitters[0].particles.visible')
        }
    })

    test('loading the animation rejects the same emitter (createAnimation)', () => {
        const config = twoLayers({ emitter: withVisible({}, 'no' as unknown as boolean) })

        expect(() => stageOf(config)).toThrow(PerseonConfigError)
    })

    test('preserved: boolean `visible`, in emitter and layer, passes validation', () => {
        const config = twoLayers({ emitter: withVisible({}, false), b: withVisible({}, true) })

        expect(() => assertEmitterOptions(emitterOptions(config), new Set(), undefined, 'emitters[0]')).not.toThrow()
    })

    test('preserved: parseAnimationOptions accepts a file with `visible: false` and leaves it as is', () => {
        const config = twoLayers({ emitter: withVisible({}, false), a: withVisible({}, false) })

        const parsed = parseAnimationOptions(JSON.stringify(config))

        expect(visibleOf(parsed.emitters[0])).toBe(false)
        const values = (parsed.emitters[0].particles as { values: { value: object }[] }).values
        expect(values.map((entry) => visibleOf(entry.value))).toEqual([false, undefined])
    })
})

// ── initial value ──────────────────────────────────────────────────────

describe('the instance is born with the `visible` of its config', () => {
    test('preserved: without `visible` in the config, the node and the layers are drawn', () => {
        const stage = stageOf(twoLayers())
        stage.play()

        expect(nodeOf(stage).visible).toBe(true)
        expect(groupsOf(stage).map((group) => drawn(nodeOf(stage), group))).toEqual([true, true])
    })

    test('a group is born visible: `IParticleGroup.visible` is `true` (FakeParticleGroup implements it)', () => {
        const stage = stageOf(twoLayers())
        stage.play()

        expect(groupsOf(stage).map(visibleOf)).toEqual([true, true])
    })

    test('emitter `visible: false`: its node is born hidden; its layers say `true` and are not drawn', () => {
        const stage = stageOf(twoLayers({ emitter: withVisible({}, false) }))
        const playback = stage.play()

        expect(nodeOf(stage).visible).toBe(false)
        expect(playback.emitters[0].visible).toBe(false)
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, true])
        expect(playback.emitters[0].layers.map(visibleOf)).toEqual([true, true])
        expect(groupsOf(stage).map((group) => drawn(nodeOf(stage), group))).toEqual([false, false])
    })

    test('layer `b` with `visible: false`: only its group is born hidden, and its view says so', () => {
        const stage = stageOf(twoLayers({ b: withVisible({}, false) }))
        const playback = stage.play()

        expect(nodeOf(stage).visible).toBe(true)
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, false])
        expect(visibleOf(playback.emitters[0].getLayer('a')!)).toBe(true)
        expect(visibleOf(playback.emitters[0].getLayer('b')!)).toBe(false)
    })

    test('a hidden layer keeps its group, in its place: it does not vanish from the z-order', () => {
        const stage = stageOf(threeLayers(withVisible({}, false)))
        stage.play()

        expect(groupsOf(stage)).toHaveLength(3)
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, false, true])
    })
})

// ── hiding does not change the simulation ──────────────────────────────

describe('hiding does not change what happens (guard)', () => {
    /** What the simulation decides, without what is drawn: per frame, who lives in which layer. */
    const simulationOf = (frames: TraceFrame[]) =>
        frames.map((frame) =>
            frame.particles.map((particle) => ({
                id: particle.id,
                emitter: particle.emitter,
                group: particle.group,
                x: particle.x,
                y: particle.y,
                alpha: particle.alpha,
            })),
        )

    const run = (config: ParticleAnimationOptions, hideLive = false) => {
        const events: { name: string; layer: string | undefined }[] = []
        const alive: number[] = []
        const perLayer: [number, number][] = []
        const trace = runTrace(config, {
            frames: 40,
            beforeFrame: (frame, playback: PerseonPlayback) => {
                if (frame === 1)
                    playback.on('gone', (event: PerseonEvent) =>
                        events.push({ name: event.name, layer: event.layer?.id }),
                    )
                if (hideLive && frame === 10) setVisible(playback.emitters[0].getLayer('b')!, false)
                alive.push(playback.numberOfParticles)
                perLayer.push([playback.getParticlesAliveById('a'), playback.getParticlesAliveById('b')])
            },
        })
        stages.push(trace.stage)
        return { simulation: simulationOf(trace.frames), events, alive, perLayer }
    }

    test('with a seed: the layer hidden from the config gives the same trace, counts and events with its layer', () => {
        const shown = run(twoLayers())
        const hidden = run(twoLayers({ b: withVisible({}, false) }))

        expect(shown.events.some((event) => event.layer === 'b')).toBe(true)
        expect(hidden.simulation).toEqual(shown.simulation)
        expect(hidden.alive).toEqual(shown.alive)
        expect(hidden.perLayer).toEqual(shown.perLayer)
        expect(hidden.events).toEqual(shown.events)
    })

    test('with a seed: the emitter hidden from the config gives the same trace', () => {
        const shown = run(twoLayers())
        const hidden = run(twoLayers({ emitter: withVisible({}, false) }))

        expect(hidden.simulation).toEqual(shown.simulation)
        expect(hidden.events).toEqual(shown.events)
    })

    test('with a seed: hiding the layer live midway changes nothing of what happens', () => {
        const shown = run(twoLayers())
        const hidden = run(twoLayers(), true)

        expect(hidden.simulation).toEqual(shown.simulation)
        expect(hidden.perLayer).toEqual(shown.perLayer)
        expect(hidden.events).toEqual(shown.events)
    })

    test('a hidden group keeps syncing and carrying its particles (syncFrame is not skipped)', () => {
        const stage = stageOf(twoLayers({ b: withVisible({}, false) }))
        stage.play()
        const [, hiddenGroup] = groupsOf(stage)
        const before = hiddenGroup.syncFrameCalls

        stage.pump(20, 5)

        expect(hiddenGroup.syncFrameCalls).toBeGreaterThan(before)
        expect(hiddenGroup.size).toBeGreaterThan(0)
    })
})

// ── live API ───────────────────────────────────────────────────────────

describe('`ParticleLayer.visible` live', () => {
    test('`getLayer(id).visible = false` hides its group, and reads back the same; `true` shows it again', () => {
        const stage = stageOf(twoLayers())
        const playback = stage.play()
        const view = playback.emitters[0].getLayer('b')!

        setVisible(view, false)
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, false])
        expect(visibleOf(view)).toBe(false)

        setVisible(view, true)
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, true])
        expect(visibleOf(view)).toBe(true)
    })

    test('the setter belongs to the public view: `ParticleLayer` has a `visible` get and set on its prototype', () => {
        const stage = stageOf(twoLayers())
        const view = stage.play().emitters[0].layers[0]
        const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(view), 'visible')

        expect(typeof descriptor?.get).toBe('function')
        expect(typeof descriptor?.set).toBe('function')
    })

    test("the layer's `visible` survives reset() and stop()", () => {
        const stage = stageOf(twoLayers())
        const playback = stage.play()
        stage.pump(20, 3)
        setVisible(playback.emitters[0].getLayer('b')!, false)

        playback.reset()
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, false])
        playback.stop()
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, false])
        expect(visibleOf(playback.emitters[0].getLayer('b')!)).toBe(false)
    })

    test("preserved: the emitter's `visible` survives reset() and stop()", () => {
        const stage = stageOf(twoLayers())
        const playback = stage.play()
        playback.emitters[0].visible = false

        playback.reset()
        expect(nodeOf(stage).visible).toBe(false)
        playback.stop()
        expect(nodeOf(stage).visible).toBe(false)
    })

    test('hiding the emitter hides the drawing of all its layers, which keep their own value', () => {
        const stage = stageOf(twoLayers({ b: withVisible({}, false) }))
        const playback = stage.play()

        playback.emitters[0].visible = false
        expect(groupsOf(stage).map((group) => drawn(nodeOf(stage), group))).toEqual([false, false])
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, false])

        playback.emitters[0].visible = true
        expect(groupsOf(stage).map((group) => drawn(nodeOf(stage), group))).toEqual([true, false])
    })
})

// ── return to the pool ─────────────────────────────────────────────────

type Way = 'natural end' | 'release()'
const WAYS: Way[] = ['natural end', 'release()']

/** A burst of one particle per layer that lives 0.1 s: the session ends by itself. */
const oneShot = (overrides: { a?: Partial<LayerSpec>; b?: Partial<LayerSpec>; emitter?: Partial<EmitterSpec> } = {}) =>
    animation({
        externalForces: { gravity: 0 },
        emitters: [
            emitter({
                id: 'e',
                emission: { count: 2 },
                ...overrides.emitter,
                particles: {
                    selectionMode: 'ordered',
                    values: [
                        { value: layer({ id: 'a', lifetime: 0.1, ...overrides.a }) },
                        { value: layer({ id: 'b', lifetime: 0.1, ...overrides.b }) },
                    ],
                },
            }),
        ],
    })

const giveBack = (stage: Stage, playback: PerseonPlayback, way: Way) => {
    if (way === 'release()') playback.release()
    else stage.pump(20, 30)
    expect(playback.alive).toBe(false)
}

describe.each(WAYS)('return to the pool by %s: the emitter and the layer go back to their config', (way) => {
    test('preserved: config without `visible`, emitter set to false → goes back to true (as before)', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        first.emitters[0].visible = false
        giveBack(stage, first, way)

        const second = stage.play()
        expect(nodeOf(stage).visible).toBe(true)
        expect(second.emitters[0].visible).toBe(true)
    })

    test('config without `visible`, layer set to false → goes back to true', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        setVisible(first.emitters[0].getLayer('b')!, false)
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, false])
        giveBack(stage, first, way)

        const second = stage.play()
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, true])
        expect(visibleOf(second.emitters[0].getLayer('b')!)).toBe(true)
    })

    test('config `visible: false` on emitter and layer, set to true → they go back to false', () => {
        const stage = stageOf(oneShot({ emitter: withVisible({}, false), b: withVisible({}, false) }))
        const first = stage.play()
        expect(nodeOf(stage).visible).toBe(false)
        first.emitters[0].visible = true
        setVisible(first.emitters[0].getLayer('b')!, true)
        giveBack(stage, first, way)

        const second = stage.play()
        expect(nodeOf(stage).visible).toBe(false)
        expect(second.emitters[0].visible).toBe(false)
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, false])
    })

    test('preserved: the root playback goes back to visible = true', () => {
        const stage = stageOf(oneShot({ emitter: withVisible({}, false) }))
        const first = stage.play()
        first.visible = false
        giveBack(stage, first, way)

        const second = stage.play()
        expect(second.visible).toBe(true)
        expect(stage.renderer.nodes[0].visible).toBe(true)
    })
})

// ── rebuilding the group ───────────────────────────────────────────────

describe('an `option().set` that rebuilds the group keeps the live `visible`, in its place', () => {
    test('hidden live and rebuilt: the new group, at position 1, is still hidden', () => {
        const stage = stageOf(threeLayers())
        const playback = stage.play()
        stage.pump(20, 3)
        const [first, middle, last] = groupsOf(stage)
        setVisible(playback.emitters[0].getLayer('middle')!, false)

        playback.emitters[0].getLayer('middle')!.option('rotation.value').set(1)

        const groups = groupsOf(stage)
        expect(middle.destroyed).toBe(true)
        expect(groups[0]).toBe(first)
        expect(groups[2]).toBe(last)
        expect(groups[1]).not.toBe(middle)
        expect(groups[1].options.dynamicProperties.rotation).toBe(true)
        expect(groups.map(visibleOf)).toEqual([true, false, true])
        expect(visibleOf(playback.emitters[0].getLayer('middle')!)).toBe(false)
    })

    test('hidden from the config and rebuilt: still hidden; shown afterwards, it is drawn', () => {
        const stage = stageOf(threeLayers(withVisible({}, false)))
        const playback = stage.play()
        stage.pump(20, 3)

        playback.emitters[0].getLayer('middle')!.option('rotation.value').set(1)
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, false, true])

        setVisible(playback.emitters[0].getLayer('middle')!, true)
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, true, true])
    })

    test('shown live (config hidden) and rebuilt: the new group is still visible (it copies the live one)', () => {
        const stage = stageOf(threeLayers(withVisible({}, false)))
        const playback = stage.play()
        setVisible(playback.emitters[0].getLayer('middle')!, true)

        playback.emitters[0].getLayer('middle')!.option('rotation.value').set(1)

        expect(groupsOf(stage).map(visibleOf)).toEqual([true, true, true])
    })
})

// ── hidden, rebuilt, returned and with a stale handle ─────────────────

describe('initial value versus live value', () => {
    test('rebuilt while hidden, shown and returned to the pool: it comes back hidden (its config)', () => {
        const stage = stageOf(
            animation({
                externalForces: { gravity: 0 },
                emitters: [
                    emitter({
                        id: 'e',
                        emission: { count: 2 },
                        particles: {
                            selectionMode: 'ordered',
                            values: [
                                { value: layer({ id: 'a', lifetime: 0.1 }) },
                                { value: withVisible(layer({ id: 'b', lifetime: 0.1 }), false) },
                            ],
                        },
                    }),
                ],
            }),
        )
        const first = stage.play()
        first.emitters[0].getLayer('b')!.option('rotation.value').set(1)
        setVisible(first.emitters[0].getLayer('b')!, true)
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, true])
        first.release()

        stage.play()
        expect(groupsOf(stage).map(visibleOf)).toEqual([true, false])
    })

    test('the setter of a view of a finished generation does not touch the reused instance and warns', () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        const staleView = first.emitters[0].getLayer('b')!
        first.release()
        const second = stage.play()
        expect(second.instance).toBe(first.instance)
        warn.mockClear()

        setVisible(staleView, false)

        expect(groupsOf(stage).map(visibleOf)).toEqual([true, true])
        expect(visibleOf(second.emitters[0].getLayer('b')!)).toBe(true)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toContain('layer.visible')
    })

    test("preserved: the setter of a finished generation's emitter does not touch it either, and warns", () => {
        const stage = stageOf(oneShot())
        const first = stage.play()
        const staleEmitter = first.emitters[0]
        first.release()
        stage.play()
        warn.mockClear()

        staleEmitter.visible = false

        expect(nodeOf(stage).visible).toBe(true)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toContain('emitter.visible')
    })
})
