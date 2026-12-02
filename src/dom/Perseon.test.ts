import { afterEach, describe, expect, test, vi } from 'vitest'
import { FakeTicker } from '../core/testing'
import type { ParticleAnimationOptions } from '../core/types'
import type { PlaybackFinishedResult } from '../core/simulation/PlaybackInstance'
import { DomParticleRenderer, DomStage, Perseon } from './index'
import type { DomTextureRef } from './index'
import { loadAtlas, matrixOf, useDom } from './domTestSupport'

/**
 * The integration on a page without PixiJS or a canvas: `new Perseon()`, a stage for each element the page gives
 * it, and `animation.play({ parent: stage, x, y })`. What the shared engine does (compiling, pooling, events) is
 * tested where it lives; this is that it reaches the page, on one subscription to the clock of animation frames,
 * and that it goes away without a trace.
 *
 * A one-shot of two particles that live 0.2 s, and an endless one, as the integration tests of the other
 * adapters use.
 */
const env = useDom()

const made: Perseon[] = []
afterEach(() => {
    for (const perseon of made.splice(0)) perseon.destroy()
})

const oneShot = (texture = 'spark'): ParticleAnimationOptions => ({
    formatVersion: 3,
    emitters: [{ id: 'a', emission: { count: 2 }, particles: { texture, lifetime: 0.2 } }],
})

const endless = (texture = 'spark'): ParticleAnimationOptions => ({
    formatVersion: 3,
    emitters: [{ id: 'a', emission: { rate: 10 }, particles: { texture, lifetime: 100 } }],
})

function newPerseon(options: ConstructorParameters<typeof Perseon>[0] = {}): Perseon {
    const perseon = new Perseon(options)
    made.push(perseon)
    return perseon
}

async function setup(options: ConstructorParameters<typeof Perseon>[0] = {}) {
    await loadAtlas(env, { spark: [0, 0, 16, 8] }, [32, 16])
    const perseon = newPerseon(options)
    const host = document.body.appendChild(document.createElement('div'))
    const stage = perseon.createStage(host)
    return { perseon, host, stage }
}

/** The elements of the particles drawn under `host`: the ones that carry a matrix. */
const particlesIn = (host: Element): HTMLElement[] =>
    [...host.querySelectorAll<HTMLElement>('*')].filter((element) => matrixOf(element) !== null)

