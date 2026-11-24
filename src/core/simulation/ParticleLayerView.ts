import type { ParameterHandle } from './ParameterHandle'
import type { ParticleLayer } from './ParticleLayer'
import type { PerseonPlayback } from './PerseonPlayback'
import { TransformFacade, type EmissionTransform } from './TransformFacade'
import type { ParticleBlendMode } from '../types'
import type { LayerOptionPath, LayerOptionType } from '../types/optionPaths'

/**
 * One layer of an emitter of a playback, as the host sees it: the
 * host's view of one layer of the emitter, made by the emitter the first time
 * it is asked and kept there. It answers for its playback's generation, as the
 * emitter does: once it is over, what it is asked to change does nothing and
 * its counts are 0.
 */
export class ParticleLayerView {
    /** Host-supplied id (`ParticleLayerOptions.id`); `undefined` when not given. */
    public readonly id: string | undefined
    /**
     * How the layer's particles blend with what is behind them, as `ParticleLayerOptions.blendMode` declared;
     * fixed for the playback.
     */
    public readonly blendMode: ParticleBlendMode

    /** @internal */
    protected readonly _playback: PerseonPlayback
    /** @internal */
    protected readonly _layer: ParticleLayer
    /** @internal Its `transform`, built the first time it is asked for. */
    protected _transform: TransformFacade | null = null

    /** Built by the engine; a host gets it from `Emitter.layers`. */
    // eslint-disable-next-line no-restricted-syntax -- the engine builds these; a private constructor keeps `new` out of the published declarations, where `create` is stripped
    private constructor(playback: PerseonPlayback, layer: ParticleLayer) {
        this.id = layer.id
        this.blendMode = layer.blendMode
        this._playback = playback
        this._layer = layer
    }

    /** @internal Through `EmitterView.layers`. */
    public static create(playback: PerseonPlayback, layer: ParticleLayer): ParticleLayerView {
        return new ParticleLayerView(playback, layer)
    }

    /** Draw order among the layers of its emitter; higher draws on top. */
    public get zIndex(): number {
        return this._layer.zIndex
    }
    /** Set the draw order among the layers of its emitter. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set zIndex(value: number) {
        if (this._playback.checkAlive('layer.zIndex')) this._layer.zIndex = value
    }

    /**
     * Whether this layer is drawn; drawn only while its emitter is drawn too.
     * Hidden, it still spawns, simulates, counts and fires its events.
     * Starts as `ParticleLayerOptions.visible` and goes back to it in the pool.
     */
    public get visible(): boolean {
        return this._layer.visible
    }
    /** Show or hide this layer; a hidden layer still spawns and simulates. Once the playback is over (`alive` is false), it does nothing and is reported by the diagnostics policy. */
    public set visible(value: boolean) {
        if (this._playback.checkAlive('layer.visible')) this._layer.visible = value
    }

    /** Live particles spawned from this layer; 0 once its playback is over. */
    public get aliveCount(): number {
        return this._playback.alive ? this._layer.aliveCount : 0
    }

    /** Particles currently drawn by this layer; 0 once its playback is over. */
    public get size(): number {
        return this._playback.alive ? this._layer.size : 0
    }

    /**
     * The handle of one of this layer's nodes, by its
     * path from the layer: `'alpha.value'`, `'kinetics.position'`. It answers
     * for this view's playback.
     */
    public option<P extends LayerOptionPath>(path: P): ParameterHandle<LayerOptionType<P>> {
        return this._layer.option(path, this._playback.generation)
    }

    /**
     * This layer's emission transform: added, with its
     * emitter's and the playback's, to where each of its particles is born. The same
     * object every time it is asked.
     */
    public get transform(): EmissionTransform {
        return (this._transform ??= new TransformFacade(this._playback, this._layer, 'layer.transform'))
    }
}
