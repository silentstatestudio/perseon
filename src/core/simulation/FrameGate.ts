import { ParameterTypeChecker } from '../parameters/ParameterTypeChecker'
import { sanitizeEmitterParameter } from '../parameters/parameterValidation'

/**
 * A frame-rate cap. Host deltas accumulate until they reach `1 / maxUpdateRate`;
 * only then does a frame run, with the accumulated delta as its step. That keeps
 * the simulation cadence independent of how often the host happens to tick.
 *
 * It counts no time of its own on purpose — an emitter needs the gate but reads
 * the animation's clock, and two sources of "now" would be one too many.
 */
export class FrameGate {
    protected _accumulatedElapsed: number = 0
    protected _minInterval: number = 1 / 60

    /** Shortest step the simulation runs, in seconds. */
    public get minInterval(): number {
        return this._minInterval
    }

    public get maxUpdateRate(): number {
        return 1 / this._minInterval
    }
    public set maxUpdateRate(value: number) {
        if (ParameterTypeChecker.isPositiveNumber(value)) {
            this._minInterval = 1 / sanitizeEmitterParameter('maxUpdateRate', value)
        }
    }

    /**
     * Accumulate a host delta.
     * @returns the step to simulate in seconds, or 0 when this frame is skipped
     * because the accumulated time has not reached `minInterval` yet.
     */
    public advance(deltaMS: number): number {
        this._accumulatedElapsed += deltaMS / 1000

        if (this._accumulatedElapsed < this._minInterval) return 0

        const frameElapsedSec = this._accumulatedElapsed
        this._accumulatedElapsed = 0
        return frameElapsedSec
    }

    public reset() {
        this._accumulatedElapsed = 0
    }
}
