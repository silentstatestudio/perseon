import Phaser from 'phaser'
import { describe, expect, test } from 'vitest'
import { BLEND_MODE_CATALOG } from '../core/rendering'
import { PHASER_BLEND_MODES, WEBGL_FIXED_FUNCTION } from './blendModes'

/**
 * The table from the engine's blend modes to Phaser's numbers, read against the numbers real Phaser has. Phaser
 * keeps its blend modes in one `BlendModes` enum for both renderers; the engine's thirteen map onto its first
 * thirteen, and `subtract`, which Phaser does not have, falls back to `normal`.
 */
describe('the table of blend modes', () => {
    const phaserNumber = (id: string): number => {
        const name = id.toUpperCase().replaceAll('-', '_')
        return (Phaser.BlendModes as unknown as Record<string, number>)[name]
    }

    test('has an entry for every blend mode the engine can name, and no other', () => {
        expect(Object.keys(PHASER_BLEND_MODES).sort()).toEqual(BLEND_MODE_CATALOG.map((entry) => entry.id).sort())
    })

    test('maps each mode Phaser has to the number Phaser gives that name', () => {
        for (const { id } of BLEND_MODE_CATALOG) {
            if (id === 'subtract') continue
            expect(phaserNumber(id), id).toBeTypeOf('number')
            expect(PHASER_BLEND_MODES[id], id).toBe(phaserNumber(id))
        }
    })

    test('the numbers are the ones of the Phaser this project runs: normal 0 through exclusion 12', () => {
        expect(PHASER_BLEND_MODES.normal).toBe(0)
        expect(PHASER_BLEND_MODES.add).toBe(1)
        expect(PHASER_BLEND_MODES.multiply).toBe(2)
        expect(PHASER_BLEND_MODES.screen).toBe(3)
        expect(PHASER_BLEND_MODES.exclusion).toBe(12)
    })

    // Phaser has an ERASE, and it is not a subtraction: it takes the destination away instead of darkening it.
    test('maps subtract, which Phaser does not have, to normal', () => {
        expect(PHASER_BLEND_MODES.subtract).toBe(Phaser.BlendModes.NORMAL)
    })

    test('lists as fixed-function in WebGL the four modes that renderer has', () => {
        expect([...WEBGL_FIXED_FUNCTION].sort()).toEqual(['add', 'multiply', 'normal', 'screen'])
    })
})
