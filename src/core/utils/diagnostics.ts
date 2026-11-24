import { PerseonConfigError } from './PerseonConfigError'

/**
 * What a recoverable misuse does (`PerseonOptions.diagnostics`):
 * `'warn'` prints it once, `'throw'` turns it into an error, `'silent'` drops it.
 */
export type DiagnosticsPolicy = 'warn' | 'throw' | 'silent'

/**
 * The channel recoverable misuses are reported through: a source that resolves
 * to nothing, a pool capacity cut down… Every message carries the `Perseon - `
 * prefix the library's other warnings use.
 */
export interface Diagnostics {
    readonly policy: DiagnosticsPolicy
    /**
     * Reports `message` under `key`. With `'warn'` only the first report of each
     * key prints, so a misuse met on every playback or every frame is told once.
     * With `'throw'` every report throws: an error is not something to tell once.
     * A report about a place in a config (a number `set` clipped) passes `path`,
     * and then what it throws is a `PerseonConfigError` with it; any other, an
     * `Error` (a stale handle is a misuse, not a config).
     */
    warnOnce(key: string, message: string, path?: string): void
}

/**
 * A channel with its own memory of what it already told. One per animation
 * (it travels with the compilation), so nothing is shared between animations
 * nor kept in module state. The policy is the integration's
 * (`PerseonOptions.diagnostics`); an animation built on its own uses the default.
 */
export const createDiagnostics = (policy: DiagnosticsPolicy = 'warn'): Diagnostics => {
    const told = new Set<string>()
    return {
        policy,
        warnOnce(key: string, message: string, path?: string) {
            if (policy === 'silent') return
            const text = `Perseon - ${message}`
            if (policy === 'throw') throw path === undefined ? new Error(text) : new PerseonConfigError(text, path)
            if (told.has(key)) return
            told.add(key)
            console.warn(text)
        },
    }
}
