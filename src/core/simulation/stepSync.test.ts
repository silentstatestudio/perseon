import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { WORLD, createStage, type Stage } from '../../characterization/harness'
import { animation, emitter, layer, type EmitterSpec } from '../../characterization/fixtures'
import { describeAllocation, rounds, settledGrowth } from '../../testSupport/allocation'
import { FakeTicker } from '../testing'
import type {
    IParticleGroup,
    IParticleGroupOptions,
    IParticleVisualState,
    IRenderNode,
    IRenderRootNode,
    IRenderer,
    ITextureRef,
} from '../rendering'
import type { ParticleAnimationOptions } from '../types'
import { PerseonIntegration } from './PerseonIntegration'
import type { PerseonPlayback } from './PerseonPlayback'
import { Emitter } from './Emitter'

/**
 * When the render groups are synced. What these tests SUPPOSE is the following declaration:
 *
 *  - `syncFrame` is called once per layer in every step of the animation, after EVERY emitter has stepped, and
 *    never in a frame that has no step or while an emitter's start delay is still counting down.
 *  - An emitter whose own gate skips a step is not synced in it.
 *  - A host listener that throws leaves the step there, but the groups are synced all the same, and the error
 *    that leaves is the listener's, even if a group's own `syncFrame` throws too.
 *  - The warm-up syncs once per layer, when it is over, and that sync already holds the particles that top the
 *    emitter up to `ensureAliveCount`.
 */

const FRAME_MS = 1000 / 60
const BOOM = new Error('listener failed')
const SYNC_BOOM = new Error('sync failed')

/** What the renderer and the listeners saw, in order. */
type Entry =
    | { kind: 'frame'; index: number }
    | { kind: 'sync'; emitter: number; layer: number; held: number }
    | { kind: 'born'; emitter: number }

class Group implements IParticleGroup {
    public visible = true
    public readonly held: IParticleVisualState[] = []

    constructor(
        protected readonly _emitter: number,
        protected readonly _layer: number,
        protected readonly _log: Entry[],
        protected readonly _failing: { sync: Set<string> },
    ) {}

    get size(): number {
        return this.held.length
    }
    addParticle(particle: IParticleVisualState, index: number): void {
        this.held.splice(index, 0, particle)
    }
    removeParticle(particle: IParticleVisualState): void {
        const at = this.held.indexOf(particle)
        if (at >= 0) this.held.splice(at, 1)
    }
    removeAll(): void {
        this.held.length = 0
    }
    syncFrame(): void {
        this._log.push({ kind: 'sync', emitter: this._emitter, layer: this._layer, held: this.held.length })
        if (this._failing.sync.has(`${this._emitter}.${this._layer}`)) throw SYNC_BOOM
    }
    destroy(): void {
        this.held.length = 0
    }
}

class Node implements IRenderRootNode {
    public visible = true
    public x = 0
    public y = 0
    public readonly hostDestroyed = false
    protected _groups = 0
    protected _children = 0

    constructor(
        protected readonly _log: Entry[],
        protected readonly _failing: { sync: Set<string> },
        protected readonly _emitter: number = -1,
    ) {}

    mount(): void {}
    unmount(): void {}
    createChildNode(): IRenderNode {
        return new Node(this._log, this._failing, this._children++)
    }
    createParticleGroup(_options: IParticleGroupOptions): IParticleGroup {
        return new Group(this._emitter, this._groups++, this._log, this._failing)
    }
    setGroupIndex(): void {}
    destroyParticleGroup(group: IParticleGroup): void {
        group.destroy()
    }
    destroy(): void {}
}

class RecordingRenderer implements IRenderer {
    public readonly log: Entry[] = []
    public readonly failing = { sync: new Set<string>() }
    createRootNode(): IRenderRootNode {
        return new Node(this.log, this.failing)
    }
    resolveTexture(): ITextureRef {
        return { width: 1, height: 1 }
    }
    clearTextureCache(): void {}
    destroy(): void {}
}

