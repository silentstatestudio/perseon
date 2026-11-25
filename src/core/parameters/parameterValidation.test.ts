import { describe, expect, test } from 'vitest'
import {
    assertCurveDefinition,
    assertCustomParameterOption,
    assertEmitterNumberParameter,
    assertEmitterOptions,
    assertModulatorOptions,
    assertName,
    assertParameterDomain,
    assertParameterLinkRelation,
    assertParameterModifiers,
    assertParticleAnimationOptions,
    assertParticleLayerOptions,
    assertParticleNumberParameter,
    assertScaleValue,
    assertShapeArea,
    assertSpawnNumber,
    assertSpawnPoint,
    assertSpawnPosition,
    assertSpawnVector,
    assertSpriteAnimationOptions,
    assertTextureElement,
    sanitizeName,
    sanitizePointForce,
} from './parameterValidation'
import {
    COMMON_NUMERIC_DOMAINS,
    NAME_MAX_LENGTH,
    PARTICLE_PARAMETER_DOMAINS,
    TEXT_DOMAINS,
} from './parametersDefinitions'
import { PerseonConfigError } from '../utils/PerseonConfigError'
import { ParticleItem } from '../simulation/ParticleItem'
import { PerseonAnimation } from '../simulation/PerseonAnimation'
import { FakeRenderer } from '../testing'
import type {
    CurveDefinition,
    CustomParameterOption,
    EmitterOptions,
    ParameterLinkRelation,
    ParameterModifier,
    ParticleAnimationOptions,
    ParticleLayerOptions,
    PointForceConfig,
} from '../types'

const tooLong = 'x'.repeat(NAME_MAX_LENGTH + 1)
const atLimit = 'x'.repeat(NAME_MAX_LENGTH)

const makePointForce = (overrides: Partial<PointForceConfig> = {}): PointForceConfig => ({
    id: 'force',
    name: 'Force',
    position: { x: 0, y: 0 },
    mode: 'attract',
    strength: 100,
    radius: 100,
    falloff: 'none',
    enabled: true,
    ...overrides,
})

// The validator ignores renderer/ParticleClass, so stubs are fine.
const buildEngineOptions = (rest: Partial<ParticleAnimationOptions> = {}): ParticleAnimationOptions =>
    ({
        formatVersion: 3,
        renderer: new FakeRenderer(),
        ParticleClass: ParticleItem,
        particles: { texture: '__test_texture__', lifetime: 1 } as ParticleLayerOptions,
        ...rest,
    }) as ParticleAnimationOptions

describe('sanitizeName', () => {
    test('trims leading/trailing whitespace', () => {
        expect(sanitizeName('  Fire  ')).toBe('Fire')
    })

    test('clamps to the domain maxLength', () => {
        expect(sanitizeName(tooLong)).toHaveLength(NAME_MAX_LENGTH)
    })

    test('trims before clamping, so surrounding spaces do not eat the budget', () => {
        expect(sanitizeName(`  ${atLimit}  `)).toBe(atLimit)
    })

    test('leaves an in-range name untouched', () => {
        expect(sanitizeName('Sparkles')).toBe('Sparkles')
    })

    test('its output always passes assertName for the same domain', () => {
        expect(() => assertName('name', sanitizeName(tooLong))).not.toThrow()
    })
})

describe('assertName', () => {
    test('accepts a name at the limit', () => {
        expect(() => assertName('name', atLimit)).not.toThrow()
    })

    test('rejects a name over the limit', () => {
        expect(() => assertName('name', tooLong)).toThrow(/50 characters or fewer/)
    })

    test('measures length after trimming', () => {
        expect(() => assertName('name', `  ${atLimit}  `)).not.toThrow()
    })

    test('rejects a non-string value', () => {
        expect(() => assertName('name', 42 as unknown as string)).toThrow(/must be a string/)
    })

    test('honors a custom minLength', () => {
        const required = { ...TEXT_DOMAINS.name, minLength: 1 }
        expect(() => assertName('name', '   ', required)).toThrow(/at least 1/)
    })
})

describe('sanitizePointForce', () => {
    test('trims and clamps the name', () => {
        const sanitized = sanitizePointForce(makePointForce({ name: `  ${tooLong}` }))
        expect(sanitized.name).toHaveLength(NAME_MAX_LENGTH)
    })
})

describe('assertParticleAnimationOptions — names', () => {
    test('rejects an over-long point force name', () => {
        const options = buildEngineOptions({ pointForces: [makePointForce({ name: tooLong })] })
        expect(() => assertParticleAnimationOptions(options)).toThrow(/characters or fewer/)
    })

    test('rejects an over-long event name', () => {
        const options = buildEngineOptions({ events: [tooLong] })
        expect(() => assertParticleAnimationOptions(options)).toThrow(/characters or fewer/)
    })

    test('rejects an over-long custom parameter label', () => {
        const param: CustomParameterOption = {
            id: 'p1',
            type: 'continuous',
            label: tooLong,
            domain: { min: 0, max: 1 },
            value: 0.5,
        }
        const options = buildEngineOptions({ localParameters: [param] })
        expect(() => assertParticleAnimationOptions(options)).toThrow(/characters or fewer/)
    })

    test('accepts names at the limit', () => {
        const options = buildEngineOptions({
            pointForces: [makePointForce({ name: atLimit })],
            events: [atLimit],
        })
        expect(() => assertParticleAnimationOptions(options)).not.toThrow()
    })
})

