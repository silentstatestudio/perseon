import { describe, expect, test } from 'vitest'
import { Texture } from 'pixi.js'
import { PixiV7ParticleGroup } from './PixiV7ParticleGroup'
import type { IParticleGroupOptions, IParticleVisualState } from '../core/rendering'

/**
 * `IParticleGroup.visible` on the Pixi v7 group, against the real v7 `ParticleContainer`
 * (see `vitest.workspace.ts`).
 *
 *  - SPECIFICATION: `group.visible` exists, starts as `true` and reaches `container.visible`.
 *  - CHARACTERIZATION: hiding does not take the sprites out of the container nor stop its sync.
 *
 * Real v7 drawing (experimental) is left to QA in the browser.
 */

const ALL_DYNAMIC: IParticleGroupOptions['dynamicProperties'] = { vertex: true, rotation: true, color: true, uvs: true }

const particle = (x = 0): IParticleVisualState => ({
    x,
    y: 0,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    alpha: 1,
    tint: 0xffffff,
    anchorX: 0.5,
    anchorY: 0.5,
    texture: Texture.EMPTY,
})

type Visible = { visible?: unknown }
const visibleOf = (group: PixiV7ParticleGroup): unknown => (group as unknown as Visible).visible
const setVisible = (group: PixiV7ParticleGroup, value: boolean) => {
    ;(group as unknown as Visible).visible = value
}
const containerOf = (group: PixiV7ParticleGroup) =>
    group.container as unknown as { visible: boolean; children: { x: number }[] }

describe('v7 · `PixiV7ParticleGroup.visible`', () => {
    test('starts as `true`', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })

        expect(visibleOf(group)).toBe(true)
        expect(containerOf(group).visible).toBe(true)
    })

    test('`visible` reaches container.visible, both ways', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC, blendMode: 'add' })

        setVisible(group, false)
        expect(containerOf(group).visible).toBe(false)
        expect(visibleOf(group)).toBe(false)

        setVisible(group, true)
        expect(containerOf(group).visible).toBe(true)
    })

    test('keeps: with the container hidden, the sprites stay inside and syncFrame moves them', () => {
        const group = new PixiV7ParticleGroup({ dynamicProperties: ALL_DYNAMIC })
        const state = particle(0)
        group.addParticle(state, 0)
        containerOf(group).visible = false

        state.x = 42
        group.syncFrame()

        expect(group.size).toBe(1)
        expect(containerOf(group).children[0].x).toBe(42)
    })
})
