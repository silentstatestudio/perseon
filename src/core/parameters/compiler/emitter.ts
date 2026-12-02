import type {
    CompiledEmitterParameters,
    EmitterSetterOptions,
    ParameterLinkRelation,
    EmitterOptions,
    RandomListSlotAllocator,
    RandomValueRange,
    SpawnNumber,
} from '../../types'
import { groupEmitterEventNamesByTrigger } from '../../events'
import { ParameterTypeChecker } from '../ParameterTypeChecker'
import { nearestWhole, wholeRangeSampler } from '../customValues'
import { WHOLE_NUMBER_FIELDS } from '../parametersDefinitions'
import { compileNonLinkedSpawnNumber, compileScopeLinkedParameter } from './modifiers'
import { NO_SOURCES, type LinkedSources } from '../sourceAccessors'
import type { EmitterNumberField } from '../../simulation/Emitter'

/**
 * The draw of a Range of a field that counts whole things (`WHOLE_NUMBER_FIELDS`): a whole number, uniform
 * from `min` to `max` both included, or shaped by its `distribution` (`wholeRangeSampler`, as a `'discrete'`
 * parameter draws). It asks the generator for what the continuous draw asks: one number, or none when the
 * bounds are the same. Its bounds are whole numbers: the load and `set` refuse any other. `undefined` for
 * anything else.
 */
const wholeCountDraw = (name: EmitterNumberField, value: SpawnNumber) => {
    if (!WHOLE_NUMBER_FIELDS.has(name) || !ParameterTypeChecker.isRandomValueRange(value)) return undefined
    return wholeRangeSampler(value as RandomValueRange)
}

/**
 * Compile one emitter node into the stage it belongs to.
 * Every value lands in `baseGroup`, Linked included: there it is evaluated
 * after the locals it may read. With `tick`, a Linked
 * one is evaluated on every tick instead, before the scheduler.
 */
export function compileEmitterNumberParameter(
    name: EmitterNumberField,
    value: SpawnNumber,
    setters: CompiledEmitterParameters,
    baseGroup: 'onStartSetters' | 'onEmitSetters',
    slots: RandomListSlotAllocator,
    sources: LinkedSources,
    tick: boolean = false,
): void {
    if (ParameterTypeChecker.isParameterLinkRelation(value)) {
        const linkedParameterFunction = compileScopeLinkedParameter(value as ParameterLinkRelation, sources)
        // A Linked count gives the whole number nearest to what its curve gives: 18.3 is 18, 18.5 is 19.
        const evaluate = WHOLE_NUMBER_FIELDS.has(name)
            ? (options: EmitterSetterOptions) => {
                  options.emitter.writeValue(name, nearestWhole(linkedParameterFunction(options.emitter)))
              }
            : (options: EmitterSetterOptions) => {
                  options.emitter.writeValue(name, linkedParameterFunction(options.emitter))
              }
        if (tick) setters.onUpdateSetters.push(evaluate)
        else setters[baseGroup].push(evaluate)
    } else {
        const compiledValue = wholeCountDraw(name, value) ?? compileNonLinkedSpawnNumber(value, slots, name)
        if (typeof compiledValue === 'function') {
            setters[baseGroup].push(({ emitter, rng, listState }) => {
                emitter.writeValue(name, compiledValue(rng, listState))
            })
            return
        }
        // A Fixed one writes the value a `set` from Fixed to Fixed put in its place, if any (`setFixedValue`).
        const write = ({ emitter }: EmitterSetterOptions) => emitter.writeFixedValue(name, compiledValue)
        setters[baseGroup].push(write)
        // One read in the tick is in force from the session on, before any cycle is armed: it draws nothing.
        if (tick) setters.onStartSetters.push(write)
    }
}

export function compileEmitterParameters(
    options: EmitterOptions,
    slots: RandomListSlotAllocator,
    sources: LinkedSources = NO_SOURCES,
): CompiledEmitterParameters {
    // The key of each list memory, for an instance that rebuilds these parameters (`Emitter.usePrograms`).
    slots.listKeys ??= []
    const setters: CompiledEmitterParameters = {
        onStartSetters: [],
        onEmitSetters: [],
        onUpdateSetters: [],
        linkedRate: false,
        listKeys: slots.listKeys,
        events: groupEmitterEventNamesByTrigger(options.eventBindings),
    }

    if (options.emission !== undefined) {
        if (options.emission.duration !== undefined) {
            compileEmitterNumberParameter(
                'spawnDuration',
                options.emission.duration,
                setters,
                'onEmitSetters',
                slots,
                sources,
                true,
            )
        }
        if (options.emission.rate !== undefined) {
            compileEmitterNumberParameter(
                'spawnRate',
                options.emission.rate,
                setters,
                'onEmitSetters',
                slots,
                sources,
                true,
            )
            setters.linkedRate = ParameterTypeChecker.isParameterLinkRelation(options.emission.rate)
        }
        if (options.emission.count !== undefined) {
            compileEmitterNumberParameter(
                'spawnCount',
                options.emission.count,
                setters,
                'onEmitSetters',
                slots,
                sources,
            )
        }
    }

    if (options.initialState !== undefined) {
        if (options.initialState.simulateTime !== undefined) {
            compileEmitterNumberParameter(
                'simulateTime',
                options.initialState.simulateTime,
                setters,
                'onStartSetters',
                slots,
                sources,
            )
        }
        if (options.initialState.ensureAliveCount !== undefined) {
            compileEmitterNumberParameter(
                'ensureAliveCount',
                options.initialState.ensureAliveCount,
                setters,
                'onStartSetters',
                slots,
                sources,
            )
        }
    }

    if (options.playback !== undefined) {
        if (options.playback.startDelay !== undefined) {
            compileEmitterNumberParameter(
                'startDelay',
                options.playback.startDelay,
                setters,
                'onStartSetters',
                slots,
                sources,
            )
        }
        if (options.playback.interval !== undefined) {
            compileEmitterNumberParameter(
                'repeatInterval',
                options.playback.interval,
                setters,
                'onEmitSetters',
                slots,
                sources,
            )
        }
        if (options.playback.repeat !== undefined) {
            compileEmitterNumberParameter('repeat', options.playback.repeat, setters, 'onStartSetters', slots, sources)
        }
    }

    return setters
}
