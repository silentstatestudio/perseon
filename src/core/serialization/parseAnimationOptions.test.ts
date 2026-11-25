import { describe, expect, test } from 'vitest'
import { parseAnimationOptions } from './parseAnimationOptions'
import type { ParticleAnimationOptions } from '../types'
import { PerseonPlayback } from '../simulation/PerseonPlayback'
import { PerseonIntegration } from '../simulation/PerseonIntegration'
import { ANIMATION_FORMAT_VERSION } from '../types'
import { FakeRenderer } from '../testing'
import { PerseonConfigError } from '../utils/PerseonConfigError'

const createAnimationFile = (): ParticleAnimationOptions => ({
    formatVersion: 3,
    events: ['onBurst'],
    regions: [{ id: 'arena', area: { center: { x: 0, y: 0 }, width: 800, height: 600 } }],
    externalForces: { gravity: 200 },
    emitters: [
        {
            id: 'sparks',
            emission: { rate: 10 },
            particles: { texture: '__test_texture__' },
        },
    ],
})

describe('parseAnimationOptions', () => {
    test('accepts an object payload and a JSON string alike', () => {
        const animationFile = createAnimationFile()

        expect(parseAnimationOptions(animationFile)).toEqual(animationFile)
        expect(parseAnimationOptions(JSON.stringify(animationFile))).toEqual(animationFile)
    })

    test('rejects payloads that are not a JSON object', () => {
        expect(() => parseAnimationOptions('not json at all')).toThrow(/not valid JSON/)
        expect(() => parseAnimationOptions(null)).toThrow(/must contain a JSON object/)
        expect(() => parseAnimationOptions([createAnimationFile()])).toThrow(/must contain a JSON object/)
    })

    test('rejects an animation declaring no emitters', () => {
        expect(() => parseAnimationOptions({ formatVersion: 3, emitters: [] })).toThrow(
            /at least one entry in `emitters`/,
        )
        expect(() => parseAnimationOptions({ formatVersion: 3, events: [] })).toThrow(
            /at least one entry in `emitters`/,
        )
    })

    // A file carrying either member came from a broken exporter: both are live
    // host objects, so what survived JSON is a hollow shell that would fail far
    // from its cause.
    test('rejects host members that cannot survive a JSON round-trip', () => {
        expect(() => parseAnimationOptions({ ...createAnimationFile(), renderer: {} })).toThrow(
            /must not contain `renderer`/,
        )
        expect(() => parseAnimationOptions({ ...createAnimationFile(), ticker: {} })).toThrow(
            /must not contain `ticker`/,
        )
    })

    // The one live object left in the options tree. Without this it survives as
    // a plain object and only fails at the first spawn, as `is not a constructor`.
    test('rejects a ParticleClass smuggled into an emitter', () => {
        const file = createAnimationFile()

        expect(() =>
            parseAnimationOptions({
                ...file,
                emitters: [{ ...file.emitters[0], ParticleClass: {} }],
            }),
        ).toThrow(/must not contain `emitters\[0\]\.ParticleClass`/)
    })

    // Deep validation belongs to the engine's constructor, not here — parse
    // answers "is this an animation file at all", construction answers "is the animation
    // valid". This pins that split so the two error surfaces stay apart.
    test('leaves the animation contents to the engine to validate', () => {
        const invalidAnimation = {
            formatVersion: 3,
            emitters: [{ particles: { texture: '__test_texture__' } }],
            regions: [{ id: '', area: { center: { x: 0, y: 0 }, width: 10, height: 10 } }],
        }

        expect(() => parseAnimationOptions(invalidAnimation)).not.toThrow()
        expect(() => new PerseonPlayback(parseAnimationOptions(invalidAnimation), new FakeRenderer())).toThrow(
            /regions\[0\].id/,
        )
    })
})

