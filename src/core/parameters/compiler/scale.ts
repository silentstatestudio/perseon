import type {
    CompiledParticleParameters,
    ModulatableNumber,
    ParameterLinkRelation,
    ParticleLayerOptions,
    ParticleProgramContext,
    PointValue,
    RandomValueList,
    SpawnNumber,
    SpawnPoint,
} from '../../types'
import type { ParticleItem } from '../../simulation/ParticleItem'
import { clampAbs } from '../../utils'
import { ParameterTypeChecker } from '../ParameterTypeChecker'
import { sanitizeParticleParameter } from '../parameterValidation'
import { fieldWriter, type ParticleNumericField } from '../fieldWriters'
import { requireSlot, accumulatorNodeY } from '../programLayout'
import {
    compileComposedNumber,
    compileLinkedParameter,
    compileModulatedNumber,
    compileNonLinkedSpawnNumber,
    compileScalarLevel,
    compileSpawnNumberToParticleField,
    isDynamicNumber,
    MODULATED_CLAMPED_FIELDS,
    resolveModulated,
    type ComposedScalar,
} from './modifiers'
import { compileRandomValueList } from './lists'

/**
 * Compiles a SpawnPoint union into setters writing per-axis values on the particle.
 * Handles RandomValueList<PointValue> and Separated {x, y}. Each x/y component is
 * compiled independently (so x may be linked while y is range, etc.).
 *
 * Returns true if any compiled component is linked.
 */
export function compileSpawnPointToParticle(
    value: SpawnPoint,
    xField: ParticleNumericField,
    yField: ParticleNumericField,
    node: string,
    setters: CompiledParticleParameters,
): boolean {
    if (ParameterTypeChecker.isRandomValueList(value)) {
        const gen = compileRandomValueList<PointValue>(value as RandomValueList<PointValue>, setters, node)
        const writeX = fieldWriter(xField)
        const writeY = fieldWriter(yField)
        setters.onSpawnSetters.push((p, ctx) => {
            const point = gen(ctx.rng, ctx.listState)
            writeX(p, point.x)
            writeY(p, point.y)
        })
        return false
    }
    const sep = value as { x: ModulatableNumber; y: ModulatableNumber }
    compileSpawnNumberToParticleField(sep.x, xField, `${node}.x`, setters)
    compileSpawnNumberToParticleField(sep.y, yField, `${node}.y`, setters)
    return isDynamicNumber(sep.x) || isDynamicNumber(sep.y)
}

/**
 * Compiles Scale's dual `SpawnNumber | SpawnPoint`. SpawnNumber → uniform scalar
 * applied to both axes; SpawnPoint → independent x/y compilation.
 *
 * Returns true if the result is computed every frame.
 */
export function compileScaleValueToParticle(
    value: ModulatableNumber | SpawnPoint,
    xField: 'scaleX' | 'scaleVelocityX' | 'scaleAccelerationX',
    yField: 'scaleY' | 'scaleVelocityY' | 'scaleAccelerationY',
    node: string,
    setters: CompiledParticleParameters,
): boolean {
    if (ParameterTypeChecker.isSpawnNumber(value)) {
        const writeX = fieldWriter(xField)
        const writeY = fieldWriter(yField)
        const { base, modifiers } = resolveModulated(value as ModulatableNumber)
        if (modifiers) {
            // Uniform modulated scalar — one value drives both axes.
            const compiled = compileModulatedNumber(base, modifiers, node, setters)
            const evaluate = compiled.evaluate
            if (compiled.spawn) setters.onSpawnSetters.push(compiled.spawn)
            const clampField = MODULATED_CLAMPED_FIELDS.has(xField)
            setters.liveSetters.set(node, (p, _dt, ctx) => {
                const raw = evaluate(p, ctx)
                const s = clampField ? sanitizeParticleParameter(xField, raw) : raw
                writeX(p, s)
                writeY(p, s)
            })
            return true
        }
        value = base
        if (ParameterTypeChecker.isParameterLinkRelation(value)) {
            const linkedFunc = compileLinkedParameter(value as ParameterLinkRelation, setters.sources)
            setters.liveSetters.set(node, (p, _dt, ctx) => {
                const s = linkedFunc(p, ctx)
                writeX(p, s)
                writeY(p, s)
            })
            return true
        }
        const compiled = compileNonLinkedSpawnNumber(value as SpawnNumber, setters, node)
        setters.onSpawnSetters.push((p, ctx) => {
            const s = typeof compiled === 'function' ? compiled(ctx.rng, ctx.listState) : compiled
            writeX(p, s)
            writeY(p, s)
        })
        return false
    }
    return compileSpawnPointToParticle(value as SpawnPoint, xField, yField, node, setters)
}