describe('ids without a dot', () => {
    test('a region id with a dot is refused, with its path', () => {
        const options = buildEngineOptions({
            regions: [{ id: 'a.b', area: { center: { x: 0, y: 0 }, width: 10, height: 10 } }],
        } as never)
        expect(() => assertParticleAnimationOptions(options)).toThrow(PerseonConfigError)
        expect(() => assertParticleAnimationOptions(options)).toThrow(/regions\[0\]\.id.*'a\.b'.*dot/)
    })

    test('a point force id with a dot is refused, with its path', () => {
        const options = buildEngineOptions({ pointForces: [makePointForce({ id: 'a.b' })] })
        expect(() => assertParticleAnimationOptions(options)).toThrow(PerseonConfigError)
        expect(() => assertParticleAnimationOptions(options)).toThrow(/pointForces\[0\]\.id.*'a\.b'.*dot/)
    })

    test('an emitter id with a dot is refused, with its path', () => {
        const run = () => assertEmitterOptions(emitterWith({ id: 'boss.hp' }))
        expect(run).toThrow(PerseonConfigError)
        expect(run).toThrow(/EmitterOptions\.id.*'boss\.hp'.*dot/)
    })

    test('a parameter id keeps its dot', () => {
        const param: CustomParameterOption = {
            id: 'boss.hp',
            type: 'continuous',
            label: 'HP',
            domain: { min: 0, max: 1 },
            value: 0.5,
        }
        expect(() => assertParticleAnimationOptions(buildEngineOptions({ localParameters: [param] }))).not.toThrow()
    })
})

// ---------------------------------------------------------------------------
// Finite numbers and presence by `!== undefined` (D18)
//
// Each `assert*` rejects a `NaN` or a string where a number goes, and the error carries
// the field's path. `NaN` is *falsy*: this also proves that no *truthy* guard
// lets it through unvalidated.
// ---------------------------------------------------------------------------

const NOT_A_NUMBER = NaN
const A_STRING = '0.5' as unknown as number
const unit = COMMON_NUMERIC_DOMAINS.normalized
const domain = PARTICLE_PARAMETER_DOMAINS.alpha

const curve = (overrides: Partial<CurveDefinition> = {}): CurveDefinition =>
    ({
        points: [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
        ],
        segmentBends: [0],
        ...overrides,
    }) as CurveDefinition

const layer = (overrides: Record<string, unknown> = {}): ParticleLayerOptions =>
    ({ texture: '__test_texture__', lifetime: 1, ...overrides }) as ParticleLayerOptions

const emitterWith = (overrides: Record<string, unknown>): EmitterOptions =>
    ({ particles: layer(), ...overrides }) as unknown as EmitterOptions

const listOf = (value: unknown, weight: number = 1) =>
    ({ values: [{ value, weight }], selectionMode: 'random' }) as never

describe('assertParameterDomain: finite numbers', () => {
    test('rejects NaN naming the parameter', () => {
        expect(() => assertParameterDomain('some.path', NOT_A_NUMBER, unit)).toThrow(/some\.path/)
    })

    test('rejects a string naming the parameter', () => {
        expect(() => assertParameterDomain('some.path', A_STRING, unit)).toThrow(/some\.path/)
    })

    test('still accepts a number inside the domain, including the bounds', () => {
        expect(() => assertParameterDomain('p', 0, unit)).not.toThrow()
        expect(() => assertParameterDomain('p', 1, unit)).not.toThrow()
    })
})

describe('assertCurveDefinition: finite numbers carry their path', () => {
    test('a NaN point coordinate', () => {
        const points = [
            { x: NOT_A_NUMBER, y: 0 },
            { x: 1, y: 1 },
        ]
        expect(() => assertCurveDefinition('c', curve({ points }))).toThrow(/c\.points\[0\]\.x/)
    })

    test('a NaN segment bend', () => {
        expect(() => assertCurveDefinition('c', curve({ segmentBends: [NOT_A_NUMBER] }))).toThrow(
            /c\.segmentBends\[0\]/,
        )
    })
})

describe('assertParameterModifiers: finite numbers carry their path', () => {
    test('a NaN strength', () => {
        const modifier: ParameterModifier = {
            blend: 'add',
            strength: NOT_A_NUMBER,
            source: { type: 'paramRef', sourceParameterId: 'x' },
        }
        expect(() => assertParameterModifiers('m', [modifier])).toThrow(/m\[0\]\.strength/)
    })
})

describe('assertModulatorOptions: finite numbers carry their path', () => {
    const modulator = (overrides: Record<string, unknown>) =>
        ({ shape: 'sine', frequency: 1, amplitude: 1, offset: 0, phase: 0, ...overrides }) as never

    test('a NaN frequency', () => {
        expect(() => assertModulatorOptions('mod', modulator({ frequency: NOT_A_NUMBER }))).toThrow(/mod\.frequency/)
    })

    test('a string amplitude', () => {
        expect(() => assertModulatorOptions('mod', modulator({ amplitude: A_STRING }))).toThrow(/mod\.amplitude/)
    })

    test('a NaN offset and a NaN phase', () => {
        expect(() => assertModulatorOptions('mod', modulator({ offset: NOT_A_NUMBER }))).toThrow(/mod\.offset/)
        expect(() => assertModulatorOptions('mod', modulator({ phase: NOT_A_NUMBER }))).toThrow(/mod\.phase/)
    })
})

describe('assertSpriteAnimationOptions / assertTextureElement: finite numbers carry their path', () => {
    test('a NaN animationFPS', () => {
        expect(() => assertSpriteAnimationOptions('s', { textures: ['a'], animationFPS: NOT_A_NUMBER })).toThrow(
            /s\.animationFPS/,
        )
    })

    test('a NaN startFrame', () => {
        expect(() => assertSpriteAnimationOptions('s', { textures: ['a'], startFrame: NOT_A_NUMBER })).toThrow(
            /s\.startFrame/,
        )
    })

    test('a sprite texture with a NaN animationFPS, through assertTextureElement', () => {
        expect(() => assertTextureElement('t', { textures: ['a'], animationFPS: NOT_A_NUMBER })).toThrow(
            /t\.animationFPS/,
        )
    })
})

