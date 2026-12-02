import { MAX_PARAMETER_VALUE } from '../parameters/parametersDefinitions'
import { sanitizeEmitterParameter } from '../parameters/parameterValidation'
import { TIME_TOLERANCE_SECONDS } from './warmUpStep'

/**
 * What the scheduler needs from its emitter. Kept as callbacks so the state
 * machine owns no particle, no RNG and no event bus.
 */
export interface EmissionSchedulerHooks {
    /**
     * Spawn one particle, born `birthAge` seconds before the end of the step
     * being advanced. The age is always in (0, step]: never 0, never longer
     * than the step. The births of a step arrive in the order of their
     * instants, so their ages never grow.
     */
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

/**
 * Upper bound on the births of a single simulation step, however long the step
 * was, a burst's included: a burst of more than this in one step is cut too.
 * What does not fit is dropped.
 */
const MAX_SPAWNS_PER_FRAME = 50000

/**
 * Upper bound on the cycles that open in a single step. Past it the rest of
 * the step is dropped: the next step goes on from there, with no backlog.
 */
const MAX_CYCLES_PER_STEP = 1000

/**
 * How close, in seconds and in fractions of a birth, two instants have to be
 * to count as the same one. The step lengths add up in floating point, so a
 * second at 100 a second would otherwise end a hair before its hundredth
 * birth, or a hair after it, depending on how it was cut into steps.
 */
const TOLERANCE = TIME_TOLERANCE_SECONDS

/**
 * The shortest age, in seconds, a birth is handed out with. A birth whose
 * instant falls a hair past the end of the step (a duration that ends within
 * the tolerance after it) would otherwise come out with an age of 0 or less;
 * it is born with this age instead, which puts it at most a nanosecond off.
 */
const MIN_BIRTH_AGE = TOLERANCE

/**
 * The emitter's emission state machine: start delay → emit → duration → gap →
 * repeat. It owns every timing accumulator and decides when particles are born;
 * what a particle *is* belongs to the emitter.
 *
 * Two emission shapes share the machine:
 *   - burst (`spawnCount > 0`): `spawnCount` particles at the instant the cycle
 *     starts, which ends it.
 *   - rate (`spawnRate > 0`): one particle every `1 / spawnRate` seconds from
 *     the instant the cycle starts, for `spawnDuration` seconds (or forever
 *     when the duration is 0): a cycle of duration D at rate R gives D·R.
 * Either shape repeats `repeat` times with `repeatInterval` seconds in between.
 *
 * Every instant is one of the emitter's own time, whatever steps it is
 * advanced by: the same declaration fed at 30, 60 or 144 steps a second, or in
 * irregular steps, gives the same births at the same instants. A cycle with
 * no length at all (a burst with no gap) is the one exception: it can only
 * open once a step, or it would never leave the step.
 *
 * Nothing is born at the very end of a step: an instant that falls on it
 * (within the tolerance) belongs to the next step, where it is its start. So
 * every birth has an age in (0, step], and every particle has gone through
 * its first update by the time it is drawn.
 */
export class EmissionScheduler {
    protected _hooks: EmissionSchedulerHooks

    protected _spawnRate: number = 0
    protected _spawnCount: number = 0
    protected _spawnDuration: number = 0
    protected _startDelay: number = 0
    protected _repeat: number = -1
    protected _repeatInterval: number = 0

    protected _spawnEnabled: boolean = false
    /**
     * Where the rate stands between two births, in births: 0 just after one,
     * 1 when the next is due. A cycle arms with 1, so its first particle is
     * born at the instant it starts. Counted in births rather than seconds, a
     * rate that changes keeps its place between two births, and a rate of 0
     * holds it without piling up a backlog.
     */
    protected _phase: number = 0
    /** Seconds into the duration of the cycle in course or, once the machine closed it, into the gap that follows. */
    protected _cycleElapsed: number = 0
    /** Seconds of the start delay spent in this session. */
    protected _startDelayElapsed: number = 0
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
     * The age of the birth `spawnParticle` is handing out, in seconds: what is
     * left of the step after its instant. Always in (0, step]: a birth that
     * would come out a hair beyond either end (the tolerance of the instants)
     * is held to it. Not state: written just before each birth, and read by
     * the emitter there rather than passed, because a decimal number handed to
     * a call is boxed.
     */
    public birthAge: number = 0
    /**
     * Counts every change of the emission state (a cycle opened or closed, a
     * reset). A birth's listener can change it from inside `advance`; the
     * births that were left of the stretch are not born then.
     */
    protected _epoch: number = 0