/** Two layers per emitter, so that "once per layer" can be told from "once per emitter". */
const twoLayers = (extra: Partial<EmitterSpec> = {}, lifetime = 100): EmitterSpec =>
    emitter({
        emission: { rate: 120 },
        capacity: { maxAlive: 200 },
        ...extra,
        particles: {
            selectionMode: 'random',
            values: [
                {
                    value: layer({
                        lifetime,
                        events: { born: { particleTrigger: 'onSpawn' }, gone: { particleTrigger: 'onDeath' } },
                    }),
                },
                {
                    value: layer({
                        lifetime,
                        events: { born: { particleTrigger: 'onSpawn' }, gone: { particleTrigger: 'onDeath' } },
                    }),
                },
            ],
        },
    })

const configOf = (emitters: EmitterSpec[], rate = 60): ParticleAnimationOptions =>
    animation({ performance: { maxUpdateRate: rate }, events: ['born', 'gone'], emitters })

const open = (config: ParticleAnimationOptions) => {
    const renderer = new RecordingRenderer()
    const ticker = new FakeTicker()
    const perseon = new PerseonIntegration(renderer, ticker, 'warn')
    const created = perseon.createAnimation(config)
    let frame = 0
    const rig = {
        renderer,
        ticker,
        perseon,
        log: renderer.log,
        pb: undefined as unknown as PerseonPlayback,
        /** One 60 Hz frame; the error that left it, if any, is handed back instead of thrown. */
        frame: (deltaMS: number = FRAME_MS): unknown => {
            renderer.log.push({ kind: 'frame', index: frame++ })
            try {
                ticker.pump(deltaMS)
            } catch (error) {
                return error
            }
            return undefined
        },
        play: () => {
            rig.pb = created.play({ parent: WORLD })
            return rig.pb
        },
    }
    perseon.on('born', (event) => renderer.log.push({ kind: 'born', emitter: event.emitter.index }))
    return rig
}
type Rig = ReturnType<typeof open>

let warn: MockInstance
let rigs: Rig[] = []
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
    warn.mockRestore()
    rigs.forEach((rig) => rig.perseon.destroy())
    rigs = []
})
const rigOf = (config: ParticleAnimationOptions): Rig => {
    const rig = open(config)
    rigs.push(rig)
    return rig
}

/** The entries of every frame, split at the frame markers. The warm-up and the play call come before the first. */
const byFrame = (rig: Rig): Entry[][] => {
    const frames: Entry[][] = []
    for (const entry of rig.log) {
        if (entry.kind === 'frame') frames.push([])
        else frames[frames.length - 1]?.push(entry)
    }
    return frames
}
const syncs = (entries: Entry[]) => entries.filter((entry) => entry.kind === 'sync')