describe('assertSpawnNumber: finite numbers carry their path', () => {
    test('a fixed NaN', () => {
        expect(() => assertSpawnNumber('field.alpha', NOT_A_NUMBER, domain)).toThrow(/field\.alpha/)
    })

    test('a fixed string', () => {
        expect(() => assertSpawnNumber('field.alpha', A_STRING, domain)).toThrow(/field\.alpha/)
    })

    test('a Range with a NaN min', () => {
        expect(() => assertSpawnNumber('r', { min: NOT_A_NUMBER, max: 1 }, domain)).toThrow(/r\.min/)
    })

    test('a Range with a NaN max', () => {
        expect(() => assertSpawnNumber('r', { min: 0, max: NOT_A_NUMBER }, domain)).toThrow(/r\.max/)
    })

    test('a List with a NaN value', () => {
        expect(() => assertSpawnNumber('l', listOf(NOT_A_NUMBER), domain)).toThrow(/l\.values\[0\]\.value/)
    })

    test('a List with a NaN weight', () => {
        expect(() => assertSpawnNumber('l', listOf(0.5, NOT_A_NUMBER), domain)).toThrow(/l\.values\[0\]\.weight/)
    })

    test('a Modulated value whose base is NaN', () => {
        expect(() => assertSpawnNumber('mod', { base: NOT_A_NUMBER, modifiers: [] } as never, domain)).toThrow(
            /mod\.base/,
        )
    })
})

describe('assertSpawnPosition / assertSpawnPoint / assertSpawnVector / assertScaleValue: finite numbers carry their path', () => {
    const xy = { x: PARTICLE_PARAMETER_DOMAINS.positionX, y: PARTICLE_PARAMETER_DOMAINS.positionY }
    const polar = {
        magnitude: PARTICLE_PARAMETER_DOMAINS.velocityMagnitude,
        angle: PARTICLE_PARAMETER_DOMAINS.velocityAngle,
    }

    test('assertSpawnPosition with a NaN x', () => {
        expect(() => assertSpawnPosition('pos', { x: NOT_A_NUMBER, y: 0 }, xy)).toThrow(/pos\.x/)
    })

    test('assertSpawnPosition with a NaN y inside a list entry', () => {
        expect(() => assertSpawnPosition('pos', listOf({ x: 0, y: NOT_A_NUMBER }), xy)).toThrow(
            /pos\.values\[0\]\.value\.y/,
        )
    })

    test('assertSpawnPoint with a string y', () => {
        expect(() => assertSpawnPoint('pt', { x: 0, y: A_STRING }, xy)).toThrow(/pt\.y/)
    })

    test('assertSpawnPoint with a NaN x inside a list entry', () => {
        expect(() => assertSpawnPoint('pt', listOf({ x: NOT_A_NUMBER, y: 0 }), xy)).toThrow(/pt\.values\[0\]\.value\.x/)
    })

    test('assertSpawnVector with a NaN angle', () => {
        expect(() => assertSpawnVector('vec', { angle: NOT_A_NUMBER, magnitude: 1 }, polar)).toThrow(/vec\.angle/)
    })

    test('assertSpawnVector with a NaN magnitude inside a list entry', () => {
        expect(() => assertSpawnVector('vec', listOf({ angle: 0, magnitude: NOT_A_NUMBER }), polar)).toThrow(
            /vec\.values\[0\]\.value\.magnitude/,
        )
    })

    test('assertScaleValue with a uniform NaN', () => {
        expect(() => assertScaleValue('sc.value', NOT_A_NUMBER, xy)).toThrow(/sc\.value/)
    })

    test('assertScaleValue with a per-axis NaN', () => {
        expect(() => assertScaleValue('sc', { x: 1, y: NOT_A_NUMBER }, xy)).toThrow(/sc\.y/)
    })
})

describe('assertShapeArea: finite numbers carry their path', () => {
    const center = { x: 0, y: 0 }

    test('a rectangle with a NaN width', () => {
        expect(() => assertShapeArea('a', { center, width: NOT_A_NUMBER, height: 1 })).toThrow(/a\.width/)
    })

    test('a rectangle with a NaN rotation', () => {
        expect(() => assertShapeArea('a', { center, width: 1, height: 1, rotation: NOT_A_NUMBER })).toThrow(
            /a\.rotation/,
        )
    })

    test('a capsule with a NaN length', () => {
        expect(() => assertShapeArea('a', { center, radius: 1, length: NOT_A_NUMBER, rotation: 0 })).toThrow(
            /a\.length/,
        )
    })

    test('a ring with a NaN innerRadius', () => {
        expect(() => assertShapeArea('a', { center, innerRadius: NOT_A_NUMBER, outerRadius: 2 })).toThrow(
            /a\.innerRadius/,
        )
    })

    test('a ring with a NaN outerRadius', () => {
        expect(() => assertShapeArea('a', { center, innerRadius: 1, outerRadius: NOT_A_NUMBER })).toThrow(
            /a\.outerRadius/,
        )
    })

    test('a circle with a NaN centre', () => {
        expect(() => assertShapeArea('a', { center: { x: NOT_A_NUMBER, y: 0 }, radius: 1 })).toThrow(/a\.center\.x/)
    })

    test('a polygon with a NaN vertex', () => {
        const points = [
            { x: 0, y: 0 },
            { x: 1, y: NOT_A_NUMBER },
            { x: 2, y: 2 },
        ]
        expect(() => assertShapeArea('a', { points })).toThrow(/a\.points\[1\]\.y/)
    })
})

describe('assertParameterLinkRelation: finite numbers carry their path', () => {
    test('a NaN in the transfer function', () => {
        const points = [
            { x: 0, y: NOT_A_NUMBER },
            { x: 1, y: 1 },
        ]
        const link = {
            sourceParameterId: 'lifeProgress',
            transferFunction: curve({ points }),
        } as unknown as ParameterLinkRelation
        expect(() => assertParameterLinkRelation('link', link)).toThrow(/link\.transferFunction\.points\[0\]\.y/)
    })
})