    constructor(hooks: EmissionSchedulerHooks) {
        this._hooks = hooks
    }

    public set spawnRate(value: number) {
        this._spawnRate = sanitizeEmitterParameter('spawnRate', value)
    }
    public get spawnRate(): number {
        return this._spawnRate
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
     * re-sampled, the first particle is due at once (it is born at the start
     * of the next step, or as soon as the start delay is over or the rate is
     * above 0), and the duration counter restarts.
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
        this._epoch++
        this._closedByCycle = false
        this._hooks.onEmissionArming()
        // A newly armed cycle is a cycle that has not run out.
        this._exhausted = false
        this._hasArmedACycle = true
        this._armedEmpty = !this._canEverEmit
        this._phase = 1
        this._cycleElapsed = 0
        // Fired after the burst is fully armed, so a listener reading spawnRate
        // or an emitter-scope custom param sees this cycle's values.
        this._hooks.onEmissionStarted()
    }

    /** Stop emitting. The caller writes whatever else the stop means before this fires the hook. */
    protected _closeCycle() {
        this._spawnEnabled = false
        this._epoch++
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
     * Whether any cycle of this machine could produce a particle. A Linked rate
     * always could: its source may rise on any tick.
     */
    protected get _canEverEmit(): boolean {
        return this._spawnCount > 0 || this._spawnRate > 0 || this.linkedRate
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
     * Advance the machine by one step of `stepSec` seconds, walking it in
     * stretches: what is left of the start delay, then the cycle in course up
     * to the end of its duration, the gap after it up to the opening of the
     * next one, and so on until the step is spent. Every birth is handed to
     * `spawnParticle` with its age in `birthAge`, in the order of the instants; the cycle
     * hooks fire at their own instants, in between.
     *
     * The rate is read once per stretch and holds for all of it. A step gives
     * at most `MAX_SPAWNS_PER_FRAME` births and opens at most
     * `MAX_CYCLES_PER_STEP` cycles; what does not fit is dropped, not paid in
     * the steps that follow. Allocates nothing.
     */
    public advance(stepSec: number) {
        // What is left of the step, from the instant the machine is at to its end.
        let left = stepSec
        const delayLeft = this._startDelay - this._startDelayElapsed
        if (delayLeft > 0) {
            // A delay that ends with the step ends at the start of the next one.
            if (delayLeft >= left - TOLERANCE) {
                this._startDelayElapsed += left
                return
            }
            this._startDelayElapsed = this._startDelay
            left = left > delayLeft ? left - delayLeft : 0
        }

        let births = 0
        let cycles = 0
        for (;;) {
            if (this._spawnEnabled) {
                const count = this._spawnCount
                if (count > 0 || (this._armedEmpty && !this._canEverEmit)) {
                    // At the very end of the step: at the start of the next one.
                    if (left <= TOLERANCE) return
                    // A burst is born whole at the instant its cycle starts, which ends
                    // the cycle; a cycle armed unable to emit ends there too.
                    const room = Math.min(count, MAX_SPAWNS_PER_FRAME - births)
                    births += room
                    const epoch = this._epoch
                    for (let i = 0; i < room; i++) {
                        // Written before each birth: a birth's listener may advance the machine itself.
                        this.birthAge = left
                        this._hooks.spawnParticle()
                        // A listener of a birth closed or restarted it: the rest of the burst is not born.
                        if (this._epoch !== epoch) return
                    }
                    this._completeCycle()
                    // A listener of the stop opened it again: that cycle starts in the next
                    // step, or a gap in it would open it here over and over.
                    if (this._spawnEnabled) return
                    // With no gap either, the next cycle would open at this same instant
                    // forever: it opens in the next step.
                    if (this._repeatInterval <= TOLERANCE) return
                    continue
                }

                // A rate: births up to the end of the duration, or of the step.
                const duration = this._spawnDuration
                const toEnd = duration > 0 ? duration - this._cycleElapsed : Number.POSITIVE_INFINITY
                const ends = toEnd <= left + TOLERANCE
                const span = ends ? (toEnd > 0 ? toEnd : 0) : left
                const rate = this._spawnRate
                const start = this._phase
                let due = 0
                // A rate of 0 holds the phase where it is: the birth it was waiting for
                // comes out as soon as there is a rate again, and nothing more.
                if (rate > 0) {
                    const reached = start + span * rate
                    // The births are the whole numbers the phase reaches before the end of
                    // the stretch: one on the end of the duration is not of the cycle, one on
                    // the end of the step stays due, and is the first of the next step.
                    due = Math.ceil(reached - TOLERANCE) - 1
                    if (due < 0) due = 0
                    // Written before the births, which reach the host's listeners.
                    this._phase = reached - due
                }
                this._cycleElapsed += span
                const room = Math.min(due, MAX_SPAWNS_PER_FRAME - births)
                births += room
                const epoch = this._epoch
                for (let n = 0; n < room; n++) {
                    // Held to (0, left]: the tolerance of the phase can put an instant a hair
                    // before the stretch, and a duration that ends a hair after the step puts
                    // one past its end.
                    // Computed in the field itself: a local decimal number would be boxed at every birth.
                    this.birthAge = left - (n + 1 - start) / rate
                    if (this.birthAge < MIN_BIRTH_AGE) this.birthAge = MIN_BIRTH_AGE
                    if (this.birthAge > left) this.birthAge = left
                    this._hooks.spawnParticle()
                    // A listener of a birth closed or restarted it: the rest of the stretch is not born.
                    if (this._epoch !== epoch) return
                }
                if (!ends) return
                left = left > span ? left - span : 0
                this._completeCycle()
                // A listener of the stop opened it again: that cycle starts in the next step.
                if (this._spawnEnabled) return
                if (duration + this._repeatInterval <= TOLERANCE) return
                continue
            }

            // Only the gap after a cycle the machine closed re-arms: an emitter the
            // host closed, or never opened, keeps its repeats for when it opens.
            if (!this._closedByCycle || !this.hasFiniteEmissionCycle || this._repeatsRemaining <= 0) return
            const toOpen = this._repeatInterval - this._cycleElapsed
            // A cycle that would open with the end of the step opens at the start of the next one.
            if (toOpen >= left - TOLERANCE) {
                this._cycleElapsed += left
                return
            }
            if (cycles >= MAX_CYCLES_PER_STEP) {
                // The gap is over: the next cycle opens at the start of the next step.
                this._cycleElapsed = this._repeatInterval
                return
            }
            cycles += 1
            left = left > toOpen ? left - toOpen : 0
            // `repeat` at the ceiling means "forever": it spends nothing.
            if (this._repeat < MAX_PARAMETER_VALUE) this._repeatsRemaining -= 1
            this._openCycle()
        }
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
        this._cycleElapsed = 0
        if (this._repeatsRemaining <= 0) this._exhausted = true
        this._closeCycle()
    }

    public resetRepeatsRemaining() {
        this._repeatsRemaining = this._repeat
    }

    /** Clear every accumulator and stop emitting, without firing the stop hook. */
    public reset() {
        this._spawnEnabled = false
        this._epoch++
        this._phase = 0
        this._cycleElapsed = 0
        this._startDelayElapsed = 0
        this._exhausted = false
        // A fresh session has no cycle of the machine's to reopen.
        this._closedByCycle = false
        this._hasArmedACycle = false
        this._armedEmpty = false
        this.resetRepeatsRemaining()
    }
}
