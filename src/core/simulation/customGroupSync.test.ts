import { describe, expect, test } from 'vitest'
import { FakeTicker, createTestAnimation } from '../testing'
import type {
    IParticleGroup,
    IParticleGroupOptions,
    IParticleVisualState,
    IRenderNode,
    IRenderRootNode,
    IRenderer,
    ITextureRef,
} from '../rendering'
import type { ParticleLayerOptions, ParticleLimitStrategy } from '../types'

/**
 * A renderer of the host's own, written against the public group interface alone. What these tests
 * SUPPOSE is what the interface says:
 *
 *  - `removeParticle` is called for every particle that dies, at the moment it dies: the particle
 *    still has the visual state it had, and the group does not hold it afterwards.
 *  - `syncFrame` is called once per layer in every step the emitter runs, after the births and deaths
 *    of that step, and not while the emitter's start delay is still counting down.
 *
 * A group that keeps its own list and drops a particle right in `removeParticle` must see nothing
 * different from before the engine batched anything.
 */

const STEP_MS = 20
const TEXTURE = '__test_texture__'

type Call =
    | { kind: 'add'; group: number; x: number; y: number }
    | { kind: 'remove'; group: number; x: number; y: number; held: number }
    | { kind: 'removeAll'; group: number }
    | { kind: 'sync'; group: number; held: number }
    /** Not a group call: a death listener of the playback, in the same order as the calls. */
    | { kind: 'gone'; layer: number | undefined; x: number; y: number }
    | { kind: 'born'; layer: number | undefined; held: number }

class RecordingGroup implements IParticleGroup {
    public visible = true
    public readonly held: IParticleVisualState[] = []

    constructor(
        public readonly index: number,
        protected readonly _calls: Call[],
    ) {}

    get size(): number {
        return this.held.length
    }

    addParticle(particle: IParticleVisualState, index: number): void {
        this.held.splice(index, 0, particle)
        this._calls.push({ kind: 'add', group: this.index, x: particle.x, y: particle.y })
    }

    removeParticle(particle: IParticleVisualState): void {
        const at = this.held.indexOf(particle)
        if (at >= 0) this.held.splice(at, 1)
        this._calls.push({
            kind: 'remove',
            group: this.index,
            x: particle.x,
            y: particle.y,
            held: this.held.length,
        })
    }

    removeAll(): void {
        this.held.length = 0
        this._calls.push({ kind: 'removeAll', group: this.index })
    }

    syncFrame(): void {
        this._calls.push({ kind: 'sync', group: this.index, held: this.held.length })
    }

    destroy(): void {
        this.held.length = 0
    }
}

class RecordingNode implements IRenderRootNode {
    public visible = true
    public x = 0
    public y = 0
    public readonly groups: RecordingGroup[] = []
    public readonly hostDestroyed = false

    constructor(protected readonly _calls: Call[]) {}

    mount(): void {}
    unmount(): void {}

    createChildNode(): IRenderNode {
        // One emitter node per emitter, sharing the one list of calls.
        return new RecordingNode(this._calls)
    }

    createParticleGroup(_options: IParticleGroupOptions): IParticleGroup {
        const group = new RecordingGroup(this.groups.length, this._calls)
        this.groups.push(group)
        return group
    }

    setGroupIndex(): void {}

    destroyParticleGroup(group: IParticleGroup): void {
        group.destroy()
    }

    destroy(): void {
        this.groups.forEach((group) => group.destroy())
    }
}

class RecordingRenderer implements IRenderer {
    public readonly calls: Call[] = []
    /** Every emitter node created, in order. */
    public readonly emitterNodes: RecordingNode[] = []

    createRootNode(): IRenderRootNode {
        const calls = this.calls
        const emitterNodes = this.emitterNodes
        return new (class extends RecordingNode {
            public override createChildNode(): IRenderNode {
                const node = new RecordingNode(calls)
                emitterNodes.push(node)
                return node
            }
        })(calls)
    }

    resolveTexture(): ITextureRef {
        return { width: 1, height: 1 }
    }

    clearTextureCache(): void {}
    destroy(): void {}
}

interface Options {
    limit?: ParticleLimitStrategy
    maxAlive?: number
    rate?: number
    lifetime?: ParticleLayerOptions['lifetime']
    twoLayers?: boolean
    startDelay?: number
    seed?: number
}