describe('assertCustomParameterOption: finite numbers carry their path', () => {
    const custom = (overrides: Record<string, unknown>): CustomParameterOption =>
        ({ id: 'p', type: 'continuous', label: 'P', domain: { min: 0, max: 1 }, value: 0.5, ...overrides }) as never

    test('a NaN value', () => {
        expect(() => assertCustomParameterOption('custom.P', custom({ value: NOT_A_NUMBER }))).toThrow(/custom\.P/)
    })

    test('a NaN domain.min', () => {
        expect(() => assertCustomParameterOption('custom', custom({ domain: { min: NOT_A_NUMBER, max: 1 } }))).toThrow(
            /custom\.domain\.min/,
        )
    })

    test('a NaN domain.max', () => {
        expect(() => assertCustomParameterOption('custom', custom({ domain: { min: 0, max: NOT_A_NUMBER } }))).toThrow(
            /custom\.domain\.max/,
        )
    })
})

describe('assertEmitterNumberParameter / assertParticleNumberParameter: finite numbers', () => {
    test('assertEmitterNumberParameter rejects NaN naming the parameter', () => {
        expect(() => assertEmitterNumberParameter('spawnRate', NOT_A_NUMBER)).toThrow(/spawnRate/)
    })

    test('assertEmitterNumberParameter rejects a string naming the parameter', () => {
        expect(() => assertEmitterNumberParameter('spawnRate', A_STRING)).toThrow(/spawnRate/)
    })

    test('assertParticleNumberParameter rejects NaN naming the parameter', () => {
        expect(() => assertParticleNumberParameter('gravityFactor', NOT_A_NUMBER)).toThrow(/gravityFactor/)
    })

    test('assertParticleNumberParameter rejects a string naming the parameter', () => {
        expect(() => assertParticleNumberParameter('gravityFactor', A_STRING)).toThrow(/gravityFactor/)
    })
})

describe('assertParticleLayerOptions: presence is `!== undefined`', () => {
    const rejects = (overrides: Record<string, unknown>, path: RegExp) =>
        expect(() => assertParticleLayerOptions('Particle', layer(overrides))).toThrow(path)

    test('lifetime NaN', () => rejects({ lifetime: NOT_A_NUMBER }, /Particle\.lifetime/))

    test('kinetics.maxVelocity NaN', () =>
        rejects({ kinetics: { maxVelocity: NOT_A_NUMBER } }, /Particle\.kinetics\.maxVelocity/))

    test('scale.value NaN', () => rejects({ scale: { value: NOT_A_NUMBER } }, /Particle\.scale\.value/))

    test('scale.velocity NaN', () => rejects({ scale: { velocity: NOT_A_NUMBER } }, /Particle\.scale\.velocity/))

    test('scale.acceleration NaN', () =>
        rejects({ scale: { acceleration: NOT_A_NUMBER } }, /Particle\.scale\.acceleration/))

    test('scale.maxVelocity NaN', () =>
        rejects({ scale: { maxVelocity: NOT_A_NUMBER } }, /Particle\.scale\.maxVelocity/))

    test('rotation.velocity NaN', () =>
        rejects({ rotation: { velocity: NOT_A_NUMBER } }, /Particle\.rotation\.velocity/))

    test('rotation.acceleration NaN', () =>
        rejects({ rotation: { acceleration: NOT_A_NUMBER } }, /Particle\.rotation\.acceleration/))

    test('rotation.maxVelocity NaN', () =>
        rejects({ rotation: { maxVelocity: NOT_A_NUMBER } }, /Particle\.rotation\.maxVelocity/))

    test('alpha.velocity NaN', () => rejects({ alpha: { velocity: NOT_A_NUMBER } }, /Particle\.alpha\.velocity/))

    test('alpha.acceleration NaN', () =>
        rejects({ alpha: { acceleration: NOT_A_NUMBER } }, /Particle\.alpha\.acceleration/))

    test('alpha.maxVelocity NaN', () =>
        rejects({ alpha: { maxVelocity: NOT_A_NUMBER } }, /Particle\.alpha\.maxVelocity/))

    test('a string rotation.value', () => rejects({ rotation: { value: A_STRING } }, /Particle\.rotation\.value/))

    test('a string alpha.value', () => rejects({ alpha: { value: A_STRING } }, /Particle\.alpha\.value/))

    test('externalForces.dampingFactor NaN', () =>
        rejects({ externalForces: { dampingFactor: NOT_A_NUMBER } }, /dampingFactor/))

    test('externalForces.gravityFactor NaN', () =>
        rejects({ externalForces: { gravityFactor: NOT_A_NUMBER } }, /gravityFactor/))

    test('externalForces.windFactor NaN', () => rejects({ externalForces: { windFactor: NOT_A_NUMBER } }, /windFactor/))

    test('a point force factor NaN', () =>
        rejects({ externalForces: { pointForceFactors: { a: NOT_A_NUMBER } } }, /pointForceFactor/))

    test('a literal 0 in a field whose domain admits it still loads', () => {
        const zeros = layer({
            lifetime: 0,
            kinetics: { maxVelocity: 0 },
            scale: { velocity: 0, maxVelocity: 0 },
            rotation: { velocity: 0, maxVelocity: 0 },
            alpha: { velocity: 0, maxVelocity: 0 },
            externalForces: { gravityFactor: 0, windFactor: 0, dampingFactor: 0 },
        })
        expect(() => assertParticleLayerOptions('Particle', zeros)).not.toThrow()
    })
})

