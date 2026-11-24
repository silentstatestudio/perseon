import { test } from 'vitest'
import type { IParticleGroup } from '../core/rendering/interfaces'
import type { ParticleLayerView } from '../core/simulation/ParticleLayerView'
import type { EmitterOptions } from '../core/types/emitter'
import type { ParticleLayerOptions } from '../core/types/particles'

/*
 * The types of `visible`, like `publicSurface.types.test.ts`: compile-time only, with `Equal`, so a
 * failure shows up in `pnpm typecheck` (TS2339: "Property 'visible' does not exist"), not in Vitest.
 *
 *  - `IParticleGroup.visible: boolean`, required, like `IRenderNode.visible`.
 *  - `ParticleLayer.visible: boolean` in the public view.
 *  - `visible?: boolean` in `EmitterOptions` and in `ParticleLayerOptions`.
 */
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const same = <Check extends true>(): Check | void => {}
type IsOptional<T, K extends keyof T> = object extends Pick<T, K> ? true : false

same<Equal<IParticleGroup['visible'], boolean>>()
same<Equal<IsOptional<IParticleGroup, 'visible'>, false>>()
same<Equal<ParticleLayerView['visible'], boolean>>()
same<Equal<EmitterOptions['visible'], boolean | undefined>>()
same<Equal<IsOptional<EmitterOptions, 'visible'>, true>>()
same<Equal<ParticleLayerOptions['visible'], boolean | undefined>>()
same<Equal<IsOptional<ParticleLayerOptions, 'visible'>, true>>()

test('the types of `visible` (checked in typecheck)', () => {})