const createRig = (options: Options = {}) => {
    const { limit = 'preventNew', maxAlive = 12, rate = 200, lifetime = { min: 0.05, max: 0.2 } } = options
    const renderer = new RecordingRenderer()
    const layer: ParticleLayerOptions = {
        texture: TEXTURE,
        lifetime,
        // Away from the origin and moving, so a particle that had been reset would be told by its x and y.
        kinetics: {
            position: { x: { min: 10, max: 100 }, y: { min: 10, max: 100 } },
            velocity: { angle: 0, magnitude: 100 },
        },
        events: { born: { particleTrigger: 'onSpawn' }, gone: { particleTrigger: 'onDeath' } },
    }
    const emitter = createTestAnimation({
        ticker: new FakeTicker(),
        renderer,
        events: ['born', 'gone'],
        randomness: { seed: options.seed ?? 1 },
        capacity: { maxAlive, limitStrategy: limit },
        emission: { rate },
        ...(options.startDelay === undefined ? {} : { playback: { startDelay: options.startDelay } }),
        particles:
            options.twoLayers === true
                ? { selectionMode: 'random', values: [{ value: layer }, { value: layer }] }
                : layer,
    })
    const rig = {
        emitter,
        renderer,
        calls: renderer.calls,
        /** Runs inside the death listener, after it is written to the calls. */
        onGone: undefined as (() => void) | undefined,
        steps: 0,
        run() {
            rig.steps += 1
            emitter.playback.update(STEP_MS)
        },
        groupsHeld: () => renderer.emitterNodes[0].groups.map((group) => group.held),
    }
    emitter.playback.listen('born', (event) => {
        renderer.calls.push({
            kind: 'born',
            layer: event.layer?.index,
            held: rig.groupsHeld().reduce((total, held) => total + held.length, 0),
        })
    })
    emitter.playback.listen('gone', (event) => {
        const snapshot = event.particle
        if (snapshot === undefined) throw new Error('a death without a particle')
        renderer.calls.push({ kind: 'gone', layer: event.layer?.index, x: snapshot.x, y: snapshot.y })
        rig.onGone?.()
    })
    emitter.playback.start(true)
    return rig
}

type Rig = ReturnType<typeof createRig>

const count = (rig: Rig, kind: Call['kind']) => rig.calls.filter((call) => call.kind === kind).length

/** Every death is followed at once by the group's `removeParticle` for that very particle, with its state intact. */
const expectRemovedInTheAct = (rig: Rig) => {
    const calls = rig.calls
    let deaths = 0
    calls.forEach((call, index) => {
        if (call.kind !== 'gone') return
        deaths += 1
        const next = calls[index + 1]
        expect(next?.kind).toBe('remove')
        if (next?.kind === 'remove') {
            // The state of the particle as the event saw it: not the one a recycled particle has.
            expect(next.x).toBe(call.x)
            expect(next.y).toBe(call.y)
            expect(next.x).toBeGreaterThan(0)
            if (call.layer !== undefined) expect(next.group).toBe(call.layer)
        }
    })
    return deaths
}

/** No group call of a kind sits between the previous step's sync and this step's own. */
const syncsPerStep = (rig: Rig, group: number) =>
    rig.calls.filter((call) => call.kind === 'sync' && call.group === group)

