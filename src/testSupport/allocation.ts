import { describe, test } from 'vitest'
import { garbageCollector } from './garbageCollector'

/**
 * The major version of Node the byte limits of the allocation tests were measured on. How much a call
 * allocates depends on how many numbers the JavaScript engine boxes, and that changes from one major version
 * of Node to the next: the same code that grows the heap by 15 B a write on one version grows it by 47 B on
 * another. The limits are not loosened for the other versions; those tests are skipped there, because their
 * figure would not mean anything. When the version used for development changes, measure the limits again and
 * raise this constant.
 */
export const CALIBRATED_NODE_MAJOR = 26

/** Whether the allocation tests run: only on the major version of Node their limits were measured on. */
export const allocationChecksRun = Number(process.versions.node.split('.')[0]) === CALIBRATED_NODE_MAJOR

const WARNED = Symbol.for('perseon.allocationChecksSkipped')

/** Leaves one line in the output, once per process, saying that the allocation tests were skipped and why. */
const warnSkipped = (): void => {
    const flags = globalThis as { [WARNED]?: boolean }
    if (flags[WARNED]) return
    flags[WARNED] = true
    console.warn(
        `Allocation tests skipped: their limits are calibrated for Node ${CALIBRATED_NODE_MAJOR} and this is Node ${process.versions.node}.`,
    )
}

/**
 * A `describe` for tests that measure how much memory an operation allocates. It runs only on the major version
 * of Node the limits were calibrated for (`CALIBRATED_NODE_MAJOR`); anywhere else it is skipped and says so once.
 */
export const describeAllocation = (name: string, factory: () => void): void => {
    if (!allocationChecksRun) warnSkipped()
    describe.skipIf(!allocationChecksRun)(name, factory)
}

/** The same as `describeAllocation`, for a single test inside a `describe` that also holds tests of something else. */
export const testAllocation = (name: string, body: () => void): void => {
    if (!allocationChecksRun) warnSkipped()
    test.skipIf(!allocationChecksRun)(name, body)
}

/**
 * Bytes the heap grew by while `run` ran, from a collected heap. Without the collection a scavenge can fall
 * inside the round and move its figure either way, and the first rounds of a cold path read high.
 */
export const heapGrowth = (run: () => void): number => {
    // Asked for here and not on import, so a skipped file never touches the V8 flags.
    garbageCollector()?.()
    const before = process.memoryUsage().heapUsed
    run()
    return process.memoryUsage().heapUsed - before
}

/** Rounds measured once the path is warm. */
const ROUNDS = 7
const QUIET = 4
const MIN_WARM_ROUNDS = 8
const MAX_WARM_ROUNDS = 300

/** `ROUNDS` measurements of `run`, in a row. */
export const rounds = (run: () => void): number[] => Array.from({ length: ROUNDS }, () => heapGrowth(run))

/** The middle value of `values`. */
export const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

/**
 * The median round of `write`, once the engine has settled it. Until the optimizing compiler has compiled the
 * path, the unoptimized code boxes more than the compiled one keeps (about twice the floor, right at the bound
 * of a fraction case), and a slow or busy machine gets there later. So it warms until `QUIET` rounds in a row
 * come in under `limit`, and never fewer than `MIN_WARM_ROUNDS`: the cold rounds can sit just under the limit
 * too, and a short streak of them must not end the warm-up. If `MAX_WARM_ROUNDS` go by without the streak,
 * it measures anyway and the assertion fails: a path that allocates per call never gets quiet.
 */
export const settledGrowth = (write: () => void, limit: number): number => {
    let quiet = 0
    for (let warm = 0; warm < MAX_WARM_ROUNDS && (warm < MIN_WARM_ROUNDS || quiet < QUIET); warm++) {
        quiet = heapGrowth(write) < limit ? quiet + 1 : 0
    }
    return median(rounds(write))
}
