import { describe, expect, test } from 'vitest'
import type { ParticleLayerOptions, RandomValueList } from '../types'
import { ParameterCompiler } from './ParameterCompiler'
import { buildProgramLayout } from './programLayout'

// One program per layer, and each program hands out its own indices:
//   buildProgramLayout(layer: ParticleLayerOptions): ProgramLayout
//   ProgramLayout.size: number                           // length of `mem`
//   ProgramLayout.slotOf(node, role): number | undefined
//   ProgramLayout.entries: readonly { node, role, index }[]
// `node` is the node's path in the config ('alpha.value', 'kinetics.velocity.angle',
// 'externalForces.pointForceFactors.<id>'); `role` is 'base' (the base of a value with
// modifiers), 'polar' (the angle/magnitude component of velocity/acceleration) or
// 'pointForceFactor'. The layers of an emitter do not share an index space: each one
// carries the layout of its own program (`compiledParameters.layout`).

const modifier = { source: { type: 'paramRef', sourceParameterId: 'x' }, blend: 'add', strength: 1 } as const
const modulated = (base: number) => ({ base, modifiers: [modifier] })
const layer = (extra: Record<string, unknown>): ParticleLayerOptions =>
    ({ texture: { type: 'single', src: 'a.png' }, ...extra }) as unknown as ParticleLayerOptions

const modulatedLayer = () =>
    layer({
        lifetime: 2,
        kinetics: { velocity: { angle: modulated(1), magnitude: 3 } },
        alpha: { value: modulated(0.5) },
        externalForces: { pointForceFactors: { wind: 2, vortex: modulated(1) } },
    })

/** The compiled layers of an emitter whose `particles` is a list of these layers. */
const compiledLayers = (layers: ParticleLayerOptions[]) => {
    const list: RandomValueList<ParticleLayerOptions> = {
        values: layers.map((value) => ({ value, weight: 1 })),
        selectionMode: 'random',
    }
    return ParameterCompiler.compileParticleLayers(list, { listStateSlotCount: 0 }).layers
}

const indicesOf = (layout: ReturnType<typeof buildProgramLayout>) => layout.entries.map((e) => e.index)