// What a caller catching `Error` already handles keeps working: `PerseonConfigError`
// extends it, and the message keeps its prefix. The `path` says where.
describe('parseAnimationOptions throws PerseonConfigError', () => {
    const configErrorOf = (run: () => unknown): PerseonConfigError => {
        try {
            run()
        } catch (error) {
            expect(error).toBeInstanceOf(PerseonConfigError)
            expect(error).toBeInstanceOf(Error)
            return error as PerseonConfigError
        }
        throw new Error('expected a PerseonConfigError, nothing was thrown')
    }

    test('a payload that is not valid JSON', () => {
        const error = configErrorOf(() => parseAnimationOptions('not json at all'))
        expect(error.message).toMatch(/^parseAnimationOptions - the animation file is not valid JSON: /)
        expect(error.path).toBe('parseAnimationOptions')
        expect(error.cause).toBeInstanceOf(SyntaxError)
    })

    test('a payload that is not a JSON object', () => {
        const error = configErrorOf(() => parseAnimationOptions([createAnimationFile()]))
        expect(error.message).toBe('parseAnimationOptions - the animation file must contain a JSON object')
        expect(error.path).toBe('parseAnimationOptions')
    })

    test('a host member the file carries', () => {
        const error = configErrorOf(() => parseAnimationOptions({ ...createAnimationFile(), renderer: {} }))
        expect(error.message).toMatch(/^parseAnimationOptions - the animation file must not contain `renderer`/)
        expect(error.path).toBe('renderer')
    })

    test('an animation declaring no emitters', () => {
        const error = configErrorOf(() => parseAnimationOptions({ formatVersion: 3, emitters: [] }))
        expect(error.message).toMatch(/^parseAnimationOptions - the animation file must declare at least one entry/)
        expect(error.path).toBe('emitters')
    })

    test('a ParticleClass smuggled into an emitter', () => {
        const file = createAnimationFile()
        const error = configErrorOf(() =>
            parseAnimationOptions({
                ...file,
                emitters: [file.emitters[0], { ...file.emitters[0], ParticleClass: {} }],
            }),
        )
        expect(error.message).toMatch(/^parseAnimationOptions - the animation file must not contain `emitters\[1\]/)
        expect(error.path).toBe('emitters[1].ParticleClass')
    })
})

describe('a parsed animation file drives a live playback', () => {
    test('round-trips through JSON straight into the constructor', () => {
        const animationFile = parseAnimationOptions(JSON.stringify(createAnimationFile()))
        const renderer = new FakeRenderer()
        const playback = new PerseonPlayback(animationFile, renderer)

        expect(playback.renderer).toBe(renderer)
        expect(playback.emitters).toHaveLength(1)
        expect(playback.emitters[0].id).toBe('sparks')
        expect(playback.hasEvent('onBurst')).toBe(true)

        playback.destroy()
    })

    // The file is config and nothing else, so it never carries the host's
    // objects — the renderer's own ticker is what drives the playback.
    test('falls back to the renderer ticker when none is passed', () => {
        const renderer = new FakeRenderer()
        const playback = new PerseonPlayback(createAnimationFile(), renderer)

        playback.start()
        expect(playback.isRunning).toBe(true)

        // Every playback a test builds is torn down: `start()` subscribed this
        // one to the renderer's ticker.
        playback.destroy()
    })
})

// ---------------------------------------------------------------------------
// formatVersion (D17)
// ---------------------------------------------------------------------------

describe('formatVersion', () => {
    const withoutVersion = (): Record<string, unknown> => {
        const { formatVersion: _omitted, ...rest } = createAnimationFile()
        return rest
    }
    const withVersion = (formatVersion: unknown) => ({ ...createAnimationFile(), formatVersion })
    const createAnimation = (file: unknown) =>
        new PerseonIntegration(new FakeRenderer()).createAnimation(file as ParticleAnimationOptions)
    const construct = (file: unknown) => new PerseonPlayback(file as ParticleAnimationOptions, new FakeRenderer())

    test('ANIMATION_FORMAT_VERSION is 3', () => {
        expect(ANIMATION_FORMAT_VERSION).toBe(3)
    })

    test('parseAnimationOptions accepts a file declaring formatVersion 3', () => {
        expect(parseAnimationOptions(withVersion(3))).toEqual(withVersion(3))
    })

    test('parseAnimationOptions rejects a file without formatVersion, naming the expected and the missing one', () => {
        expect(() => parseAnimationOptions(withoutVersion())).toThrow(
            /formatVersion: expected 3, the file declares none/,
        )
        expect(() => parseAnimationOptions(JSON.stringify(withoutVersion()))).toThrow(
            /formatVersion: expected 3, the file declares none/,
        )
    })

    test('parseAnimationOptions rejects another version, naming the one found', () => {
        expect(() => parseAnimationOptions(withVersion(1))).toThrow(/formatVersion: expected 3, the file declares 1/)
        expect(() => parseAnimationOptions(withVersion(99))).toThrow(/formatVersion: expected 3, the file declares 99/)
    })

    test('the version is checked before anything else in the file', () => {
        expect(() => parseAnimationOptions({ emitters: [] })).toThrow(/formatVersion: expected 3/)
        expect(() => parseAnimationOptions({ renderer: {}, emitters: [] })).toThrow(/formatVersion: expected 3/)
    })

    test('createAnimation rejects a missing or a different formatVersion with the same message', () => {
        expect(() => createAnimation(withoutVersion())).toThrow(/formatVersion: expected 3, the file declares none/)
        expect(() => createAnimation(withVersion(1))).toThrow(/formatVersion: expected 3, the file declares 1/)
        expect(() => createAnimation(withVersion(2))).toThrow(/formatVersion: expected 3, the file declares 2/)
    })

    test('new PerseonPlayback rejects a missing or a different formatVersion with the same message', () => {
        expect(() => construct(withoutVersion())).toThrow(/formatVersion: expected 3, the file declares none/)
        expect(() => construct(withVersion(1))).toThrow(/formatVersion: expected 3, the file declares 1/)
    })

    test('a non-numeric formatVersion is rejected as well', () => {
        expect(() => createAnimation(withVersion('3'))).toThrow(/formatVersion: expected 3/)
        expect(() => construct(withVersion(null))).toThrow(/formatVersion: expected 3/)
    })

    // A format-2 file named the region that kills a layer's particles in `region`, a key
    // format 3 no longer reads: it must be refused by its version, not load without its kill.
    test('a format-2 file that kills by region does not load: the version is refused first', () => {
        const formatTwo = {
            formatVersion: 2,
            regions: [{ id: 'arena', area: { center: { x: 0, y: 0 }, width: 800, height: 600 } }],
            emitters: [
                {
                    id: 'sparks',
                    emission: { rate: 10 },
                    particles: { texture: '__test_texture__', region: { regionId: 'arena', behavior: 'killInside' } },
                },
            ],
        }
        const message = 'ParticleAnimationOptions.formatVersion: expected 3, the file declares 2'
        for (const load of [() => createAnimation(formatTwo), () => parseAnimationOptions(JSON.stringify(formatTwo))]) {
            const error = (() => {
                try {
                    load()
                } catch (caught) {
                    return caught
                }
                return undefined
            })()
            expect(error).toBeInstanceOf(PerseonConfigError)
            expect((error as PerseonConfigError).message).toBe(message)
            expect((error as PerseonConfigError).path).toBe('ParticleAnimationOptions.formatVersion')
        }
    })

    test('createAnimation and new PerseonPlayback accept formatVersion 3', () => {
        expect(() => createAnimation(withVersion(3))).not.toThrow()
        const playback = construct(withVersion(3))
        expect(playback.emitters).toHaveLength(1)
        playback.destroy()
    })
})