describe('Perseon on a page', () => {
    test('is made with no arguments and no browser: a renderer, no frame asked for, nothing in the page', () => {
        const before = document.documentElement.outerHTML
        const createElement = vi.spyOn(document, 'createElement')

        const perseon = newPerseon()

        expect(perseon.renderer).toBeInstanceOf(DomParticleRenderer)
        expect(perseon.isDestroyed).toBe(false)
        expect(env.rafRequests).toBe(0)
        expect(createElement).not.toHaveBeenCalled()
        expect(document.documentElement.outerHTML).toBe(before)
    })

    test('compiles animations and defines elements without touching the page, as it does in Node', () => {
        const proto = document.createElement('i')
        const before = document.documentElement.outerHTML
        const createElement = vi.spyOn(document, 'createElement')
        const perseon = newPerseon()

        const animation = perseon.createAnimation(oneShot('party'))
        perseon.defineElement('party', '🎉', { width: 10, height: 10 })
        perseon.defineElement('made', () => document.createElement('b'), { width: 10, height: 10 })
        perseon.defineElement('proto', proto, { width: 10, height: 10 })

        expect(perseon.animations).toEqual([animation])
        // Only the one the function makes, and it is not called until a particle needs it: none was made here.
        expect(createElement).not.toHaveBeenCalled()
        expect(document.documentElement.outerHTML).toBe(before)
        expect(proto.parentNode).toBeNull()
    })

    test('makes a stage over an element, on its own renderer', () => {
        const perseon = newPerseon()
        const host = document.body.appendChild(document.createElement('div'))

        const stage = perseon.createStage(host)

        expect(stage).toBeInstanceOf(DomStage)
        expect(stage.element).toBe(host)
        expect(() => perseon.renderer.createRootNode().mount(stage)).not.toThrow()
    })

    test('defineElement and undefineElement are those of its renderer', () => {
        const perseon = newPerseon()

        perseon.defineElement('party', '🎉', { width: 28, height: 20 })
        const party = perseon.renderer.resolveTexture('party') as DomTextureRef
        expect([party.kind, party.width, party.height]).toEqual(['element', 28, 20])

        perseon.undefineElement('party')
        expect(perseon.renderer.resolveTexture('party')).not.toBe(party)
        expect(perseon.renderer.resolveTexture('party').width).toBe(0)
    })

    test('plays on a stage, and draws it with each frame of the clock', async () => {
        const { perseon, host, stage } = await setup()
        const playback = perseon.createAnimation(oneShot()).play({ parent: stage, x: 100, y: 50 })

        env.frame(1000)
        env.frame(1050)

        expect(playback.numberOfParticles).toBe(2)
        const particles = particlesIn(host)
        expect(particles).toHaveLength(2)
        for (const element of particles) expect(element.style.backgroundImage).toContain('blob:')
        const root = (host.lastElementChild as HTMLElement).firstElementChild as HTMLElement
        expect([root.style.left, root.style.top]).toEqual(['100px', '50px'])
    })

    test('one subscription to the clock for everything that plays, however many', async () => {
        const { perseon, stage } = await setup()
        const animation = perseon.createAnimation(endless())

        animation.play({ parent: stage })
        animation.play({ parent: stage })
        perseon.createAnimation(endless()).play({ parent: stage })

        expect(env.pendingFrames).toBe(1)
        env.frame(1000)
        expect(env.pendingFrames).toBe(1)
    })

    test('a page with nothing playing asks for no frames, and goes quiet again when the last effect ends', async () => {
        const { perseon, stage, host } = await setup()
        expect(env.rafRequests).toBe(0)

        perseon.createAnimation(oneShot()).play({ parent: stage })
        expect(env.pendingFrames).toBe(1)
        for (let frame = 0; frame < 12; frame += 1) env.frame(1000 + frame * 100)

        expect(env.pendingFrames).toBe(0)
        expect(particlesIn(host)).toHaveLength(0)
    })

    test('draws an effect played from a click, outside the clock, without waiting for the next frame to be asked for', async () => {
        const { perseon, stage, host } = await setup()
        const animation = perseon.createAnimation(oneShot())
        env.frame(10)

        animation.play({ parent: stage, x: 5, y: 6 })
        env.frame(20)
        env.frame(70)

        expect(particlesIn(host).length).toBeGreaterThan(0)
    })

    test('stopping a playback takes its elements out of the page', async () => {
        const { perseon, stage, host } = await setup()
        const playback = perseon.createAnimation(endless()).play({ parent: stage })
        env.frame(1000)
        env.frame(1500)
        expect(particlesIn(host).length).toBeGreaterThan(0)

        playback.stop()

        expect(particlesIn(host)).toHaveLength(0)
    })

    test('a stage destroyed under a playback ends it, with hostDestroyed, on its next step, and says so', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const { perseon, stage, host } = await setup()
        const playback = perseon.createAnimation(endless()).play({ parent: stage })
        const results: PlaybackFinishedResult[] = []
        playback.onFinished((result: PlaybackFinishedResult) => results.push(result))
        env.frame(1000)

        stage.destroy()
        env.frame(1100)

        expect(results.map((result) => result.reason)).toEqual(['hostDestroyed'])
        expect(host.children).toHaveLength(0)
        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - .*hostDestroyed/)
    })

    test('confetti of emojis: the animation names a texture the page defined, and the particles are that emoji', async () => {
        const { perseon, stage, host } = await setup()
        perseon.defineElement('party', '🎉', { width: 28, height: 28 })

        perseon.createAnimation(oneShot('party')).play({ parent: stage, x: 30, y: 40 })
        env.frame(1000)
        env.frame(1050)

        const particles = particlesIn(host)
        expect(particles).toHaveLength(2)
        for (const element of particles) {
            expect(element.textContent).toBe('🎉')
            expect([element.style.width, element.style.height]).toEqual(['28px', '28px'])
            expect(element.style.getPropertyValue('will-change')).toBe('transform')
        }
    })

    test('one effect can draw frames of an atlas and elements of the page: each emitter its own texture', async () => {
        const { perseon, stage, host } = await setup()
        perseon.defineElement('party', '🎉', { width: 28, height: 28 })
        const mixed: ParticleAnimationOptions = {
            formatVersion: 3,
            emitters: [
                { id: 'a', emission: { count: 1 }, particles: { texture: 'spark', lifetime: 1 } },
                { id: 'b', emission: { count: 1 }, particles: { texture: 'party', lifetime: 1 } },
            ],
        }

        perseon.createAnimation(mixed).play({ parent: stage })
        env.frame(1000)
        env.frame(1050)

        const particles = particlesIn(host)
        expect(particles.map((element) => element.textContent).sort()).toEqual(['', '🎉'])
        expect(particles.filter((element) => element.style.backgroundImage !== '')).toHaveLength(1)
    })
})

