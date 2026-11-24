import { describe, expect, test } from 'vitest'
import { createTestEmitters, createTestAnimation } from '../testing'
import type { CustomParameterOption, GlobalParameterOption, ParameterLinkRelation } from '../types'

const textureSource = '__test_texture__'

const customParameter = (id: string, value: number): CustomParameterOption & GlobalParameterOption => ({
    id,
    type: 'continuous',
    label: id,
    domain: { min: 0, max: 500 },
    value,
})

/** Identity transfer curve over [0, 500] — the link reads the source verbatim. */
const linkTo = (sourceParameterId: string): ParameterLinkRelation => ({
    sourceParameterId,
    transferFunction: {
        points: [
            { x: 0, y: 0 },
            { x: 500, y: 500 },
        ],
        segmentBends: [0],
    },
})

/** Maps [0, 500] onto [0, 1]: a transfer curve inside every field's domain. */
const unitCurve = {
    points: [
        { x: 0, y: 0 },
        { x: 500, y: 1 },
    ],
    segmentBends: [0],
}

/**
 * One particle whose velocity magnitude is linked to `sourceId`, angle fixed at 0.
 * Every parameter is declared at the root (format 2), scoped by where it lives.
 */
const animationWithLinkedVelocity = (
    sourceId: string,
    scopes: {
        globalParameters?: GlobalParameterOption[]
        playbackParameters?: CustomParameterOption[]
        emitterParameters?: CustomParameterOption[]
        particleParameters?: CustomParameterOption[]
    },
) =>
    createTestAnimation({
        emission: { count: 1 },
        globalParameters: scopes.globalParameters,
        localParameters: [
            ...(scopes.playbackParameters ?? []).map((parameter) => ({
                ...parameter,
                sampleScope: 'playback' as const,
            })),
            ...(scopes.emitterParameters ?? []).map((parameter) => ({ ...parameter, sampleScope: 'emitter' as const })),
            ...(scopes.particleParameters ?? []).map((parameter) => ({
                ...parameter,
                sampleScope: 'particle' as const,
            })),
        ],
        particles: {
            texture: textureSource,
            lifetime: 100,
            kinetics: { velocity: { angle: 0, magnitude: linkTo(sourceId) } },
        },
    })

/**
 * A particle parameter in Linked mode resolves its source through every scope
 * around it, not just the particle's own. Regression: only the particle's local
 * parameters were consulted, so linking to a project-wide (or emitter) parameter
 * silently evaluated as 0 — the UI offered the source and the engine ignored it.
 */
describe('linked sources resolve across scopes', () => {
    // A global is the game's, and an instance no longer writes it; the game sets it
    // with `setGlobalParameter`. Until then it reads the value it declares.
    test('a particle parameter linked to an animation global reads its value', () => {
        const emitter = animationWithLinkedVelocity('speed', {
            globalParameters: [customParameter('speed', 100)],
        })

        emitter.playback.start(true)
        emitter.playback.update(1000)

        expect(emitter.particles[0].velocityX).toBeCloseTo(100)

        emitter.playback.destroy()
    })

    // An instance writes a local with `param(id).set`.
    test("a particle parameter linked to a 'playback' local follows its value", () => {
        const emitter = animationWithLinkedVelocity('speed', {
            playbackParameters: [customParameter('speed', 100)],
        })

        emitter.playback.start(true)
        emitter.playback.update(1000)

        const particle = emitter.particles[0]
        expect(particle.velocityX).toBeCloseTo(100)

        emitter.playback.param('speed').set(300)
        emitter.playback.update(1000)

        expect(particle.velocityX).toBeCloseTo(300)

        emitter.playback.destroy()
    })

    test('a particle parameter linked to an emitter parameter follows its value', () => {
        const emitter = animationWithLinkedVelocity('speed', {
            emitterParameters: [customParameter('speed', 200)],
        })

        emitter.playback.start(true)
        emitter.playback.update(1000)

        expect(emitter.particles[0].velocityX).toBeCloseTo(200)

        emitter.playback.destroy()
    })

    // Format 2: names are unique among globals and locals, so there is no
    // nearer scope to win any more; what is left to check is the particle's own.
    test('a particle parameter linked to a particle local follows its value', () => {
        const emitter = animationWithLinkedVelocity('speed', {
            particleParameters: [customParameter('speed', 50)],
        })

        emitter.playback.start(true)
        emitter.playback.update(1000)

        expect(emitter.particles[0].velocityX).toBeCloseTo(50)

        emitter.playback.destroy()
    })

    // Format 2 (D19): a parameter can no longer take the name of a
    // built-in field, so the field never has a same-named parameter to beat.
    test('a parameter named like a particle built-in field is rejected', () => {
        expect(() =>
            animationWithLinkedVelocity('lifeProgress', {
                globalParameters: [customParameter('lifeProgress', 400)],
            }),
        ).toThrow(/lifeProgress/)
    })
})

