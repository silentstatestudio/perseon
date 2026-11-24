import type {
    CompiledAnimation,
    CompiledEmitter,
    CompiledEmitterParameters,
    CompiledParticleParameters,
    CompiledPointForce,
    CustomParameterOption,
    CustomParameterValue,
    EmitterOptions,
    LinkedSourceScope,
    ParticleAnimationOptions,
    ParticleLayerOptions,
    PointForceConfig,
    RandomListSlotAllocator,
    RandomListState,
    RandomValueList,
} from '../types'
import type { SeededRNG } from '../utils/SeededRNG'
import {
    compileAnimation,
    compileEmitter,
    compileGlobalParameterValue,
    compileLayerSelection,
    compileParticleLayer,
    compileParticleLayers,
    extractParticleOptionsList,
} from './compiler/animation'
import { compileEmitterParameters } from './compiler/emitter'
import { compilePointForce } from './compiler/forces'
import type { LinkedSources } from './sourceAccessors'
import type { Diagnostics } from '../utils/diagnostics'

/**
 * Entry point of the parameter compiler. The work lives in `./compiler/`, one
 * module per block (kinetics, scale, rotation, alpha, color, texture, forces,
 * emitter…); this class only exposes the public surface the rest of the
 * library uses.
 */
export class ParameterCompiler {
    public static compileGlobalParameterValue(
        value: CustomParameterValue,
        rng?: SeededRNG,
        sources?: LinkedSources,
    ): {
        initialValue: number
        resample: ((rng: SeededRNG) => number) | null
        draw: ((rng: SeededRNG, state: RandomListState) => number) | null
        linkedSampler: ((scope: LinkedSourceScope, own?: readonly number[]) => number) | null
        /** Rewinds the list memory `resample` keeps, when it keeps any. */
        resetState?: () => void
    } {
        return compileGlobalParameterValue(value, rng, sources)
    }

    public static compilePointForce(force: PointForceConfig): CompiledPointForce {
        return compilePointForce(force)
    }

    public static extractParticleOptionsList(
        particles: ParticleLayerOptions | RandomValueList<ParticleLayerOptions>,
    ): ParticleLayerOptions[] {
        return extractParticleOptionsList(particles)
    }

    public static compileAnimation(options: ParticleAnimationOptions, diagnostics?: Diagnostics): CompiledAnimation {
        return compileAnimation(options, diagnostics)
    }

    public static compileEmitter(
        options: EmitterOptions,
        locals: readonly CustomParameterOption[] = [],
        pointForceIndexOf?: (id: string) => number,
    ): CompiledEmitter {
        return compileEmitter(options, locals, pointForceIndexOf)
    }

    public static compileParticleLayers(
        options: ParticleLayerOptions | RandomValueList<ParticleLayerOptions>,
        slots: RandomListSlotAllocator,
        locals: readonly CustomParameterOption[] = [],
        pointForceIndexOf?: (id: string) => number,
    ): {
        layers: CompiledParticleParameters[]
        selectLayerIndex: (rng: SeededRNG, state: RandomListState) => number
    } {
        return compileParticleLayers(options, slots, locals, pointForceIndexOf)
    }

    public static compileLayerSelection(
        selection: RandomValueList<number>,
        slots: RandomListSlotAllocator,
    ): (rng: SeededRNG, state: RandomListState) => number {
        return compileLayerSelection(selection, slots)
    }

    public static compileParticleLayer(
        options: ParticleLayerOptions,
        localParameters: readonly CustomParameterOption[] = [],
        pointForceIndexOf?: (id: string) => number,
    ): CompiledParticleParameters {
        return compileParticleLayer(options, localParameters, pointForceIndexOf)
    }

    public static compileEmitterParameters(
        options: EmitterOptions,
        slots: RandomListSlotAllocator,
        sources?: LinkedSources,
    ): CompiledEmitterParameters {
        return compileEmitterParameters(options, slots, sources)
    }
}
