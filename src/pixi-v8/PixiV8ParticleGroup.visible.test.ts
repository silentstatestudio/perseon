import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { Container, DOMAdapter, InstructionSet, Texture, TextureSource, updateRenderGroupTransforms } from 'pixi.js'
import type { IParticleGroupOptions, IParticleVisualState } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'
import { PixiV8ParticleGroup } from './PixiV8ParticleGroup'

/**
 * `IParticleGroup.visible` on the Pixi v8 group.
 *
 * The group sets `visible` on its `ParticleContainer`, which is also where it carries the advanced
 * blend filter. What is checked is not just `container.visible`: when what gets drawn is collected, a
 * hidden container **schedules neither its drawing nor its filter pass**, and showing it brings both
 * back. It is collected the way Pixi's render loop does it (`updateRenderGroupTransforms` and then
 * `collectRenderablesWithEffects` of the render group), with "pipes" that only note what is called.
 *
 *  - CHARACTERIZATION: Pixi skips the hidden container with its filter, and the filter follows the
 *    live-particles criterion.
 *  - SPECIFICATION: `group.visible` exists, starts as `true` and reaches `container.visible`.
 */

const browserAdapter = DOMAdapter.get()
beforeAll(() => DOMAdapter.set({ ...browserAdapter, createCanvas: () => ({ getContext: () => null }) as never }))
afterAll(() => DOMAdapter.set(browserAdapter))

const texture = new Texture({ source: new TextureSource({ width: 32, height: 16 }) })
const particle = (x: number, y: number): IParticleVisualState =>
    ({
        x,
        y,
        scaleX: 1,
        scaleY: 1,
        rotation: 0,
        alpha: 1,
        tint: 0xffffff,
        anchorX: 0.5,
        anchorY: 0.5,
        texture,
    }) as unknown as IParticleVisualState

const options = (blendMode: ParticleBlendMode): IParticleGroupOptions => ({
    blendMode,
    dynamicProperties: { vertex: true, rotation: true, color: true, uvs: false },
})

type Visible = { visible?: unknown }
const visibleOf = (group: PixiV8ParticleGroup): unknown => (group as unknown as Visible).visible
const setVisible = (group: PixiV8ParticleGroup, value: boolean) => {
    ;(group as unknown as Visible).visible = value
}

/** The group under a render group, with live particles: what a layer draws in the scene. */
const mounted = (blendMode: ParticleBlendMode) => {
    const scene = new Container({ isRenderGroup: true })
    const group = new PixiV8ParticleGroup(options(blendMode))
    scene.addChild(group.container)
    const particles = [particle(0, 0), particle(20, 10), particle(-5, 4)]
    particles.forEach((p, i) => group.addParticle(p, i))
    group.syncFrame()
    return { scene, group, particles }
}

/** What the render loop schedules for `scene`: the calls to its pipes, in order. */
const collect = (scene: Container): string[] => {
    const calls: string[] = []
    const pipe = (name: string) =>
        new Proxy(
            {},
            {
                get:
                    (_target, method) =>
                    (..._args: unknown[]) => {
                        calls.push(`${name}.${String(method)}`)
                    },
            },
        )
    const renderPipes = new Proxy({}, { get: (_target, name) => pipe(String(name)) })
    updateRenderGroupTransforms(scene.renderGroup!, true)
    scene.collectRenderablesWithEffects(new InstructionSet(), { renderPipes } as never, null as never)
    return calls
}

const filterPasses = (calls: string[]) => calls.filter((call) => call === 'filter.push')
const particleDraws = (calls: string[]) => calls.filter((call) => call.endsWith('.addRenderable'))

describe('v8 · characterization: Pixi skips a hidden container with its filter pass', () => {
    test('keeps: visible, the overlay container schedules its drawing and one filter pass', () => {
        const { scene } = mounted('overlay')
        const calls = collect(scene)

        expect(particleDraws(calls).length).toBeGreaterThan(0)
        expect(filterPasses(calls)).toHaveLength(1)
    })

    test('keeps: with container.visible = false it schedules no drawing or filter; when shown again, both', () => {
        const { scene, group } = mounted('overlay')

        group.container.visible = false
        const hidden = collect(scene)
        expect(particleDraws(hidden)).toEqual([])
        expect(filterPasses(hidden)).toEqual([])

        group.container.visible = true
        const shown = collect(scene)
        expect(particleDraws(shown).length).toBeGreaterThan(0)
        expect(filterPasses(shown)).toHaveLength(1)
    })

    test('keeps: the filter follows the live-particles criterion, not the visibility one', () => {
        const { group } = mounted('overlay')
        const [filter] = group.container.filters as unknown as { enabled: boolean }[]

        group.container.visible = false
        expect(filter.enabled).toBe(true)
    })
})

describe('v8 · `PixiV8ParticleGroup.visible`', () => {
    test('starts as `true`', () => {
        const group = new PixiV8ParticleGroup(options('normal'))

        expect(visibleOf(group)).toBe(true)
        expect(group.container.visible).toBe(true)
    })

    test.each(['normal', 'add'] as ParticleBlendMode[])(
        '%s: `visible` reaches container.visible, both ways',
        (mode) => {
            const group = new PixiV8ParticleGroup(options(mode))

            setVisible(group, false)
            expect(group.container.visible).toBe(false)
            expect(visibleOf(group)).toBe(false)

            setVisible(group, true)
            expect(group.container.visible).toBe(true)
            expect(visibleOf(group)).toBe(true)
        },
    )

    test('overlay with live particles: hidden schedules no drawing or filter pass; shown, the effect returns', () => {
        const { scene, group } = mounted('overlay')

        setVisible(group, false)
        const hidden = collect(scene)
        expect(particleDraws(hidden)).toEqual([])
        expect(filterPasses(hidden)).toEqual([])
        // It still holds its particles and keeps syncing them.
        expect(group.size).toBe(3)
        group.syncFrame()

        setVisible(group, true)
        const shown = collect(scene)
        expect(particleDraws(shown).length).toBeGreaterThan(0)
        expect(filterPasses(shown)).toHaveLength(1)
    })

    test('hidden, its particles keep moving: syncFrame writes the new state', () => {
        const { group, particles } = mounted('normal')
        setVisible(group, false)
        particles[0].x = 123

        group.syncFrame()

        const [first] = group.container.particleChildren
        expect(first.x).toBe(123)
        expect(group.container.visible).toBe(false)
    })
})
