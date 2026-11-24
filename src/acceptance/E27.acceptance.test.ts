import { afterEach, describe, expect, test } from 'vitest'
import { createStage, WORLD, type Stage } from '../characterization/harness'
import { animation, emitter, layer, type ParameterSpec } from '../characterization/fixtures'
import { linkTo } from './support'

/**
 * E27 · Live tuning. The panel is built from `describe()` alone, and each control writes the
 * instance (`live`), not the animation.
 */

const local = (
    id: string,
    label: string,
    sampleScope: 'playback' | 'emitter' | 'particle',
    value: ParameterSpec['value'],
): ParameterSpec => ({ id, type: 'continuous', label, domain: { min: 0, max: 500 }, value, sampleScope })

let stage: Stage
afterEach(() => stage.destroy())

describe('E27: live adjustment', () => {
    test('the description alone builds the panel and each control drives the instance, not the animation', () => {
        stage = createStage(
            animation({
                globalParameters: [local('size', 'Size', 'playback', 3)],
                emitters: [
                    {
                        ...emitter({
                            id: 'a',
                            emission: { rate: 50 },
                            particles: layer({
                                localParameters: [local('wobble', 'Wobble', 'particle', linkTo('size', 500))],
                            }),
                        }),
                        localParameters: [local('hue', 'Hue', 'emitter', { min: 10, max: 20 })],
                    },
                ],
            }),
        )
        const boom = stage.animation
        const live = boom.play({ parent: WORLD })
        const gui: { label: string; domain: unknown; set: (value: number | string) => void }[] = []
        const guiApi = {
            add: (label: string, domain: unknown, onChange: (value: number | string) => void) =>
                gui.push({ label, domain, set: onChange }),
        }

        // ── the scenario code ──
        for (const p of boom.describe().localParameters) guiApi.add(p.label, p.domain, (v) => live.param(p.id).set(v))
        // ── end ──

        expect(gui.map((control) => control.label)).toEqual(['Size', 'Hue', 'Wobble'])
        expect(gui.every((control) => (control.domain as { max: number }).max === 500)).toBe(true)

        gui[0].set(123)
        gui[1].set(77)
        gui[2].set(5)

        expect(live.param('size').current).toBe(123)
        expect(live.param('hue').current).toBe(77)
        expect(live.param('size').describe()).toMatchObject({ pinned: true, overridden: true, stage: 'immediate' })
        expect(live.param('hue').describe()).toMatchObject({ pinned: true, overridden: true })
        expect(live.param('wobble').describe()).toMatchObject({ pinned: true, overridden: true })
        // The panel moved the instance, not the animation.
        expect(boom.describe().localParameters.find((parameter) => parameter.id === 'size')?.value).toBe(3)
    })
})
