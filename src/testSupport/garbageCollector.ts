import { runInNewContext } from 'node:vm'
import { setFlagsFromString } from 'node:v8'

let collector: (() => void) | undefined | null = null

/**
 * A full collection, or `undefined` when the runtime cannot give one. Node only
 * exposes `gc` under `--expose-gc`; the flag is switched on here, on the first
 * call and not on import, so a test file that imports this module never touches
 * the V8 flags unless it asks for a collection. A memory figure is never taken
 * without a collection behind it: the caller leaves it out.
 */
export const garbageCollector = (): (() => void) | undefined => {
    if (collector !== null) return collector
    let found = (globalThis as { gc?: unknown }).gc
    if (typeof found !== 'function') {
        try {
            setFlagsFromString('--expose-gc')
            found = runInNewContext('gc')
        } catch {
            found = undefined
        }
    }
    collector = typeof found === 'function' ? (found as () => void) : undefined
    return collector
}