describe('assertParticleAnimationOptions: finite numbers and presence', () => {
    const rejects = (overrides: Record<string, unknown>, path: RegExp) =>
        expect(() => assertParticleAnimationOptions(buildEngineOptions(overrides as never))).toThrow(path)

    test('performance.maxUpdateRate 0 is a domain error', () => {
        rejects({ performance: { maxUpdateRate: 0 } }, /maxUpdateRate: Value 0 is out of bounds/)
    })

    test('performance.maxUpdateRate NaN', () => {
        rejects({ performance: { maxUpdateRate: NOT_A_NUMBER } }, /maxUpdateRate/)
    })

    test('externalForces.damping NaN', () => rejects({ externalForces: { damping: NOT_A_NUMBER } }, /damping/))

    test('externalForces.gravity NaN', () => rejects({ externalForces: { gravity: NOT_A_NUMBER } }, /gravity/))

    test('externalForces.wind with a NaN magnitude', () =>
        rejects({ externalForces: { wind: { magnitude: NOT_A_NUMBER, angle: 0 } } }, /externalForces\.wind\.magnitude/))

    test('externalForces.wind with a NaN angle', () =>
        rejects({ externalForces: { wind: { magnitude: 1, angle: NOT_A_NUMBER } } }, /externalForces\.wind\.angle/))

    test('a point force with a NaN strength', () => {
        rejects({ pointForces: [makePointForce({ strength: NOT_A_NUMBER })] }, /pointForces\['force'\]\.strength/)
    })

    test('a point force with a NaN radius', () => {
        rejects({ pointForces: [makePointForce({ radius: NOT_A_NUMBER })] }, /pointForces\['force'\]\.radius/)
    })

    test('a point force with a NaN position', () => {
        const pointForce = makePointForce({ position: { x: NOT_A_NUMBER, y: 0 } })
        rejects({ pointForces: [pointForce] }, /pointForces\['force'\]\.position\.x/)
    })

    test('a region with a NaN area', () => {
        const regions = [{ id: 'r', area: { center: { x: 0, y: 0 }, radius: NOT_A_NUMBER } }]
        rejects({ regions }, /regions\['r'\]\.area\.radius/)
    })

    test('a global parameter with a NaN value', () => {
        const param = { id: 'g', type: 'continuous', label: 'G', domain: { min: 0, max: 1 }, value: NOT_A_NUMBER }
        rejects({ globalParameters: [param] }, /globalParameters\['g'\]/)
    })
})

describe('assertEmitterOptions: finite numbers and presence', () => {
    const rejects = (overrides: Record<string, unknown>, path: RegExp) =>
        expect(() => assertEmitterOptions(emitterWith(overrides))).toThrow(path)

    test('capacity.maxAlive NaN', () => rejects({ capacity: { maxAlive: NOT_A_NUMBER } }, /maxAlive/))

    test('capacity.initialPoolSize NaN', () =>
        rejects({ capacity: { maxAlive: 5, initialPoolSize: NOT_A_NUMBER } }, /initialPoolSize/))

    test('emission.duration NaN', () =>
        rejects({ emission: { duration: NOT_A_NUMBER } }, /spawnDuration|emission\.duration/))

    test('emission.count NaN', () => rejects({ emission: { count: NOT_A_NUMBER } }, /spawnCount|emission\.count/))

    test('emission.rate NaN', () => rejects({ emission: { rate: NOT_A_NUMBER } }, /spawnRate|emission\.rate/))

    test('initialState.simulateTime NaN', () =>
        rejects({ initialState: { simulateTime: NOT_A_NUMBER } }, /simulateTime/))

    test('initialState.ensureAliveCount NaN', () =>
        rejects({ initialState: { ensureAliveCount: NOT_A_NUMBER } }, /ensureAliveCount/))

    test('playback.startDelay NaN', () => rejects({ playback: { startDelay: NOT_A_NUMBER } }, /startDelay/))

    test('playback.interval NaN', () =>
        rejects({ playback: { interval: NOT_A_NUMBER } }, /repeatInterval|playback\.interval/))

    test('playback.repeat NaN', () => rejects({ playback: { repeat: NOT_A_NUMBER } }, /repeat/))

    test('randomness.seed NaN', () => rejects({ randomness: { seed: NOT_A_NUMBER, seedMode: 'fixed' } }, /seed/))

    test('performance.maxUpdateRate 0 is a domain error', () =>
        rejects({ performance: { maxUpdateRate: 0 } }, /maxUpdateRate: Value 0 is out of bounds/))

    test('performance.warmUpMaxTicks 0 is a domain error', () =>
        rejects({ performance: { warmUpMaxTicks: 0 } }, /warmUpMaxTicks: Value 0 is out of bounds/))

    test('performance.maxUpdateRate NaN', () =>
        rejects({ performance: { maxUpdateRate: NOT_A_NUMBER } }, /maxUpdateRate/))

    test('performance.warmUpMaxTicks NaN', () =>
        rejects({ performance: { warmUpMaxTicks: NOT_A_NUMBER } }, /warmUpMaxTicks/))

    test('a local parameter with a NaN value', () => {
        const param = { id: 'l', type: 'continuous', label: 'L', domain: { min: 0, max: 1 }, value: NOT_A_NUMBER }
        const options = buildEngineOptions({ localParameters: [param] as CustomParameterOption[] })
        expect(() => assertParticleAnimationOptions(options)).toThrow(/localParameters\['l'\]/)
    })

    test('a layer with a NaN field carries the layer label', () =>
        rejects({ particles: layer({ alpha: { value: NOT_A_NUMBER } }) }, /EmitterOptions\.particles\.alpha\.value/))

    test('a literal 0 in the fields whose domain admits it still loads', () => {
        const zeros = {
            capacity: { maxAlive: 5, initialPoolSize: 0 },
            emission: { duration: 0, count: 0, rate: 0 },
            initialState: { simulateTime: 0, ensureAliveCount: 0 },
            playback: { startDelay: 0, interval: 0, repeat: 0 },
        }
        expect(() => assertEmitterOptions(emitterWith(zeros))).not.toThrow()
    })
})

