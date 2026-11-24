import { beforeAll, describe, expect, test } from 'vitest'
import { BlendModePipe, DOMAdapter, extensions, SubtractBlend } from 'pixi.js'
import { BLEND_MODE_CATALOG } from '../core/rendering'
import { PixiV8RendererCapabilities } from './PixiV8RendererCapabilities'
import type { ParticleBlendMode } from '../core/types'

/**
 * The claim under test is not "the table says filter-pass" — that would assert
 * the table against itself. It is that PixiJS routes an advanced mode set as
 * `blendMode` through its filter pass, which is only true because this adapter
 * registered the blend filters, and which is observable without a GPU:
 * `BlendModePipe` decides it while it builds the instruction set. That is the
 * path of the host's own sprites. Perseon's layers do not take it: each carries
 * its blend filter in the container's `filters`, which
 * `PixiV8ParticleGroup.test.ts` pins.
 */
interface Instruction {
    renderPipeId?: string
    action?: string
}

/**
 * A blend filter compiles a shader when it is built, and PixiJS probes a real
 * canvas for the precision to compile it at. Node has none, and the probe falls
 * back to `mediump` on its own as soon as the environment answers — so the
 * environment answers. Nothing about blending is faked here.
 */
beforeAll(() => {
    DOMAdapter.set({
        ...DOMAdapter.get(),
        createCanvas: () => ({ getContext: () => null }) as never,
    })
})

/** The two things `BlendModePipe` reaches for on the renderer it is given. */
const fakeRenderer = () => ({
    runners: { prerender: { add: () => {} } },
    renderPipes: { batch: { break: () => {} } },
})

const instructionsFor = (mode: ParticleBlendMode): Instruction[] => {
    const collected: Instruction[] = []
    const pipe = new BlendModePipe(fakeRenderer() as never)
    // Any object that is not a `RenderGroup` stands for the layer's container:
    // the pipe only asks which of the two it is.
    pipe.setBlendMode(
        {} as never,
        mode as never,
        {
            add: (instruction: Instruction) => collected.push(instruction),
        } as never,
    )

    return collected
}

const isFilterPass = (mode: ParticleBlendMode) =>
    instructionsFor(mode).some(
        (instruction) => instruction.renderPipeId === 'filter' && instruction.action === 'pushFilter',
    )

describe('PixiV8RendererCapabilities', () => {
    const capabilities = new PixiV8RendererCapabilities()

    test('every mode in the catalog is honored — none degrades to normal', () => {
        for (const entry of BLEND_MODE_CATALOG) {
            expect(capabilities.blendModeSupport(entry.id)).not.toBe('unsupported')
        }
    })

    test('a mode reported as a filter pass really goes through one', () => {
        const filterModes = BLEND_MODE_CATALOG.filter(
            (entry) => capabilities.blendModeSupport(entry.id) === 'filter-pass',
        )

        expect(filterModes.length).toBeGreaterThan(0)
        for (const entry of filterModes) {
            expect(isFilterPass(entry.id)).toBe(true)
        }
    })

    test('a mode reported as fixed-function costs no pass', () => {
        const fixedModes = BLEND_MODE_CATALOG.filter(
            (entry) => capabilities.blendModeSupport(entry.id) === 'fixed-function',
        )

        expect(fixedModes.length).toBeGreaterThan(0)
        for (const entry of fixedModes) {
            expect(isFilterPass(entry.id)).toBe(false)
        }
    })

    // `subtract` is the one the old static tier got wrong in the dangerous
    // direction: called "standard", while v8's fixed-function tables have no
    // entry for it at all, so it drew as normal.
    test('subtract is a filter pass on this backend, whatever v7 does with it', () => {
        expect(capabilities.blendModeSupport('subtract')).toBe('filter-pass')
        expect(isFilterPass('subtract')).toBe(true)
    })

    // What the registration is load-bearing for, shown by taking it away: PixiJS
    // ships advanced blending as an opt-in extension, and a mode with no filter
    // behind it is not refused — it is dropped, and a host sprite with that
    // `blendMode` draws as normal. Perseon's layers carry their own filter.
    test('without its filter registered, a mode is silently dropped', () => {
        extensions.remove(SubtractBlend)

        try {
            expect(isFilterPass('subtract')).toBe(false)
        } finally {
            extensions.add(SubtractBlend)
        }

        expect(isFilterPass('subtract')).toBe(true)
    })
})
