/**
 * Seeded Random Number Generator using xorshift128 algorithm.
 * Provides deterministic pseudo-random number generation for reproducible particle effects.
 *
 * @see https://en.wikipedia.org/wiki/Xorshift
 */
export class SeededRNG {
    protected _state: Uint32Array

    /**
     * Creates a new SeededRNG instance.
     * @param seed - Initial seed value. If not provided, uses a non-deterministic seed.
     */
    constructor(seed?: number) {
        this._state = new Uint32Array(4)
        this._expandSeed(seed ?? SeededRNG.createRandomSeed())
    }

    /**
     * Generates the next random number in the sequence using xorshift128.
     * @returns A random number between 0 (inclusive) and 1 (exclusive)
     */
    public next(): number {
        // xorshift128 algorithm
        let t = this._state[3]
        const s = this._state[0]

        this._state[3] = this._state[2]
        this._state[2] = this._state[1]
        this._state[1] = s

        t ^= t << 11
        t ^= t >>> 8
        t ^= s ^ (s >>> 19)
        this._state[0] = t

        // Convert to 0-1 range (divide by 2^32)
        return (t >>> 0) / 0x100000000
    }

    /**
     * Generates a random integer in the range [min, max)
     * @param min - Minimum value (inclusive)
     * @param max - Maximum value (exclusive)
     * @returns Random integer
     */
    public nextInt(min: number, max: number): number {
        return Math.floor(this.next() * (max - min)) + min
    }

    /**
     * Generates a random number in the range [min, max)
     * @param min - Minimum value (inclusive)
     * @param max - Maximum value (exclusive)
     * @returns Random number
     */
    public nextRange(min: number, max: number): number {
        return this.next() * (max - min) + min
    }

    /**
     * Resets the RNG state to a new seed
     * @param seed - New seed value
     */
    public reseed(seed: number): void {
        this._expandSeed(seed)
    }

    /**
     * Gets a copy of the current state for serialization or checkpointing
     */
    public getState(): Uint32Array {
        return new Uint32Array(this._state)
    }

    /**
     * Restores the RNG to a previously saved state
     */
    public setState(state: Uint32Array): void {
        if (state.length !== 4) {
            throw new Error('Invalid state array length. Expected 4 elements.')
        }
        this._state.set(state)
    }

    public static createRandomSeed(): number {
        return ((Date.now() >>> 0) ^ Math.floor(Math.random() * 0x100000000)) >>> 0
    }

    /**
     * A child seed derived from a parent one and a key: the same pair always
     * yields the same number, and two different keys yield unrelated streams.
     *
     * This is what lets an animation seed reproduce while each emitter still gets its
     * own randomness — sharing the parent seed verbatim would give siblings
     * identical streams, which reads as an obvious visual correlation.
     */
    public static deriveSeed(seed: number, key: string): number {
        // FNV-1a over the key, then one SplitMix32 round mixing it with the seed.
        let hash = 0x811c9dc5
        for (let index = 0; index < key.length; index++) {
            hash = Math.imul(hash ^ key.charCodeAt(index), 0x01000193) >>> 0
        }
        return mixSeed32(((seed >>> 0) + Math.imul(hash, 0x9e3779b9)) >>> 0)
    }

    /** Expand a single seed into the four state words (SplitMix32). */
    protected _expandSeed(seed: number): void {
        let state = seed >>> 0
        for (let i = 0; i < 4; i++) {
            state = (state + 0x9e3779b9) >>> 0
            this._state[i] = mixSeed32(state)
        }

        // Ensure state is never all zeros (would cause xorshift to fail)
        if (this._state[0] === 0 && this._state[1] === 0 && this._state[2] === 0 && this._state[3] === 0) {
            this._state[0] = 1
        }
    }
}

/**
 * The seed of entry `index` of a stream of seeds: one SplitMix32 round over
 * `base` plus `index` times the golden ratio. It allocates nothing.
 *
 * The round matters. Seeding with `base + index · 0x9e3779b9` directly would
 * hand neighbouring entries generators whose four state words are the same
 * words shifted by one place (`SeededRNG` expands a seed by that very step), so
 * the draws of entry `index + 1` would follow from those of entry `index`.
 *
 * The index is taken in 32 bits: entry 2^32 gets the seed of entry 0, and the
 * stream starts over.
 */
export function streamSeed(base: number, index: number): number {
    return mixSeed32(((base >>> 0) + Math.imul(index, 0x9e3779b9)) >>> 0)
}

/**
 * The SplitMix32 finalizer, shared by seed expansion and seed derivation. The
 * lattice of the `'noise'` modulator (`parameters/noiseModulator.ts`) writes it
 * out in int32, bit for bit the same.
 */
export function mixSeed32(value: number): number {
    let z = value >>> 0
    z = (z ^ (z >>> 16)) >>> 0
    z = Math.imul(z, 0x85ebca6b) >>> 0
    z = (z ^ (z >>> 13)) >>> 0
    z = Math.imul(z, 0xc2b2ae35) >>> 0
    return (z ^ (z >>> 16)) >>> 0
}