describe('one sync per layer and per step', () => {
    test('every frame of a steady display syncs each layer once', () => {
        const rig = rigOf(configOf([twoLayers()]))
        rig.play()
        for (let i = 0; i < 30; i++) rig.frame()

        for (const entries of byFrame(rig)) {
            const frameSyncs = syncs(entries)
            expect(frameSyncs.map((entry) => entry.kind === 'sync' && entry.layer).sort()).toEqual([0, 1])
        }
    })

    test('a frame with no step syncs nothing', () => {
        // 30 steps a second at 60 Hz: every second frame has no step.
        const rig = rigOf(configOf([twoLayers()], 30))
        rig.play()
        for (let i = 0; i < 40; i++) rig.frame()

        const counts = byFrame(rig).map((entries) => syncs(entries).length)
        expect(counts.filter((count) => count === 0)).toHaveLength(20)
        expect(counts.filter((count) => count === 2)).toHaveLength(20)
        // And never twice in one frame.
        expect(Math.max(...counts)).toBe(2)
    })

    test('nothing is synced while the start delay counts down', () => {
        const rig = rigOf(configOf([twoLayers({ playback: { startDelay: 0.5 } })]))
        const pb = rig.play()
        const frames: { elapsed: number; syncs: number }[] = []
        for (let i = 0; i < 60; i++) {
            rig.frame()
            frames.push({ elapsed: pb.elapsedTotal, syncs: syncs(byFrame(rig)[i]).length })
        }

        frames.filter((frame) => frame.elapsed < 0.5 - 1e-6).forEach((frame) => expect(frame.syncs).toBe(0))
        frames.filter((frame) => frame.elapsed > 0.5 + 1 / 60).forEach((frame) => expect(frame.syncs).toBe(2))
        expect(frames.some((frame) => frame.syncs > 0)).toBe(true)
    })

    test('a delay that never ends in the run means no sync at all', () => {
        const rig = rigOf(configOf([twoLayers({ playback: { startDelay: 1000 } })]))
        rig.play()
        for (let i = 0; i < 30; i++) rig.frame()

        expect(rig.log.filter((entry) => entry.kind === 'sync')).toHaveLength(0)
    })

    test('with two emitters each layer is synced once per step, after both have stepped', () => {
        const rig = rigOf(configOf([twoLayers(), twoLayers()]))
        rig.play()
        for (let i = 0; i < 30; i++) rig.frame()

        for (const entries of byFrame(rig)) {
            const kinds = entries.map((entry) => entry.kind)
            const firstSync = kinds.indexOf('sync')
            const lastBorn = kinds.lastIndexOf('born')
            // Both emitters were born into in the step (rate 120 on a 60 Hz step), all before the first sync.
            expect(new Set(entries.filter((entry) => entry.kind === 'born').map((entry) => entry.emitter))).toEqual(
                new Set([0, 1]),
            )
            expect(lastBorn).toBeLessThan(firstSync)
            const seen = syncs(entries).map((entry) => (entry.kind === 'sync' ? `${entry.emitter}.${entry.layer}` : ''))
            expect([...seen].sort()).toEqual(['0.0', '0.1', '1.0', '1.1'])
        }
    })
})

describe('an emitter whose own gate skips the step', () => {
    test('is not synced in it, and the others are', () => {
        const rig = rigOf(configOf([twoLayers(), twoLayers({ performance: { maxUpdateRate: 20 } })]))
        rig.play()
        for (let i = 0; i < 60; i++) rig.frame()

        const frames = byFrame(rig)
        const slowFrames: number[] = []
        frames.forEach((entries, index) => {
            const mine = syncs(entries).filter((entry) => entry.kind === 'sync' && entry.emitter === 0)
            const slow = syncs(entries).filter((entry) => entry.kind === 'sync' && entry.emitter === 1)
            expect(mine).toHaveLength(2)
            // Both layers or none: a gate does not open for one of them.
            expect([0, 2]).toContain(slow.length)
            if (slow.length > 0) slowFrames.push(index)
        })
        expect(slowFrames).toHaveLength(20)
        for (let i = 1; i < slowFrames.length; i++) expect(slowFrames[i] - slowFrames[i - 1]).toBe(3)
    })
})