describe('buildProgramLayout', () => {
    test('every role that holds per-particle state has its own slot', () => {
        const layout = buildProgramLayout(modulatedLayer())
        const slots = [
            layout.slotOf('alpha.value', 'base'),
            layout.slotOf('kinetics.velocity.angle', 'base'),
            layout.slotOf('kinetics.velocity.magnitude', 'polar'),
            layout.slotOf('externalForces.pointForceFactors.wind', 'pointForceFactor'),
            layout.slotOf('externalForces.pointForceFactors.vortex', 'pointForceFactor'),
            layout.slotOf('externalForces.pointForceFactors.vortex', 'base'),
        ]
        for (const s of slots) expect(s).toBeTypeOf('number')
        // The dynamic component is recomputed every tick and keeps no polar slot.
        expect(layout.slotOf('kinetics.velocity.angle', 'polar')).toBeUndefined()
        expect(new Set(slots).size).toBe(slots.length)
        for (const s of slots) {
            expect(Number.isInteger(s)).toBe(true)
            expect(s).toBeGreaterThanOrEqual(0)
            expect(s).toBeLessThan(layout.size)
        }
    })

    test('indices are dense: size equals the number of assigned slots', () => {
        const layout = buildProgramLayout(modulatedLayer())
        expect([...indicesOf(layout)].sort((a, b) => a - b)).toEqual(Array.from({ length: layout.size }, (_, i) => i))
    })

    test('a node the config does not declare has no slot', () => {
        const layout = buildProgramLayout(modulatedLayer())
        expect(layout.slotOf('scale.value', 'base')).toBeUndefined()
        expect(layout.slotOf('alpha.value', 'polar')).toBeUndefined()
        expect(layout.slotOf('externalForces.pointForceFactors.missing', 'pointForceFactor')).toBeUndefined()
    })

    test('an unmodulated config with no polar or point-force state needs no memory', () => {
        const layout = buildProgramLayout(layer({ lifetime: 2, alpha: { value: 1 } }))
        expect(layout.size).toBe(0)
        expect(layout.entries).toEqual([])
    })

    test('indices follow schema order, not declaration order in the JSON', () => {
        const a = layer({ alpha: { value: modulated(1) }, lifetime: modulated(2), rotation: { value: modulated(0) } })
        const b = layer({ rotation: { value: modulated(0) }, lifetime: modulated(2), alpha: { value: modulated(1) } })
        const la = buildProgramLayout(a)
        const lb = buildProgramLayout(b)
        const nodes = ['lifetime', 'rotation.value', 'alpha.value']
        // schema order: lifetime, (kinetics), (scale), rotation, alpha
        expect(nodes.map((n) => la.slotOf(n, 'base'))).toEqual([0, 1, 2])
        expect(nodes.map((n) => lb.slotOf(n, 'base'))).toEqual([0, 1, 2])
    })

    test('point force factors are laid out after the other fields of the layer', () => {
        const layout = buildProgramLayout(modulatedLayer())
        const alpha = layout.slotOf('alpha.value', 'base')!
        const velocity = layout.slotOf('kinetics.velocity.angle', 'base')!
        const wind = layout.slotOf('externalForces.pointForceFactors.wind', 'pointForceFactor')!
        expect(velocity).toBeLessThan(alpha)
        expect(alpha).toBeLessThan(wind)
    })

    test('two builds of the same config give the same layout', () => {
        const first = buildProgramLayout(modulatedLayer())
        const second = buildProgramLayout(modulatedLayer())
        expect(second.size).toBe(first.size)
        expect(second.entries).toEqual(first.entries)
    })

    test('the layout does not depend on the values, only on the shape of the config', () => {
        const a = buildProgramLayout(layer({ alpha: { value: modulated(0.1) }, lifetime: modulated(1) }))
        const b = buildProgramLayout(layer({ alpha: { value: modulated(0.9) }, lifetime: modulated(7) }))
        expect(b.entries).toEqual(a.entries)
    })

    // The layout is per layer, not a space shared by the emitter's layers.
    test('the layout of a layer does not depend on the other layers of the emitter', () => {
        const alone = compiledLayers([modulatedLayer()])[0].layout
        const [other, second] = compiledLayers([layer({ alpha: { value: modulated(1) } }), modulatedLayer()])
        expect(other.layout.size).toBe(1)
        expect(second.layout.entries).toEqual(alone.entries)
        expect(second.layout.size).toBe(alone.size)
    })

    test('a layer keeps its layout when another layer is added after it', () => {
        const alone = compiledLayers([modulatedLayer()])[0].layout
        const [first] = compiledLayers([modulatedLayer(), layer({ alpha: { value: modulated(1) } })])
        expect(first.layout.entries).toEqual(alone.entries)
    })

    // Composition in rotation, scale and alpha: `value = stack(base + accumulator)`. The
    // 'accumulator' role (a level's node: 'alpha.value') holds what the level below integrates. It
    // only exists where the level has a stack or a Linked base AND there is something below to
    // integrate; a level with a birth base and no stack integrates into the field itself and
    // reserves nothing.
    const linkedBase = {
        sourceParameterId: 'knob',
        transferFunction: {
            points: [
                { x: 0, y: 0 },
                { x: 1, y: 1 },
            ],
            segmentBends: [0],
        },
    }

    test('a modulated scalar level with a velocity below keeps base and accumulator', () => {
        const layout = buildProgramLayout(layer({ alpha: { value: modulated(1), velocity: -1 } }))
        expect(layout.slotOf('alpha.value', 'base')).toBeTypeOf('number')
        expect(layout.slotOf('alpha.value', 'accumulator')).toBeTypeOf('number')
        expect(layout.slotOf('alpha.value', 'accumulator')).not.toBe(layout.slotOf('alpha.value', 'base'))
    })

    test('a Linked scalar level with a velocity or only an acceleration below keeps an accumulator', () => {
        const withVelocity = buildProgramLayout(layer({ rotation: { value: linkedBase, velocity: 2 } }))
        expect(withVelocity.slotOf('rotation.value', 'accumulator')).toBeTypeOf('number')
        const withAcceleration = buildProgramLayout(layer({ rotation: { value: linkedBase, acceleration: 6 } }))
        expect(withAcceleration.slotOf('rotation.value', 'accumulator')).toBeTypeOf('number')
    })

    test('a modulated scale level with a velocity below keeps an accumulator', () => {
        const layout = buildProgramLayout(layer({ scale: { value: modulated(1), velocity: 1 } }))
        expect(layout.slotOf('scale.value', 'accumulator')).toBeTypeOf('number')
    })

    test('a modulated velocity under an acceleration accumulates it, and a modulated top level with nothing below does not', () => {
        const layout = buildProgramLayout(layer({ rotation: { value: 0, velocity: modulated(1), acceleration: 6 } }))
        expect(layout.slotOf('rotation.velocity', 'accumulator')).toBeTypeOf('number')
        expect(layout.slotOf('rotation.value', 'accumulator')).toBeUndefined()
        const alone = buildProgramLayout(layer({ alpha: { value: modulated(1) } }))
        expect(alone.slotOf('alpha.value', 'accumulator')).toBeUndefined()
    })

    test('a scalar level with a birth base and no stack integrates in the field and reserves no memory', () => {
        const layers = [
            layer({ rotation: { value: 1, velocity: 2, acceleration: 6 } }),
            layer({ rotation: { value: { min: 0, max: 1 }, velocity: 2 } }),
            layer({ scale: { value: { x: 1, y: 1 }, velocity: { x: 1, y: 2 }, acceleration: { x: 1, y: 1 } } }),
            layer({ alpha: { value: 1, velocity: -0.5, acceleration: -1 } }),
            layer({ alpha: { value: 0.5, acceleration: -1 } }),
        ]
        for (const config of layers) {
            const layout = buildProgramLayout(config)
            expect(layout.size).toBe(0)
            expect(layout.entries.filter((entry) => entry.role === 'accumulator')).toEqual([])
        }
    })

    // The 'accumulator' role also exists in kinetics.velocity: what the acceleration and the forces
    // integrate under a Linked base or a stack. The node names of each axis are not fixed, so the
    // level's node is checked, not a specific index.
    const accumulatorsOf = (layout: ReturnType<typeof buildProgramLayout>, node: string) =>
        layout.entries.filter((entry) => entry.role === 'accumulator' && entry.node.startsWith(node))

    test('a Linked or modulated kinetics.velocity under an acceleration or a force keeps an accumulator', () => {
        const withAcceleration = buildProgramLayout(
            layer({
                kinetics: {
                    velocity: { angle: 0, magnitude: linkedBase },
                    acceleration: { angle: 0, magnitude: 400 },
                },
            }),
        )
        expect(accumulatorsOf(withAcceleration, 'kinetics.velocity').length).toBeGreaterThan(0)
        const withGravity = buildProgramLayout(
            layer({
                kinetics: { velocity: { angle: 0, magnitude: modulated(1) } },
                externalForces: { gravityFactor: 1 },
            }),
        )
        expect(accumulatorsOf(withGravity, 'kinetics.velocity').length).toBeGreaterThan(0)
        const slots = withGravity.entries.map((entry) => entry.index)
        expect(new Set(slots).size).toBe(slots.length)
    })

    test('a kinetics.velocity with a birth base and no stack integrates in the field and reserves no accumulator', () => {
        const layers = [
            layer({ kinetics: { velocity: { angle: 0, magnitude: 100 }, acceleration: { angle: 0, magnitude: 4 } } }),
            layer({
                kinetics: { velocity: { angle: { min: 0, max: 1 }, magnitude: 100 } },
                externalForces: { gravityFactor: 1 },
            }),
            layer({ externalForces: { gravityFactor: 2 } }),
        ]
        for (const config of layers) {
            const layout = buildProgramLayout(config)
            expect(layout.entries.filter((entry) => entry.role === 'accumulator')).toEqual([])
        }
    })
})