describe('colors, animation seed and layer weights', () => {
    const rejectsLayer = (overrides: Record<string, unknown>, path: RegExp) =>
        expect(() => assertParticleLayerOptions('Particle', layer(overrides))).toThrow(path)

    test('a fixed color NaN', () => rejectsLayer({ color: { value: NOT_A_NUMBER } }, /Particle\.color\.value/))

    test('a color list with a NaN value', () =>
        rejectsLayer({ color: { value: listOf(NOT_A_NUMBER) } }, /Particle\.color\.value\.values\[0\]\.value/))

    test('a color list with a NaN weight', () =>
        rejectsLayer(
            { color: { value: listOf(0xff0000, NOT_A_NUMBER) } },
            /Particle\.color\.value\.values\[0\]\.weight/,
        ))

    test('a gradient stop with a NaN color', () => {
        const gradient = {
            sourceParameterId: 'lifeProgress',
            stops: [
                [0, 0xff0000],
                [1, NOT_A_NUMBER],
            ],
        }
        rejectsLayer({ color: { value: gradient } }, /Particle\.color\.value\.stops\[1\]\.color/)
    })

    test('a random range stop with a NaN color', () => {
        const range = {
            stops: [
                [0, NOT_A_NUMBER],
                [1, 0xff0000],
            ],
        }
        rejectsLayer({ color: { value: range } }, /Particle\.color\.value\.stops\[0\]\.color/)
    })

    test('a literal color 0 still loads', () => {
        expect(() => assertParticleLayerOptions('Particle', layer({ color: { value: 0 } }))).not.toThrow()
    })

    test('the animation randomness.seed NaN', () => {
        const options = buildEngineOptions({ randomness: { seed: NOT_A_NUMBER } } as never)
        expect(() => assertParticleAnimationOptions(options)).toThrow(/seed/)
    })

    test('a layer weight NaN in EmitterOptions.particles', () => {
        const particles = { values: [{ value: layer(), weight: NOT_A_NUMBER }], selectionMode: 'random' }
        expect(() => assertEmitterOptions(emitterWith({ particles }))).toThrow(
            /EmitterOptions\.particles\.values\[0\]\.weight/,
        )
    })
})

// ---------------------------------------------------------------------------
// Ranges, enums, references and forces (D18)
//
// Each rule carries the field's path in the message. Each rejection has its control:
// the boundary case or the valid value that still loads.
// ---------------------------------------------------------------------------

describe('min <= max', () => {
    test('assertSpawnNumber rejects a Range with min > max, naming the field', () => {
        expect(() => assertSpawnNumber('range', { min: 2, max: 1 }, domain)).toThrow(/range.*min/)
    })

    test('assertSpawnNumber accepts a Range with min == max', () => {
        expect(() => assertSpawnNumber('range', { min: 0.5, max: 0.5 }, domain)).not.toThrow()
    })

    test('assertSpawnNumber accepts a Range with min < max', () => {
        expect(() => assertSpawnNumber('range', { min: 0.25, max: 0.5 }, domain)).not.toThrow()
    })

    test('a Range with min > max is rejected where it is nested: a spawn position axis', () => {
        const xy = { x: PARTICLE_PARAMETER_DOMAINS.positionX, y: PARTICLE_PARAMETER_DOMAINS.positionY }
        expect(() => assertSpawnPosition('pos', { x: { min: 5, max: 1 }, y: 0 }, xy)).toThrow(/pos\.x.*min/)
    })
})

describe('innerRadius <= outerRadius', () => {
    const center = { x: 0, y: 0 }

    test('assertShapeArea rejects a ring with innerRadius > outerRadius, naming the field', () => {
        expect(() => assertShapeArea('area', { center, innerRadius: 50, outerRadius: 10 })).toThrow(/area.*innerRadius/)
    })

    test('assertShapeArea accepts a ring with innerRadius == outerRadius', () => {
        expect(() => assertShapeArea('area', { center, innerRadius: 10, outerRadius: 10 })).not.toThrow()
    })

    test('assertShapeArea accepts a ring with innerRadius < outerRadius', () => {
        expect(() => assertShapeArea('area', { center, innerRadius: 5, outerRadius: 10 })).not.toThrow()
    })

    test('a region whose ring has innerRadius > outerRadius is rejected with the path of the region', () => {
        const regions = [{ id: 'r', area: { center, innerRadius: 9, outerRadius: 3 } }]
        expect(() => assertParticleAnimationOptions(buildEngineOptions({ regions }))).toThrow(
            /regions\['r'\]\.area.*innerRadius/,
        )
    })
})