describe('a listener that throws in the middle of a step', () => {
    /** A listener of `eventName` on the second emitter that throws the next time it is called. */
    const armed = (rig: Rig, eventName: string) => {
        let armedNow = false
        rig.perseon.on(eventName, (event) => {
            if (armedNow && event.emitter.index === 1) {
                armedNow = false
                throw BOOM
            }
        })
        return () => {
            armedNow = true
        }
    }
    const reached = (rig: Rig, frame: number) =>
        syncs(byFrame(rig)[frame])
            .map((entry) => (entry.kind === 'sync' ? `${entry.emitter}.${entry.layer}` : ''))
            .sort()

    /** Particles that live 0.05 s, so every step from the fourth on has deaths in both emitters. */
    const dying = () => rigOf(configOf([twoLayers({}, 0.05), twoLayers({}, 0.05)]))

    test('a death listener of the second emitter: its error is the one that leaves, and every layer is synced', () => {
        const rig = dying()
        rig.play()
        for (let i = 0; i < 10; i++) rig.frame()
        armed(rig, 'gone')()

        const error = rig.frame()

        expect(error).toBe(BOOM)
        expect(reached(rig, 10)).toEqual(['0.0', '0.1', '1.0', '1.1'])
        // And the next frame is a normal one.
        expect(rig.frame()).toBeUndefined()
        expect(reached(rig, 11)).toEqual(['0.0', '0.1', '1.0', '1.1'])
    })

    test('when a group’s own syncFrame throws too, the error that leaves is the listener’s', () => {
        const rig = dying()
        rig.play()
        for (let i = 0; i < 10; i++) rig.frame()
        armed(rig, 'gone')()
        rig.renderer.failing.sync.add('0.0')

        const error = rig.frame()

        expect(error).toBe(BOOM)
        // The group that failed was reached, and so were all the others.
        expect(reached(rig, 10)).toEqual(['0.0', '0.1', '1.0', '1.1'])
    })

    test('a group that throws with no listener failing is reported, and the others are still synced', () => {
        const rig = dying()
        rig.play()
        for (let i = 0; i < 10; i++) rig.frame()
        rig.renderer.failing.sync.add('0.0')

        const error = rig.frame()

        expect(error).toBe(SYNC_BOOM)
        expect(reached(rig, 10)).toEqual(['0.0', '0.1', '1.0', '1.1'])
    })

    test('a birth listener of the second emitter: the layers of both emitters are synced', () => {
        const rig = rigOf(configOf([twoLayers(), twoLayers()]))
        rig.play()
        rig.frame()
        armed(rig, 'born')()

        const error = rig.frame()

        expect(error).toBe(BOOM)
        expect(reached(rig, 1)).toEqual(['0.0', '0.1', '1.0', '1.1'])
    })
})

describe('the warm-up', () => {
    test('syncs each layer once, when it is over', () => {
        const rig = rigOf(configOf([twoLayers({ initialState: { simulateTime: 1 } })]))

        rig.play()

        const all = rig.log.filter((entry) => entry.kind === 'sync')
        expect(all.map((entry) => (entry.kind === 'sync' ? entry.layer : -1)).sort()).toEqual([0, 1])
        // The births of the whole warm-up come before it.
        const firstSync = rig.log.findIndex((entry) => entry.kind === 'sync')
        expect(rig.log.slice(firstSync).some((entry) => entry.kind === 'born')).toBe(false)
    })

    test('that sync already holds the particles of ensureAliveCount', () => {
        const rig = rigOf(
            configOf([
                twoLayers({ emission: { rate: 30 }, initialState: { simulateTime: 0.5, ensureAliveCount: 50 } }),
            ]),
        )

        const pb = rig.play()

        expect(pb.numberOfParticles).toBe(50)
        const synced = rig.log.flatMap((entry) => (entry.kind === 'sync' ? [entry.held] : []))
        expect(synced).toHaveLength(2)
        // The two layers hold the 50 between them at the moment of the sync.
        expect(synced.reduce((total, held) => total + held, 0)).toBe(50)
    })

    test('two emitters with different warm-ups are synced once each per layer', () => {
        const rig = rigOf(
            configOf([
                twoLayers({ initialState: { simulateTime: 1 } }),
                twoLayers({ initialState: { simulateTime: 0.5 } }),
            ]),
        )

        rig.play()

        const seen = rig.log.flatMap((entry) => (entry.kind === 'sync' ? [`${entry.emitter}.${entry.layer}`] : []))
        expect([...seen].sort()).toEqual(['0.0', '0.1', '1.0', '1.1'])
    })
})

