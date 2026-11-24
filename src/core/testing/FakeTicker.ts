import type { ITicker } from '../rendering'

/**
 * In-memory ITicker for tests: frames are pumped manually instead of being
 * driven by a real render loop.
 */
export class FakeTicker implements ITicker {
    /** The callbacks currently registered, in the order they were added. */
    public callbacks: Array<(deltaMS: number) => void> = []

    add(callback: (deltaMS: number) => void): void {
        this.callbacks.push(callback)
    }

    remove(callback: (deltaMS: number) => void): void {
        this.callbacks = this.callbacks.filter((registered) => registered !== callback)
    }

    /** Manually pump a frame to all registered callbacks. */
    pump(deltaMS: number): void {
        this.callbacks.forEach((callback) => callback(deltaMS))
    }
}
