import { MAX_PARAMETER_VALUE } from '../parameters/parametersDefinitions'
import { sanitizeEmitterParameter } from '../parameters/parameterValidation'

/**
 * What the scheduler needs from its emitter. Kept as callbacks so the state
 * machine owns no particle, no RNG and no event bus.
 */
export interface EmissionSchedulerHooks {
    /** Spawn one particle now. */
    spawnParticle(): void
    /**
     * Emission is about to start. Fires before the cycle is armed, so a
     * re-sampled emitter-scope value lands before the first particle of the
     * cycle is spawned.
     */
    onEmissionArming(): void
    /** Emission started and the cycle is armed. */
    onEmissionStarted(): void
    /** Emission stopped. */
    onEmissionStopped(): void
}

/** Upper bound on catch-up spawns in a single frame, however long the frame was. */
const MAX_SPAWNS_PER_FRAME = 50000

/**
 * The emitter's emission state machine: start delay → emit → duration → gap →
 * repeat. It owns every timing accumulator and decides when particles are born;
 * what a particle *is* belongs to the emitter.
 *
 * Two emission shapes share the machine:
 *   - burst (`spawnCount > 0`): `spawnCount` particles in one frame, then stop.
 *   - rate (`spawnRate > 0`): one particle every `1 / spawnRate` seconds, for
 *     `spawnDuration` seconds (or forever when the duration is 0).
 * Either shape repeats `repeat` times with `repeatInterval` seconds in between.
 */
export class EmissionScheduler {
    protected _hooks: EmissionSchedulerHooks

    protected _spawnInterval: number = 0
    protected _spawnCount: number = 0
    protected _spawnDuration: number = 0
    protected _startDelay: number = 0
    protected _repeat: number = -1
    protected _repeatInterval: number = 0

    protected _spawnEnabled: boolean = false
    protected _spawnElapsed: number = 0
    protected _spawnDurationElapsed: number = 0
    protected _startDelayElapsed: number = 0
    protected _repeatIntervalElapsed: number = 0
    protected _repeatsRemaining: number = 0
    /**
     * Set only by `_completeCycle`, i.e. only when the machine itself runs a
     * finite cycle out with no repeat pending. Deriving this from the public
     * state instead is not possible: "spawn is off, the cycle is finite, no
     * repeats left" is equally true of an emitter the host just closed, one
     * still inside its `startDelay`, and one that was never opened at all.
     */
    protected _exhausted: boolean = false
    /**
     * Whether emission is off because the machine closed the cycle itself, so
     * the gap between repeats belongs to it and may re-arm the next one. Off
     * means the host closed it, the session was reset, or no cycle was ever
     * opened: none of those is the machine's to reopen. Any write to the public
     * `spawn` clears it, even one that leaves `spawn` as it was.
     */
    protected _closedByCycle: boolean = false
    /**
     * Whether a cycle has ever been armed since the last reset. The emission
     * numbers are `SpawnNumber`s sampled when the cycle arms, so before the
     * first arm `_spawnCount` and the rate are still 0 — indistinguishable from
     * an emitter configured to emit nothing at all.
     */
    protected _hasArmedACycle: boolean = false
    /**
     * Whether the cycle in course was armed unable to emit: no count, no rate
     * and not Linked. Only such a cycle runs out for being unable to; one
     * whose rate a host puts to 0 later stays open, and emits again when the
     * rate rises.
     */
    protected _armedEmpty: boolean = false

    /**
     * Whether the rate follows a source (`emission.rate` Linked). Such a rate
     * is evaluated on every tick, so a 0 now says nothing about the next tick:
     * the cycle waits for it instead of closing.
     */
    public linkedRate: boolean = false
    /**
     * Whether the accumulator still has to be primed for the armed cycle. A
     * Linked rate has no value until the tick evaluates it, and a rate of 0 has
     * no interval to prime with, so either is primed on the first tick with a
     * rate rather than when it arms: a rate raised before then still lets its
     * first particle out on the next frame.
     */
    protected _primePending: boolean = false

    constructor(hooks: EmissionSchedulerHooks) {
        this._hooks = hooks
    }

    public set spawnRate(value: number) {
        const rate = sanitizeEmitterParameter('spawnRate', value)
        this._spawnInterval = rate > 0 ? 1 / rate : Number.POSITIVE_INFINITY
    }
    public get spawnRate(): number {
        return this._spawnInterval > 0 ? 1 / this._spawnInterval : 0
    }

    public set spawnCount(value: number) {
        this._spawnCount = sanitizeEmitterParameter('spawnCount', value)
    }
    public get spawnCount(): number {
        return this._spawnCount
    }