describeAllocation('a step in steady state allocates nothing per frame', () => {
    const FRAMES = 6_000
    /**
     * Bytes a frame may allocate. A double that crosses a call is boxed (16 B) and a step hands two of them to
     * each emitter, so the floor is a few boxes: it measured between 35 and 60 B a frame on the calibrated Node.
     * What must not be there is an object, a closure or an array per frame.
     */
    const BOUND = 64

    test(`${FRAMES} frames with an emitter at its own rate and one without grow the heap by less than a small allocation each`, () => {
        // One long-lived particle per emitter and no births: what is measured is the clock, the gates and the sync.
        const stage: Stage = createStage(
            animation({
                performance: { maxUpdateRate: 60 },
                emitters: [
                    emitter({ id: 'a', emission: { count: 1 }, particles: layer({ id: 'main', lifetime: 1e6 }) }),
                    emitter({
                        id: 'b',
                        emission: { count: 1 },
                        performance: { maxUpdateRate: 20 },
                        particles: layer({ id: 'main', lifetime: 1e6 }),
                    }),
                ],
            }),
        )
        const pb = stage.play()
        // Straight to the instance: the fake ticker allocates a closure per pump, and this is not about it.
        const update = pb.instance.update.bind(pb.instance)
        const run = () => {
            for (let i = 0; i < FRAMES; i++) update(FRAME_MS)
        }
        const sink: object[] = []
        const allocate = () => {
            sink.length = 0
            for (let i = 0; i < FRAMES; i++) sink.push({ a: i, b: i, c: i })
        }

        const growth = settledGrowth(run, BOUND * FRAMES)
        const control = Math.max(...rounds(allocate))

        expect(control).toBeGreaterThan(100_000)
        expect(growth / FRAMES).toBeLessThan(BOUND)
        stage.destroy()
    })
})

describe('the end of an emitter', () => {
    test('its listener sees the groups already synced', () => {
        const config = animation({
            performance: { maxUpdateRate: 60 },
            events: ['done'],
            emitters: [
                emitter({
                    emission: { count: 1 },
                    eventBindings: { done: { emitterTrigger: 'onFinished' } },
                    particles: layer({ lifetime: 0.05 }),
                }),
            ],
        })
        const rig = rigOf(config)
        const seen: { frame: number; held: number[] }[] = []
        let frame = -1
        rig.perseon.on('done', () => {
            const current = rig.log.slice(rig.log.map((entry) => entry.kind).lastIndexOf('frame'))
            seen.push({ frame, held: current.flatMap((entry) => (entry.kind === 'sync' ? [entry.held] : [])) })
        })
        rig.play()

        for (let i = 0; i < 20; i++) {
            frame = i
            rig.frame()
        }

        // The particle died in this step: the sync that removes it from the group came before the listener.
        expect(seen).toEqual([{ frame: seen[0]?.frame, held: [0] }])
    })
})

describe('the births that top an emitter up after the warm-up', () => {
    test('without a warm-up, or during the start delay, they are synced when it is over', () => {
        const rig = rigOf(
            configOf([twoLayers({ playback: { startDelay: 1 }, initialState: { ensureAliveCount: 10 } })]),
        )

        const pb = rig.play()

        expect(pb.numberOfParticles).toBe(10)
        const synced = rig.log.flatMap((entry) => (entry.kind === 'sync' ? [entry.held] : []))
        expect(synced).toHaveLength(2)
        expect(synced.reduce((total, held) => total + held, 0)).toBe(10)
    })

    test('a listener that throws in one: the groups are synced and its error is the one that leaves', () => {
        const rig = rigOf(
            configOf([
                twoLayers({ initialState: { simulateTime: 0.5, ensureAliveCount: 50 }, emission: { rate: 30 } }),
            ]),
        )
        let topping = false
        const fill = Emitter.prototype.fillEnsureAliveCount
        const spy = vi.spyOn(Emitter.prototype, 'fillEnsureAliveCount').mockImplementation(function (this: Emitter) {
            topping = true
            fill.call(this)
        })
        rig.perseon.on('born', () => {
            if (topping) throw BOOM
        })

        try {
            expect(() => rig.play()).toThrow(BOOM)
        } finally {
            spy.mockRestore()
        }

        const synced = rig.log.flatMap((entry) => (entry.kind === 'sync' ? [entry.held] : []))
        expect(synced).toHaveLength(2)
        expect(synced.reduce((total, held) => total + held, 0)).toBeGreaterThan(0)
    })
})
