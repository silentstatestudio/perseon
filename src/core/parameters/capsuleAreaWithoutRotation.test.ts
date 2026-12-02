import { afterEach, describe, expect, test } from 'vitest'
import { createStage, runTrace, type Stage } from '../../characterization/harness'
import { singleLayer } from '../../characterization/fixtures'
import type { ShapeArea } from '../types'
import { SeededRNG } from '../utils/SeededRNG'
import { pickAreaSampler } from './compiler/areas'
import { assertShapeArea } from './parameterValidation'
import { ParameterTypeChecker } from './ParameterTypeChecker'

const CENTER = { x: 10, y: -20 }
const withoutRotation = { center: CENTER, radius: 20, length: 100 } as ShapeArea
const withRotation: ShapeArea = { center: CENTER, radius: 20, length: 100, rotation: 0 }

const births = (area: ShapeArea) =>
    runTrace(singleLayer({ kinetics: { position: area } }, { emission: { count: 50 } }), {
        frames: 1,
    }).last.particles.map(({ x, y }) => ({ x, y }))

describe('a capsule area without a rotation', () => {
    test('is a capsule, and a circle is still a circle', () => {
        expect(ParameterTypeChecker.isCapsuleArea(withoutRotation)).toBe(true)
        expect(ParameterTypeChecker.isCapsuleArea({ center: CENTER, radius: 20 })).toBe(false)
        expect(ParameterTypeChecker.isCircleArea({ center: CENTER, radius: 20 })).toBe(true)
    })

    test('passes validation, and a bad length is still rejected', () => {
        expect(() => assertShapeArea('area', withoutRotation)).not.toThrow()
        expect(() => assertShapeArea('area', { center: CENTER, radius: 20, length: -1 } as ShapeArea)).toThrow()
    })

    test('is born in the same positions as the same capsule with a rotation of 0, not in a circle', () => {
        const draw = (area: ShapeArea) => {
            const sampler = pickAreaSampler(area)
            const rng = new SeededRNG(7)
            const out = new Float64Array(2)
            return Array.from({ length: 40 }, () => {
                sampler(rng, out)
                return { x: out[0], y: out[1] }
            })
        }
        const without = draw(withoutRotation)
        expect(without).toEqual(draw(withRotation))
        expect(without).not.toEqual(draw({ center: CENTER, radius: 20 }))
        // Some points reach beyond the radius along the length.
        expect(without.some((p) => Math.abs(p.x - CENTER.x) > 20)).toBe(true)
    })

    test('loads, and emitters are born along its length', () => {
        const positions = births(withoutRotation)
        expect(positions).toEqual(births(withRotation))
        expect(positions.some((p) => Math.abs(p.x - CENTER.x) > 20)).toBe(true)
    })

    describe('set', () => {
        let stage: Stage
        afterEach(() => stage.destroy())

        test('accepts it as the birth area', () => {
            stage = createStage(
                singleLayer({ id: 'glow', kinetics: { position: { center: CENTER, radius: 5 } } }, { id: 'core' }),
            )
            const option = stage.play().getEmitter('core')!.getLayer('glow')!.option('kinetics.position')
            expect(() => option.set(withoutRotation)).not.toThrow()
        })
    })
})