describe('enums', () => {
    const badList = (value: unknown) => ({ values: [{ value, weight: 1 }], selectionMode: 'bogus' }) as never

    test('blendMode outside the catalog is rejected, listing the valid ones', () => {
        expect(() => assertParticleLayerOptions('Particle', layer({ blendMode: 'bogus' }))).toThrow(
            /Particle\.blendMode must be one of .*normal/,
        )
    })

    test('every blendMode of the catalog is accepted', () => {
        ;['normal', 'add', 'screen', 'multiply', 'subtract', 'overlay', 'color-dodge', 'soft-light'].forEach((mode) => {
            expect(() => assertParticleLayerOptions('Particle', layer({ blendMode: mode }))).not.toThrow()
        })
    })

    test('selectionMode of a number list is rejected, with the path of the list', () => {
        expect(() => assertSpawnNumber('l', badList(0.5), domain)).toThrow(/l.*selectionMode.*must be one of/)
    })

    test('selectionMode of a position, point and vector list is rejected, with the path of the list', () => {
        const xy = { x: PARTICLE_PARAMETER_DOMAINS.positionX, y: PARTICLE_PARAMETER_DOMAINS.positionY }
        const polar = {
            magnitude: PARTICLE_PARAMETER_DOMAINS.velocityMagnitude,
            angle: PARTICLE_PARAMETER_DOMAINS.velocityAngle,
        }
        expect(() => assertSpawnPosition('pos', badList({ x: 0, y: 0 }), xy)).toThrow(/pos.*selectionMode/)
        expect(() => assertSpawnPoint('pt', badList({ x: 0, y: 0 }), xy)).toThrow(/pt.*selectionMode/)
        expect(() => assertSpawnVector('vec', badList({ angle: 0, magnitude: 1 }), polar)).toThrow(/vec.*selectionMode/)
    })

    test('selectionMode of a color list is rejected, with the path of the field', () => {
        expect(() => assertParticleLayerOptions('Particle', layer({ color: { value: badList(0xff0000) } }))).toThrow(
            /Particle\.color\.value.*selectionMode/,
        )
    })

    test('selectionMode of a texture list is rejected, with the path of the field', () => {
        expect(() => assertParticleLayerOptions('Particle', layer({ texture: badList('a') }))).toThrow(
            /Particle\.texture.*selectionMode/,
        )
    })

    test('selectionMode of the emitter layer list is rejected, with the path of the list', () => {
        const particles = { values: [{ value: layer(), weight: 1 }], selectionMode: 'bogus' }
        expect(() => assertEmitterOptions(emitterWith({ particles }))).toThrow(
            /EmitterOptions\.particles.*selectionMode/,
        )
    })

    test('ordered, shuffle and random are accepted as selectionMode', () => {
        ;(['ordered', 'shuffle', 'random'] as const).forEach((selectionMode) => {
            const list = { values: [{ value: 0.5, weight: 1 }], selectionMode }
            expect(() => assertSpawnNumber('l', list, domain)).not.toThrow()
        })
    })

    test('capacity.limitStrategy outside its enum is rejected, listing the valid ones', () => {
        expect(() => assertEmitterOptions(emitterWith({ capacity: { maxAlive: 5, limitStrategy: 'bogus' } }))).toThrow(
            /capacity\.limitStrategy must be one of preventNew, killOldest, killRandom/,
        )
    })

    test('emission.spawnStrategy outside its enum is rejected, listing the valid ones', () => {
        expect(() => assertEmitterOptions(emitterWith({ emission: { spawnStrategy: 'bogus' } }))).toThrow(
            /emission\.spawnStrategy must be one of front, back, random/,
        )
    })

    test('randomness.seedMode outside its enum is rejected, listing the valid ones', () => {
        expect(() => assertEmitterOptions(emitterWith({ randomness: { seedMode: 'bogus' } }))).toThrow(
            /randomness\.seedMode must be one of fixed, auto/,
        )
    })

    test('the defined limitStrategy, spawnStrategy and seedMode values are accepted', () => {
        ;['preventNew', 'killOldest', 'killRandom'].forEach((limitStrategy) => {
            expect(() => assertEmitterOptions(emitterWith({ capacity: { maxAlive: 5, limitStrategy } }))).not.toThrow()
        })
        ;['front', 'back', 'random'].forEach((spawnStrategy) => {
            expect(() => assertEmitterOptions(emitterWith({ emission: { spawnStrategy } }))).not.toThrow()
        })
        expect(() => assertEmitterOptions(emitterWith({ randomness: { seedMode: 'auto' } }))).not.toThrow()
        expect(() => assertEmitterOptions(emitterWith({ randomness: { seedMode: 'fixed', seed: 1 } }))).not.toThrow()
    })
})

describe('color in 0..0xFFFFFF', () => {
    const rejectsLayer = (overrides: Record<string, unknown>, path: RegExp) =>
        expect(() => assertParticleLayerOptions('Particle', layer(overrides))).toThrow(path)

    test('a fixed color above 0xFFFFFF', () => rejectsLayer({ color: { value: 0x1000000 } }, /Particle\.color\.value/))

    test('a fixed negative color', () => rejectsLayer({ color: { value: -1 } }, /Particle\.color\.value/))

    test('a color list with a value above 0xFFFFFF', () =>
        rejectsLayer({ color: { value: listOf(0x1000000) } }, /Particle\.color\.value\.values\[0\]\.value/))

    test('a gradient stop with a negative color', () => {
        const gradient = {
            sourceParameterId: 'lifeProgress',
            stops: [
                [0, 0xff0000],
                [1, -5],
            ],
        }
        rejectsLayer({ color: { value: gradient } }, /Particle\.color\.value\.stops\[1\]\.color/)
    })

    test('a random range stop with a color above 0xFFFFFF', () => {
        const range = {
            stops: [
                [0, 0xff0000],
                [1, 0x1000000],
            ],
        }
        rejectsLayer({ color: { value: range } }, /Particle\.color\.value\.stops\[1\]\.color/)
    })

    test('the bounds 0 and 0xFFFFFF load, in a fixed color and in a gradient stop', () => {
        expect(() => assertParticleLayerOptions('Particle', layer({ color: { value: 0xffffff } }))).not.toThrow()
        expect(() => assertParticleLayerOptions('Particle', layer({ color: { value: 0 } }))).not.toThrow()
        const gradient = {
            sourceParameterId: 'lifeProgress',
            stops: [
                [0, 0],
                [1, 0xffffff],
            ],
        }
        expect(() => assertParticleLayerOptions('Particle', layer({ color: { value: gradient } }))).not.toThrow()
    })
})

