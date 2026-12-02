import { ParameterTypeChecker } from '../parameters/ParameterTypeChecker'
import { sanitizeEmitterParameter } from '../parameters/parameterValidation'

/**
 * The share of `1 / maxUpdateRate` the accumulated time has to reach for the gate to open.
 *
 * Below 1 so that a frame which arrives a little early still passes: a 60 Hz display hands over deltas
 * that tremble around 16.7 ms, and with an exact comparison every one that came in a fraction short was
 * skipped and paid for with a double step on the next. With nine tenths the cadence is regular on the
 * usual displays (50, 60, 72, 75, 90, 100, 120, 144, 165 and 240 Hz) while the timestamps of the frames
 * tremble by up to half a millisecond either way; with more tremble a step may be grouped with one more
 * frame, or with one fewer. The price is that a step can leave up to a tenth of an interval before its
 * window is full, so the rate can exceed `maxUpdateRate` by up to `1 / 0.9` in the worst case (displays
 * between 61 and 66 Hz at a rate of 60, or a host that hands over very small deltas). No time is lost or
 * counted twice: a step always carries everything accumulated.
 */
export const FRAME_GATE_THRESHOLD = 0.9

/**
 * A frame-rate cap. Real time accumulates until it reaches `FRAME_GATE_THRESHOLD` of `1 / maxUpdateRate`;
 * only then does it open, and it hands over everything accumulated as the step. That keeps the
 * simulation cadence independent of how often the host happens to tick: the steps are about one interval
 * long, and may come up to a tenth of an interval early (see `FRAME_GATE_THRESHOLD`).
 *
 * It counts in seconds of real time and keeps no time of its own beyond what it holds back: the simulated
 * time is its owner's to keep.
 */
export class FrameGate {
    protected _accumulatedElapsed: number = 0
    protected _minInterval: number = 1 / 60
    /** `_minInterval × FRAME_GATE_THRESHOLD`, worked out once per rate. */
    protected _threshold: number = FRAME_GATE_THRESHOLD / 60

    /** Shortest step the simulation is meant to run, in seconds: `1 / maxUpdateRate`. */
    public get minInterval(): number {
        return this._minInterval
    }

    public get maxUpdateRate(): number {
        return 1 / this._minInterval
    }
    public set maxUpdateRate(value: number) {
        if (ParameterTypeChecker.isPositiveNumber(value)) {
            this._minInterval = 1 / sanitizeEmitterParameter('maxUpdateRate', value)
            this._threshold = this._minInterval * FRAME_GATE_THRESHOLD
        }
    }

    /**
     * Accumulate real time.
     * @param seconds the real time since the last call.
     * @returns everything accumulated, in seconds, when it reaches the threshold (and the gate empties);
     * 0 when this call is skipped.
     */
    public advance(seconds: number): number {
        this._accumulatedElapsed += seconds

        if (this._accumulatedElapsed < this._threshold) return 0

        const elapsed = this._accumulatedElapsed
        this._accumulatedElapsed = 0
        return elapsed
    }

    public reset() {
        this._accumulatedElapsed = 0
    }
}
