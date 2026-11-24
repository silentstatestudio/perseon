import { Application, RendererType } from 'pixi.js'
import type { ApplicationOptions } from 'pixi.js'

/** The rendering backend Pixi resolved to. */
export type RendererBackend = 'webgpu' | 'webgl'

/** Options for `createPixiApplication`: any Pixi `ApplicationOptions`, all optional, plus `preferWebGPU`. */
export interface CreatePixiApplicationOptions extends Partial<ApplicationOptions> {
    /**
     * Prefer the WebGPU rendering backend. Defaults to `true`.
     *
     * This is a *preference*, not a hard requirement: when WebGPU is
     * unavailable in the host browser Pixi falls back to WebGL on its own, so
     * `true` never breaks a session — it just asks for the faster backend when
     * it exists. Set `false` to force WebGL (e.g. to sidestep a driver bug or
     * to compare backends).
     *
     * Named `preferWebGPU` rather than `webgpu` because Pixi's own
     * `ApplicationOptions.webgpu` is the WebGPU adapter/device config object —
     * a different concern this flag sits above.
     */
    preferWebGPU?: boolean
}

/** What `createPixiApplication` resolves to. */
export interface CreatedPixiApplication {
    /** The initialized Pixi `Application`. The caller owns it and is the one to destroy it. */
    app: Application
    /**
     * The backend Pixi actually resolved to after `init`. May differ from the
     * request: asking for `webgpu` on a browser without it yields `'webgl'`.
     */
    backend: RendererBackend
}

/**
 * Creates and initializes a Pixi v8 `Application`, defaulting to the WebGPU
 * rendering backend with automatic fallback to WebGL. This is the single place
 * the library expresses its backend preference, so a host can opt out with one
 * flag rather than reconstructing the `init` call.
 *
 * An explicit Pixi `preference` takes precedence over `preferWebGPU`. Every
 * other `Application` option is forwarded untouched — callers pass their
 * usual `backgroundAlpha`, `antialias`, `resolution`, `width`, `height`, etc.
 */
export async function createPixiApplication(
    options: CreatePixiApplicationOptions = {},
): Promise<CreatedPixiApplication> {
    const { preferWebGPU = true, ...applicationOptions } = options
    const app = new Application()
    await app.init({
        ...applicationOptions,
        // An explicit `preference` is the more specific request, so it wins
        // over the `preferWebGPU` flag.
        preference: applicationOptions.preference ?? (preferWebGPU ? 'webgpu' : 'webgl'),
    })
    return { app, backend: resolveRendererBackend(app) }
}

/** Reads back the backend a live `Application` is rendering with. */
export function resolveRendererBackend(app: Application): RendererBackend {
    return app.renderer.type === RendererType.WEBGPU ? 'webgpu' : 'webgl'
}
