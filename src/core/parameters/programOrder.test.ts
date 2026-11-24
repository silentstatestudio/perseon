import { describe, expect, test } from 'vitest'
import type { ParticleLayerOptions } from '../types'
import { buildProgramOrder } from './programOrder'

// The order of phase B of a program:
//   buildProgramOrder(layer: ParticleLayerOptions, declared?: ReadonlySet<string>): readonly string[]
// It returns the node paths (the same ones as `programLayout`: 'alpha.value', 'rotation.value'…)
// of the fields that phase B evaluates (live Linked bases and stacks), sorted
// topologically by the field -> sources graph: a source comes before whatever reads it.
// A source that is a field that only changes by integration (phase C) adds no edge:
// it is read with its value from the previous tick. A cycle between fields throws a load
// error whose path names one of the nodes in the cycle. It does not depend on the order of
// the config's keys.

const unit = {
    points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
    ],
    segmentBends: [0],
}
const linked = (sourceParameterId: string) => ({ sourceParameterId, transferFunction: unit })
const layer = (extra: Record<string, unknown>): ParticleLayerOptions =>
    ({ texture: { type: 'single', src: 'a.png' }, ...extra }) as unknown as ParticleLayerOptions

describe('buildProgramOrder', () => {
    test('a field linked to another live field is evaluated after its source', () => {
        const order = buildProgramOrder(
            layer({
                rotation: { value: linked('alpha') },
                alpha: { value: linked('lifeProgress') },
            }),
        )
        expect(order.indexOf('alpha.value')).toBeGreaterThanOrEqual(0)
        expect(order.indexOf('alpha.value')).toBeLessThan(order.indexOf('rotation.value'))
    })

    test('the order does not depend on the order the blocks are declared in', () => {
        const rotation = { value: linked('alpha') }
        const alpha = { value: linked('lifeProgress') }
        const rotationFirst = buildProgramOrder(layer({ rotation, alpha }))
        const alphaFirst = buildProgramOrder(layer({ alpha, rotation }))
        expect(alphaFirst).toEqual(rotationFirst)
        expect(alphaFirst.indexOf('alpha.value')).toBeLessThan(alphaFirst.indexOf('rotation.value'))
    })

    test('a source that only changes by integration adds no ordering: it is read from the previous tick', () => {
        const order = buildProgramOrder(
            layer({
                alpha: { value: 1, velocity: -0.5 },
                rotation: { value: linked('alpha') },
            }),
        )
        expect(order).toContain('rotation.value')
        expect(order).not.toContain('alpha.value')
    })

    test('a link between fields that closes on an integrated one is not a cycle', () => {
        // alpha is integrated (read from the previous tick): rotation <- alpha has no edge.
        expect(() =>
            buildProgramOrder(
                layer({
                    alpha: { value: 1, velocity: linked('rotation') },
                    rotation: { value: linked('alpha') },
                }),
            ),
        ).not.toThrow()
    })

    test('a cycle between live fields is a load error that names one of its nodes', () => {
        const cyclic = layer({
            rotation: { value: linked('alpha') },
            alpha: { value: linked('rotation') },
        })
        expect(() => buildProgramOrder(cyclic)).toThrow(/(rotation|alpha)\.value/)
    })

    test('the cycle error is the same whichever block is declared first', () => {
        const rotation = { value: linked('alpha') }
        const alpha = { value: linked('rotation') }
        const message = (config: ParticleLayerOptions) => {
            try {
                buildProgramOrder(config)
            } catch (error) {
                return (error as Error).message
            }
            return undefined
        }
        const rotationFirst = message(layer({ rotation, alpha }))
        expect(rotationFirst).toBeTypeOf('string')
        expect(message(layer({ alpha, rotation }))).toEqual(rotationFirst)
    })

    test('a derived source orders after the node that writes its fields (velocityMagnitude, positionX)', () => {
        // lifetime is compiled before kinetics: only the edge puts it after.
        const velocity = buildProgramOrder(
            layer({
                lifetime: linked('velocityMagnitude'),
                kinetics: { velocity: { angle: 0, magnitude: linked('lifeProgress') } },
            }),
        )
        expect(velocity.indexOf('kinetics.velocity')).toBeGreaterThanOrEqual(0)
        expect(velocity.indexOf('kinetics.velocity')).toBeLessThan(velocity.indexOf('lifetime'))

        const position = buildProgramOrder(
            layer({
                lifetime: linked('positionX'),
                kinetics: { position: { x: linked('lifeProgress'), y: 0 } },
            }),
        )
        expect(position.indexOf('kinetics.position.x')).toBeGreaterThanOrEqual(0)
        expect(position.indexOf('kinetics.position.x')).toBeLessThan(position.indexOf('lifetime'))
    })

    test('a loop closed through a derived source is a cycle', () => {
        expect(() =>
            buildProgramOrder(
                layer({
                    kinetics: { position: { x: linked('rotation'), y: 0 } },
                    rotation: { value: linked('positionX') },
                }),
            ),
        ).toThrow(/kinetics\.position\.x/)
    })

    test('a declared parameter named like a field reads the parameter: no edge and no cycle', () => {
        const cyclicByName = layer({
            rotation: { value: linked('alpha') },
            alpha: { value: linked('rotation') },
        })
        const declared = new Set(['alpha'])
        expect(() => buildProgramOrder(cyclicByName, declared)).not.toThrow()
        const order = buildProgramOrder(
            layer({
                rotation: { value: linked('alpha') },
                alpha: { value: linked('lifeProgress') },
            }),
            declared,
        )
        // Without the edge, the nodes keep the compiler's order: rotation before alpha.
        expect(order).toEqual(['rotation.value', 'alpha.value'])
    })
})