/**
 * A animation parameter sits above every emitter, so it can only read animation state.
 * Reaching down into "the emitter's spawn rate" would beg the question of which
 * emitter, which is why the engine — not one of its emitters — is the scope a
 * global Linked relation resolves against.
 */
describe('animation-scope links resolve against the animation', () => {
    test('a global parameter follows an external force', () => {
        const emitter = createTestAnimation({
            externalForces: { wind: { angle: 0, magnitude: 120 } },
            localParameters: [
                {
                    id: 'derived',
                    type: 'continuous',
                    label: 'Derived',
                    domain: { min: 0, max: 500 },
                    value: linkTo('windMagnitude'),
                },
            ],
            particles: { texture: textureSource, lifetime: 100 },
        })
        const engine = emitter.playback

        engine.start(false)
        engine.update(1000)

        expect(engine.param('derived').current).toBeCloseTo(120)

        engine.windVector = { angle: 0, magnitude: 300 }
        engine.update(1000)
        expect(engine.param('derived').current).toBeCloseTo(300)

        engine.destroy()
    })

    test('an emitter parameter can still read the animation through its emitter', () => {
        const emitter = createTestAnimation({
            externalForces: { gravity: 200 },
            localParameters: [
                {
                    id: 'derived',
                    type: 'continuous',
                    label: 'Derived',
                    domain: { min: 0, max: 500 },
                    value: linkTo('gravity'),
                    sampleScope: 'emitter',
                },
            ],
            // Read by the layer, so the emitter registers it (format 2).
            particles: {
                texture: textureSource,
                lifetime: 100,
                rotation: { value: { ...linkTo('derived'), transferFunction: unitCurve } },
            },
        })

        emitter.playback.start(false)
        emitter.playback.update(1000)

        expect(emitter.readParameter('derived')).toBeCloseTo(200)

        emitter.playback.destroy()
    })

    test('an animation link follows the gravity of the animation as it changes', () => {
        const [only] = createTestEmitters([{ id: 'a', particles: { texture: textureSource, lifetime: 100 } }], {
            externalForces: { gravity: 100 },
            localParameters: [
                {
                    id: 'derived',
                    type: 'continuous',
                    label: 'Derived',
                    domain: { min: 0, max: 500 },
                    value: linkTo('gravity'),
                },
            ],
        })
        const engine = only.playback

        engine.start(false)
        engine.update(1000)
        expect(engine.param('derived').current).toBeCloseTo(100)

        engine.gravity = 250
        engine.update(1000)

        expect(engine.param('derived').current).toBeCloseTo(250)

        engine.destroy()
    })

    test('a particle link reads the animation through the wind the emitter exposes', () => {
        const emitter = createTestAnimation({
            emission: { count: 1 },
            externalForces: { wind: { angle: 0, magnitude: 140 } },
            particles: {
                texture: textureSource,
                lifetime: 100,
                kinetics: { velocity: { angle: 0, magnitude: linkTo('windMagnitude') } },
                externalForces: { windFactor: 1 },
            },
        })

        emitter.playback.start(true)
        emitter.playback.update(1000)

        expect(emitter.particles[0].velocityX).toBeCloseTo(140)

        emitter.playback.destroy()
    })
})