    public set spawnDuration(value: number) {
        this._spawnDuration = sanitizeEmitterParameter('spawnDuration', value)
    }
    public get spawnDuration(): number {
        return this._spawnDuration
    }

    public set startDelay(value: number) {
        this._startDelay = sanitizeEmitterParameter('startDelay', value)
    }
    public get startDelay(): number {
        return this._startDelay
    }

    public set repeat(value: number) {
        this._repeat = sanitizeEmitterParameter('repeat', value)
    }
    public get repeat(): number {
        return this._repeat
    }

    public set repeatInterval(value: number) {
        this._repeatInterval = sanitizeEmitterParameter('repeatInterval', value)
    }
    public get repeatInterval(): number {
        return this._repeatInterval
    }

    /**
     * Turning emission on arms a fresh cycle: emitter-scope values are
     * re-sampled, the rate accumulator is primed so the first particle is born
     * on the next frame, and the duration counter restarts. A rate of 0 has
     * nothing to prime with: an infinite accumulator let one particle out.
     */
    public set spawn(value: boolean) {
        // The host has spoken: a closed emitter stays closed until it opens it
        // again, even when this write changes nothing (the gap between repeats).
        this._closedByCycle = false
        if (this._spawnEnabled === value) return
        if (value) this._openCycle()
        else this._closeCycle()
    }
    public get spawn(): boolean {
        return this._spawnEnabled
    }

    /**
     * Arm a fresh cycle, from the host or from a repeat. Every piece of state is
     * written before `onEmissionStarted`, which reaches the host's listeners: one
     * that throws must not leave the cycle half armed.
     */
    protected _openCycle() {
        this._spawnEnabled = true
        this._closedByCycle = false
        this._hooks.onEmissionArming()
        // A newly armed cycle is a cycle that has not run out.
        this._exhausted = false
        this._hasArmedACycle = true
        this._armedEmpty = !this._canEverEmit
        // A never-configured rate (interval 0) is not primed, as before; a rate
        // of 0 (interval Infinity) is, once it has a rate.
        this._primePending = this.linkedRate || this._spawnInterval === Number.POSITIVE_INFINITY
        this._spawnElapsed = this._primePending ? 0 : this._spawnInterval
        this._spawnDurationElapsed = 0
        // Fired after the burst is fully armed, so a listener reading spawnRate
        // or an emitter-scope custom param sees this cycle's values.
        this._hooks.onEmissionStarted()
    }

    /** Stop emitting. The caller writes whatever else the stop means before this fires the hook. */
    protected _closeCycle() {
        this._spawnEnabled = false
        this._hooks.onEmissionStopped()
    }

    /** Whether a cycle has been armed since the last reset: its emitter-scope values have been drawn. */
    public get hasArmedACycle(): boolean {
        return this._hasArmedACycle
    }

    /** Whether a cycle has an end: a burst always does, a rate needs a duration. */
    public get hasFiniteEmissionCycle(): boolean {
        return this._spawnCount > 0 || this._spawnDuration > 0
    }

    /**
     * Whether the rate can produce a particle right now. Both ends of the
     * interval mean "no rate": 0 is the never-configured default, Infinity is
     * what the setter stores for a rate of zero.
     */
    protected get _hasRate(): boolean {
        return this._spawnInterval > 0 && Number.isFinite(this._spawnInterval)
    }

    /**
     * Whether any cycle of this machine could produce a particle. A Linked rate
     * always could: its source may rise on any tick.
     */
    protected get _canEverEmit(): boolean {
        return this._spawnCount > 0 || this._hasRate || this.linkedRate
    }

    /**
     * Whether this machine can never spawn again before a reset. It is the
     * emission half of "the animation is over"; the other half is that nothing
     * already spawned is still alive.
     *
     * NOT true for a cycle that was never opened, one still inside its
     * `startDelay`, one currently emitting, the gap between repeats, a rate
     * cycle with no `duration` (which by construction never ends), or one a host
     * closed by setting `spawn` to false — a host can open it again, so only the
     * machine running a finite cycle out is final.
     */
    public get isExhausted(): boolean {
        // Nothing has run yet, so nothing can be spent. This has to come first:
        // the emission numbers are only sampled when a cycle arms.
        if (!this._hasArmedACycle) return false

        // Armed, yet unable to produce anything: spent on the spot, or it would
        // hold the animation open forever with no cycle to run out. Unless a
        // repeat could still re-arm and sample different numbers — these are
        // `SpawnNumber`s drawn per cycle, so a rate that came out 0 this time
        // may not next time. Gated on `hasFiniteEmissionCycle` because only a
        // finite cycle ever re-arms.
        // Only a cycle armed so: one whose rate went to 0 later waits for it to rise.
        const aRepeatCouldStillRun = this.hasFiniteEmissionCycle && this._repeatsRemaining > 0
        if (this._armedEmpty && !this._canEverEmit && !aRepeatCouldStillRun) return true

        return this._exhausted
    }

