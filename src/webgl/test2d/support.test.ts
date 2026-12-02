import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { FakeContext2D, FakeOffscreenCanvas, IDENTITY, mapPoint, parseFillStyle, stubOffscreenCanvas } from './support'
import { FakeCanvas, FakeImage, WebGLEnvironment } from '../webglTestSupport'

/**
 * The doubles the tests of the Canvas 2D fallback stand on. A test that passes against a double that is wrong
 * proves nothing, so what the doubles promise (the state they keep, what they record, the loss they simulate)
 * is checked here, without the adapter.
 */
const env = new WebGLEnvironment()
beforeEach(() => env.install())
afterEach(() => env.uninstall())

/** A canvas that answers a 2D context, and that context. */
function with2d(): { canvas: FakeCanvas; ctx: FakeContext2D } {
    const canvas = env.createCanvas()
    canvas.context2dAvailable = true
    return { canvas, ctx: canvas.getContext('2d') as FakeContext2D }
}

describe('the canvas double and its 2D context', () => {
    test('answers no 2D context by default, so the tests of the WebGL drawer are as they were', () => {
        const canvas = env.createCanvas()

        expect(canvas.getContext('2d')).toBeNull()
        expect(canvas.getContext('webgl')).not.toBeNull()
    })

    test('answers the same 2D context every time once it is available, and none for another kind', () => {
        const canvas = env.createCanvas()
        canvas.webglAvailable = false
        canvas.context2dAvailable = true

        const ctx = canvas.getContext('2d', { alpha: true })

        expect(ctx).toBeInstanceOf(FakeContext2D)
        expect(canvas.getContext('2d')).toBe(ctx)
        expect(ctx?.attributes).toEqual({ alpha: true })
        expect(canvas.getContext('webgl')).toBeNull()
        expect(canvas.getContext('webgl2')).toBeNull()
    })

    test('keeps the kind of its first context: after a 2D one there is no WebGL, and after WebGL there is no 2D', () => {
        const first = env.createCanvas()
        first.context2dAvailable = true
        expect(first.getContext('2d')).not.toBeNull()
        expect(first.getContext('webgl')).toBeNull()

        const second = env.createCanvas()
        second.context2dAvailable = true
        expect(second.getContext('webgl')).not.toBeNull()
        expect(second.getContext('2d')).toBeNull()
    })

    test('records the kinds it was asked for, in order', () => {
        const canvas = env.createCanvas()
        canvas.webglAvailable = false
        canvas.context2dAvailable = true

        canvas.getContext('webgl')
        canvas.getContext('2d')

        expect(canvas.contextRequests.map((request) => request.type)).toEqual(['webgl', '2d'])
    })

    test('setting the size of the canvas resets the state of its context, as a browser does', () => {
        const { canvas, ctx } = with2d()
        ctx.setTransform(2, 0, 0, 2, 5, 5)
        ctx.globalAlpha = 0.5
        ctx.globalCompositeOperation = 'lighter'
        ctx.imageSmoothingEnabled = false

        canvas.width = 20

        expect(ctx.transform).toEqual(IDENTITY)
        expect(ctx.globalAlpha).toBe(1)
        expect(ctx.globalCompositeOperation).toBe('source-over')
        expect(ctx.imageSmoothingEnabled).toBe(true)
    })

    test('hears the events of a loss as listeners of the canvas, and keeps whether the loss was cancelled', () => {
        const { canvas, ctx } = with2d()
        const lost = vi.fn()
        canvas.addEventListener('contextlost', lost)

        ctx.lose()

        expect(lost).toHaveBeenCalledTimes(1)
        expect(ctx.isContextLost()).toBe(true)
        expect(ctx.lossWasPrevented).toBe(false)
    })
})

