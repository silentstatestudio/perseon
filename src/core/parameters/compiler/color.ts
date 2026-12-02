import type {
    ColorGradientDefinition,
    ColorRandomRange,
    ColorStop,
    CompiledParticleParameters,
    ParticleLayerOptions,
    RandomListSlotAllocator,
    RandomListState,
    RandomValueList,
    SpawnColor,
    ColorGradientSegment,
} from '../../types'
import type { SeededRNG } from '../../utils/SeededRNG'
import { ParameterSampler } from '../ParameterSampler'
import { ParameterTypeChecker } from '../ParameterTypeChecker'
import { compileRandomValueList } from './lists'
import { sourceIdOr, type ParticleEvaluator } from './modifiers'
import { compileParticleSource, type LinkedSources } from '../sourceAccessors'

export function compileColorValue(
    value: SpawnColor,
    slots: RandomListSlotAllocator,
    node?: string,
): ((rng: SeededRNG, state: RandomListState) => number) | number {
    if (ParameterTypeChecker.isRandomValueList(value)) {
        return compileRandomValueList(value as RandomValueList<number>, slots, node)
    }
    return value as number
}

/**
 * Precomputes the per-segment RGB deltas a gradient's `stops` interpolate
 * over. Shared by the frame-driven gradient (`_compileColorGradient`) and
 * the spawn-time random pick (`_compileColorRandomRange`).
 */
export function buildGradientSegments(stops: ColorStop[]): ColorGradientSegment[] {
    const segments: ColorGradientSegment[] = new Array(stops.length - 1)
    for (let i = 0; i < stops.length - 1; i++) {
        if (!stops[i] || !stops[i + 1] || stops[i].length < 2 || stops[i + 1].length < 2) {
            throw new Error(`Invalid color gradient stops at index ${i}`)
        }
        const startColor = stops[i][1]
        const endColor = stops[i + 1][1]
        const startR = (startColor >> 16) & 0xff
        const startG = (startColor >> 8) & 0xff
        const startB = startColor & 0xff
        segments[i] = {
            startPos: stops[i][0],
            endPos: stops[i + 1][0],
            range: stops[i + 1][0] - stops[i][0],
            startR,
            startG,
            startB,
            deltaR: ((endColor >> 16) & 0xff) - startR,
            deltaG: ((endColor >> 8) & 0xff) - startG,
            deltaB: (endColor & 0xff) - startB,
        }
    }
    return segments
}

export function compileColorGradient(gradient: ColorGradientDefinition, sources: LinkedSources): ParticleEvaluator {
    const stops = gradient.stops
    const minStop = stops[0]?.[0] ?? 0
    const maxStop = stops[stops.length - 1]?.[0] ?? 1
    const segments = buildGradientSegments(stops)

    // A source that is not a finite number falls back to the particle's life:
    // `NaN` stands for "not a number" so the check below catches both.
    const readSource = compileParticleSource(
        sourceIdOr(gradient.sourceParameterId, 'lifeProgress'),
        sources.declared,
        sources.diagnostics,
        NaN,
        sources.locals,
        sources.layout,
    )

    return (p, ctx) => {
        const sourceValue = readSource(p, ctx.emitter)
        const source = Number.isFinite(sourceValue) ? sourceValue : p.lifeProgress || 0
        // Comparisons, not `clamp`: its `Math.max` and `Math.min` made this read about twice as slow (measured).
        // The color is the same: the two differ only in the sign of a zero, which gives the same tint.
        const x = source <= minStop ? minStop : source >= maxStop ? maxStop : source
        return ParameterSampler.sampleColorFromGradient(segments, x)
    }
}

/**
 * Compiles a spawn-time random color pick over a gradient. A position
 * `x∈[0,1]` is drawn once per particle (biased by `distribution` if given,
 * uniform otherwise) and mapped through the gradient. The random-position
 * sampler is reused verbatim from the numeric random range machinery
 * (`randomValueFromRange` over [0,1]), which already builds the CDF.
 */
export function compileColorRandomRange(range: ColorRandomRange): (rng: SeededRNG) => number {
    const segments = buildGradientSegments(range.stops)
    // `randomValueFromRange` over [0, 1], written out: through a sampler of its own the position was boxed at
    // every birth as soon as one process drew colors from both kinds of range. The same draw and the same
    // number (`x · 1 + 0` is `x` for every draw, all of them in [0, 1]).
    const density = ParameterSampler.densityOf({ min: 0, max: 1, distribution: range.distribution })
    if (density === null) return (rng) => ParameterSampler.sampleColorFromGradient(segments, rng.next())

    const { xs, cdf } = density
    return (rng) =>
        ParameterSampler.sampleColorFromGradient(segments, ParameterSampler.sampleDensity(xs, cdf, rng.next()))
}

export function compileColor(options: ParticleLayerOptions, setters: CompiledParticleParameters) {
    if (!options.color || !ParameterTypeChecker.isObject(options.color)) return
    if (options.color.value === undefined) return

    const { onSpawnSetters, liveSetters } = setters

    if (ParameterTypeChecker.isColorRandomRange(options.color.value)) {
        const compiledColorPick = compileColorRandomRange(options.color.value as ColorRandomRange)
        onSpawnSetters.push((p, ctx) => {
            p.tint = compiledColorPick(ctx.rng)
        })
    } else if (ParameterTypeChecker.isColorGradientDefinition(options.color.value)) {
        const colorUpdateFunction = compileColorGradient(
            options.color.value as ColorGradientDefinition,
            setters.sources,
        )
        liveSetters.set('color.value', (p, ctx) => {
            p.tint = colorUpdateFunction(p, ctx)
        })
    } else {
        const compiledColorValue = compileColorValue(options.color.value, setters, 'color.value')
        if (typeof compiledColorValue === 'function') {
            onSpawnSetters.push((p, ctx) => {
                p.tint = compiledColorValue(ctx.rng, ctx.listState)
            })
        } else {
            onSpawnSetters.push((p) => {
                p.tint = compiledColorValue
            })
        }
    }
}
