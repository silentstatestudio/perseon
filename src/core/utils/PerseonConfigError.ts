/**
 * A configuration Perseon refuses: what the load asserts
 * throw on a config they reject, and what `set` throws on a node config. The
 * message says what is wrong and, where there are any, the valid alternatives;
 * `path` says where, as the message names it (`'regions.water.area'`,
 * `"ParticleAnimationOptions.localParameters['a']"`), so a caller can tell the
 * node apart without parsing the text.
 */
export class PerseonConfigError extends Error {
    /** Where the config failed: the node, or the field inside it. */
    public readonly path: string

    /** Creates the error. `message` says what is wrong, `path` where, and `options` is the standard `ErrorOptions` (for instance a `cause`). */
    constructor(message: string, path: string, options?: ErrorOptions) {
        super(message, options)
        this.name = 'PerseonConfigError'
        this.path = path
    }
}
