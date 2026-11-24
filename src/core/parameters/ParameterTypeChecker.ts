/**
 * Type guards for parameter definitions. Used at runtime to discriminate the
 * union variants of SpawnNumber / SpawnPoint / SpawnVector / SpawnPosition.
 *
 * Naming note: `isPointValue` / `isVectorValue` also act as the structural
 * discriminator for the "Separated" variants `{x: SpawnNumber, y: SpawnNumber}`
 * and `{angle: SpawnNumber, magnitude: SpawnNumber}` — those unions have the
 * same object shape at runtime, since `SpawnNumber` extends `number`.
 */
export class ParameterTypeChecker {
    /** Whether `object` is a non-null object (arrays included). */
    public static isObject(object: unknown): boolean {
        return typeof object === 'object' && object !== null
    }

    /** Whether `object` has exactly the keys `x` and `y`: a point, or the separated form of a number pair. */
    public static isPointValue(object: unknown): boolean {
        return (
            this.isObject(object) &&
            'x' in (object as object) &&
            'y' in (object as object) &&
            Object.keys(object as object).length === 2
        )
    }

    /** Whether `object` has exactly the keys `angle` and `magnitude`: a vector in polar form. */
    public static isVectorValue(object: unknown): boolean {
        return (
            this.isObject(object) &&
            'angle' in (object as object) &&
            'magnitude' in (object as object) &&
            Object.keys(object as object).length === 2
        )
    }

    /** Whether `object` has `min` and `max` keys (extra keys are allowed): a random range. */
    public static isRandomValueRange(object: unknown): boolean {
        return (
            this.isObject(object) &&
            'min' in (object as object) &&
            'max' in (object as object) &&
            Object.keys(object as object).length >= 2
        )
    }

    /** Whether `object` has `center`, `width` and `height`: a rectangle area. */
    public static isRectangleArea(object: unknown): boolean {
        return (
            this.isObject(object) &&
            'center' in (object as object) &&
            'width' in (object as object) &&
            'height' in (object as object)
        )
    }

    /** Whether `object` has `center` and `radius`. Also true for a capsule, so test `isCapsuleArea` first. */
    public static isCircleArea(object: unknown): boolean {
        return this.isObject(object) && 'center' in (object as object) && 'radius' in (object as object)
    }

    /** Whether `object` has `center`, `innerRadius` and `outerRadius`: a ring area. */
    public static isRingArea(object: unknown): boolean {
        return (
            this.isObject(object) &&
            'center' in (object as object) &&
            'innerRadius' in (object as object) &&
            'outerRadius' in (object as object)
        )
    }

    /** Whether `object` has `center`, `radius` and `length`: a capsule area. */
    public static isCapsuleArea(object: unknown): boolean {
        return (
            this.isObject(object) &&
            'center' in (object as object) &&
            'radius' in (object as object) &&
            'length' in (object as object)
        )
    }

    /** Whether `object` has a `points` array: a polygon area. */
    public static isPolygonArea(object: unknown): boolean {
        return (
            this.isObject(object) &&
            'points' in (object as object) &&
            Array.isArray((object as { points: unknown }).points)
        )
    }

    /** Whether `object` has a `values` array: a weighted list of values to pick from. */
    public static isRandomValueList(object: unknown): boolean {
        return (
            this.isObject(object) &&
            'values' in (object as object) &&
            Array.isArray((object as { values: unknown }).values)
        )
    }

    /** Whether `object` has `sourceParameterId` and `transferFunction`: a value linked to another parameter. */
    public static isParameterLinkRelation(object: unknown): boolean {
        return (
            this.isObject(object) &&
            'sourceParameterId' in (object as object) &&
            'transferFunction' in (object as object)
        )
    }

    /** Whether `object` has a `stops` array: a color gradient. Also true for a `ColorRandomRange`, so test `isColorRandomRange` first. */
    public static isColorGradientDefinition(object: unknown): boolean {
        return (
            this.isObject(object) &&
            'stops' in (object as object) &&
            Array.isArray((object as { stops: unknown }).stops)
        )
    }

    /**
     * A spawn-time random pick over a gradient: has `stops` but NO
     * `sourceParameterId` (the discriminator vs `ColorGradientDefinition`, which
     * always carries a source it re-samples every frame). Must be tested BEFORE
     * `isColorGradientDefinition` since both shapes carry `stops`.
     */
    public static isColorRandomRange(object: unknown): boolean {
        return this.isColorGradientDefinition(object) && !('sourceParameterId' in (object as object))
    }

    /**
     * A numeric value wrapped with a modifier stack: `{ base, modifiers[] }`.
     * Detected before the bare-SpawnNumber variants so the compiler can peel the
     * wrapper off and compile the base + stack.
     */
    public static isModulatedValue(object: unknown): boolean {
        return (
            this.isObject(object) &&
            'base' in (object as object) &&
            'modifiers' in (object as object) &&
            Array.isArray((object as { modifiers: unknown }).modifiers)
        )
    }

    /** Whether `value` is a number strictly greater than zero. */
    public static isPositiveNumber(value: unknown): boolean {
        return typeof value === 'number' && value > 0
    }

    /** Whether `object` has a `textures` array: a sprite animation definition. */
    public static isSpriteAnimationOptions(object: unknown): boolean {
        return (
            this.isObject(object) &&
            'textures' in (object as object) &&
            Array.isArray((object as { textures: unknown }).textures)
        )
    }

    /**
     * Recognises any variant of SpawnNumber: plain number, RandomValueRange,
     * RandomValueList<number>, or ParameterLinkRelation. Used by Scale's dual
     * `SpawnNumber | SpawnPoint` discrimination — must NOT match
     * `{x, y}` (Separated point) nor `RandomValueList<PointValue>`.
     */
    public static isSpawnNumber(value: unknown): boolean {
        if (typeof value === 'number') return true
        if (!this.isObject(value)) return false
        // A modulated number is still a (uniform) number: peel the wrapper and
        // decide on its base, so Scale's SpawnNumber|SpawnPoint split is correct.
        if (this.isModulatedValue(value)) return this.isSpawnNumber((value as { base: unknown }).base)
        if (this.isRandomValueRange(value)) return true
        if (this.isParameterLinkRelation(value)) return true
        if (this.isRandomValueList(value)) {
            const list = value as { values: { value: unknown }[] }
            return list.values.length === 0 || typeof list.values[0].value === 'number'
        }
        return false
    }
}
