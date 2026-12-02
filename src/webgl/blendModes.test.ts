import { describe, expect, test } from 'vitest'
import { BLEND_MODE_CATALOG } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'
import { DYNAMIC, loadAtlas, makeWorld, particle, useWebGL } from './webglFixtures'
import { NORMAL_BLEND } from './webglTestSupport'
import type { BlendSnapshot, FakeGL } from './webglTestSupport'

/**
 * The GPU blend state each mode draws with, as the draw saw it. The six the adapter blends exactly each have a
 * fixed function over premultiplied color (`mix(backdrop, f(backdrop, color), alpha)` written as factors); the
 * other eight draw as `normal`.
 */
const env = useWebGL()

const FIXED_FUNCTION: Record<string, BlendSnapshot> = {
    normal: NORMAL_BLEND,
    add: { equation: ['FUNC_ADD', 'FUNC_ADD'], func: ['ONE', 'ONE', 'ONE', 'ONE'] },
    multiply: {
        equation: ['FUNC_ADD', 'FUNC_ADD'],
        func: ['DST_COLOR', 'ONE_MINUS_SRC_ALPHA', 'ONE', 'ONE_MINUS_SRC_ALPHA'],
    },
    screen: {
        equation: ['FUNC_ADD', 'FUNC_ADD'],
        func: ['ONE', 'ONE_MINUS_SRC_COLOR', 'ONE', 'ONE_MINUS_SRC_ALPHA'],
    },
    subtract: { equation: ['FUNC_REVERSE_SUBTRACT', 'FUNC_ADD'], func: ['ONE', 'ONE', 'ONE', 'ONE'] },
    exclusion: {
        equation: ['FUNC_ADD', 'FUNC_ADD'],
        func: ['ONE_MINUS_DST_COLOR', 'ONE_MINUS_SRC_COLOR', 'ONE', 'ONE_MINUS_SRC_ALPHA'],
    },
}

/** A world with a group of one blend mode (or the default) holding one particle, flushed. */
async function drawWith(mode: ParticleBlendMode | undefined): Promise<FakeGL> {
    await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
    const { renderer, root, gl } = makeWorld(env)
    const group = root.createParticleGroup(mode === undefined ? DYNAMIC : { ...DYNAMIC, blendMode: mode })
    group.addParticle(particle(renderer.resolveTexture('spark')), 0)
    group.syncFrame()
    await env.settle()
    return gl
}

describe('the blend state of a draw', () => {
    test.each(Object.keys(FIXED_FUNCTION))('%s is drawn with its fixed function', async (mode) => {
        const gl = await drawWith(mode as ParticleBlendMode)

        expect(gl.lastFlushDraws().map((draw) => draw.blend)).toEqual([FIXED_FUNCTION[mode]])
        expect(gl.problems).toEqual([])
    })

    test('a group with no blend mode is drawn as normal', async () => {
        const gl = await drawWith(undefined)

        expect(gl.lastFlushDraws()[0].blend).toEqual(NORMAL_BLEND)
    })

    test.each(BLEND_MODE_CATALOG.map((entry) => entry.id).filter((id) => !(id in FIXED_FUNCTION)))(
        '%s is not supported, and is drawn as normal',
        async (mode) => {
            const gl = await drawWith(mode)

            expect(gl.lastFlushDraws()[0].blend).toEqual(NORMAL_BLEND)
        },
    )

    test('blending is on, and depth testing and culling never are', async () => {
        const gl = await drawWith('add')

        expect(gl.enabled.has(gl.BLEND as number)).toBe(true)
        expect(gl.enabled.has(gl.DEPTH_TEST as number)).toBe(false)
        expect(gl.enabled.has(gl.CULL_FACE as number)).toBe(false)
    })

    test('the groups of one flush each keep their own mode, in the order they are drawn', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, root, gl } = makeWorld(env)
        const spark = renderer.resolveTexture('spark')
        for (const mode of ['normal', 'add', 'multiply', 'normal'] as const) {
            const group = root.createParticleGroup({ ...DYNAMIC, blendMode: mode })
            group.addParticle(particle(spark), 0)
            group.syncFrame()
        }

        await env.settle()

        expect(gl.lastFlushDraws().map((draw) => draw.blend)).toEqual([
            NORMAL_BLEND,
            FIXED_FUNCTION.add,
            FIXED_FUNCTION.multiply,
            NORMAL_BLEND,
        ])
    })

    test('sets the blend state only when it changes between groups, not once per group', async () => {
        await loadAtlas({ spark: [0, 0, 16, 8] }, [32, 16])
        const { renderer, root, gl } = makeWorld(env)
        const spark = renderer.resolveTexture('spark')
        for (const mode of ['add', 'add', 'add', 'normal', 'normal'] as const) {
            const group = root.createParticleGroup({ ...DYNAMIC, blendMode: mode })
            group.addParticle(particle(spark), 0)
            group.syncFrame()
        }
        await env.settle()
        gl.reset()
        root.x = 1
        await env.settle()

        const setters = gl.calls.filter((call) => /^blend(Func|Equation)/.test(call.name))
        const funcCalls = setters.filter((call) => call.name.startsWith('blendFunc')).length
        // Five groups, two runs of the same mode: a call per run at most, not one per group.
        expect(funcCalls).toBeLessThanOrEqual(2)
        expect(funcCalls).toBeGreaterThanOrEqual(1)
        expect(gl.lastFlushDraws().map((draw) => draw.blend.func[1])).toEqual([
            'ONE',
            'ONE',
            'ONE',
            'ONE_MINUS_SRC_ALPHA',
            'ONE_MINUS_SRC_ALPHA',
        ])
    })
})