describe('animation externalForces take numbers', () => {
    const rejects = (externalForces: Record<string, unknown>, path: RegExp) =>
        expect(() => assertParticleAnimationOptions(buildEngineOptions({ externalForces } as never))).toThrow(path)

    test('gravity as a Range object is rejected, naming the field', () =>
        rejects({ gravity: { min: 100, max: 100 } }, /gravity/))

    test('damping as a List is rejected, naming the field', () => rejects({ damping: listOf(0.5) }, /damping/))

    test('wind.magnitude as a Range object is rejected, naming the field', () =>
        rejects({ wind: { magnitude: { min: 1, max: 2 }, angle: 0 } }, /externalForces\.wind\.magnitude/))

    test('wind.angle as a Range object is rejected, naming the field', () =>
        rejects({ wind: { magnitude: 1, angle: { min: 0, max: 1 } } }, /externalForces\.wind\.angle/))

    test('plain numbers, including 0, still load', () => {
        const zeros = { gravity: 0, damping: 0, wind: { magnitude: 0, angle: 0 } }
        expect(() => assertParticleAnimationOptions(buildEngineOptions({ externalForces: zeros }))).not.toThrow()
        const forces = { gravity: 500, damping: 0.5, wind: { magnitude: 10, angle: 1 } }
        expect(() => assertParticleAnimationOptions(buildEngineOptions({ externalForces: forces }))).not.toThrow()
    })
})

// References cross scopes (layer/emitter → animation), so they are tested through the
// full load: `new PerseonAnimation`, which validates the animation and then each emitter.
describe('references, through the full load', () => {
    type Parts = {
        animation?: Record<string, unknown>
        emitter?: Record<string, unknown>
        layer?: Record<string, unknown>
    }
    const load = (parts: Parts = {}) =>
        new PerseonAnimation(
            {
                formatVersion: 3,
                ...parts.animation,
                emitters: [{ ...parts.emitter, particles: layer(parts.layer) }],
            } as never,
            new FakeRenderer(),
        )

    const force = (id: string) => makePointForce({ id })
    const region = { id: 'zone', area: { center: { x: 0, y: 0 }, radius: 10 } }

    test('a pointForceFactors key with no declared point force is rejected, naming the key', () => {
        const layerWith = { externalForces: { pointForceFactors: { ghost: 1 } } }
        expect(() => load({ layer: layerWith, animation: { pointForces: [force('real')] } })).toThrow(
            /pointForceFactors.*ghost/,
        )
        expect(() => load({ layer: layerWith })).toThrow(/pointForceFactors.*ghost/)
    })

    test('a pointForceFactors key that names a declared point force loads', () => {
        const layerWith = { externalForces: { pointForceFactors: { real: 1 } } }
        expect(() => load({ layer: layerWith, animation: { pointForces: [force('real')] } })).not.toThrow()
    })

    test('a layer binding to an undeclared event is rejected, naming the event', () => {
        const layerWith = { events: { ghost: { particleTrigger: 'onSpawn' } } }
        expect(() => load({ layer: layerWith, animation: { events: ['real'] } })).toThrow(
            /emitters\[0\]\.particles\.events.*ghost/,
        )
        expect(() => load({ layer: layerWith })).toThrow(/emitters\[0\]\.particles\.events.*ghost/)
    })

    test('an emitter binding to an undeclared event is rejected, naming the event', () => {
        const emitterWith = { eventBindings: { ghost: { emitterTrigger: 'onEmitStart' } } }
        expect(() => load({ emitter: emitterWith, animation: { events: ['real'] } })).toThrow(/eventBindings.*ghost/)
    })

    test('bindings to declared events load, for both a layer and an emitter', () => {
        expect(() =>
            load({
                layer: { events: { real: { particleTrigger: 'onDeath' } } },
                emitter: { eventBindings: { real: { emitterTrigger: 'onFinished' } } },
                animation: { events: ['real'] },
            }),
        ).not.toThrow()
    })

    test('a layer binding with an unknown trigger is rejected, with its path and the valid triggers', () => {
        const layerWith = { events: { real: { particleTrigger: 'onNothing' } } }
        expect(() => load({ layer: layerWith, animation: { events: ['real'] } })).toThrow(
            /emitters\[0\]\.particles\.events.*real.*particleTrigger.*onSpawn/,
        )
    })

    test('an emitter binding with an unknown trigger is rejected, with its path and the valid triggers', () => {
        const emitterWith = { eventBindings: { real: { emitterTrigger: 'onSpawn' } } }
        expect(() => load({ emitter: emitterWith, animation: { events: ['real'] } })).toThrow(
            /eventBindings.*real.*emitterTrigger.*onEmitStart/,
        )
    })

    test('a binding that is not an object is rejected, with its path', () => {
        expect(() => load({ layer: { events: { real: 5 } }, animation: { events: ['real'] } })).toThrow(
            /emitters\[0\]\.particles\.events.*real/,
        )
        expect(() => load({ emitter: { eventBindings: { real: null } }, animation: { events: ['real'] } })).toThrow(
            /eventBindings.*real/,
        )
    })

    test('a layer region that is not declared is rejected, naming it; a declared one loads', () => {
        const ref = (regionId: string) => ({ kill: { regionId, behavior: 'inside' } })
        expect(() => load({ layer: ref('ghost'), animation: { regions: [region] } })).toThrow(/regionId 'ghost'/)
        expect(() => load({ layer: ref('zone'), animation: { regions: [region] } })).not.toThrow()
    })

    test('a layer that still names its region in `region` is rejected, also next to `kill`', () => {
        const old = { region: { regionId: 'zone', behavior: 'killInside' } }
        const message =
            "emitters[0].particles.region: a layer names the region that kills its particles in `kill`, with behavior 'inside' or 'outside' (ParticleLayerOptions.kill)"
        expect(() => load({ layer: old, animation: { regions: [region] } })).toThrow(message)
        const both = { ...old, kill: { regionId: 'zone', behavior: 'inside' } }
        expect(() => load({ layer: both, animation: { regions: [region] } })).toThrow(message)
    })
})
