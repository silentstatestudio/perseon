import { Spritesheet } from 'pixi.js'

/** The parts of a `Spritesheet` that make its frames in batches: private in Pixi's types, the same on PixiJS 6, 7 and 8. */
interface BatchedParse {
    _frameKeys?: unknown
    _nextBatch?: unknown
    _processFrames?: unknown
    _processAnimations?: unknown
    _parseComplete?: unknown
}

/** Whether `sheet` makes its frames in batches the way `parseInOneTurn` expects. */
const parsesInBatches = (sheet: BatchedParse): boolean =>
    Array.isArray(sheet._frameKeys) &&
    typeof sheet._nextBatch === 'function' &&
    typeof sheet._processFrames === 'function' &&
    typeof sheet._processAnimations === 'function' &&
    typeof sheet._parseComplete === 'function'

/**
 * `sheet.parse()`, making every frame before it returns, on PixiJS 6 and 7. Above
 * `Spritesheet.BATCH_SIZE` frames, Pixi parses in batches over several timer ticks: meanwhile the
 * global texture cache would hold some frames of the sheet that the atlas takes out again only
 * once the parse is over, an id resolved in that window would stay memoized wrong, and an invalid
 * frame in a later batch would throw from a timer and leave the parse, and the atlas's load,
 * pending for ever. So this sheet, which the atlas built for this load and nobody else holds,
 * makes all its batches at once when Pixi asks it for the first one: a large sheet blocks the
 * thread once instead of a few times, and an invalid frame rejects the parse. The sheet gets
 * that behaviour only for the call: once `parse` returns it is the sheet Pixi made, and Pixi's
 * own `Spritesheet` and its static `BATCH_SIZE` are never written.
 *
 * When `BATCH_SIZE` is not a whole number of at least 1, or the sheet does not make its frames
 * the way PixiJS 6 to 8 do (a later release could rename those private methods), the sheet is
 * parsed as Pixi parses it, in its own batches, with what that implies for a large sheet.
 */
export const parseInOneTurn = (sheet: Spritesheet): Promise<unknown> => {
    const batched = sheet as unknown as BatchedParse
    const batchSize = Spritesheet.BATCH_SIZE
    if (!Number.isInteger(batchSize) || batchSize < 1 || !parsesInBatches(batched)) return sheet.parse()

    const { _frameKeys: frameKeys } = batched as { _frameKeys: unknown[] }
    const internals = batched as unknown as {
        _processFrames(initialFrameIndex: number): void
        _processAnimations(): void
        _parseComplete(): void
    }
    batched._nextBatch = () => {
        for (let start = 0; start < frameKeys.length; start += batchSize) internals._processFrames(start)
        internals._processAnimations()
        internals._parseComplete()
    }
    try {
        // Pixi calls `_nextBatch` while `parse` runs, so the whole parse is over when it returns.
        return sheet.parse()
    } finally {
        delete batched._nextBatch
    }
}
