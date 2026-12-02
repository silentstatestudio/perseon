// Runs before each Phaser test file, so that `import 'phaser'` finds a DOM it can boot on.

/** Minimal 2D context: what Phaser's feature checks and its texture boot read. */
const context2d = (canvas: HTMLCanvasElement): Record<string, unknown> => {
    const noop = (): void => undefined
    return {
        canvas,
        fillRect: noop,
        clearRect: noop,
        getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: noop,
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        setTransform: noop,
        resetTransform: noop,
        drawImage: noop,
        save: noop,
        restore: noop,
        measureText: (text: string) => ({
            width: text.length * 6,
            actualBoundingBoxAscent: 8,
            actualBoundingBoxDescent: 2,
        }),
        fillText: noop,
        beginPath: noop,
        closePath: noop,
        moveTo: noop,
        lineTo: noop,
        fill: noop,
        stroke: noop,
        translate: noop,
        scale: noop,
        rotate: noop,
        rect: noop,
        clip: noop,
        createLinearGradient: () => ({ addColorStop: noop }),
        createPattern: () => ({}),
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        fillStyle: '#000000',
        strokeStyle: '#000000',
        imageSmoothingEnabled: true,
    }
}

/** An `Image` that reports itself loaded as soon as `src` is set, as the browser does for a decoded one. */
function FakeImage(): Record<string, unknown> {
    const image: Record<string, unknown> = {
        width: 32,
        height: 32,
        naturalWidth: 32,
        naturalHeight: 32,
        complete: false,
        crossOrigin: '',
        onload: null,
        onerror: null,
        addEventListener: (type: string, fn: () => void) => {
            if (type === 'load') image.onload = fn
        },
        removeEventListener: () => undefined,
    }
    Object.defineProperty(image, 'src', {
        get: () => (image._src as string | undefined) ?? '',
        set: (value: string) => {
            image._src = value
            image.complete = true
            setTimeout(() => {
                if (typeof image.onload === 'function') image.onload()
            }, 1)
        },
    })
    return image
}

/**
 * Gives jsdom what Phaser needs to import and boot: a 2D context on `canvas`, an `Image` that fires `load`,
 * a `screen` and the name that tells Phaser the Canvas renderer exists. jsdom's own "not implemented" warnings are silenced, as
 * Phaser's reads of window focus trigger them.
 */
function installDomDoubles(): void {
    const globals = globalThis as unknown as Record<string, unknown>
    if (globals.self === undefined) globals.self = globalThis
    if (globals.screen === undefined) {
        globals.screen = { width: 1920, height: 1080, orientation: { type: 'landscape-primary' } }
    }
    window.focus = (): void => undefined
    // Phaser reads this name, and nothing else of it, to decide that the Canvas renderer is available.
    globals.CanvasRenderingContext2D ??= function CanvasRenderingContext2D() {}
    globals.Image = FakeImage
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string) {
        return type === '2d' || type === '2D' ? context2d(this) : null
    } as unknown as HTMLCanvasElement['getContext']
    const originalError = console.error.bind(console)
    console.error = (...args: unknown[]): void => {
        if (typeof args[0] === 'string' && args[0].includes('Not implemented')) return
        originalError(...args)
    }
}

installDomDoubles()
