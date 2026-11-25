import { describe, expect, test } from 'vitest'
import type { ParticleAnimationOptions, ParticleLayerOptions } from '../types'
import { normalizePoint, snapshotAnimationOptions } from './configSnapshot'
import { PerseonAnimation } from '../simulation/PerseonAnimation'
import { FakeRenderer } from '../testing'
import { PerseonIntegration } from '../simulation/PerseonIntegration'
import { PerseonConfigError } from './PerseonConfigError'

/** Pixi's ObservablePoint keeps its coordinates in `_x`/`_y` and exposes getters. */
class ObservablePointLike {
    // Named like Pixi's own fields on purpose: that is the shape being copied.
    // eslint-disable-next-line @typescript-eslint/naming-convention
    _x: number
    // eslint-disable-next-line @typescript-eslint/naming-convention
    _y: number
    constructor(x: number, y: number) {
        this._x = x
        this._y = y
    }
    get x() {
        return this._x
    }
    get y() {
        return this._y
    }
}

/** Opaque texture reference owned by the host (not a plain object). */
class HostTexture {
    readonly label = 'tex'
}

const onInit = () => undefined
const onUpdate = () => undefined
class CustomParticle {}

const build = (): ParticleAnimationOptions =>
    ({
        emitters: [
            {
                ParticleClass: CustomParticle,
                emission: { count: 1 },
                particles: {
                    texture: { textures: [new HostTexture()] },
                    lifetime: 1,
                    onInit,
                    onUpdate,
                    kinetics: { position: { center: { x: 1, y: 2 }, width: 3, height: 4 } },
                    alpha: {
                        value: {
                            sourceParameterId: 'k',
                            transferFunction: {
                                points: [
                                    { x: 0, y: 0 },
                                    { x: 1, y: 1 },
                                ],
                                segmentBends: [0],
                            },
                        },
                    },
                },
            },
        ],
    }) as unknown as ParticleAnimationOptions

const layerOf = (o: ParticleAnimationOptions) => o.emitters[0].particles as ParticleLayerOptions

const collectFrozen = (value: unknown, path: string, seen = new Set<unknown>(), bad: string[] = []): string[] => {
    if (typeof value !== 'object' || value === null || seen.has(value)) return bad
    // Host objects kept by reference are not ours to freeze.
    if (Object.getPrototypeOf(value) !== Object.prototype && !Array.isArray(value)) return bad
    seen.add(value)
    if (!Object.isFrozen(value)) bad.push(path)
    for (const [k, v] of Object.entries(value)) collectFrozen(v, `${path}.${k}`, seen, bad)
    return bad
}

describe('snapshotAnimationOptions', () => {
    test('returns a new object, not the input', () => {
        const input = build()
        expect(snapshotAnimationOptions(input)).not.toBe(input)
    })

    test('every plain object and array of the copy is frozen', () => {
        expect(collectFrozen(snapshotAnimationOptions(build()), 'options')).toEqual([])
        expect(Object.isFrozen(snapshotAnimationOptions(build()))).toBe(true)
    })

    test('the copy shares no nested plain object with the input', () => {
        const input = build()
        const copy = snapshotAnimationOptions(input)
        expect(copy.emitters).not.toBe(input.emitters)
        expect(copy.emitters[0]).not.toBe(input.emitters[0])
        expect(layerOf(copy)).not.toBe(layerOf(input))
        expect(layerOf(copy).kinetics?.position).not.toBe(layerOf(input).kinetics?.position)
    })

    test('mutating the input afterwards does not change the copy', () => {
        const input = build()
        const copy = snapshotAnimationOptions(input)
        const area = layerOf(input).kinetics?.position as { center: { x: number }; width: number }
        area.center.x = 99
        area.width = 99
        layerOf(input).lifetime = 99
        input.emitters[0].emission = { count: 99 }

        const copied = layerOf(copy).kinetics?.position as { center: { x: number }; width: number }
        expect(copied.center.x).toBe(1)
        expect(copied.width).toBe(3)
        expect(layerOf(copy).lifetime).toBe(1)
        expect(copy.emitters[0].emission?.count).toBe(1)
    })

    test('the copy is deeply equal to the input in values', () => {
        const input = build()
        const copy = snapshotAnimationOptions(input)
        expect(layerOf(copy).alpha).toEqual(layerOf(input).alpha)
        expect(layerOf(copy).kinetics).toEqual(layerOf(input).kinetics)
    })

    test('keeps ParticleClass, onInit and onUpdate by reference', () => {
        const copy = snapshotAnimationOptions(build())
        expect(copy.emitters[0].ParticleClass).toBe(CustomParticle)
        expect(layerOf(copy).onInit).toBe(onInit)
        expect(layerOf(copy).onUpdate).toBe(onUpdate)
    })

    test('keeps a host texture reference by reference and does not freeze it', () => {
        const input = build()
        const tex = (layerOf(input).texture as unknown as { textures: HostTexture[] }).textures[0]
        const copy = snapshotAnimationOptions(input)
        const copied = (layerOf(copy).texture as unknown as { textures: HostTexture[] }).textures[0]
        expect(copied).toBe(tex)
        expect(Object.isFrozen(tex)).toBe(false)
    })

    test('a point-like position with _x/_y and getters is copied as a plain {x, y}', () => {
        const input = build()
        ;(layerOf(input).kinetics as { position: unknown }).position = {
            center: new ObservablePointLike(5, 6),
            width: 1,
            height: 1,
        }
        const copy = snapshotAnimationOptions(input)
        const center = (layerOf(copy).kinetics?.position as { center: unknown }).center
        expect(center).toEqual({ x: 5, y: 6 })
        expect(Object.keys(center as object).sort()).toEqual(['x', 'y'])
        expect(Object.isFrozen(center)).toBe(true)
    })

    test('does not mutate or freeze the input', () => {
        const input = build()
        snapshotAnimationOptions(input)
        expect(Object.isFrozen(input)).toBe(false)
        expect(Object.isFrozen(layerOf(input))).toBe(false)
    })
})

