import type { ITicker } from '../core/rendering'
import type { PhaserSceneLike } from './phaserTypes'

/** The scene event the engine steps on. */
const POSTUPDATE = 'postupdate'

/**
 * The engine's clock over a Phaser scene: each function added is called on the scene's `postupdate` event with the
 * loop's delta, in milliseconds.
 *
 * `postupdate` comes after the scene's own `update` and after the physics have copied their bodies to the game
 * objects, so the engine sees where the game left things in the frame about to be drawn. A paused or sleeping
 * scene does not step, so its effects stand still, and on resuming they get the delta of the next step, not the
 * time they were stopped. The scene clock's `timeScale` does not change that delta: to slow an effect down, use
 * `play({ timeScale })` or a ticker of your own.
 */
export class PhaserTickerAdapter implements ITicker {
    /** The scene whose events drive the functions. */
    protected readonly _scene: PhaserSceneLike
    /** Pairs each function given to `add` with the listener registered on the scene, so `remove` takes off that same one. */
    protected readonly _listeners: Map<(deltaMS: number) => void, (time: number, delta: number) => void> = new Map()

    /**
     * Makes a clock over the scene; it listens to the scene only while functions are added.
     *
     * @param scene - The scene whose `postupdate` drives the functions added.
     */
    constructor(scene: PhaserSceneLike) {
        this._scene = scene
    }

    /** Calls `fn` on every step of the scene with the delta in milliseconds; adding the same function twice adds it once. */
    add(fn: (deltaMS: number) => void): void {
        if (this._listeners.has(fn)) return
        const listener = (_time: number, delta: number): void => fn(delta)
        this._listeners.set(fn, listener)
        this._scene.sys.events.on(POSTUPDATE, listener)
    }

    /** Stops calling `fn`, and takes its listener off the scene. */
    remove(fn: (deltaMS: number) => void): void {
        const listener = this._listeners.get(fn)
        if (listener === undefined) return
        this._listeners.delete(fn)
        this._scene.sys.events.off(POSTUPDATE, listener)
    }
}