describe('the state of the context', () => {
    test('starts as a context does, and keeps what is set', () => {
        const { ctx } = with2d()

        expect(ctx.transform).toEqual([1, 0, 0, 1, 0, 0])
        expect(ctx.globalAlpha).toBe(1)
        expect(ctx.globalCompositeOperation).toBe('source-over')
        expect(ctx.imageSmoothingEnabled).toBe(true)

        ctx.setTransform(2, 0, 0, 3, 4, 5)
        ctx.globalAlpha = 0.25
        ctx.globalCompositeOperation = 'multiply'

        expect(ctx.transform).toEqual([2, 0, 0, 3, 4, 5])
        expect(ctx.globalAlpha).toBe(0.25)
        expect(ctx.globalCompositeOperation).toBe('multiply')
    })

    test('takes the transform as a matrix object too, and resetTransform goes back to the identity', () => {
        const { ctx } = with2d()

        ctx.setTransform({ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6 })
        expect(ctx.transform).toEqual([1, 2, 3, 4, 5, 6])
        ctx.resetTransform()
        expect(ctx.transform).toEqual(IDENTITY)
    })

    test('ignores a value a browser ignores, and says so in problems', () => {
        const { ctx } = with2d()

        ctx.globalAlpha = 1.5
        ctx.globalAlpha = Number.NaN
        ctx.globalCompositeOperation = 'add'
        ctx.setTransform(1, 0, 0, Number.NaN, 0, 0)

        expect(ctx.globalAlpha).toBe(1)
        expect(ctx.globalCompositeOperation).toBe('source-over')
        expect(ctx.transform).toEqual(IDENTITY)
        expect(ctx.problems).toHaveLength(4)
    })

    test('counts how often each property was set, even to the value it had', () => {
        const { ctx } = with2d()

        ctx.globalAlpha = 0.5
        ctx.globalAlpha = 0.5
        ctx.imageSmoothingEnabled = true

        expect(ctx.writes).toEqual({ globalAlpha: 2, imageSmoothingEnabled: 1 })
    })

    test('save and restore push and pop the state, and a restore with nothing saved is a problem', () => {
        const { ctx } = with2d()
        ctx.globalAlpha = 0.5
        ctx.save()
        ctx.globalAlpha = 0.2
        ctx.setTransform(2, 0, 0, 2, 0, 0)

        ctx.restore()

        expect(ctx.globalAlpha).toBe(0.5)
        expect(ctx.transform).toEqual(IDENTITY)
        expect(ctx.problems).toEqual([])
        ctx.restore()
        expect(ctx.problems).toHaveLength(1)
    })

    test('throws on a method it does not have, so an unexpected call shows', () => {
        const { ctx } = with2d()

        expect(() => (ctx as unknown as { rotate(angle: number): void }).rotate(1)).toThrow(TypeError)
    })
})

describe('what it records', () => {
    test('a drawImage with its image, source, destination and the state it ran with', () => {
        const { ctx } = with2d()
        const image = new FakeImage(64, 32)
        ctx.setTransform(2, 0, 0, 3, 10, 20)
        ctx.globalAlpha = 0.5
        ctx.globalCompositeOperation = 'lighter'

        ctx.drawImage(image, 8, 4, 16, 8, 0, 0, 1, 1)

        expect(ctx.draws).toEqual([
            {
                index: 0,
                image,
                source: { x: 8, y: 4, w: 16, h: 8 },
                dest: { x: 0, y: 0, w: 1, h: 1 },
                transform: [2, 0, 0, 3, 10, 20],
                globalAlpha: 0.5,
                globalCompositeOperation: 'lighter',
                imageSmoothingEnabled: true,
                clears: 0,
            },
        ])
        expect(ctx.problems).toEqual([])
    })

    test('the shorter forms of drawImage: with no source rectangle, and with the size of the image when none is given', () => {
        const { ctx } = with2d()
        const image = new FakeImage(64, 32)

        ctx.drawImage(image, 3, 4)
        ctx.drawImage(image, 3, 4, 10, 5)

        expect(ctx.draws.map((draw) => [draw.source, draw.dest])).toEqual([
            [null, { x: 3, y: 4, w: 64, h: 32 }],
            [null, { x: 3, y: 4, w: 10, h: 5 }],
        ])
    })

    test('a draw that a browser would refuse or clip is a problem: a source outside the image, an image with no size, a wrong count', () => {
        const { ctx } = with2d()
        const image = new FakeImage(64, 32)

        ctx.drawImage(image, 60, 0, 16, 8, 0, 0, 1, 1)
        ctx.drawImage(new FakeImage(0, 0), 0, 0, 1, 1, 0, 0, 1, 1)
        ctx.drawImage(image, 1, 2, 3)

        expect(ctx.problems).toHaveLength(3)
    })

    test('clearRect with the transform in force, and the count of clears that tells the draws of one flush apart', () => {
        const { ctx } = with2d()
        const image = new FakeImage(8, 8)

        ctx.clearRect(0, 0, 300, 150)
        ctx.drawImage(image, 0, 0, 8, 8, 0, 0, 1, 1)
        ctx.drawImage(image, 0, 0, 8, 8, 0, 0, 1, 1)
        ctx.setTransform(2, 0, 0, 2, 0, 0)
        ctx.clearRect(0, 0, 300, 150)
        ctx.drawImage(image, 0, 0, 8, 8, 0, 0, 1, 1)

        expect(ctx.clears).toBe(2)
        expect(ctx.clearRects.map((clear) => clear.transform)).toEqual([IDENTITY, [2, 0, 0, 2, 0, 0]])
        expect(ctx.lastFlushDraws()).toHaveLength(1)
        expect(ctx.draws.map((draw) => draw.clears)).toEqual([1, 1, 2])
    })

    test('fillRect with the fill style, the operation and the alpha it ran with', () => {
        const { ctx } = with2d()
        ctx.fillStyle = '#ff8800'
        ctx.globalCompositeOperation = 'multiply'

        ctx.fillRect(1, 2, 3, 4)

        expect(ctx.fills).toEqual([
            {
                rect: { x: 1, y: 2, w: 3, h: 4 },
                fillStyle: '#ff8800',
                transform: IDENTITY,
                globalAlpha: 1,
                globalCompositeOperation: 'multiply',
                clears: 0,
            },
        ])
    })

    test('reset forgets the records and keeps the state and the count of clears', () => {
        const { ctx } = with2d()
        ctx.globalAlpha = 0.5
        ctx.clearRect(0, 0, 1, 1)

        ctx.reset()

        expect(ctx.calls).toEqual([])
        expect(ctx.clearRects).toEqual([])
        expect(ctx.writes).toEqual({})
        expect(ctx.globalAlpha).toBe(0.5)
        expect(ctx.clears).toBe(1)
    })
})

