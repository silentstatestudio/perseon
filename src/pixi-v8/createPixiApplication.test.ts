import { afterEach, describe, expect, test, vi } from 'vitest'
import { Application, RendererType } from 'pixi.js'
import { createPixiApplication, resolveRendererBackend } from './createPixiApplication'

/**
 * `Application.prototype.init` is replaced, so no renderer (and no canvas) is
 * ever created: what is under test is the options the helper hands to Pixi.
 */
const spyOnInit = () =>
    vi.spyOn(Application.prototype, 'init').mockImplementation(async function (this: Application) {
        this.renderer = { type: RendererType.WEBGL } as Application['renderer']
    })

const optionsSentToInit = (spy: ReturnType<typeof spyOnInit>) => spy.mock.calls[0][0]

afterEach(() => {
    vi.restoreAllMocks()
})

describe('createPixiApplication preference', () => {
    test('asks for WebGPU by default', async () => {
        const init = spyOnInit()

        await createPixiApplication()

        expect(optionsSentToInit(init)?.preference).toBe('webgpu')
    })

    test('preferWebGPU: false asks for WebGL', async () => {
        const init = spyOnInit()

        await createPixiApplication({ preferWebGPU: false })

        expect(optionsSentToInit(init)?.preference).toBe('webgl')
    })

    test('an explicit preference reaches Pixi intact', async () => {
        const init = spyOnInit()

        await createPixiApplication({ preference: 'webgl' })

        expect(optionsSentToInit(init)?.preference).toBe('webgl')
    })

    test('an explicit preference wins over preferWebGPU', async () => {
        const init = spyOnInit()

        await createPixiApplication({ preference: 'webgpu', preferWebGPU: false })

        expect(optionsSentToInit(init)?.preference).toBe('webgpu')
    })

    test('every other option is forwarded untouched and preferWebGPU is not', async () => {
        const init = spyOnInit()

        await createPixiApplication({ preferWebGPU: false, width: 320, height: 200, antialias: true })

        const sent = optionsSentToInit(init)
        expect(sent).toMatchObject({ width: 320, height: 200, antialias: true })
        expect(sent).not.toHaveProperty('preferWebGPU')
    })
})

describe('resolveRendererBackend', () => {
    const appWith = (type: number) => ({ renderer: { type } }) as unknown as Application

    test('names webgpu for a WebGPU renderer', () => {
        expect(resolveRendererBackend(appWith(RendererType.WEBGPU))).toBe('webgpu')
    })

    test('names webgl for a WebGL renderer', () => {
        expect(resolveRendererBackend(appWith(RendererType.WEBGL))).toBe('webgl')
    })
})
