import type { RandomListSlotAllocator, RandomListState, RandomValueList } from '../../types'
import type { SeededRNG } from '../../utils/SeededRNG'
import { ParameterSampler } from '../ParameterSampler'

/**
 * Compile one `RandomValueList` into a sampler.
 *
 * The sampler takes the owner's `RandomListState` rather than closing over
 * its own memory, which is what lets one compiled tree drive many playbacks:
 * the cursor of `ordered` and the bag of `shuffle` belong to the instance,
 * not to the compilation. `slots` hands out the index each list reads and
 * writes, unique within its owner.
 * @param node the path of the node the list is the value of, which keys its
 * memory with the list (`RandomListSlotAllocator.listKeys`).
 */
export function compileRandomValueList<T>(
    list: RandomValueList<T>,
    slots: RandomListSlotAllocator,
    node?: string,
): (rng: SeededRNG, state: RandomListState) => T {
    const cumulativeWeights = new Float32Array(list.values.length)
    // Only `ordered` and `shuffle` keep memory; `random` is weighted
    // sampling with no history, so it reserves nothing.
    const stateSlot = list.selectionMode === 'random' ? -1 : slots.listStateSlotCount++
    if (stateSlot >= 0 && slots.listKeys !== undefined) slots.listKeys[stateSlot] = { node, list }

    // Accumulated before the compiled object is built, so every branch gets
    // the real weights. Snapshotting a zero here and re-spreading it in one
    // branch left the other two carrying a `totalWeight` of 0 and an all-zero
    // `cumulativeWeights` — inert today, a divide-by-zero for whoever makes
    // shuffle weighted tomorrow.
    let totalWeight = 0
    for (let i = 0; i < list.values.length; i++) {
        totalWeight += list.values[i].weight ?? 1
        cumulativeWeights[i] = totalWeight
    }

    const compiled = { ...(list as RandomValueList<T>), stateSlot, cumulativeWeights, totalWeight }

    if (list.selectionMode === 'random') {
        // Weighted sampling with no history: it ignores the state argument.
        return ParameterSampler.randomItemFromRandomList(compiled)
    }

    if (list.selectionMode === 'shuffle') {
        return ParameterSampler.randomItemFromShuffledList(compiled)
    }

    return (_rng, state) => ParameterSampler.itemFromOrderedList(compiled, state)
}
