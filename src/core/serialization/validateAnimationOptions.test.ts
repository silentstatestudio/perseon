import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { validateAnimationOptions, type AnimationValidationResult } from './validateAnimationOptions'
import { collectTextureSources } from './collectTextureSources'
import type { ParticleAnimationOptions } from '../types'

const SCENES = fileURLToPath(new URL('../../testSupport/scenes/', import.meta.url))
const sceneFiles = readdirSync(SCENES).filter((name) => name.endsWith('.perseon-runtime.json'))
const sceneText = (name: string): string => readFileSync(join(SCENES, name), 'utf8')

/** A small valid animation: one emitter, one layer, a region the layer is killed by. */
const animation = (): ParticleAnimationOptions => ({
    formatVersion: 3,
    regions: [{ id: 'floor', area: { center: { x: 0, y: 0 }, width: 800, height: 100 } }],
    emitters: [
        {
            id: 'sparks',
            emission: { rate: 10 },
            particles: {
                texture: { selectionMode: 'random', values: [{ value: 'spark' }, { value: 'ember' }] },
                lifetime: 1,
                kill: { regionId: 'floor', behavior: 'inside' },
            },
        },
    ],
})

const failed = (result: AnimationValidationResult) => {
    if (result.ok) throw new Error('expected the validation to fail')
    return result
}
const passed = (result: AnimationValidationResult) => {
    if (!result.ok) throw new Error(`expected the validation to pass: ${JSON.stringify(result.errors)}`)
    return result
}

afterEach(() => {
    vi.restoreAllMocks()
})

