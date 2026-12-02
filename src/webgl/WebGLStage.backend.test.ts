import { afterEach, describe, expect, test, vi } from 'vitest'
import { Perseon, WebGLParticleRenderer } from './index'
import type { WebGLStageOptions } from './index'
import { useCanvas2D } from './test2d/fixtures'
import type { FakeCanvas } from './webglTestSupport'

/**
 * Which way a stage draws. `createStage(canvas, { backend })` takes `'auto'` (the default: WebGL, and Canvas 2D
 * with one warning where there is none), `'webgl'` (the behavior of before: an error where there is none) or
 * `'canvas2d'` (never asks for WebGL, no warning). `stage.backend` says which one came out. A canvas keeps the kind
 * of its first context, which is what makes some of these cases what they are.
 */
const env = useCanvas2D()

/** A canvas of the browser the case describes. */
function canvasWith(options: { webgl: boolean; canvas2d: boolean }): FakeCanvas {
    const canvas = env.createCanvas({ cssWidth: 200, cssHeight: 100 })
    canvas.webglAvailable = options.webgl
    canvas.context2dAvailable = options.canvas2d
    return canvas
}

const warnings = (warn: { mock: { calls: unknown[][] } }): string[] => warn.mock.calls.map((call) => String(call[0]))

describe('the backend of a stage', () => {
    afterEach(() => vi.restoreAllMocks())

    describe("'auto', which is the default", () => {
        test('takes WebGL where there is WebGL, asks for nothing else, and says nothing', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const canvas = canvasWith({ webgl: true, canvas2d: true })

            const stage = new WebGLParticleRenderer().createStage(canvas.asElement())

            expect(stage.backend).toBe('webgl')
            expect(canvas.contextRequests.map((request) => request.type)).toEqual(['webgl'])
            expect(canvas.ctx2d).toBeUndefined()
            expect(warn).not.toHaveBeenCalled()
        })

        test("is what a stage with no option is, and what { backend: 'auto' } is", () => {
            vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const renderer = new WebGLParticleRenderer()

            const bare = renderer.createStage(canvasWith({ webgl: true, canvas2d: true }).asElement())
            const named = renderer.createStage(canvasWith({ webgl: true, canvas2d: true }).asElement(), {
                backend: 'auto',
            })
            const empty = renderer.createStage(canvasWith({ webgl: false, canvas2d: true }).asElement(), {})

            expect([bare.backend, named.backend, empty.backend]).toEqual(['webgl', 'webgl', 'canvas2d'])
        })

        test('takes Canvas 2D where there is no WebGL, and says so with one warning that starts with the prefix of the library', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const canvas = canvasWith({ webgl: false, canvas2d: true })

            const stage = new WebGLParticleRenderer().createStage(canvas.asElement())

            expect(stage.backend).toBe('canvas2d')
            expect(canvas.contextRequests.map((request) => request.type)).toEqual(['webgl', '2d'])
            expect(canvas.ctx2d).toBeDefined()
            expect(warnings(warn)).toHaveLength(1)
            expect(warnings(warn)[0]).toMatch(/^Perseon - /)
            // It says what happened and what to pass to choose: Canvas 2D, and the two values of the option.
            expect(warnings(warn)[0]).toMatch(/Canvas 2D/)
            expect(warnings(warn)[0]).toMatch(/canvas2d/)
            expect(warnings(warn)[0]).toMatch(/'webgl'|"webgl"/)
        })

        test('warns once per renderer, however many stages fall back, and again for another renderer', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const renderer = new WebGLParticleRenderer()

            renderer.createStage(canvasWith({ webgl: false, canvas2d: true }).asElement())
            renderer.createStage(canvasWith({ webgl: false, canvas2d: true }).asElement())
            renderer.createStage(canvasWith({ webgl: false, canvas2d: true }).asElement())
            expect(warnings(warn)).toHaveLength(1)

            new WebGLParticleRenderer().createStage(canvasWith({ webgl: false, canvas2d: true }).asElement())
            expect(warnings(warn)).toHaveLength(2)
        })

        test('Perseon.createStage does the same through its renderer: one warning for the integration', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const perseon = new Perseon()

            const first = perseon.createStage(canvasWith({ webgl: false, canvas2d: true }).asElement())
            const second = perseon.createStage(canvasWith({ webgl: false, canvas2d: true }).asElement())

            expect([first.backend, second.backend]).toEqual(['canvas2d', 'canvas2d'])
            expect(warnings(warn)).toHaveLength(1)
            perseon.destroy()
        })

        test('a stage that finds WebGL does not use up the warning of one that does not', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const renderer = new WebGLParticleRenderer()

            renderer.createStage(canvasWith({ webgl: true, canvas2d: true }).asElement())
            expect(warn).not.toHaveBeenCalled()
            renderer.createStage(canvasWith({ webgl: false, canvas2d: true }).asElement())

            expect(warnings(warn)).toHaveLength(1)
        })

        test('throws where there is neither, with a message that says so and starts with the prefix', () => {
            const canvas = canvasWith({ webgl: false, canvas2d: false })

            expect(() => new WebGLParticleRenderer().createStage(canvas.asElement())).toThrow(
                /^Perseon - neither WebGL nor Canvas 2D is available on this canvas/,
            )
            expect(canvas.listenerCount()).toBe(0)
        })

        test('a canvas whose 2D context the page already took gets a Canvas 2D stage on that context, with a warning', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const canvas = canvasWith({ webgl: true, canvas2d: true })
            const pageContext = canvas.getContext('2d')

            const stage = new WebGLParticleRenderer().createStage(canvas.asElement())

            expect(stage.backend).toBe('canvas2d')
            expect(canvas.ctx2d).toBe(pageContext)
            expect(warnings(warn)).toHaveLength(1)
        })

        test('the warning names the case of a canvas that has a 2D context already, which falls back the same way', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const canvas = canvasWith({ webgl: true, canvas2d: true })
            canvas.getContext('2d')

            new WebGLParticleRenderer().createStage(canvas.asElement())

            expect(warnings(warn)[0]).toMatch(/already has a 2D context/)
        })

        test('a canvas that already holds a WebGL context gets a WebGL stage on it', () => {
            vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const canvas = canvasWith({ webgl: true, canvas2d: true })
            const pageContext = canvas.getContext('webgl')

            const stage = new WebGLParticleRenderer().createStage(canvas.asElement())

            expect(stage.backend).toBe('webgl')
            expect(canvas.gl).toBe(pageContext)
        })

        test('the canvas of a destroyed 2D stage gives 2D again, with a warning, since it keeps the kind of its first context', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const canvas = canvasWith({ webgl: true, canvas2d: true })
            const renderer = new WebGLParticleRenderer()
            const first = renderer.createStage(canvas.asElement(), { backend: 'canvas2d' })
            first.destroy()
            expect(warn).not.toHaveBeenCalled()

            const second = renderer.createStage(canvas.asElement())

            expect(second.backend).toBe('canvas2d')
            expect(warnings(warn)).toHaveLength(1)
        })
    })

    describe("'webgl'", () => {
        test('takes WebGL where there is, as a stage did before the option', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const canvas = canvasWith({ webgl: true, canvas2d: true })

            const stage = new WebGLParticleRenderer().createStage(canvas.asElement(), { backend: 'webgl' })

            expect(stage.backend).toBe('webgl')
            expect(canvas.contextRequests.map((request) => request.type)).toEqual(['webgl'])
            expect(warn).not.toHaveBeenCalled()
        })

        test('throws the error of before where there is no WebGL, and does not look for Canvas 2D', () => {
            const canvas = canvasWith({ webgl: false, canvas2d: true })

            expect(() => new WebGLParticleRenderer().createStage(canvas.asElement(), { backend: 'webgl' })).toThrow(
                /^Perseon - WebGL is not available on this canvas/,
            )
            expect(canvas.contextRequests.map((request) => request.type)).toEqual(['webgl'])
            expect(canvas.ctx2d).toBeUndefined()
            expect(canvas.listenerCount()).toBe(0)
        })

        test('throws on a canvas that has a 2D context already, as WebGL is not available on it', () => {
            const canvas = canvasWith({ webgl: true, canvas2d: true })
            canvas.getContext('2d')

            expect(() => new WebGLParticleRenderer().createStage(canvas.asElement(), { backend: 'webgl' })).toThrow(
                /^Perseon - WebGL is not available on this canvas/,
            )
        })

        test('throws on the canvas of a 2D stage that was destroyed', () => {
            const canvas = canvasWith({ webgl: true, canvas2d: true })
            const renderer = new WebGLParticleRenderer()
            renderer.createStage(canvas.asElement(), { backend: 'canvas2d' }).destroy()

            expect(() => renderer.createStage(canvas.asElement(), { backend: 'webgl' })).toThrow(
                /^Perseon - WebGL is not available/,
            )
        })
    })

    describe("'canvas2d'", () => {
        test('takes Canvas 2D without asking for WebGL, even where there is WebGL, and says nothing', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
            const canvas = canvasWith({ webgl: true, canvas2d: true })

            const stage = new WebGLParticleRenderer().createStage(canvas.asElement(), { backend: 'canvas2d' })

            expect(stage.backend).toBe('canvas2d')
            expect(canvas.contextRequests.map((request) => request.type)).toEqual(['2d'])
            expect(canvas.gl).toBeUndefined()
            expect(warn).not.toHaveBeenCalled()
        })

        test('says nothing where there is no WebGL either', () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

            const stage = new WebGLParticleRenderer().createStage(
                canvasWith({ webgl: false, canvas2d: true }).asElement(),
                {
                    backend: 'canvas2d',
                },
            )

            expect(stage.backend).toBe('canvas2d')
            expect(warn).not.toHaveBeenCalled()
        })

        test('throws where there is no 2D context, with the message of the case with neither', () => {
            const canvas = canvasWith({ webgl: true, canvas2d: false })

            expect(() => new WebGLParticleRenderer().createStage(canvas.asElement(), { backend: 'canvas2d' })).toThrow(
                /^Perseon - neither WebGL nor Canvas 2D is available on this canvas/,
            )
            expect(canvas.listenerCount()).toBe(0)
        })

        test('throws on a canvas that already has a WebGL context, which cannot give a 2D one', () => {
            const canvas = canvasWith({ webgl: true, canvas2d: true })
            canvas.getContext('webgl')

            expect(() => new WebGLParticleRenderer().createStage(canvas.asElement(), { backend: 'canvas2d' })).toThrow(
                /^Perseon - neither WebGL nor Canvas 2D is available on this canvas/,
            )
        })

        test('takes a 2D context the page already took, and a stage made after a destroyed one gets the same context', () => {
            const canvas = canvasWith({ webgl: true, canvas2d: true })
            const pageContext = canvas.getContext('2d')
            const renderer = new WebGLParticleRenderer()

            const first = renderer.createStage(canvas.asElement(), { backend: 'canvas2d' })
            first.destroy()
            const second = renderer.createStage(canvas.asElement(), { backend: 'canvas2d' })

            expect(canvas.ctx2d).toBe(pageContext)
            expect(second.backend).toBe('canvas2d')
        })
    })

    describe('the stage that came out', () => {
        test('says its backend from the start, and keeps it for good', () => {
            const stage = new WebGLParticleRenderer().createStage(
                canvasWith({ webgl: true, canvas2d: true }).asElement(),
                { backend: 'canvas2d' },
            )

            expect(stage.backend).toBe('canvas2d')
            stage.destroy()
            expect(stage.backend).toBe('canvas2d')
        })

        test('a 2D stage is a stage like any other: it is the parent of a playback and the renderer lists it', () => {
            const renderer = new WebGLParticleRenderer()
            const stage = renderer.createStage(canvasWith({ webgl: false, canvas2d: true }).asElement(), {
                backend: 'canvas2d',
            })
            const root = renderer.createRootNode()

            expect(() => root.mount(stage)).not.toThrow()
            expect(stage.canvas).toBeDefined()
            expect(stage.isDestroyed).toBe(false)
            expect(stage.isContextLost).toBe(false)
        })

        test('does not read the pixelRatio option differently: a bad one is refused on both backends', () => {
            const renderer = new WebGLParticleRenderer()

            for (const backend of ['webgl', 'canvas2d'] as const) {
                expect(() =>
                    renderer.createStage(canvasWith({ webgl: true, canvas2d: true }).asElement(), {
                        backend,
                        pixelRatio: 0,
                    }),
                ).toThrow(/pixelRatio/)
            }
        })

        test('a backend that does not exist is refused with a RangeError that names it, before any context is asked for', () => {
            const canvas = canvasWith({ webgl: true, canvas2d: true })
            const options = { backend: 'webgpu' } as unknown as WebGLStageOptions

            expect(() => new WebGLParticleRenderer().createStage(canvas.asElement(), options)).toThrow(RangeError)
            expect(() => new WebGLParticleRenderer().createStage(canvas.asElement(), options)).toThrow(
                /^Perseon - the backend of a stage is 'auto', 'webgl' or 'canvas2d'; it is "webgpu"/,
            )
            expect(canvas.contextRequests).toEqual([])
            expect(canvas.listenerCount()).toBe(0)
        })

        test('a 2D stage refuses what is not a canvas, as a WebGL one does', () => {
            expect(() =>
                new WebGLParticleRenderer().createStage({} as HTMLCanvasElement, { backend: 'canvas2d' }),
            ).toThrow(/canvas/i)
        })
    })
})
