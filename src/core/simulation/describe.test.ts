import { afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from 'vitest'
import { animation, emitter, layer, type ParameterSpec } from '../../characterization/fixtures'
import { FakeRenderer, FakeTicker } from '../testing'
import type { CustomParameterOption, ParticleAnimationOptions, PointForceConfig } from '../types'
import type { PerseonAnimation } from './PerseonAnimation'
import { PerseonIntegration } from './PerseonIntegration'

/**
 * Introspection, `animation.describe()` and `handle.describe()` (`AnimationDescription` and
 * `ParameterDescription`). The minimum `describe` of an option
 * handle exists; what these tests SUPPOSE of the rest is the following declaration:
 *
 *  - `animation.describe()` answers `{ globalParameters, localParameters, events, emitters, pointForces,
 *    regions }`. Globals are copies of the declarations and only they are in `globalParameters`; locals
 *    carry their `sampleScope`, resolved to `'playback'` when the declaration leaves it out; `events`, the
 *    point forces and the regions are lists of names / ids; each emitter is `{ id, layers: [{ id }] }`.
 *  - The animation's description tells the data and the template's defaults (`animation.param(id).set`):
 *    a local's `value` is the default when there is one. It never tells what an instance does.
 *  - `handle.describe()` of a local (`playback.param(id)`) answers the same `ParameterDescription` as an
 *    option's: `kind: 'value'`, `strategy` of its config, `pinned`, and `stage` by its `sampleScope`:
 *    `'session'` for `'playback'`, `'cycle'` for `'emitter'`, `'birth'` for `'particle'`; a Linked one in
 *    the `'tick'`, a pinned one `'immediate'`.
 *  - A dead handle can read its shape: `describe()` neither throws nor reports, under any policy.
 *
 * Type checks are made by `pnpm typecheck`; vitest does not look at types.
 */

// ── Fixtures ────────────────────────────────────────────────────────────────

/** Over the global `speed` [0, 500], onto [0, 1]: a value every node of the tests accepts. */
const UNIT = {
    points: [
        { x: 0, y: 0 },
        { x: 500, y: 1 },
    ],
    segmentBends: [0],
}
const linkTo = (sourceParameterId: string) => ({ sourceParameterId, transferFunction: UNIT })

const localOf = (
    id: string,
    sampleScope: 'playback' | 'emitter' | 'particle',
    value: ParameterSpec['value'],
): ParameterSpec => ({ id, type: 'continuous', label: `Label ${id}`, domain: { min: 0, max: 500 }, value, sampleScope })

const SPEED = {
    id: 'speed',
    type: 'continuous' as const,
    label: 'Speed',
    domain: { min: 0, max: 500 },
    value: 7,
}

/** A local that leaves its `sampleScope` out: it is a `'playback'` one. */
const SIZE: CustomParameterOption = {
    id: 'size',
    type: 'continuous',
    label: 'Size',
    domain: { min: 0, max: 500 },
    value: 3,
}

const POINT_FORCE: PointForceConfig = {
    id: 'pull',
    name: 'Pull',
    position: { x: 10, y: 20 },
    mode: 'attract',
    strength: 100,
    radius: 100,
    falloff: 'none',
    enabled: true,
}
const ZONE = { id: 'zone', area: { center: { x: 0, y: 0 }, width: 4000, height: 4000 } }

/** Two emitters (`a` with layer `main`, an anonymous one with an anonymous layer), a global, three locals of each scope. */
const richConfig = (): ParticleAnimationOptions => {
    const base = animation({
        externalForces: { gravity: 0 },
        pointForces: [POINT_FORCE],
        regions: [ZONE],
        events: ['hit'],
        emitters: [
            {
                ...emitter({
                    id: 'a',
                    emission: { rate: 50, duration: 2 },
                    particles: layer({
                        id: 'main',
                        kinetics: { position: { x: 0, y: 0 }, maxVelocity: 100 },
                        alpha: { value: linkTo('speed'), velocity: 0 },
                        rotation: { value: 1 },
                    }),
                }),
                localParameters: [localOf('hue', 'emitter', { min: 10, max: 20 })],
            },
            emitter({
                emission: { rate: 5 },
                particles: layer({ localParameters: [localOf('wobble', 'particle', linkTo('speed'))] }),
            }),
        ],
    })
    return {
        ...base,
        globalParameters: [SPEED],
        localParameters: [SIZE, ...(base.localParameters ?? [])],
    }
}

const world = { name: 'world' }

let warn: MockInstance
beforeEach(() => {
    expect.hasAssertions()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

const rig = (config = richConfig(), diagnostics?: 'warn' | 'throw' | 'silent') => {
    const ticker = new FakeTicker()
    const perseon = new PerseonIntegration(new FakeRenderer(), ticker, diagnostics)
    const fx = perseon.createAnimation(config) as PerseonAnimation
    return { perseon, fx, ticker }
}

// ── animation.describe() ────────────────────────────────────────────────────

describe('animation.describe(): the shape of the description', () => {
    test('tells the globals, the locals with their sampleScope, the events, the emitters with their layers, the point forces and the regions', () => {
        const { fx } = rig()

        const description = fx.describe()

        expect(description).toEqual({
            globalParameters: [SPEED],
            localParameters: [
                { ...SIZE, sampleScope: 'playback' },
                expect.objectContaining({ id: 'hue', sampleScope: 'emitter', value: { min: 10, max: 20 } }),
                expect.objectContaining({ id: 'wobble', sampleScope: 'particle', value: linkTo('speed') }),
            ],
            events: ['hit'],
            emitters: [
                { id: 'a', layers: [{ id: 'main' }] },
                { id: undefined, layers: [{ id: undefined }] },
            ],
            pointForces: ['pull'],
            regions: ['zone'],
        })
    })

    test('keeps the globals out of the locals, and the locals out of the globals', () => {
        const { fx } = rig()

        const description = fx.describe()

        expect(description.globalParameters.map((parameter) => parameter.id)).toEqual(['speed'])
        expect(description.localParameters.map((parameter) => parameter.id)).not.toContain('speed')
    })

    test('an animation that declares none of it answers empty lists', () => {
        const { fx } = rig(animation())

        expect(fx.describe()).toEqual({
            globalParameters: [],
            localParameters: [],
            events: [],
            emitters: [{ id: undefined, layers: [{ id: undefined }] }],
            pointForces: [],
            regions: [],
        })
    })

    test('hands out copies: changing what it answers changes nothing, and two calls are two objects', () => {
        const { fx } = rig()
        const first = fx.describe()
        const pristine = structuredClone(first)

        first.globalParameters.push({ ...SPEED, id: 'intruder' })
        first.globalParameters[0].label = 'changed'
        ;(first.globalParameters[0].domain as { max: number }).max = 1
        first.localParameters[0].sampleScope = 'particle'
        first.localParameters.length = 0
        first.events.push('intruder')
        first.emitters[0].layers.push({ id: 'intruder' })
        first.emitters.length = 0
        first.pointForces.push('intruder')
        first.regions.push('intruder')

        const second = fx.describe()
        expect(second).toEqual(pristine)
        expect(second).not.toBe(first)
        expect(second.globalParameters).not.toBe(first.globalParameters)
        expect(second.localParameters).not.toBe(first.localParameters)
        expect(fx.options.globalParameters?.[0].label).toBe('Speed')
        expect(fx.options.globalParameters?.[0].domain).toEqual({ min: 0, max: 500 })
        expect(fx.describe().globalParameters[0]).not.toBe(fx.describe().globalParameters[0])
    })

    test("tells the data and the template's defaults, never what an instance does", () => {
        const { fx } = rig()
        const live = fx.prepare({ parent: world })

        live.param('size').set(99)
        live.option('externalForces.gravity').set(500)
        live.addPointForce({ ...POINT_FORCE, id: 'extra' })
        live.addEventName('mine')

        expect(fx.describe()).toEqual(rig().fx.describe())

        fx.param('size').set(9)

        const size = fx.describe().localParameters.find((parameter) => parameter.id === 'size')
        expect(size).toMatchObject({ value: 9, sampleScope: 'playback' })
        expect(fx.options.localParameters?.find((parameter) => parameter.id === 'size')?.value).toBe(3)

        fx.param('size').reset()

        expect(fx.describe().localParameters.find((parameter) => parameter.id === 'size')?.value).toBe(3)
    })
})

// ── handle.describe() ───────────────────────────────────────────────────────

describe('handle.describe(): a node, with its stage and its strategy', () => {
    test('has the shape of ParameterDescription', () => {
        const { fx } = rig()
        const pb = fx.prepare({ parent: world })

        expect(pb.option('externalForces.gravity').describe()).toEqual({
            path: 'externalForces.gravity',
            kind: 'constant',
            stage: 'tick',
            domain: { min: -1000, max: 1000, step: 1, decimals: 0 },
            overridden: false,
            pinned: false,
            active: true,
        })
    })

    test('hands out copies: changing what it answers changes nothing, and two calls are two objects', () => {
        const { fx } = rig()
        const pb = fx.prepare({ parent: world })
        const block = pb.getEmitter('a')!.getLayer('main')!.option('alpha')
        const first = block.describe()
        const pristine = structuredClone(first)

        first.path = 'changed'
        first.stage = 'immediate'
        first.overridden = true
        if (first.fields !== undefined) first.fields.value = 'immediate'

        const second = block.describe()
        expect(second).toEqual(pristine)
        expect(second).not.toBe(first)
        expect(second.fields).not.toBe(block.describe().fields)
    })

    test('the emitter values: rate and duration, Fixed or Linked in the tick; Range or List when the cycle is armed', () => {
        const { fx } = rig()
        const pb = fx.prepare({ parent: world })
        const emitterA = pb.getEmitter('a')!
        const rate = emitterA.option('emission.rate')
        const duration = emitterA.option('emission.duration')

        expect(rate.describe()).toMatchObject({ stage: 'tick', strategy: 'fixed' })
        expect(duration.describe()).toMatchObject({ stage: 'tick', strategy: 'fixed' })

        rate.set({ min: 10, max: 20 })
        duration.set({ values: [{ value: 1 }, { value: 2 }], selectionMode: 'ordered' })

        expect(rate.describe()).toMatchObject({ stage: 'cycle', strategy: 'range' })
        expect(duration.describe()).toMatchObject({ stage: 'cycle', strategy: 'list' })

        rate.set(linkTo('speed'))
        duration.set(linkTo('speed'))

        expect(rate.describe()).toMatchObject({ stage: 'tick', strategy: 'linked' })
        expect(duration.describe()).toMatchObject({ stage: 'tick', strategy: 'linked' })
    })

    test('the rest of the nodes: playback, emitter and layer', () => {
        const { fx } = rig()
        const pb = fx.prepare({ parent: world })
        const emitterA = pb.getEmitter('a')!
        const main = emitterA.getLayer('main')!

        expect(pb.option('externalForces.gravity').describe().stage).toBe('tick')
        expect(pb.option('pointForces.pull.strength').describe().stage).toBe('tick')
        expect(pb.option('regions.zone.area').describe().stage).toBe('tick')
        expect(pb.option('performance.maxUpdateRate').describe().stage).toBe('immediate')
        expect(emitterA.option('emission.count').describe().stage).toBe('cycle')
        expect(emitterA.option('playback.interval').describe().stage).toBe('cycle')
        expect(emitterA.option('playback.startDelay').describe().stage).toBe('session')
        expect(emitterA.option('capacity.initialPoolSize').describe().stage).toBe('construction')
        expect(main.option('blendMode').describe().stage).toBe('construction')
        expect(main.option('lifetime').describe()).toMatchObject({ stage: 'birth', strategy: 'fixed' })
        expect(main.option('kinetics.maxVelocity').describe().stage).toBe('tick')
    })

    test('a block says the stage of each child: maxVelocity in the tick, a Linked value in the tick, a Fixed one at birth', () => {
        const { fx } = rig()
        const pb = fx.prepare({ parent: world })
        const main = pb.getEmitter('a')!.getLayer('main')!

        const kinetics = main.option('kinetics').describe()
        const alpha = main.option('alpha').describe()
        const rotation = main.option('rotation').describe()

        expect(kinetics).toMatchObject({ path: 'kinetics', kind: 'record', stage: 'birth' })
        expect(kinetics.fields).toMatchObject({ position: 'birth', maxVelocity: 'tick' })
        expect(alpha).toMatchObject({ kind: 'record', stage: 'birth' })
        expect(alpha.fields).toMatchObject({ value: 'tick', velocity: 'birth' })
        expect(rotation.fields).toMatchObject({ value: 'birth' })
    })

    test('a block follows the change of strategy of its children', () => {
        const { fx } = rig()
        const main = fx.prepare({ parent: world }).getEmitter('a')!.getLayer('main')!

        main.option('alpha.value').set(0.5)

        expect(main.option('alpha').describe().fields).toMatchObject({ value: 'birth' })

        main.option('alpha.value').set(linkTo('speed'))

        expect(main.option('alpha').describe().fields).toMatchObject({ value: 'tick' })
    })

    test("a record of a point force says its own fields' stages", () => {
        const { fx } = rig()
        const pb = fx.prepare({ parent: world })

        const description = pb.option('pointForces.pull').describe()

        expect(description).toMatchObject({ path: 'pointForces.pull', kind: 'record', active: true })
        expect(description.fields).toMatchObject({ strength: 'tick' })
    })

    test('an inactive node still describes itself, as inactive, without a strategy', () => {
        const { fx } = rig()
        const main = fx.prepare({ parent: world }).getEmitter('a')!.getLayer('main')!

        const positionX = main.option('kinetics.position.x')
        main.option('kinetics.position').set({ center: { x: 0, y: 0 }, width: 10, height: 10 })
        const x = positionX.describe()

        expect(x).toMatchObject({ path: 'kinetics.position.x', active: false })
        expect(x.strategy).toBeUndefined()
    })

    test('reflects the overlay of its instance: set shows as overridden and as the new strategy, in that instance only', () => {
        const { fx } = rig()
        const own = fx.prepare({ parent: world })
        const other = fx.prepare({ parent: world })

        own.getEmitter('a')!.option('emission.rate').set({ min: 1, max: 2 })
        own.option('externalForces.gravity').set(80)

        expect(own.getEmitter('a')!.option('emission.rate').describe()).toMatchObject({
            strategy: 'range',
            stage: 'cycle',
            overridden: true,
        })
        expect(own.option('externalForces.gravity').describe()).toMatchObject({ overridden: true })
        expect(other.getEmitter('a')!.option('emission.rate').describe()).toMatchObject({
            strategy: 'fixed',
            stage: 'tick',
            overridden: false,
        })
        expect(other.option('externalForces.gravity').describe()).toMatchObject({ overridden: false })

        own.option('externalForces.gravity').reset()

        expect(own.option('externalForces.gravity').describe().overridden).toBe(false)
    })
})

describe('param(id).describe(): a local of an instance', () => {
    test('says the stage by its sampleScope: session, cycle or birth', () => {
        const { fx } = rig()
        const pb = fx.prepare({ parent: world })

        expect(pb.param('size').describe()).toEqual({
            path: 'size',
            kind: 'value',
            stage: 'session',
            strategy: 'fixed',
            domain: { min: 0, max: 500 },
            overridden: false,
            pinned: false,
            active: true,
        })
        expect(pb.param('hue').describe()).toMatchObject({ stage: 'cycle', strategy: 'range' })
        expect(pb.param('wobble').describe()).toMatchObject({ stage: 'tick', strategy: 'linked' })
    })

    test('a local with a Linked strategy is read in the tick whatever its scope, and a Fixed one in its scope', () => {
        const { fx } = rig()
        const pb = fx.prepare({ parent: world })

        pb.param('size').set(linkTo('speed'))
        pb.param('wobble').set({ min: 1, max: 2 })

        expect(pb.param('size').describe()).toMatchObject({ stage: 'tick', strategy: 'linked', overridden: true })
        expect(pb.param('wobble').describe()).toMatchObject({ stage: 'birth', strategy: 'range', overridden: true })
    })

    test('a pinned local takes effect at once, and says it is pinned and overridden', () => {
        const { fx } = rig()
        const pb = fx.prepare({ parent: world })

        pb.param('size').set(4)

        expect(pb.param('size').describe()).toMatchObject({ stage: 'immediate', pinned: true, overridden: true })

        pb.param('size').reset()

        expect(pb.param('size').describe()).toMatchObject({ stage: 'session', pinned: false, overridden: false })
    })

    test("a template's default pins the local of the instances prepared after it, without making it overridden", () => {
        const { fx } = rig()
        const before = fx.prepare({ parent: world })

        fx.param('size').set(9)
        const after = fx.prepare({ parent: world })

        expect(before.param('size').describe()).toMatchObject({ pinned: false, overridden: false })
        expect(after.param('size').describe()).toMatchObject({ pinned: true, overridden: false })
    })

    test('hands out copies: two calls are two objects', () => {
        const { fx } = rig()
        const size = fx.prepare({ parent: world }).param('size')
        const first = size.describe()

        first.pinned = true
        first.path = 'changed'

        expect(size.describe()).toMatchObject({ path: 'size', pinned: false })
        expect(size.describe()).not.toBe(size.describe())
    })
})

// ── Dead handles ────────────────────────────────────────────────────────────

describe('a dead handle: describe() is a read of shape, allowed', () => {
    test("neither an option's nor a local's describe() throws or warns, even under the 'throw' policy", () => {
        const { fx } = rig(richConfig(), 'throw')
        const pb = fx.prepare({ parent: world })
        const gravity = pb.option('externalForces.gravity')
        const rate = pb.getEmitter('a')!.option('emission.rate')
        const size = pb.param('size')
        const alive = {
            gravity: gravity.describe(),
            rate: rate.describe(),
            size: size.describe(),
        }

        pb.release()

        expect(pb.alive).toBe(false)
        expect(() => gravity.describe()).not.toThrow()
        expect(gravity.describe()).toMatchObject({ path: alive.gravity.path, kind: 'constant', stage: 'tick' })
        expect(rate.describe()).toMatchObject({ path: alive.rate.path, kind: 'value', stage: alive.rate.stage })
        expect(size.describe()).toMatchObject({ path: 'size', kind: 'value', stage: alive.size.stage })
        expect(warn).not.toHaveBeenCalled()
    })

    test('the animation describes itself while its instances come and go, and after a handle died', () => {
        const { fx } = rig()
        const pb = fx.play({ parent: world })
        const before = fx.describe()

        pb.release()

        expect(fx.describe()).toEqual(before)
    })
})