describe('normalizePoint', () => {
    test('copies a plain point to a new {x, y}', () => {
        const p = { x: 1, y: 2 }
        const out = normalizePoint(p)
        expect(out).toEqual({ x: 1, y: 2 })
        expect(out).not.toBe(p)
    })

    test('reads an ObservablePoint-like by name, not by own keys', () => {
        const out = normalizePoint(new ObservablePointLike(3, 4))
        expect(out).toEqual({ x: 3, y: 4 })
        expect(Object.keys(out).sort()).toEqual(['x', 'y'])
    })

    test('drops extra properties', () => {
        expect(normalizePoint({ x: 1, y: 2, z: 3 } as { x: number; y: number })).toEqual({ x: 1, y: 2 })
    })
})

/** Pixi's Rectangle: a host object with `x`/`y` that is not a point. */
class RectangleLike {
    readonly type = 1
    constructor(
        public x: number,
        public y: number,
        public width: number,
        public height: number,
    ) {}
}

const withPosition = (position: unknown): ParticleAnimationOptions => ({
    formatVersion: 3,
    emitters: [
        {
            id: 'a',
            emission: { count: 1 },
            particles: { texture: 'tex', lifetime: 1, kinetics: { position } } as unknown as ParticleLayerOptions,
        },
    ],
})

describe('points are normalized by path, not by shape', () => {
    test('a non-plain {x, y, width, height} in kinetics.position still fails the load', () => {
        // The same config with a plain point loads: the failure is the position.
        expect(() => new PerseonAnimation(withPosition({ x: 3, y: 4 }), new FakeRenderer())).not.toThrow()
        expect(() => new PerseonAnimation(withPosition(new RectangleLike(3, 4, 5, 6)), new FakeRenderer())).toThrow()
    })

    test('it is kept by reference, not turned into a point', () => {
        const rect = new RectangleLike(3, 4, 5, 6)
        const copy = snapshotAnimationOptions(withPosition(rect))
        expect(layerOf(copy).kinetics?.position).toBe(rect)
    })

    test('an ObservablePoint-like as the position itself is read as {x, y}', () => {
        const copy = snapshotAnimationOptions(withPosition(new ObservablePointLike(3, 4)))
        expect(layerOf(copy).kinetics?.position).toEqual({ x: 3, y: 4 })
        expect(Object.isFrozen(layerOf(copy).kinetics?.position)).toBe(true)
    })

    test('a non-plain point elsewhere (not a point path) is kept by reference', () => {
        const input = build()
        const point = new ObservablePointLike(1, 2)
        ;(layerOf(input) as unknown as { extra: unknown }).extra = point
        const copy = snapshotAnimationOptions(input)
        expect((layerOf(copy) as unknown as { extra: unknown }).extra).toBe(point)
    })

    test('area centers of regions and point force positions are read as {x, y}', () => {
        const input = build()
        input.regions = [{ id: 'r', area: { center: new ObservablePointLike(7, 8), radius: 1 } as never }]
        input.pointForces = [
            {
                id: 'f',
                name: 'f',
                position: new ObservablePointLike(9, 10),
                mode: 'attract',
                strength: 1,
                radius: 1,
                falloff: 'none',
                enabled: true,
            },
        ]
        const copy = snapshotAnimationOptions(input)
        const regions = copy.regions as { area: { center: unknown } }[]
        expect(regions[0].area.center).toEqual({ x: 7, y: 8 })
        expect(Object.keys(regions[0].area.center as object).sort()).toEqual(['x', 'y'])
        expect(copy.pointForces?.[0].position).toEqual({ x: 9, y: 10 })
        expect(Object.keys(copy.pointForces?.[0].position as object).sort()).toEqual(['x', 'y'])
    })
})

