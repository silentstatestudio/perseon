import { describe, expect, test } from 'vitest'
import { BLEND_MODE_CATALOG } from '../core/rendering'
import type { ParticleBlendMode } from '../core/types'
import { addGroup, elementsOf, loadAtlas, makeWorld, particle, useDom } from './domTestSupport'

/**
 * The blend mode of a layer is written on each particle (`mix-blend-mode`), not on the element of the group: an
 * element with a mode of its own would draw its particles flat and then blend the result, so `add` would not add
 * the particles of a layer to each other. The mode is the one of the group, fixed when the element is made.
 * Blending is against the page under the effect, which is what the browser does.
 *
 * `subtract` has no CSS equivalent and is drawn as `normal`; `add` is `plus-lighter`, and without it is drawn as
 * `normal` too, which is what `unsupported` says.
 */
const env = useDom()

const SAME_NAME: ParticleBlendMode[] = [
    'multiply',
    'screen',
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

async function layerWith(blendMode: ParticleBlendMode | undefined, count = 2) {
    await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
    const world = makeWorld(env)
    const { group, div } = addGroup(world, {
        dynamicProperties: { vertex: true, rotation: true, color: true, uvs: true },
        ...(blendMode === undefined ? {} : { blendMode }),
    })
    for (let x = 0; x < count; x += 1) group.addParticle(particle(world.renderer.resolveTexture('spark'), { x }), x)
    group.syncFrame()
    const modes = elementsOf(div).map((element) => element.style.getPropertyValue('mix-blend-mode'))
    return { ...world, group, div, modes }
}

describe('the blend mode of a layer', () => {
    test.each([undefined, 'normal' as const])(
        '%s writes none: a particle is blended as normal by default',
        async (mode) => {
            const { modes } = await layerWith(mode)

            expect(modes).toEqual(modes.map(() => expect.stringMatching(/^(normal)?$/)))
            expect(modes).toHaveLength(2)
        },
    )

    test.each(SAME_NAME)('%s is written on every particle under its own name', async (mode) => {
        const { modes } = await layerWith(mode, 3)

        expect(modes).toEqual([mode, mode, mode])
    })

    test('add is plus-lighter, which is the sum of the colors that the GPU blend of one plus one is', async () => {
        const { modes } = await layerWith('add')

        expect(modes).toEqual(['plus-lighter', 'plus-lighter'])
    })

    test('subtract is drawn as normal', async () => {
        const { modes } = await layerWith('subtract')

        expect(modes).toEqual(modes.map(() => expect.stringMatching(/^(normal)?$/)))
    })

    test('add is drawn as normal where the browser has no plus-lighter, which is what unsupported means', async () => {
        env.stubCss(false)

        const { modes } = await layerWith('add')

        expect(modes).toEqual(modes.map(() => expect.stringMatching(/^(normal)?$/)))
    })

    test('add is plus-lighter where the browser says it has it', async () => {
        env.stubCss((property, value) => property === 'mix-blend-mode' && value === 'plus-lighter')

        const { modes } = await layerWith('add')

        expect(modes).toEqual(['plus-lighter', 'plus-lighter'])
    })

    test('every mode of the catalog is drawn as what the capabilities say it is', async () => {
        for (const { id } of BLEND_MODE_CATALOG) {
            const { modes, renderer } = await layerWith(id, 1)
            const support = renderer.capabilities.blendModeSupport(id)

            const written = modes[0]
            if (support === 'unsupported' || id === 'normal') expect(written, id).toMatch(/^(normal)?$/)
            else expect(written, id).not.toMatch(/^(normal)?$/)
        }
    })

    test('a particle that was added later has the mode of the layer too, whether it is new or from the pool', async () => {
        const { group, div, renderer } = await layerWith('screen', 1)
        const first = particle(renderer.resolveTexture('spark'), { x: 5 })
        group.addParticle(first, 1)
        group.removeParticle(first)
        group.syncFrame()

        group.addParticle(particle(renderer.resolveTexture('spark'), { x: 6 }), 1)
        group.addParticle(particle(renderer.resolveTexture('spark'), { x: 7 }), 2)

        expect(elementsOf(div).map((element) => element.style.getPropertyValue('mix-blend-mode'))).toEqual([
            'screen',
            'screen',
            'screen',
        ])
    })

    test('is on the particles and never on a container: the elements above would flatten what blends under them', async () => {
        const { group, div, rootDiv, stageDiv, host } = await layerWith('add')

        for (const container of [div, rootDiv, stageDiv, host]) {
            expect(container.style.getPropertyValue('mix-blend-mode')).toBe('')
        }
        expect(group.size).toBe(2)
    })

    test('two layers with two modes keep one each', async () => {
        await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
        const world = makeWorld(env)
        const options = { dynamicProperties: { vertex: true, rotation: true, color: true, uvs: true } }
        const lower = addGroup(world, { ...options, blendMode: 'multiply' })
        const upper = addGroup(world, { ...options, blendMode: 'screen' })
        const texture = world.renderer.resolveTexture('spark')
        lower.group.addParticle(particle(texture), 0)
        upper.group.addParticle(particle(texture), 0)

        expect(elementsOf(lower.div)[0].style.getPropertyValue('mix-blend-mode')).toBe('multiply')
        expect(elementsOf(upper.div)[0].style.getPropertyValue('mix-blend-mode')).toBe('screen')
    })
})