    /**
     * Advance one frame of the machine: start delay, then spawning, then the
     * duration / repeat bookkeeping.
     * @returns `false` while the start delay is still counting down — the
     * emitter skips the rest of its tick, exactly as before this was a class.
     */
    public update(elapsedSec: number): boolean {
        if (this._startDelayElapsed < this._startDelay) {
            this._startDelayElapsed += elapsedSec
            if (this._startDelayElapsed < this._startDelay) return false
        }

        this._spawn(elapsedSec)
        this.updateSpawnDuration(elapsedSec)
        return true
    }

    /**
     * Duration / repeat bookkeeping for this frame: re-arm the next cycle while
     * repeats remain, stop a burst immediately, and stop a rate cycle once its
     * duration is spent.
     */
    public updateSpawnDuration(elapsedSec: number) {
        // Only the gap after a cycle the machine closed re-arms: an emitter the
        // host closed, or never opened, keeps its repeats for when it opens.
        if (!this.spawn && this._closedByCycle && this.hasFiniteEmissionCycle && this._repeatsRemaining > 0) {
            this._repeatIntervalElapsed += elapsedSec
            if (this._repeatIntervalElapsed >= this._repeatInterval) {
                // `repeat` at the ceiling means "forever": it spends nothing.
                if (this._repeat < MAX_PARAMETER_VALUE) this._repeatsRemaining -= 1
                this._repeatIntervalElapsed = 0
                this._openCycle()
            }
            return
        }

        if (this._spawnCount > 0) {
            // Guarded on `spawn`: reaching here with it already false means the
            // host closed the cycle, which must not read as the machine having
            // run it out.
            if (this.spawn) this._completeCycle()
            return
        }

        // Armed unable to produce anything: close it rather than leave the
        // machine open forever. Otherwise `isExhausted` says spent while `spawn`
        // says emitting, and the outside world sees both at once. A cycle that
        // could emit when it was armed stays open with its rate at 0.
        if (this.spawn && this._armedEmpty && !this._canEverEmit) {
            this._completeCycle()
            return
        }

        if (!this.spawn || this._spawnDuration <= 0) return

        this._spawnDurationElapsed += elapsedSec
        if (this._spawnDurationElapsed < this._spawnDuration) return

        this._spawnDurationElapsed = 0
        this._completeCycle()
    }

    /**
     * The machine closing a cycle it owns — as opposed to a host setting `spawn`
     * to false, which looks identical from the outside and must not count. With
     * no repeat left, this was the last cycle there will ever be.
     *
     * Bypasses the public setter, which would clear the mark, and writes the
     * mark and `_exhausted` before the stop hook: that hook reaches the host's
     * listeners, and one that throws must not keep the animation from ending.
     */
    protected _completeCycle() {
        this._closedByCycle = true
        // The gap starts now, not with what was left of one the host cut short.
        this._repeatIntervalElapsed = 0
        if (this._repeatsRemaining <= 0) this._exhausted = true
        this._closeCycle()
    }

    public resetRepeatsRemaining() {
        this._repeatsRemaining = this._repeat
    }

    /** Clear every accumulator and stop emitting, without firing the stop hook. */
    public reset() {
        this._spawnEnabled = false
        this._spawnElapsed = 0
        this._primePending = false
        this._spawnDurationElapsed = 0
        this._startDelayElapsed = 0
        this._repeatIntervalElapsed = 0
        this._exhausted = false
        // A fresh session has no cycle of the machine's to reopen.
        this._closedByCycle = false
        this._hasArmedACycle = false
        this._armedEmpty = false
        this.resetRepeatsRemaining()
    }

    protected _spawn(elapsedSec: number) {
        if (!this.spawn) return

        if (this._spawnCount > 0) {
            for (let i = 0; i < this._spawnCount; i++) this._hooks.spawnParticle()
            return
        }

        // No rate, nothing to accumulate: a Linked rate at 0 that rises later
        // starts from an empty accumulator, not with the backlog of the wait.
        if (!this._hasRate) return
        if (this._primePending) {
            this._primePending = false
            this._spawnElapsed = this._spawnInterval
        }

        this._spawnElapsed += elapsedSec
        let iterations = 0
        const maxSpawnsThisFrame = Math.min(Math.ceil(elapsedSec / this._spawnInterval), MAX_SPAWNS_PER_FRAME)

        while (this._spawnInterval > 0 && this._spawnElapsed >= this._spawnInterval) {
            this._hooks.spawnParticle()
            this._spawnElapsed -= this._spawnInterval
            iterations += 1
            if (iterations > maxSpawnsThisFrame) break
        }
    }
}
