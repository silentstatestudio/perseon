import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import {
    Bounds,
    ColorBurnBlend,
    ColorDodgeBlend,
    ColorMatrixFilter,
    Container,
    DarkenBlend,
    DifferenceBlend,
    DOMAdapter,
    ExclusionBlend,
    getGlobalRenderableBounds,
    HardLightBlend,
    LightenBlend,
    OverlayBlend,
    Particle,
    ParticleContainer,
    SoftLightBlend,
    SubtractBlend,
    Texture,
    TextureSource,
    updateRenderGroupTransforms,
    type Filter,
} from 'pixi.js'
import { BLEND_MODE_CATALOG, type IParticleGroupOptions, type IParticleVisualState } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'
import { PixiV8ParticleGroup } from './PixiV8ParticleGroup'
import { PixiV8RendererCapabilities } from './PixiV8RendererCapabilities'
import { PixiV8RenderNode } from './PixiV8RenderNode'

/**
 * Pixi v8's advanced blend pipe sizes its pass with the container's bounds, and
 * a `ParticleContainer` has none: the pass is skipped and the layer draws as
 * normal. So an advanced mode does not go through `blendMode` here — the group
 * carries the blend filter itself, over an area that covers the screen.
 *
 * Written out rather than read off the adapter, so the expectation is not the
 * table checked against itself.
 */
const ADVANCED_BLEND_FILTERS: [ParticleBlendMode, new () => Filter][] = [
    ['subtract', SubtractBlend],
    ['overlay', OverlayBlend],
    ['darken', DarkenBlend],
    ['lighten', LightenBlend],
    ['color-dodge', ColorDodgeBlend],
    ['color-burn', ColorBurnBlend],
    ['hard-light', HardLightBlend],
    ['soft-light', SoftLightBlend],
    ['difference', DifferenceBlend],
    ['exclusion', ExclusionBlend],
]
const FIXED_FUNCTION_MODES: ParticleBlendMode[] = ['normal', 'add', 'screen', 'multiply']

/**
 * A blend filter builds its GlProgram on construction, which probes a WebGL
 * context for the fragment precision. Node has no canvas: hand it one with no
 * context, and Pixi settles on `mediump` without drawing anything.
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

/** The group under a camera-like parent, with a few particles and its transforms updated. */
const mounted = (blendMode: ParticleBlendMode, zoom: number, panX: number, panY: number) => {
    const camera = new Container({ isRenderGroup: true })
    camera.position.set(panX, panY)
    camera.scale.set(zoom)
    const group = new PixiV8ParticleGroup(options(blendMode))
    camera.addChild(group.container)
    ;[particle(0, 0), particle(200, -100), particle(-60, 40)].forEach((p, i) => group.addParticle(p, i))
    group.syncFrame()
    // What the render loop does before collecting instructions.
    updateRenderGroupTransforms(camera.renderGroup!, true)
    return { camera, group }
}

/** What `FilterSystem` makes of a `filterArea`: through the world transform, then clipped to the viewport. */
const passArea = (container: Container, width: number, height: number) => {
    const area = new Bounds()
    area.addRect(container.filterArea!)
    area.applyMatrix(container.worldTransform)
    area.fitBounds(0, width, 0, height)
    return [area.minX, area.minY, area.maxX, area.maxY]
}

const filtersOf = (group: PixiV8ParticleGroup) => group.container.filters ?? []

describe('PixiV8ParticleGroup shared texture', () => {
    // Pixi's pipe pins the container's texture to the first particle's and never
    // lets go, so a layer that emptied and refilled with another image kept
    // drawing the old one.
    const textureOf = (group: PixiV8ParticleGroup) => group.container.texture as Texture | null
    const drawnOnce = (group: PixiV8ParticleGroup) => {
        group.container.texture ||= group.container.particleChildren[0].texture
    }

    test('removeAll lets go of the texture the pipe pinned', () => {
        const group = new PixiV8ParticleGroup(options('normal'))
        group.addParticle(particle(0, 0), 0)
        drawnOnce(group)
        expect(textureOf(group)).toBe(texture)

        group.removeAll()

        expect(textureOf(group)).toBeNull()
        group.destroy()
    })

    test('removing the last particle lets go of it, removing one of several does not', () => {
        const group = new PixiV8ParticleGroup(options('normal'))
        const first = particle(0, 0)
        const second = particle(10, 10)
        group.addParticle(first, 0)
        group.addParticle(second, 1)
        drawnOnce(group)

        group.removeParticle(first)
        expect(textureOf(group)).toBe(texture)

        group.removeParticle(second)
        expect(textureOf(group)).toBeNull()
        group.destroy()
    })

    test('a removal of an unknown particle leaves the texture alone', () => {
        const group = new PixiV8ParticleGroup(options('normal'))
        group.addParticle(particle(0, 0), 0)
        drawnOnce(group)

        group.removeParticle(particle(1, 1))

        expect(textureOf(group)).toBe(texture)
        group.destroy()
    })
})

