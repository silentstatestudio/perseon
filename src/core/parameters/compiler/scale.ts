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
import { ParameterTypeChecker } from '../ParameterTypeChecker'
import { particleParameterSanitizer } from '../parameterValidation'
import { fieldWriter, type ParticleNumericField } from '../fieldWriters'
import { requireSlot, accumulatorNodeY } from '../programLayout'
import {
    compileComposedNumber,
    compileLinkedParameter,
    compileModulatedNumber,
    compileScalarLevel,
    composeInto,
    compileSpawnDraw,
    compileSpawnNumberToParticleField,
    isDynamicNumber,
    MODULATED_CLAMPED_FIELDS,
    resolveModulated,
    spawnToFields,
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
            const sanitize = MODULATED_CLAMPED_FIELDS.has(xField) ? particleParameterSanitizer(xField) : null
            setters.liveSetters.set(node, (p, ctx) => {
                const raw = evaluate(p, ctx)
                const s = sanitize !== null ? sanitize(raw) : raw
                writeX(p, s)
                writeY(p, s)
            })
            return true
        }
        value = base
        if (ParameterTypeChecker.isParameterLinkRelation(value)) {
            const linkedFunc = compileLinkedParameter(value as ParameterLinkRelation, setters.sources)
            setters.liveSetters.set(node, (p, ctx) => {
                const s = linkedFunc(p, ctx)
                writeX(p, s)
                writeY(p, s)
            })
            return true
        }
        setters.onSpawnSetters.push(
            spawnToFields(compileSpawnDraw(value as SpawnNumber, setters, node), xField, yField),
        )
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
 * inside its domain. Each axis steps on its own: one may compose while the
 * other writes its field.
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

    // A live value with nothing below is not clamped: its cap is not even written.
    const declaredMax = valueIsLive ? undefined : scale.maxVelocity
    const clamps = declaredMax !== undefined
    if (declaredMax !== undefined) {
        const max = declaredMax
        setters.onSpawnSetters.push((p) => {
            p.maxScaleVelocityX = max
            p.maxScaleVelocityY = max
        })
    }

    // Looked up here, once: by name, on every particle and step, it cost more than the clamp itself.
    const sanitizeX = particleParameterSanitizer('scaleX')
    const sanitizeY = particleParameterSanitizer('scaleY')
    const valueX = value?.x ?? null
    const valueY = value?.y ?? null

    if (!hasAcceleration) {
        // Nothing changes the velocity within the step, so `u = v` and the value advances by exactly `v·dt`, with
        // the velocity under its cap. Apart from the step below: in one operation with it, this case, the most
        // common, paid for the branches of the others (measured: 7 % on 10 000 particles with a velocity).
        if (clamps) {
            onUpdateSetters.push((p) => {
                const maxX = p.maxScaleVelocityX
                if (maxX >= 0) {
                    if (p.scaleVelocityX > maxX) p.scaleVelocityX = maxX
                    else if (p.scaleVelocityX < -maxX) p.scaleVelocityX = -maxX
                }
                const maxY = p.maxScaleVelocityY
                if (maxY >= 0) {
                    if (p.scaleVelocityY > maxY) p.scaleVelocityY = maxY
                    else if (p.scaleVelocityY < -maxY) p.scaleVelocityY = -maxY
                }
            })
        }
        if (!integrates) return
        if (value === null) {
            onUpdateSetters.push((p, ctx) => {
                const dt = ctx.elapsedSec
                p.scaleX = sanitizeX(p.scaleX + p.scaleVelocityX * dt)
                p.scaleY = sanitizeY(p.scaleY + p.scaleVelocityY * dt)
            })
        } else {
            onUpdateSetters.push((p, ctx) => {
                const dt = ctx.elapsedSec
                p.scaleX =
                    valueX === null
                        ? sanitizeX(p.scaleX + p.scaleVelocityX * dt)
                        : composeScaleAxis(p, ctx, valueX, p.scaleVelocityX * dt, sanitizeX)
                p.scaleY =
                    valueY === null
                        ? sanitizeY(p.scaleY + p.scaleVelocityY * dt)
                        : composeScaleAxis(p, ctx, valueY, p.scaleVelocityY * dt, sanitizeY)
            })
        }
        return
    }

    const velocityX = velocity?.x ?? null
    const velocityY = velocity?.y ?? null
    // The step of rotation (`compileRotation`), written out for each axis.
    if (velocityX === null && velocityY === null && valueX === null && valueY === null) {
        onUpdateSetters.push((p, ctx) => {
            const dt = ctx.elapsedSec
            const maxX = p.maxScaleVelocityX
            if (clamps && maxX >= 0) {
                if (p.scaleVelocityX > maxX) p.scaleVelocityX = maxX
                else if (p.scaleVelocityX < -maxX) p.scaleVelocityX = -maxX
            }
            const startX = p.scaleVelocityX
            p.scaleVelocityX += p.scaleAccelerationX * dt
            if (clamps && maxX >= 0) {
                if (p.scaleVelocityX > maxX) p.scaleVelocityX = maxX
                else if (p.scaleVelocityX < -maxX) p.scaleVelocityX = -maxX
            }
            p.scaleX = sanitizeX(p.scaleX + 0.5 * (startX + p.scaleVelocityX) * dt)
            const maxY = p.maxScaleVelocityY
            if (clamps && maxY >= 0) {
                if (p.scaleVelocityY > maxY) p.scaleVelocityY = maxY
                else if (p.scaleVelocityY < -maxY) p.scaleVelocityY = -maxY
            }
            const startY = p.scaleVelocityY
            p.scaleVelocityY += p.scaleAccelerationY * dt
            if (clamps && maxY >= 0) {
                if (p.scaleVelocityY > maxY) p.scaleVelocityY = maxY
                else if (p.scaleVelocityY < -maxY) p.scaleVelocityY = -maxY
            }
            p.scaleY = sanitizeY(p.scaleY + 0.5 * (startY + p.scaleVelocityY) * dt)
        })
        return
    }

    // A level composes: as the operations before this rule, one for the velocity, one for its cap and one for the
    // value, with `u` handed from the first to the last through this buffer. In fewer, the calls of the stacks
    // were not inlined and boxed their numbers (measured: one to eight boxes per particle and step).
    const start = new Float64Array(2)
    if (velocityX !== null || velocityY !== null) {
        // Nothing is written at birth: the first step starts from the composed velocity before the acceleration,
        // under the cap, which without a stack corrects the accumulator as it does at the end of the step, so a
        // fixed and a Linked velocity step alike. Every later step starts from the one the previous ended with.
        // An operation of its own, for the same reason as above.
        onUpdateSetters.push((p, ctx) => {
            if (p.currentLife !== ctx.elapsedSec) return
            if (velocityX !== null) {
                composeInto(velocityX, p, ctx, start, 0)
                const composed = start[0]
                p.scaleVelocityX = composed
                const max = p.maxScaleVelocityX
                if (clamps && max >= 0) {
                    if (composed > max) p.scaleVelocityX = max
                    else if (composed < -max) p.scaleVelocityX = -max
                    if (velocityX.stackless) p['mem'][velocityX.accumulator] += p.scaleVelocityX - composed
                }
            }
            if (velocityY !== null) {
                composeInto(velocityY, p, ctx, start, 1)
                const composed = start[1]
                p.scaleVelocityY = composed
                const max = p.maxScaleVelocityY
                if (clamps && max >= 0) {
                    if (composed > max) p.scaleVelocityY = max
                    else if (composed < -max) p.scaleVelocityY = -max
                    if (velocityY.stackless) p['mem'][velocityY.accumulator] += p.scaleVelocityY - composed
                }
            }
        })
    }
    onUpdateSetters.push((p, ctx) => {
        const dt = ctx.elapsedSec
        start[0] = p.scaleVelocityX
        if (velocityX === null) {
            if (clamps) {
                const max = p.maxScaleVelocityX
                if (max >= 0) {
                    if (start[0] > max) start[0] = max
                    else if (start[0] < -max) start[0] = -max
                }
            }
            p.scaleVelocityX = start[0] + p.scaleAccelerationX * dt
        } else {
            p['mem'][velocityX.accumulator] += p.scaleAccelerationX * dt
            p.scaleVelocityX = velocityX.compose(p, ctx, p['mem'][velocityX.accumulator])
        }
        start[1] = p.scaleVelocityY
        if (velocityY === null) {
            if (clamps) {
                const max = p.maxScaleVelocityY
                if (max >= 0) {
                    if (start[1] > max) start[1] = max
                    else if (start[1] < -max) start[1] = -max
                }
            }
            p.scaleVelocityY = start[1] + p.scaleAccelerationY * dt
        } else {
            p['mem'][velocityY.accumulator] += p.scaleAccelerationY * dt
            p.scaleVelocityY = velocityY.compose(p, ctx, p['mem'][velocityY.accumulator])
        }
    })
    if (clamps) {
        const correctX = velocityX !== null && velocityX.stackless ? velocityX.accumulator : -1
        const correctY = velocityY !== null && velocityY.stackless ? velocityY.accumulator : -1
        onUpdateSetters.push((p) => {
            const unclampedX = p.scaleVelocityX
            const unclampedY = p.scaleVelocityY
            const maxX = p.maxScaleVelocityX
            if (maxX >= 0) {
                if (unclampedX > maxX) p.scaleVelocityX = maxX
                else if (unclampedX < -maxX) p.scaleVelocityX = -maxX
            }
            const maxY = p.maxScaleVelocityY
            if (maxY >= 0) {
                if (unclampedY > maxY) p.scaleVelocityY = maxY
                else if (unclampedY < -maxY) p.scaleVelocityY = -maxY
            }
            if (correctX !== -1) p['mem'][correctX] += p.scaleVelocityX - unclampedX
            if (correctY !== -1) p['mem'][correctY] += p.scaleVelocityY - unclampedY
        })
    }
    if (value === null) {
        onUpdateSetters.push((p, ctx) => {
            const dt = ctx.elapsedSec
            p.scaleX = sanitizeX(p.scaleX + 0.5 * (start[0] + p.scaleVelocityX) * dt)
            p.scaleY = sanitizeY(p.scaleY + 0.5 * (start[1] + p.scaleVelocityY) * dt)
        })
    } else {
        onUpdateSetters.push((p, ctx) => {
            const dt = ctx.elapsedSec
            const stepX = 0.5 * (start[0] + p.scaleVelocityX) * dt
            const stepY = 0.5 * (start[1] + p.scaleVelocityY) * dt
            p.scaleX =
                valueX === null ? sanitizeX(p.scaleX + stepX) : composeScaleAxis(p, ctx, valueX, stepX, sanitizeX)
            p.scaleY =
                valueY === null ? sanitizeY(p.scaleY + stepY) : composeScaleAxis(p, ctx, valueY, stepY, sanitizeY)
        })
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
    sanitize: (value: number) => number,
): number {
    const accumulator = level.accumulator
    p['mem'][accumulator] += step
    const raw = level.compose(p, ctx, p['mem'][accumulator])
    const value = sanitize(raw)
    if (level.stackless) p['mem'][accumulator] += value - raw
    return value
}