describe('scale points are normalized like a position', () => {
    const withScale = (scale: unknown): ParticleAnimationOptions => {
        const input = build()
        ;(layerOf(input) as unknown as { scale: unknown }).scale = scale
        return input
    }
    const scaleOf = (o: ParticleAnimationOptions) => (layerOf(o) as unknown as { scale: Record<string, unknown> }).scale

    test('a non-plain point in value, velocity, acceleration and list entries is read as a frozen {x, y}', () => {
        const copy = snapshotAnimationOptions(
            withScale({
                value: new ObservablePointLike(1, 2),
                velocity: new ObservablePointLike(3, 4),
                acceleration: {
                    values: [{ value: new ObservablePointLike(5, 6), weight: 1 }],
                    selectionMode: 'random',
                },
            }),
        )
        const scale = scaleOf(copy)
        expect(scale.value).toEqual({ x: 1, y: 2 })
        expect(Object.keys(scale.value as object).sort()).toEqual(['x', 'y'])
        expect(Object.isFrozen(scale.value)).toBe(true)
        expect(scale.velocity).toEqual({ x: 3, y: 4 })
        const entry = (scale.acceleration as { values: { value: unknown }[] }).values[0].value
        expect(entry).toEqual({ x: 5, y: 6 })
        expect(Object.keys(entry as object).sort()).toEqual(['x', 'y'])
    })

    test('a scalar scale (number, range or list of numbers) is copied unchanged', () => {
        const scalar = {
            value: 2,
            velocity: { min: 0, max: 1 },
            acceleration: { values: [{ value: 3, weight: 1 }], selectionMode: 'random' },
        }
        const copy = snapshotAnimationOptions(withScale(scalar))
        expect(scaleOf(copy)).toEqual(scalar)
    })

    test('a scalar and a per-axis scale both still load', () => {
        const load = (scale: unknown) => () => {
            const config = withPosition({ x: 0, y: 0 })
            ;(layerOf(config) as unknown as { scale: unknown }).scale = scale
            return new PerseonAnimation(config, new FakeRenderer())
        }
        expect(load({ value: 2 })).not.toThrow()
        expect(load({ value: new ObservablePointLike(1, 2) })).not.toThrow()
        const animation = load({ value: new ObservablePointLike(1, 2) })()
        expect(scaleOf(animation.options).value).toEqual({ x: 1, y: 2 })
    })
})

// `JSON.parse` makes `__proto__` an own key; copying it with `copy[key] = …`
// would turn it into the copy's prototype instead of keeping it as data.
describe('an own "__proto__" key is refused', () => {
    const smuggled =
        '{"formatVersion":3,"emitters":[{"__proto__":{"ParticleClass":{}},"emission":{"rate":100},"particles":{"texture":"t","lifetime":1}}]}'

    test('snapshotAnimationOptions throws a PerseonConfigError with the path of the key', () => {
        const options = JSON.parse(smuggled) as ParticleAnimationOptions
        let thrown: unknown
        try {
            snapshotAnimationOptions(options)
        } catch (error) {
            thrown = error
        }
        expect(thrown).toBeInstanceOf(PerseonConfigError)
        expect((thrown as PerseonConfigError).path).toBe('animation.emitters[0].__proto__')
        expect((thrown as PerseonConfigError).message).toContain('__proto__')
    })

    test('createAnimation rejects it at load, before any tick', () => {
        const integration = new PerseonIntegration(new FakeRenderer())
        const options = JSON.parse(smuggled) as ParticleAnimationOptions
        expect(() => integration.createAnimation(options)).toThrow(PerseonConfigError)
    })

    test('a "__proto__" key at the root is refused too', () => {
        const options = JSON.parse('{"__proto__":{"a":1},"emitters":[]}') as ParticleAnimationOptions
        expect(() => snapshotAnimationOptions(options)).toThrow(PerseonConfigError)
    })

    test('a config without the key is copied as before', () => {
        expect(() => snapshotAnimationOptions(build())).not.toThrow()
    })
})