describe('PixiV8ParticleGroup blend modes', () => {
    // Why the group cannot leave advanced blending to `blendMode`, pinned so a
    // Pixi that starts measuring a ParticleContainer shows up here: the
    // pipe-driven pass would then work, and the filter on the group could go.
    test('Pixi: a ParticleContainer reports no bounds, which is what the blend pipe sizes its pass with', () => {
        const camera = new Container({ isRenderGroup: true })
        const container = new ParticleContainer()
        camera.addChild(container)
        container.addParticle(new Particle({ texture, x: 50, y: 50 }))
        updateRenderGroupTransforms(camera.renderGroup!, true)

        expect(getGlobalRenderableBounds([container], new Bounds()).isPositive).toBe(false)
        camera.destroy({ children: true })
    })

    test('the advanced modes are exactly the ones the capabilities call a filter pass', () => {
        const capabilities = new PixiV8RendererCapabilities()
        const filterPass = BLEND_MODE_CATALOG.map((entry) => entry.id).filter(
            (mode) => capabilities.blendModeSupport(mode) === 'filter-pass',
        )

        expect(ADVANCED_BLEND_FILTERS.map(([mode]) => mode).sort()).toEqual([...filterPass].sort())
    })

    test.each(ADVANCED_BLEND_FILTERS)(
        '%s carries its blend filter, stays normal and covers the screen',
        (mode, Blend) => {
            for (const [zoom, panX, panY] of [
                [0.5, 100, 50],
                [2, -800, -300],
            ]) {
                const { camera, group } = mounted(mode, zoom, panX, panY)

                expect(group.container.blendMode).toBe('normal')
                expect(filtersOf(group)).toHaveLength(1)
                expect(filtersOf(group)[0]).toBeInstanceOf(Blend)
                expect(passArea(group.container, 1920, 1080)).toEqual([0, 0, 1920, 1080])
                camera.destroy({ children: true })
            }
        },
    )

    // Filter's default resolution is 1: at a device pixel ratio of 2 the pass
    // would draw the layer at half resolution, blurrier than in Normal.
    test("the blend pass renders at the target's resolution", () => {
        const group = new PixiV8ParticleGroup(options('overlay'))

        expect(filtersOf(group)[0].resolution).toBe('inherit')
        group.destroy()
    })

    test('the blend pass is off while the layer has no live particles', () => {
        const group = new PixiV8ParticleGroup(options('overlay'))
        const [filter] = filtersOf(group)
        const first = particle(0, 0)
        const second = particle(10, 10)

        expect(filter.enabled).toBe(false)

        group.addParticle(first, 0)
        expect(filter.enabled).toBe(true)
        group.addParticle(second, 1)
        group.removeParticle(first)
        expect(filter.enabled).toBe(true)
        group.removeParticle(second)
        expect(filter.enabled).toBe(false)

        group.addParticle(first, 0)
        group.addParticle(second, 1)
        group.removeAll()
        expect(filter.enabled).toBe(false)
        group.destroy()
    })

    test('each group owns its filter area: changing one leaves the other covering the screen', () => {
        const changed = new PixiV8ParticleGroup(options('overlay'))
        const kept = new PixiV8ParticleGroup(options('overlay'))

        expect(changed.container.filterArea).not.toBe(kept.container.filterArea)
        changed.container.filterArea!.x = 0

        expect(kept.container.filterArea!.x).toBe(-1e7)
        changed.destroy()
        kept.destroy()
    })

    test.each(FIXED_FUNCTION_MODES)('%s carries no filter and keeps its blend mode', (mode) => {
        const group = new PixiV8ParticleGroup(options(mode))

        expect(group.container.blendMode).toBe(mode)
        expect(filtersOf(group)).toHaveLength(0)
        group.destroy()
    })

    test('destroy() destroys the blend filter', () => {
        const group = new PixiV8ParticleGroup(options('overlay'))
        const [filter] = filtersOf(group)
        const destroy = vi.spyOn(filter, 'destroy')

        group.destroy()

        expect(destroy).toHaveBeenCalledOnce()
    })

    test('each group owns its filter: destroying one leaves the other drawing', () => {
        const kept = new PixiV8ParticleGroup(options('overlay'))
        const dropped = new PixiV8ParticleGroup(options('overlay'))
        const [keptFilter] = filtersOf(kept)
        const destroy = vi.spyOn(keptFilter, 'destroy')

        expect(filtersOf(dropped)[0]).not.toBe(keptFilter)
        dropped.destroy()

        expect(destroy).not.toHaveBeenCalled()
        expect(filtersOf(kept)).toEqual([keptFilter])
        kept.destroy()
    })

    // A layer's blend mode is fixed for the group's lifetime (a construction
    // node of the format); another mode is another group on the same node,
    // which is what a rebuild does. Nothing of the old one may stay behind.
    test.each([
        ['overlay', 'add'],
        ['add', 'overlay'],
        ['overlay', 'color-dodge'],
    ] as const)('replacing a %s group with a %s one on a node leaves no orphan filter', (from, to) => {
        const node = new PixiV8RenderNode(() => {})
        const before = node.createParticleGroup(options(from)) as PixiV8ParticleGroup
        const destroys = filtersOf(before).map((filter) => vi.spyOn(filter, 'destroy'))

        node.destroyParticleGroup(before)
        const after = node.createParticleGroup(options(to)) as PixiV8ParticleGroup

        destroys.forEach((destroy) => expect(destroy).toHaveBeenCalledOnce())
        expect(node.container.children).toEqual([after.container])
        const advanced = ADVANCED_BLEND_FILTERS.find(([mode]) => mode === to)
        expect(after.container.blendMode).toBe(advanced ? 'normal' : to)
        expect(filtersOf(after)).toHaveLength(advanced ? 1 : 0)
        if (advanced) expect(filtersOf(after)[0]).toBeInstanceOf(advanced[1])
        node.destroy()
    })

    // The group destroys what it created and nothing else: `container.filters`
    // is the host's to change, and Pixi empties it when it destroys a scene.
    test('a scene destroyed before the playback still has its blend filter destroyed', () => {
        const scene = new Container()
        const node = new PixiV8RenderNode(() => {})
        node.mount(scene)
        const group = node.createParticleGroup(options('overlay')) as PixiV8ParticleGroup
        const [filter] = filtersOf(group)
        const destroy = vi.spyOn(filter, 'destroy')

        scene.destroy({ children: true })
        expect(group.container.filters).toBeUndefined()
        node.destroy()

        expect(destroy).toHaveBeenCalledOnce()
    })

    test('a host that removed or replaced container.filters does not leak the blend filter', () => {
        const removed = new PixiV8ParticleGroup(options('overlay'))
        const replaced = new PixiV8ParticleGroup(options('overlay'))
        const removedDestroy = vi.spyOn(filtersOf(removed)[0], 'destroy')
        const replacedDestroy = vi.spyOn(filtersOf(replaced)[0], 'destroy')
        const hostFilter = new ColorMatrixFilter()
        const hostDestroy = vi.spyOn(hostFilter, 'destroy')

        removed.container.filters = null
        replaced.container.filters = [hostFilter]
        removed.destroy()
        replaced.destroy()

        expect(removedDestroy).toHaveBeenCalledOnce()
        expect(replacedDestroy).toHaveBeenCalledOnce()
        expect(hostDestroy).not.toHaveBeenCalled()
    })

    test.each(['normal', 'overlay'] as const)(
        'a filter the host added to a group (%s) is not destroyed with it',
        (mode) => {
            const group = new PixiV8ParticleGroup(options(mode))
            const shared = new ColorMatrixFilter()
            const destroy = vi.spyOn(shared, 'destroy')

            group.container.filters = [...filtersOf(group), shared]
            group.destroy()

            expect(destroy).not.toHaveBeenCalled()
        },
    )
})