describe('operations that clear outside what they draw', () => {
    test('one with no clip is recorded and listed as a problem: it would clear the rest of the canvas', () => {
        const { ctx } = with2d()
        const image = new FakeImage(16, 16)

        ctx.globalCompositeOperation = 'destination-in'
        ctx.drawImage(image, 0, 0, 16, 16, 4, 4, 16, 16)

        expect(ctx.unbounded).toEqual([
            { call: 'drawImage', operation: 'destination-in', dest: { x: 4, y: 4, w: 16, h: 16 }, clip: null },
        ])
        expect(ctx.problems).toHaveLength(1)
    })

    test('one inside a clip is recorded with that clip, and is no problem; restore takes the clip away', () => {
        const { ctx } = with2d()

        ctx.save()
        ctx.beginPath()
        ctx.rect(4, 4, 16, 16)
        ctx.clip()
        ctx.globalCompositeOperation = 'source-in'
        ctx.fillRect(4, 4, 16, 16)
        ctx.restore()

        expect(ctx.unbounded[0].clip).toEqual({ x: 4, y: 4, w: 16, h: 16 })
        expect(ctx.problems).toEqual([])
        expect(ctx.clipRect).toBeNull()
        expect(ctx.globalCompositeOperation).toBe('source-over')
    })

    test('clips meet: a second clip keeps only what both hold', () => {
        const { ctx } = with2d()

        ctx.beginPath()
        ctx.rect(0, 0, 10, 10)
        ctx.clip()
        ctx.beginPath()
        ctx.rect(5, 5, 10, 10)
        ctx.clip()

        expect(ctx.clipRect).toEqual({ x: 5, y: 5, w: 5, h: 5 })
    })

    test('the bounded operations are not recorded, and a resize takes the clip away', () => {
        const { canvas, ctx } = with2d()
        ctx.beginPath()
        ctx.rect(0, 0, 10, 10)
        ctx.clip()

        ctx.globalCompositeOperation = 'multiply'
        ctx.fillRect(0, 0, 10, 10)
        canvas.width = 64

        expect(ctx.unbounded).toEqual([])
        expect(ctx.clipRect).toBeNull()
    })
})

