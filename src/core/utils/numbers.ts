/**
 * Clamps a value between a minimum and maximum value.
 * @param value The value to clamp
 * @param min The minimum value allowed
 * @param max The maximum value allowed
 * @returns The clamped value
 */
export function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value))
}

/**
 * Clamps a value by its maximum absolute value.
 * @param value The value to clamp
 * @param maxAbs The maximum absolute value allowed
 * @returns The clamped value
 */
export function clampAbs(value: number, maxAbs: number): number {
    if (maxAbs < 0) return value
    if (value > maxAbs) return maxAbs
    if (value < -maxAbs) return -maxAbs
    return value
}