describe('Perseon with a clock of the host', () => {
    test('uses the ticker it is given and asks for no animation frames', async () => {
        const ticker = new FakeTicker()
        const { perseon, stage, host } = await setup({ ticker })
        const playback = perseon.createAnimation(oneShot()).play({ parent: stage })

        ticker.pump(100)

        expect(env.rafRequests).toBe(0)
        expect(playback.numberOfParticles).toBe(2)
        expect(particlesIn(host)).toHaveLength(2)
    })
})

describe('destroying Perseon', () => {
    test('destroys its stages, takes everything it made out of the page and leaves no frame asked for', async () => {
        const { perseon, stage, host } = await setup()
        perseon.createAnimation(oneShot()).play({ parent: stage })
        env.frame(1000)
        env.frame(1050)
        expect(particlesIn(host)).toHaveLength(2)

        perseon.destroy()

        expect(perseon.isDestroyed).toBe(true)
        expect(stage.isDestroyed).toBe(true)
        expect(host.children).toHaveLength(0)
        expect(host.style.position).toBe('')
        expect(perseon.animations).toHaveLength(0)
        env.frame(1100)
        expect(env.pendingFrames).toBe(0)
    })

    test('in the order its documentation gives, nothing is warned: Perseon.destroy, or stopping before stage.destroy', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const { perseon, stage } = await setup()
        const playback = perseon.createAnimation(endless()).play({ parent: stage })
        env.frame(1000)
        env.frame(1050)

        playback.stop()
        stage.destroy()
        env.frame(1100)
        const other = perseon.createStage(document.body.appendChild(document.createElement('div')))
        perseon.createAnimation(endless()).play({ parent: other })
        env.frame(1150)
        perseon.destroy()

        expect(warn).not.toHaveBeenCalled()
    })

    test('is idempotent, and a destroyed instance makes no more animations and no more stages', async () => {
        const { perseon } = await setup()

        perseon.destroy()

        expect(() => perseon.destroy()).not.toThrow()
        expect(() => perseon.createAnimation(oneShot())).toThrow(/destroyed instance/)
        expect(() => perseon.createStage(document.createElement('div'))).toThrow(/^Perseon - .*destroyed/)
    })

    test('does not destroy the atlases, which are the page’s', async () => {
        const atlas = await loadAtlas(env, { ember: [0, 0, 4, 4] }, [8, 8])
        const perseon = newPerseon()

        perseon.destroy()

        expect(atlas.hasFrame('ember')).toBe(true)
    })

    test('a stage of another Perseon is not touched', async () => {
        const first = await setup()
        const second = newPerseon()
        const otherHost = document.body.appendChild(document.createElement('div'))
        const other = second.createStage(otherHost)

        first.perseon.destroy()

        expect(other.isDestroyed).toBe(false)
        expect(otherHost.children).toHaveLength(1)
    })

    test('a new Perseon on the element of a destroyed one finds it as the page had it: the strict mode of a framework', async () => {
        const { perseon, host } = await setup()
        perseon.destroy()

        const again = newPerseon()
        const stage = again.createStage(host)
        stage.destroy()
        const third = newPerseon().createStage(host)

        expect(host.children).toHaveLength(1)
        third.destroy()
        expect(host.children).toHaveLength(0)
        expect(host.style.position).toBe('')
    })
})

describe('PerseonOptions.diagnostics', () => {
    afterEach(() => vi.restoreAllMocks())
    const unresolved = (): ParticleAnimationOptions => ({
        formatVersion: 3,
        emitters: [
            {
                id: 'a',
                emission: {
                    rate: {
                        sourceParameterId: 'does-not-exist',
                        transferFunction: {
                            points: [
                                { x: 0, y: 0 },
                                { x: 1, y: 1 },
                            ],
                            segmentBends: [0],
                        },
                    },
                },
                particles: { texture: 'spark', lifetime: 1 },
            },
        ],
    })

    test("is 'warn' by default: one warning with the Perseon - prefix, and the animation is created", () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        expect(() => newPerseon().createAnimation(unresolved())).not.toThrow()

        expect(warn).toHaveBeenCalledTimes(1)
        expect(String(warn.mock.calls[0][0])).toMatch(/^Perseon - .*does-not-exist/)
    })

    test("'silent' says nothing and 'throw' turns the misuse into an error", () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        expect(() => newPerseon({ diagnostics: 'silent' }).createAnimation(unresolved())).not.toThrow()
        expect(() => newPerseon({ diagnostics: 'throw' }).createAnimation(unresolved())).toThrow(
            /^Perseon - .*does-not-exist/,
        )
        expect(warn).not.toHaveBeenCalled()
    })
})
