/**
 * What the queue needs of the instance it defers for: which generation is in
 * force, and where it reports what it could not apply.
 */
export interface DeferringInstance {
    readonly generation: number
    /** An operation whose generation ended before its turn (a `release()` asked before it). */
    reportStale(what: string): void
    /** The operations kept asking for more past `MAX_DEFERRAL_ROUNDS`, and the rest was dropped; `loop` names the ones that form the round. */
    reportDeferralRunaway(rounds: number, loop: string): void
}

interface DeferredOperation {
    /** What was asked, as a stale handle names it: `'stop()'`, `"option('…').set()"`. */
    readonly what: string
    readonly run: () => void
    /** The generation in force when it was asked: another one by its turn means its owner is over. */
    readonly generation: number
    /** 0 when asked in a tick; one more than the operation whose own tick asked it (a deferred `start()`). */
    readonly round: number
}

/**
 * How many operations in a row may ask for more from the tick they open: a
 * `start()` whose warm-up asks for a `stop()` and a `start()`, whose warm-up
 * asks for them again… Without a limit, a listener that restarts the playback
 * on every death of the warm-up would keep `start()` from returning: past it
 * what the operations asked is dropped with a diagnostic (what was asked in
 * the tick itself is still applied), and the playback is left as the last
 * operation applied left it.
 */
export const MAX_DEFERRAL_ROUNDS = 64

/**
 * The operations asked of an instance while it is in its tick: a lifecycle operation or a `set` whose
 * target is the instance that is going through its emitters or its particles,
 * in `update()` or in the `beginSession` of `start()`. They are queued and
 * applied at the end of that tick, in the order they were asked, with the
 * instance out of its tick: what they ask in turn is immediate, but for the
 * tick one of them opens (a `start()` that warms up), whose own operations
 * are applied right after it, before the next of the queue.
 *
 * An operation asked by a generation that ended before its turn does nothing
 * and is reported as stale, as it would have been outside the tick.
 */
export class DeferredOperations {
    protected readonly _queue: DeferredOperation[] = []
    protected _applying: boolean = false
    /** The next operation to apply. */
    protected _next: number = 0
    /** Where the operation being applied puts what its own tick asks: right after it, in order. */
    protected _insertAt: number = 0
    /** The round of what the operation being applied asks. */
    protected _round: number = 0
    /** Whether a round went past the limit while applying: the rest was dropped. */
    protected _runaway: boolean = false
    /** The operations that formed the round that went past the limit, as `'stop() + start()'`. */
    protected _loop: string = ''

    /** Whether there is anything to apply. */
    public get pending(): boolean {
        return this._queue.length > 0
    }

    /** Queue `run`, asked by `generation` of the instance, as `what`. */
    public defer(what: string, generation: number, run: () => void) {
        if (!this._applying) {
            this._queue.push({ what, run, generation, round: 0 })
            return
        }
        if (this._runaway) return
        if (this._round > MAX_DEFERRAL_ROUNDS) {
            // What the operations asked goes; what was asked in the tick itself (round 0) is still applied.
            this._runaway = true
            const queue = this._queue
            // Built only here, at the limit: the operations of the last round it let through, and this one.
            const loop: string[] = []
            for (let i = 0; i < queue.length; i++) {
                if (queue[i].round === MAX_DEFERRAL_ROUNDS && !loop.includes(queue[i].what)) loop.push(queue[i].what)
            }
            if (!loop.includes(what)) loop.push(what)
            this._loop = loop.join(' + ')
            let kept = this._next
            for (let i = this._next; i < queue.length; i++) if (queue[i].round === 0) queue[kept++] = queue[i]
            queue.length = kept
            return
        }
        this._queue.splice(this._insertAt++, 0, { what, run, generation, round: this._round })
    }

    /**
     * Apply what is queued, in order. Called at the end of the tick, when the
     * instance is out of it; does nothing while it is already applying (the
     * `start()` of an operation): what that tick asks goes in after it.
     *
     * One operation that throws does not keep the others from being applied:
     * the first error is thrown once the queue is empty.
     */
    public apply(instance: DeferringInstance) {
        if (this._applying) return
        const queue = this._queue
        this._applying = true
        let failed = false
        let error: unknown
        try {
            while (this._next < queue.length) {
                const operation = queue[this._next++]
                this._insertAt = this._next
                this._round = operation.round + 1
                try {
                    if (operation.generation === instance.generation) operation.run()
                    else instance.reportStale(operation.what)
                } catch (thrown) {
                    if (!failed) {
                        failed = true
                        error = thrown
                    }
                }
            }
        } finally {
            queue.length = 0
            this._next = 0
            this._round = 0
            this._applying = false
        }
        if (this._runaway) {
            this._runaway = false
            instance.reportDeferralRunaway(MAX_DEFERRAL_ROUNDS, this._loop)
        }
        if (failed) throw error
    }
}