/** The composed levels of a scale level, per axis; `null` on an axis that writes its field. */
interface ComposedScaleLevel {
    readonly x: ComposedScalar | null
    readonly y: ComposedScalar | null
}

/**
 * Compiles one scale level. A dynamic one with a level below composes over it,
 * per axis (`stack(base + accumulator)`): a uniform one with one base and
 * one accumulator per axis. Any other writes its fields as
 * `compileScaleValueToParticle` does, and gives `null`.
 */
function compileScaleLevel(
    value: ModulatableNumber | SpawnPoint,
    xField: 'scaleX' | 'scaleVelocityX',
    yField: 'scaleY' | 'scaleVelocityY',
    node: string,
    below: boolean,
    setters: CompiledParticleParameters,
): ComposedScaleLevel | null {
    if (!below || !isDynamicScaleValue(value)) {
        compileScaleValueToParticle(value, xField, yField, node, setters)
        return null
    }
    if (ParameterTypeChecker.isSpawnNumber(value)) {
        const accumulatorX = requireSlot(setters.layout, node, 'accumulator')
        const accumulatorY = requireSlot(setters.layout, accumulatorNodeY(node), 'accumulator')
        const level = compileComposedNumber(value as ModulatableNumber, node, [accumulatorX, accumulatorY], setters)
        return { x: { ...level, accumulator: accumulatorX }, y: { ...level, accumulator: accumulatorY } }
    }
    const separated = value as { x: ModulatableNumber; y: ModulatableNumber }
    return {
        x: compileScalarLevel(separated.x, xField, `${node}.x`, true, setters),
        y: compileScalarLevel(separated.y, yField, `${node}.y`, true, setters),
    }
}

/** Whether any axis of a scale level is recomputed every tick. */
function isDynamicScaleValue(value: ModulatableNumber | SpawnPoint): boolean {
    if (ParameterTypeChecker.isSpawnNumber(value)) return isDynamicNumber(value as ModulatableNumber)
    if (ParameterTypeChecker.isRandomValueList(value)) return false
    const { x, y } = value as { x: ModulatableNumber; y: ModulatableNumber }
    return isDynamicNumber(x) || isDynamicNumber(y)
}

/**
 * Scale: as rotation (`compileRotation`), on two axes, with the value kept
 * inside its domain.
 */
