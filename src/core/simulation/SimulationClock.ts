import { FrameGate } from './FrameGate'

/**
 * The animation's clock: a frame gate plus the simulated time it has let through.
 *
 * `elapsedTotal` is what time-driven modulators sample against
 * (`timeSource: 'timeElapsed'`), and it only advances on frames that pass the
 * gate — so simulated time and physics always agree on how long a frame was.
 */
export class SimulationClock {
    protected _gate: FrameGate = new FrameGate()
    protected _elapsedTotal: number = 0

    /** Total simulated time in seconds. */
    public get elapsedTotal(): number {
        return this._elapsedTotal
    }

    /** Shortest step the simulation runs, in seconds. */
    public get minInterval(): number {
        return this._gate.minInterval
    }

    public get maxUpdateRate(): number {
        return this._gate.maxUpdateRate
    }
    public set maxUpdateRate(value: number) {
        this._gate.maxUpdateRate = value
    }

    /**
     * Accumulate a host delta and advance simulated time by whatever passes.
     * The gate counts the real time of `deltaMS`; what it lets through is
     * scaled by `timeScale` afterwards.
     * @returns the step to simulate in seconds, or 0 when the frame is skipped.
     */
    public advance(deltaMS: number, timeScale: number = 1): number {
        const frameElapsedSec = this._gate.advance(deltaMS) * timeScale
        if (frameElapsedSec > 0) {
            this._elapsedTotal += frameElapsedSec
        }
        return frameElapsedSec
    }

    public reset() {
        this._gate.reset()
        this._elapsedTotal = 0
    }
}