describe('a group of the host’s own, in the normal step', () => {
    const cases: { title: string; options: Options }[] = [
        { title: 'particles that expire', options: { limit: 'preventNew', rate: 100, maxAlive: 40 } },
        { title: 'evictions by killOldest at a full limit', options: { limit: 'killOldest', rate: 300, maxAlive: 6 } },
        { title: 'evictions by killRandom at a full limit', options: { limit: 'killRandom', rate: 300, maxAlive: 6 } },
        { title: 'expiry and evictions together', options: { limit: 'killOldest', rate: 250, maxAlive: 15 } },
    ]

    test.each(cases)('$title: one removeParticle per death, in the act, and one syncFrame per step', ({ options }) => {
        const rig = createRig(options)
        const maxAlive = options.maxAlive ?? 12
        const removeAllAtStart = count(rig, 'removeAll')
        for (let i = 0; i < 150; i++) {
            const before = count(rig, 'sync')
            rig.run()
            expect(count(rig, 'sync')).toBe(before + 1)
            // The group holds what the emitter holds: nothing waits for the sync to be dropped.
            expect(rig.groupsHeld()[0]).toEqual([...rig.emitter.particles])
        }
        const born = count(rig, 'born')
        const deaths = expectRemovedInTheAct(rig)
        expect(deaths).toBeGreaterThan(50)
        expect(count(rig, 'add')).toBe(born)
        expect(count(rig, 'remove')).toBe(deaths)
        expect(born - deaths).toBe(rig.emitter.numberOfParticles)
        expect(count(rig, 'sync')).toBe(150)
        // Only the engine's own start cleared the groups; no step does.
        expect(count(rig, 'removeAll')).toBe(removeAllAtStart)

        // Removal is immediate: at no birth, and at no sync, does the group hold more than the limit.
        for (const call of rig.calls) {
            if (call.kind === 'born') expect(call.held).toBeLessThanOrEqual(maxAlive)
            if (call.kind === 'sync') expect(call.held).toBeLessThanOrEqual(maxAlive)
        }
    })

    test('every removal comes before the sync of its own step', () => {
        const rig = createRig({ limit: 'killOldest', rate: 300, maxAlive: 8 })
        for (let i = 0; i < 80; i++) rig.run()
        // Each step ends with one sync; a remove after the last sync of a step belongs to the next one.
        // So between two syncs, the group's held count after the last removal equals what the next sync reports.
        let held = 0
        for (const call of rig.calls) {
            if (call.kind === 'add') held += 1
            if (call.kind === 'remove') held -= 1
            if (call.kind === 'sync') expect(call.held).toBe(held)
        }
    })

    test('two layers: each group gets its own calls, one sync per step each', () => {
        const rig = createRig({ twoLayers: true, limit: 'killOldest', rate: 300, maxAlive: 10 })
        for (let i = 0; i < 100; i++) rig.run()
        const perGroup = (kind: Call['kind'], group: number) =>
            rig.calls.filter((call) => 'group' in call && call.kind === kind && call.group === group).length
        const perLayer = (kind: 'born' | 'gone', layer: number) =>
            rig.calls.filter((call) => call.kind === kind && call.layer === layer).length
        for (const group of [0, 1]) {
            expect(syncsPerStep(rig, group)).toHaveLength(100)
            expect(perGroup('add', group)).toBe(perLayer('born', group))
            expect(perGroup('remove', group)).toBe(perLayer('gone', group))
            expect(perLayer('gone', group)).toBeGreaterThan(20)
        }
        expectRemovedInTheAct(rig)
    })

    test('a death listener that throws: the removal is still done in the act, and the broken step is synced', () => {
        const rig = createRig({ limit: 'preventNew', rate: 200, maxAlive: 30 })
        let deaths = 0
        rig.onGone = () => {
            deaths += 1
            if (deaths === 4) throw new Error('listener failed')
        }
        let errors = 0
        for (let i = 0; i < 100; i++) {
            const before = count(rig, 'sync')
            try {
                rig.run()
            } catch {
                errors += 1
            }
            // A step that broke off is synced all the same, once.
            expect(count(rig, 'sync')).toBe(before + 1)
            expect(rig.groupsHeld()[0]).toEqual([...rig.emitter.particles])
        }
        expect(errors).toBe(1)
        expectRemovedInTheAct(rig)
        expect(count(rig, 'remove')).toBe(count(rig, 'gone'))
        expect(count(rig, 'sync')).toBe(100)
    })
})

describe('the start delay of the emitter', () => {
    test('no syncFrame while it counts down, one per step once it is over', () => {
        const rig = createRig({ startDelay: 0.1, rate: 200 })
        const deltas: number[] = []
        let bornBefore = 0
        const bornInStep: number[] = []
        for (let i = 0; i < 30; i++) {
            const before = count(rig, 'sync')
            rig.run()
            deltas.push(count(rig, 'sync') - before)
            bornInStep.push(count(rig, 'born') - bornBefore)
            bornBefore = count(rig, 'born')
        }
        const first = deltas.indexOf(1)
        // 0.1 s of delay at 20 ms a step: a few steps without a sync, give or take the step it ends in.
        expect(first).toBeGreaterThanOrEqual(4)
        expect(first).toBeLessThanOrEqual(6)
        expect(deltas.slice(0, first).every((delta) => delta === 0)).toBe(true)
        expect(deltas.slice(first).every((delta) => delta === 1)).toBe(true)
        // Nothing is born, or drawn, in the steps without a sync.
        expect(bornInStep.slice(0, first).every((born) => born === 0)).toBe(true)
        expect(count(rig, 'add')).toBe(count(rig, 'born'))
        expect(count(rig, 'sync')).toBe(30 - first)
    })

    test('the same with two layers: no group is synced during the delay', () => {
        const rig = createRig({ startDelay: 0.1, twoLayers: true })
        for (let i = 0; i < 4; i++) rig.run()
        expect(count(rig, 'sync')).toBe(0)
        for (let i = 0; i < 10; i++) rig.run()
        expect(syncsPerStep(rig, 0).length).toBe(syncsPerStep(rig, 1).length)
        expect(syncsPerStep(rig, 0).length).toBeGreaterThan(5)
    })
})
