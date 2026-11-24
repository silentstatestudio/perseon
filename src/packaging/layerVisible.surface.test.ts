import { describe, expect, test } from 'vitest'
import * as root from '../index'
import * as testing from '../testing'
import { SimulationOnlyRenderer } from '../testSupport/SimulationOnlyRenderer'

/**
 * Runtime public surface of `visible`. The types are checked in `layerVisible.types.test.ts`.
 *
 *  - `ParticleLayer` (the public view) gains `visible`, with a getter and a setter.
 *  - `IParticleGroup.visible` is required: every group in the repo implements it and starts as `true`
 *    (`FakeParticleGroup` of the `testing` entry point and the one of the simulation-only renderer).
 *
 * SPECIFICATION: all three must exist.
 */

describe('surface of `visible`', () => {
    test('`ParticleLayer` of the entry point has `visible` with a getter and a setter', () => {
        const descriptor = Object.getOwnPropertyDescriptor(root.ParticleLayer.prototype, 'visible')

        expect(typeof descriptor?.get).toBe('function')
        expect(typeof descriptor?.set).toBe('function')
    })

    test('the group of `FakeRenderer` (perseon/testing) starts with `visible: true` and can be changed', () => {
        const node = new testing.FakeRenderer().createRootNode().createChildNode()
        const group = node.createParticleGroup({
            dynamicProperties: { vertex: false, rotation: false, color: false, uvs: false },
        }) as unknown as { visible?: unknown }

        expect(group.visible).toBe(true)
        group.visible = false
        expect(group.visible).toBe(false)
    })

    test('the group of the simulation-only renderer starts with `visible: true`', () => {
        const node = new SimulationOnlyRenderer().createRootNode().createChildNode()
        const group = node.createParticleGroup({
            dynamicProperties: { vertex: false, rotation: false, color: false, uvs: false },
        }) as unknown as { visible?: unknown }

        expect(group.visible).toBe(true)
    })
})