export function compileScale(options: ParticleLayerOptions, setters: CompiledParticleParameters) {
    const scale = options.scale
    if (!scale || !ParameterTypeChecker.isObject(scale)) return

    const { onUpdateSetters } = setters
    const hasVelocity = scale.velocity !== undefined
    const hasAcceleration = scale.acceleration !== undefined
    const integrates = hasVelocity || hasAcceleration

    const value =
        scale.value !== undefined
            ? compileScaleLevel(scale.value, 'scaleX', 'scaleY', 'scale.value', integrates, setters)
            : null
    // Live with nothing below: phase B writes it, and there is nothing to clamp or integrate.
    const valueIsLive = !integrates && scale.value !== undefined && isDynamicScaleValue(scale.value)
    const velocity =
        scale.velocity !== undefined
            ? compileScaleLevel(
                  scale.velocity,
                  'scaleVelocityX',
                  'scaleVelocityY',
                  'scale.velocity',
                  hasAcceleration,
                  setters,
              )
            : null
    if (scale.acceleration !== undefined) {
        compileScaleValueToParticle(
            scale.acceleration,
            'scaleAccelerationX',
            'scaleAccelerationY',
            'scale.acceleration',
            setters,
        )
    }

    if (hasAcceleration) {
        if (velocity === null) {
            onUpdateSetters.push((p, dt) => {
                p.scaleVelocityX += p.scaleAccelerationX * dt
                p.scaleVelocityY += p.scaleAccelerationY * dt
            })
        } else {
            const { x, y } = velocity
            onUpdateSetters.push((p, dt, ctx) => {
                if (x === null) p.scaleVelocityX += p.scaleAccelerationX * dt
                else {
                    p['mem'][x.accumulator] += p.scaleAccelerationX * dt
                    p.scaleVelocityX = x.compose(p, ctx, p['mem'][x.accumulator])
                }
                if (y === null) p.scaleVelocityY += p.scaleAccelerationY * dt
                else {
                    p['mem'][y.accumulator] += p.scaleAccelerationY * dt
                    p.scaleVelocityY = y.compose(p, ctx, p['mem'][y.accumulator])
                }
            })
        }
    }

    if (scale.maxVelocity !== undefined && !valueIsLive) {
        const max = scale.maxVelocity
        setters.onSpawnSetters.push((p) => {
            p.maxScaleVelocityX = max
            p.maxScaleVelocityY = max
        })
        // Without a stack the clamp corrects the accumulator, as it corrects the field of an axis that integrates in place.
        const correctX = velocity?.x?.stackless ? velocity.x.accumulator : -1
        const correctY = velocity?.y?.stackless ? velocity.y.accumulator : -1
        if (correctX === -1 && correctY === -1) {
            onUpdateSetters.push((p) => {
                p.scaleVelocityX = clampAbs(p.scaleVelocityX, p.maxScaleVelocityX)
                p.scaleVelocityY = clampAbs(p.scaleVelocityY, p.maxScaleVelocityY)
            })
        } else {
            onUpdateSetters.push((p) => {
                const clampedX = clampAbs(p.scaleVelocityX, p.maxScaleVelocityX)
                const clampedY = clampAbs(p.scaleVelocityY, p.maxScaleVelocityY)
                if (correctX !== -1) p['mem'][correctX] += clampedX - p.scaleVelocityX
                if (correctY !== -1) p['mem'][correctY] += clampedY - p.scaleVelocityY
                p.scaleVelocityX = clampedX
                p.scaleVelocityY = clampedY
            })
        }
    }

    if (integrates) {
        if (value === null) {
            onUpdateSetters.push((p, dt) => {
                p.scaleX += p.scaleVelocityX * dt
                p.scaleY += p.scaleVelocityY * dt
                p.scaleX = sanitizeParticleParameter('scaleX', p.scaleX)
                p.scaleY = sanitizeParticleParameter('scaleY', p.scaleY)
            })
        } else {
            const { x, y } = value
            onUpdateSetters.push((p, dt, ctx) => {
                p.scaleX =
                    x === null
                        ? sanitizeParticleParameter('scaleX', p.scaleX + p.scaleVelocityX * dt)
                        : composeScaleAxis(p, ctx, x, p.scaleVelocityX * dt, 'scaleX')
                p.scaleY =
                    y === null
                        ? sanitizeParticleParameter('scaleY', p.scaleY + p.scaleVelocityY * dt)
                        : composeScaleAxis(p, ctx, y, p.scaleVelocityY * dt, 'scaleY')
            })
        }
    }
}

/**
 * Adds `step` to the axis' accumulator and gives `stack(base + accumulator)`
 * inside the scale's domain. Without a stack the clamp corrects the
 * accumulator, as it corrects the field of an axis that integrates in place.
 */
function composeScaleAxis(
    p: ParticleItem,
    ctx: ParticleProgramContext,
    level: ComposedScalar,
    step: number,
    field: 'scaleX' | 'scaleY',
): number {
    const accumulator = level.accumulator
    p['mem'][accumulator] += step
    const raw = level.compose(p, ctx, p['mem'][accumulator])
    const value = sanitizeParticleParameter(field, raw)
    if (level.stackless) p['mem'][accumulator] += value - raw
    return value
}
