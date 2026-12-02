import Phaser from 'phaser'
import { describe, expect, test } from 'vitest'
import { BLEND_MODE_CATALOG } from '../core/rendering'
import type { BlendModeSupport } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'
import { PhaserRendererCapabilities } from './PhaserRendererCapabilities'
import { bootHeadless } from './phaserTestSupport'

/**
 * What the adapter says each blend mode does, which depends on the renderer the game runs: the same adapter has
 * to answer for WebGL, which blends four modes, and for Canvas, which blends as many as the browser's 2D context
 * has. The object is built over the renderer Phaser keeps in `scene.sys.renderer`.
 *
 * WebGL cannot be started on jsdom, so its renderer is a double that has what the adapter reads: a `type`. Canvas
 * is real: a Phaser game of type CANVAS boots on the 2D context double of the test support, whose
 * `blendModes` is the table of a browser without the newer composite operations.
 */
const ids = BLEND_MODE_CATALOG.map((entry) => entry.id)
const answers = (capabilities: PhaserRendererCapabilities): Record<string, BlendModeSupport> =>
    Object.fromEntries(ids.map((id) => [id, capabilities.blendModeSupport(id)]))

/** The Canvas renderer of a real Phaser game, whose composite operations are the ones of the 2D context double. */
async function canvasRenderer(): Promise<{ type: number; blendModes: string[] }> {
    const { scene } = await bootHeadless({ config: { type: Phaser.CANVAS } })
    return scene.sys.renderer as unknown as { type: number; blendModes: string[] }
}

/** The operation each blend mode has in a browser that supports all of them, as Phaser's `CanvasRenderer` fills them in. */
const FULL_BLEND_MODES = (base: string[]): string[] => {
    const modes = [...base]
    const names = [
        'overlay',
        'darken',
        'lighten',
        'color-dodge',
        'color-burn',
        'hard-light',
        'soft-light',
        'difference',
        'exclusion',
    ]
    names.forEach((name, index) => (modes[4 + index] = name))
    modes[3] = 'screen'
    modes[2] = 'multiply'
    return modes
}

describe('PhaserRendererCapabilities on WebGL', () => {
    const capabilities = new PhaserRendererCapabilities({ type: Phaser.WEBGL } as never)

    test('normal, add, multiply and screen are fixed-function', () => {
        for (const id of ['normal', 'add', 'multiply', 'screen'] as ParticleBlendMode[]) {
            expect(capabilities.blendModeSupport(id), id).toBe('fixed-function')
        }
    })

    test('the other nine, and subtract, are unsupported and draw as normal', () => {
        const unsupported = ids.filter((id) => !['normal', 'add', 'multiply', 'screen'].includes(id))

        expect(unsupported).toHaveLength(10)
        for (const id of unsupported) expect(capabilities.blendModeSupport(id), id).toBe('unsupported')
    })

    test('nothing is a filter pass: the adapter has no such path', () => {
        for (const id of ids) expect(capabilities.blendModeSupport(id)).not.toBe('filter-pass')
    })
})

describe('PhaserRendererCapabilities on Canvas', () => {
    test('a browser that has every composite operation blends normal through exclusion', async () => {
        const renderer = await canvasRenderer()
        renderer.blendModes = FULL_BLEND_MODES(renderer.blendModes)
        const capabilities = new PhaserRendererCapabilities(renderer as never)

        const expected = Object.fromEntries(ids.map((id) => [id, id === 'subtract' ? 'unsupported' : 'fixed-function']))
        expect(answers(capabilities)).toEqual(expected)
    })

    // The real renderer of the jsdom game: `blendModes` has `source-over` where an unsupported operation falls back.
    test('a browser that has not the operation for a mode leaves that mode unsupported', async () => {
        const renderer = await canvasRenderer()
        const capabilities = new PhaserRendererCapabilities(renderer as never)

        expect(renderer.type).toBe(Phaser.CANVAS)
        expect(renderer.blendModes[Phaser.BlendModes.OVERLAY]).toBe(renderer.blendModes[Phaser.BlendModes.NORMAL])
        expect(capabilities.blendModeSupport('normal')).toBe('fixed-function')
        expect(capabilities.blendModeSupport('add')).toBe('fixed-function')
        expect(capabilities.blendModeSupport('overlay')).toBe('unsupported')
        expect(capabilities.blendModeSupport('exclusion')).toBe('unsupported')
    })

    test('subtract does not exist in Phaser, so it is unsupported even where the rest are not', async () => {
        const renderer = await canvasRenderer()
        renderer.blendModes = FULL_BLEND_MODES(renderer.blendModes)

        expect(new PhaserRendererCapabilities(renderer as never).blendModeSupport('subtract')).toBe('unsupported')
    })
})
