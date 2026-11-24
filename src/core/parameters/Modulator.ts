import type { CurveDefinition, ModulatorOptions, ModulatorShape } from '../types'
import { compileCurveEvaluator } from './curveEvaluator'
import { PI_2 } from './parametersDefinitions'

const FALLBACK_CUSTOM_CURVE: CurveDefinition = {
    points: [
        { x: 0, y: 0.5 },
        { x: 1, y: 0.5 },
    ],
    segmentBends: [0],
}

/** `timeSource` value that drives a modulator with the engine's clock. */
export const MODULATOR_TIME_ELAPSED_SOURCE = 'timeElapsed'

/**
 * A cyclic value source owned by a parameter modifier. Compiles its
 * `ModulatorOptions` into a single closure at construction (compile-once /
 * run-fast, like the rest of the parameter pipeline).
 *
 * Output: `offset + amplitude * shape(phase + t * frequency)` where `shape`
 * is normalised to [-1, 1] and `t` is the driving value chosen by
 * `timeSource` — the engine's elapsed seconds by default, or a per-particle
 * parameter value.
 *
 * Pure: it is part of the compilation every playback shares, so it keeps no
 * state. A clock modulator is evaluated once per tick by each playback, into
 * its layer's `clockModulatorValues`.
 */
export class Modulator {
    /** What drives `t` — see `ModulatorOptions.timeSource`. */
    public readonly timeSource: string
    protected _evaluate: (time: number) => number

    constructor(options: ModulatorOptions) {
        this.timeSource = options.timeSource ?? MODULATOR_TIME_ELAPSED_SOURCE
        this._evaluate = Modulator._compile(options)
    }

    public evaluate(time: number): number {
        return this._evaluate(time)
    }

    protected static _compile(options: ModulatorOptions): (time: number) => number {
        const { frequency, amplitude, offset, phase } = options
        const waveform = this._compileWaveform(options.shape, options.curve)
        return (time) => offset + amplitude * waveform(phase + time * frequency)
    }

    /** Fractional part of a value, always in [0, 1) — the position within one cycle. */
    protected static _fract(value: number): number {
        return value - Math.floor(value)
    }

    /**
     * Returns a waveform sampler mapping a cycle count to [-1, 1]. Analytic
     * shapes use the integer-and-fraction directly; `custom` evaluates the
     * curve at the cycle fraction and remaps y∈[0,1] to [-1, 1].
     */
    protected static _compileWaveform(shape: ModulatorShape, curve?: CurveDefinition): (cycles: number) => number {
        switch (shape) {
            case 'square':
                return (cycles) => (this._fract(cycles) < 0.5 ? 1 : -1)
            case 'sawtooth':
                return (cycles) => 2 * this._fract(cycles) - 1
            case 'triangle':
                return (cycles) => 1 - 4 * Math.abs(this._fract(cycles) - 0.5)
            case 'custom': {
                const evaluateCurve = compileCurveEvaluator(curve ?? FALLBACK_CUSTOM_CURVE)
                return (cycles) => 2 * evaluateCurve(this._fract(cycles)) - 1
            }
            case 'sine':
            default:
                return (cycles) => Math.sin(PI_2 * cycles)
        }
    }
}
