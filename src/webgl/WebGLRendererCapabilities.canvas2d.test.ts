import { afterEach, describe, expect, test, vi } from 'vitest'
import { BLEND_MODE_CATALOG } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'
import { Perseon, WebGLParticleRenderer, WebGLRendererCapabilities } from './index'
import type { WebGLStage } from './index'
import { useCanvas2D } from './test2d/fixtures'

/**
 * What the adapter says about blend modes when a stage may draw with Canvas 2D. Canvas 2D does the same modes as
 * WebGL except `subtract`, which it draws as `normal`, so the answer depends on who draws: each stage has its own
 * `capabilities`, and the renderer's `capabilities` answer for every stage alive (a mode is only as good as it
 * is on the worst of them), and as WebGL does while there is none. Nothing else differs, so the table below is the
 * one of WebGL with a single change.
 */
const env = useCanvas2D()

const FIXED: ParticleBlendMode[] = ['normal', 'add', 'multiply', 'screen', 'subtract', 'exclusion']
const UNSUPPORTED: ParticleBlendMode[] = [
    'overlay',
    'darken',
    'lighten',
    'color-dodge',
    'color-burn',
    'hard-light',
    'soft-light',
    'difference',
]
const FIXED_IN_2D = FIXED.filter((mode) => mode !== 'subtract')

/** A stage of a renderer, drawn by `backend`, on a canvas of its own. */
function stageOf(renderer: WebGLParticleRenderer, backend: 'webgl' | 'canvas2d'): WebGLStage {
    const canvas = env.createCanvas({ cssWidth: 50, cssHeight: 50 })
    canvas.context2dAvailable = true
    return renderer.createStage(canvas.asElement(), { backend })
}

describe('the capabilities of a stage', () => {
    test.each(FIXED)('a WebGL stage says %s is fixed-function', (mode) => {
        const stage = stageOf(new WebGLParticleRenderer(), 'webgl')

        expect(stage.capabilities.blendModeSupport(mode)).toBe('fixed-function')
    })

    test.each(UNSUPPORTED)('a WebGL stage says %s is unsupported', (mode) => {
        const stage = stageOf(new WebGLParticleRenderer(), 'webgl')

        expect(stage.capabilities.blendModeSupport(mode)).toBe('unsupported')
    })

    test.each(FIXED_IN_2D)('a Canvas 2D stage says %s is fixed-function', (mode) => {
        const stage = stageOf(new WebGLParticleRenderer(), 'canvas2d')

        expect(stage.capabilities.blendModeSupport(mode)).toBe('fixed-function')
    })

    test('a Canvas 2D stage says subtract is unsupported: it draws normal', () => {
        const stage = stageOf(new WebGLParticleRenderer(), 'canvas2d')

        expect(stage.capabilities.blendModeSupport('subtract')).toBe('unsupported')
    })

    test.each(UNSUPPORTED)(
        'a Canvas 2D stage says %s is unsupported, as WebGL does, though Canvas 2D has the operation',
        (mode) => {
            const stage = stageOf(new WebGLParticleRenderer(), 'canvas2d')

            expect(stage.capabilities.blendModeSupport(mode)).toBe('unsupported')
        },
    )

    test('answers for every mode of the catalog, never says filter-pass, and the two drawers differ in subtract alone', () => {
        const renderer = new WebGLParticleRenderer()
        const gl = stageOf(renderer, 'webgl').capabilities
        const flat = stageOf(renderer, 'canvas2d').capabilities

        const differing = BLEND_MODE_CATALOG.map((entry) => entry.id).filter(
            (mode) => gl.blendModeSupport(mode) !== flat.blendModeSupport(mode),
        )

        expect(differing).toEqual(['subtract'])
        for (const { id } of BLEND_MODE_CATALOG) {
            expect(gl.blendModeSupport(id)).not.toBe('filter-pass')
            expect(flat.blendModeSupport(id)).not.toBe('filter-pass')
        }
    })

    test('does not change when the stage is destroyed or loses its context: it says what it does, not what it is doing', () => {
        const stage = stageOf(new WebGLParticleRenderer(), 'canvas2d')

        stage.destroy()

        expect(stage.capabilities.blendModeSupport('subtract')).toBe('unsupported')
        expect(stage.capabilities.blendModeSupport('add')).toBe('fixed-function')
    })

    test('a stage that fell back to Canvas 2D on its own says so too', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const canvas = env.createCanvas({ cssWidth: 50, cssHeight: 50 })
        canvas.webglAvailable = false
        canvas.context2dAvailable = true

        const stage = new WebGLParticleRenderer().createStage(canvas.asElement())

        expect(stage.backend).toBe('canvas2d')
        expect(stage.capabilities.blendModeSupport('subtract')).toBe('unsupported')
        vi.restoreAllMocks()
    })
})