describe('validateAnimationOptions', () => {
    it.each(sceneFiles)('accepts the scene %s, with no warnings, and lists its textures', (name) => {
        const result = passed(validateAnimationOptions(sceneText(name)))
        expect(result.warnings).toEqual([])
        expect(result.textures).toEqual(collectTextureSources(result.animation))
        expect(result.textures.length).toBeGreaterThan(0)
    })

    it('gives the same result for the JSON text and for the parsed object', () => {
        for (const name of sceneFiles) {
            const text = sceneText(name)
            expect(validateAnimationOptions(JSON.parse(text)), name).toEqual(validateAnimationOptions(text))
        }
        const broken = { ...animation(), formatVersion: 2 }
        expect(validateAnimationOptions(broken)).toEqual(validateAnimationOptions(JSON.stringify(broken)))
    })

    it('returns the animation as the engine reads it, and every texture id it names', () => {
        const result = passed(validateAnimationOptions(animation()))
        expect(result.animation).toEqual(animation())
        expect(result.textures).toEqual(['spark', 'ember'])
        expect(result.warnings).toEqual([])
    })

    it('reports a file of format 2 at formatVersion', () => {
        const result = failed(validateAnimationOptions({ ...animation(), formatVersion: 2 }))
        expect(result.errors).toHaveLength(1)
        expect(result.errors[0].path).toBe('ParticleAnimationOptions.formatVersion')
        expect(result.errors[0].message).toMatch(/expected 3, the file declares 2/)
        expect(result.warnings).toEqual([])
    })

    it('reports a layer that still names its region in `region`', () => {
        const options = animation()
        const layer = options.emitters[0].particles as unknown as Record<string, unknown>
        delete layer.kill
        layer.region = { regionId: 'floor', behavior: 'inside' }
        const result = failed(validateAnimationOptions(options))
        expect(result.errors).toEqual([
            { path: 'emitters[0].particles.region', message: expect.stringMatching(/kill/) },
        ])
    })

    it('reports a `kill` that names a region the animation does not declare', () => {
        const options = animation()
        options.regions = [{ id: 'roof', area: { center: { x: 0, y: 0 }, width: 10, height: 10 } }]
        const result = failed(validateAnimationOptions(options))
        expect(result.errors).toEqual([
            {
                path: 'emitters[0].particles.kill.regionId',
                message: expect.stringMatching(/'floor' does not match any declared region/),
            },
        ])
    })

    it('reports a number out of its range, with the range in the message', () => {
        const options = animation()
        options.emitters[0].emission = { rate: -5 }
        const result = failed(validateAnimationOptions(options))
        expect(result.errors).toHaveLength(1)
        expect(result.errors[0].path).toMatch(/^emitters\[0\]\.emission\.rate/)
        expect(result.errors[0].message).toMatch(/-5/)
    })

    it('reports text that is not JSON at the file as a whole', () => {
        const result = failed(validateAnimationOptions('{ "formatVersion": 3, '))
        expect(result.errors).toEqual([
            { path: 'parseAnimationOptions', message: expect.stringMatching(/not valid JSON/) },
        ])
        expect(result.warnings).toEqual([])
    })

    it.each([
        ['null', null],
        ['a number', 42],
        ['an array', [animation()]],
        ['the text null', 'null'],
    ])('reports %s as not being an animation object', (_, input) => {
        const result = failed(validateAnimationOptions(input))
        expect(result.errors).toEqual([
            { path: 'parseAnimationOptions', message: expect.stringMatching(/must contain a JSON object/) },
        ])
    })

    it('does not mutate nor freeze the object it is given', () => {
        const input = animation()
        const before = structuredClone(input)
        passed(validateAnimationOptions(input))
        expect(input).toEqual(before)
        expect(Object.isFrozen(input)).toBe(false)
        expect(Object.isFrozen(input.emitters[0])).toBe(false)

        const broken = { ...animation(), formatVersion: 2 }
        const brokenBefore = structuredClone(broken)
        failed(validateAnimationOptions(broken))
        expect(broken).toEqual(brokenBefore)
    })

    it('does not hand back the object it was given, and hands back a frozen one', () => {
        const input = animation()
        const result = passed(validateAnimationOptions(input))
        expect(result.animation).not.toBe(input)
        expect(Object.isFrozen(result.animation)).toBe(true)
        expect(Object.isFrozen(result.animation.emitters[0])).toBe(true)
    })

    it('checks a file: what only code can hold, such as a particle class of its own, is refused', () => {
        class Spark {}
        const options = animation()
        ;(options.emitters[0] as unknown as Record<string, unknown>).ParticleClass = Spark
        const [error] = failed(validateAnimationOptions(options)).errors
        expect(error.message).toMatch(/ParticleClass/)
    })

    describe('textures', () => {
        it('without `textures`, warns of nothing and lists what the host has to provide', () => {
            const result = passed(validateAnimationOptions(animation()))
            expect(result.warnings).toEqual([])
            expect(result.textures).toEqual(['spark', 'ember'])
        })

        it('with `textures`, warns once per id the host lacks, and still loads', () => {
            const result = passed(validateAnimationOptions(animation(), { textures: ['spark'] }))
            expect(result.warnings).toEqual([
                { path: 'emitters[0].particles.texture', message: expect.stringMatching(/'ember'/) },
            ])
            expect(result.textures).toEqual(['spark', 'ember'])
        })

        it('with every id given, warns of nothing; any iterable will do', () => {
            const result = passed(validateAnimationOptions(animation(), { textures: new Set(['ember', 'spark']) }))
            expect(result.warnings).toEqual([])
        })

        it('reads a single string as one id, not as its characters', () => {
            const result = passed(validateAnimationOptions(animation(), { textures: 'spark' }))
            expect(result.warnings).toEqual([
                { path: 'emitters[0].particles.texture', message: expect.stringMatching(/'ember'/) },
            ])
        })

        it('names the layer of a list where the missing id is', () => {
            const options = animation()
            options.emitters[0].particles = {
                selectionMode: 'random',
                values: [{ value: { texture: 'spark' } }, { value: { texture: 'smoke' } }],
            }
            const result = passed(validateAnimationOptions(options, { textures: ['spark'] }))
            expect(result.warnings).toEqual([
                { path: 'emitters[0].particles.values[1].value.texture', message: expect.stringMatching(/'smoke'/) },
            ])
        })
    })

    it('collects what the compiler reports instead of printing it', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const options = animation()
        const layer = options.emitters[0].particles as unknown as Record<string, unknown>
        layer.alpha = {
            value: {
                sourceParameterId: 'nothingByThisName',
                transferFunction: {
                    points: [
                        { x: 0, y: 0 },
                        { x: 1, y: 1 },
                    ],
                    segmentBends: [0],
                },
            },
        }
        const result = passed(validateAnimationOptions(options))
        expect(result.warnings).toEqual([
            { path: 'ParticleAnimationOptions', message: expect.stringMatching(/'nothingByThisName'/) },
        ])
        expect(warn).not.toHaveBeenCalled()
    })

    describe('the source of a Linked or of a gradient', () => {
        const identity = {
            points: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
            ],
            segmentBends: [0],
        }
        const withLinkedAlpha = (sourceParameterId: unknown) => {
            const options = animation()
            const layer = options.emitters[0].particles as unknown as Record<string, unknown>
            layer.alpha = { value: { sourceParameterId, transferFunction: identity } }
            return options
        }
        const withGradientColor = (sourceParameterId: unknown) => {
            const options = animation()
            const layer = options.emitters[0].particles as unknown as Record<string, unknown>
            layer.color = {
                value: {
                    sourceParameterId,
                    stops: [
                        [0, 0xffffff],
                        [1, 0xff0000],
                    ],
                },
            }
            return options
        }
        const blank: [string, unknown][] = [
            ['left out', undefined],
            ['null', null],
            ['an empty string', ''],
            ['the number 0', 0],
            ['false', false],
        ]
        const notText: [string, unknown][] = [
            ['the number 42', 42],
            ['true', true],
            ['an empty array', []],
            ['an empty object', {}],
        ]

        it.each(blank)('%s reads the default source, as the engine always loaded it', (_, source) => {
            passed(validateAnimationOptions(withLinkedAlpha(source)))
            passed(validateAnimationOptions(withGradientColor(source)))
        })

        it.each(notText)('%s is refused at the field', (_, source) => {
            for (const options of [withLinkedAlpha(source), withGradientColor(source)]) {
                const [error] = failed(validateAnimationOptions(options)).errors
                expect(error.path).toMatch(/\.sourceParameterId$/)
                expect(error.message).toMatch(/must be a string/)
            }
        })
    })

    describe('never throws because of what the file contains', () => {
        const circular: Record<string, unknown> = { formatVersion: 3 }
        circular.emitters = [circular]
        const circularVersion: Record<string, unknown> = { emitters: [{}] }
        circularVersion.formatVersion = circularVersion
        const throwingGetter = {
            formatVersion: 3,
            get emitters(): never {
                throw new TypeError('boom')
            },
        }
        const deep = (): string => '['.repeat(200_000) + ']'.repeat(200_000)

        const junk: [string, unknown][] = [
            ['undefined', undefined],
            ['true', true],
            ['a symbol', Symbol('x')],
            ['a bigint', 10n],
            ['a function', () => 0],
            ['an empty string', ''],
            ['an empty object', {}],
            ['no emitters', { formatVersion: 3, emitters: [] }],
            ['emitters as a number', { formatVersion: 3, emitters: 3 }],
            ['an emitter that is null', { formatVersion: 3, emitters: [null] }],
            ['an emitter that is a string', { formatVersion: 3, emitters: ['x'] }],
            ['particles as a number', { formatVersion: 3, emitters: [{ particles: 1 }] }],
            ['particles as null', { formatVersion: 3, emitters: [{ particles: null }] }],
            ['a texture as a number', { formatVersion: 3, emitters: [{ particles: { texture: 5 } }] }],
            ['regions as a string', { formatVersion: 3, regions: 'x', emitters: [{ particles: { texture: 't' } }] }],
            ['a region that is null', { formatVersion: 3, regions: [null], emitters: [{ particles: {} }] }],
            ['a kill that is a string', { formatVersion: 3, emitters: [{ particles: { kill: 'x' } }] }],
            ['events as an object', { formatVersion: 3, events: { a: 1 }, emitters: [{ particles: {} }] }],
            ['a version that is a bigint', { formatVersion: 3n, emitters: [{}] }],
            ['a cycle among the emitters', circular],
            ['a version that contains itself', circularVersion],
            ['a getter that throws', throwingGetter],
            ['a __proto__ key', '{"formatVersion":3,"emitters":[{"particles":{"__proto__":{"x":1}}}]}'],
            ['text nested far too deep', deep()],
            ['an object nested far too deep', JSON.parse('['.repeat(5_000) + ']'.repeat(5_000))],
        ]

        it.each(junk)('%s', (_, input) => {
            let result: AnimationValidationResult | undefined
            expect(() => {
                result = validateAnimationOptions(input)
            }).not.toThrow()
            const outcome = failed(result!)
            expect(outcome.errors).toHaveLength(1)
            expect(typeof outcome.errors[0].path).toBe('string')
            expect(outcome.errors[0].path.length).toBeGreaterThan(0)
            expect(typeof outcome.errors[0].message).toBe('string')
            expect(outcome.errors[0].message.length).toBeGreaterThan(0)
        })

        it('reports an error the engine did not expect at the animation as a whole', () => {
            const result = failed(validateAnimationOptions(throwingGetter))
            expect(result.errors[0].path).toBe('ParticleAnimationOptions')
            expect(result.errors[0].message).toMatch(/boom/)
        })
    })
})