describe('context loss', () => {
    test('a lost context ignores every call, and lists them', () => {
        const { ctx } = with2d()
        ctx.lose()

        ctx.clearRect(0, 0, 1, 1)
        ctx.drawImage(new FakeImage(8, 8), 0, 0, 8, 8, 0, 0, 1, 1)
        ctx.globalAlpha = 0.5

        expect(ctx.draws).toEqual([])
        expect(ctx.clearRects).toEqual([])
        expect(ctx.globalAlpha).toBe(1)
        expect(ctx.callsWhileLost.map((call) => call.name)).toEqual(['clearRect', 'drawImage', 'set globalAlpha'])
    })

    test('a loss that is not cancelled can be restored: the state is clean and the canvas hears contextrestored', () => {
        const { canvas, ctx } = with2d()
        const restored = vi.fn()
        canvas.addEventListener('contextrestored', restored)
        ctx.globalAlpha = 0.5
        ctx.lose()

        ctx.restoreContext()

        expect(ctx.isContextLost()).toBe(false)
        expect(ctx.globalAlpha).toBe(1)
        expect(restored).toHaveBeenCalledTimes(1)
        expect(ctx.problems).toEqual([])
    })

    test('a loss that was cancelled does not come back: that is how a 2D context differs from WebGL, and the attempt is a problem', () => {
        const { canvas, ctx } = with2d()
        canvas.addEventListener('contextlost', (event: unknown) =>
            (event as { preventDefault(): void }).preventDefault(),
        )
        ctx.lose()

        ctx.restoreContext()

        expect(ctx.lossWasPrevented).toBe(true)
        expect(ctx.isContextLost()).toBe(true)
        expect(ctx.problems).toHaveLength(1)
    })
})

describe('the offscreen canvas double', () => {
    test('stands for the global, lists the canvases made, and hands out one 2D context', () => {
        stubOffscreenCanvas()

        const sheet = new OffscreenCanvas(512, 512) as unknown as FakeOffscreenCanvas

        expect(FakeOffscreenCanvas.instances).toEqual([sheet])
        expect([sheet.width, sheet.height]).toEqual([512, 512])
        expect(sheet.getContext('2d')).toBeInstanceOf(FakeContext2D)
        expect(sheet.getContext('2d')).toBe(sheet.ctx)
        expect(sheet.getContext('webgl')).toBeNull()
    })

    test('forgets the canvases of an earlier test when it is stubbed again', () => {
        stubOffscreenCanvas()
        new OffscreenCanvas(1, 1)

        stubOffscreenCanvas()

        expect(FakeOffscreenCanvas.instances).toEqual([])
    })

    test('setting its size resets its context and is counted: a sheet is freed by setting it to 0', () => {
        stubOffscreenCanvas()
        const sheet = new OffscreenCanvas(512, 512) as unknown as FakeOffscreenCanvas
        const ctx = sheet.getContext('2d')!
        ctx.globalAlpha = 0.5

        sheet.width = 0
        sheet.height = 0

        expect(ctx.globalAlpha).toBe(1)
        expect(sheet.sizeWrites).toBe(2)
        expect([sheet.width, sheet.height]).toEqual([0, 0])
        expect(sheet.sizes).toEqual([
            [512, 512],
            [0, 512],
            [0, 0],
        ])
    })

    test('is taken away with the other stubs', () => {
        stubOffscreenCanvas()
        env.uninstall()

        expect(typeof OffscreenCanvas).toBe('undefined')
    })
})

describe('the helpers', () => {
    test('read the colors of a fill style in the forms a context gives back', () => {
        expect(parseFillStyle('#ff8844')).toEqual([255, 136, 68])
        expect(parseFillStyle('#F84')).toEqual([255, 136, 68])
        expect(parseFillStyle('rgb(255, 136, 68)')).toEqual([255, 136, 68])
        expect(parseFillStyle('rgba(255,136,68,1)')).toEqual([255, 136, 68])
        expect(parseFillStyle('red')).toBeNull()
    })

    test('map a point of the unit square through a transform', () => {
        expect(mapPoint([32, 0, 0, 24, 94, 58], 0, 0)).toEqual([94, 58])
        expect(mapPoint([32, 0, 0, 24, 94, 58], 1, 1)).toEqual([126, 82])
        expect(mapPoint([0, 10, -20, 0, 50, 60], 1, 1)).toEqual([30, 70])
    })
})