describe('the capabilities of the renderer', () => {
    afterEach(() => vi.restoreAllMocks())

    test('with no stage they are those of WebGL: subtract is fixed-function', () => {
        const renderer = new WebGLParticleRenderer()

        expect(renderer.capabilities.blendModeSupport('subtract')).toBe('fixed-function')
        for (const mode of FIXED) expect(renderer.capabilities.blendModeSupport(mode)).toBe('fixed-function')
        for (const mode of UNSUPPORTED) expect(renderer.capabilities.blendModeSupport(mode)).toBe('unsupported')
    })

    test('with only WebGL stages they are those of WebGL', () => {
        const renderer = new WebGLParticleRenderer()
        stageOf(renderer, 'webgl')
        stageOf(renderer, 'webgl')

        expect(renderer.capabilities.blendModeSupport('subtract')).toBe('fixed-function')
    })

    test('while one stage draws with Canvas 2D, subtract is unsupported, and the rest is as it was', () => {
        const renderer = new WebGLParticleRenderer()
        stageOf(renderer, 'webgl')
        stageOf(renderer, 'canvas2d')

        expect(renderer.capabilities.blendModeSupport('subtract')).toBe('unsupported')
        for (const mode of FIXED_IN_2D) expect(renderer.capabilities.blendModeSupport(mode)).toBe('fixed-function')
        for (const mode of UNSUPPORTED) expect(renderer.capabilities.blendModeSupport(mode)).toBe('unsupported')
    })

    test('subtract comes back when the last Canvas 2D stage is destroyed, and not before', () => {
        const renderer = new WebGLParticleRenderer()
        const first = stageOf(renderer, 'canvas2d')
        const second = stageOf(renderer, 'canvas2d')
        stageOf(renderer, 'webgl')

        first.destroy()
        expect(renderer.capabilities.blendModeSupport('subtract')).toBe('unsupported')
        second.destroy()
        expect(renderer.capabilities.blendModeSupport('subtract')).toBe('fixed-function')
    })

    test('destroying a stage twice counts once', () => {
        const renderer = new WebGLParticleRenderer()
        const first = stageOf(renderer, 'canvas2d')
        stageOf(renderer, 'canvas2d')

        first.destroy()
        first.destroy()

        expect(renderer.capabilities.blendModeSupport('subtract')).toBe('unsupported')
    })

    test('destroying the renderer destroys its stages, and subtract goes back to what WebGL says', () => {
        const renderer = new WebGLParticleRenderer()
        stageOf(renderer, 'canvas2d')

        renderer.destroy()

        expect(renderer.capabilities.blendModeSupport('subtract')).toBe('fixed-function')
    })

    test('a renderer does not answer for the stages of another', () => {
        const flat = new WebGLParticleRenderer()
        const other = new WebGLParticleRenderer()
        stageOf(flat, 'canvas2d')

        expect(flat.capabilities.blendModeSupport('subtract')).toBe('unsupported')
        expect(other.capabilities.blendModeSupport('subtract')).toBe('fixed-function')
    })

    test('a stage that could not be made does not count', () => {
        const renderer = new WebGLParticleRenderer()
        const canvas = env.createCanvas()
        canvas.context2dAvailable = false
        canvas.webglAvailable = false

        expect(() => renderer.createStage(canvas.asElement(), { backend: 'canvas2d' })).toThrow()

        expect(renderer.capabilities.blendModeSupport('subtract')).toBe('fixed-function')
    })

    test('the answer is read when asked, from the same object: the capabilities of a renderer are one instance for good', () => {
        const renderer = new WebGLParticleRenderer()
        const before = renderer.capabilities

        stageOf(renderer, 'canvas2d')

        expect(renderer.capabilities).toBe(before)
        expect(renderer.capabilities).toBeInstanceOf(WebGLRendererCapabilities)
    })

    test('a Perseon on Canvas 2D reports it through its renderer, and the engine warns about subtract with it', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const perseon = new Perseon()
        const canvas = env.createCanvas({ cssWidth: 50, cssHeight: 50 })
        canvas.webglAvailable = false
        canvas.context2dAvailable = true

        perseon.createStage(canvas.asElement())

        expect(perseon.renderer.capabilities.blendModeSupport('subtract')).toBe('unsupported')
        perseon.destroy()
        expect(perseon.renderer.capabilities.blendModeSupport('subtract')).toBe('fixed-function')
    })
})

describe('the capabilities class on its own', () => {
    test('made with no argument it is WebGL: nothing about a page or a canvas is needed', () => {
        expect(new WebGLRendererCapabilities().blendModeSupport('subtract')).toBe('fixed-function')
    })
})
