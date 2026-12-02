import type { CompiledParticleParameters, ParticleLayerOptions } from '../../types'
import { ParameterTypeChecker } from '../ParameterTypeChecker'
import { particleParameterSanitizer } from '../parameterValidation'
import {
    compileScalarLevel,
    composeInto,
    compileSpawnDraw,
    compileSpawnNumberToParticleField,
    isDynamicNumber,
    spawnToFields,
} from './modifiers'

/**
 * Alpha: as rotation (`compileRotation`), with the value kept inside [0, 1]. Without a stack on the value,
 * the clamp to [0, 1] corrects its accumulator.
 */
export function compileAlpha(options: ParticleLayerOptions, setters: CompiledParticleParameters) {
    const alpha = options.alpha
    if (!alpha || !ParameterTypeChecker.isObject(alpha)) return

    const { onUpdateSetters } = setters
    const hasVelocity = alpha.velocity !== undefined
    const hasAcceleration = alpha.acceleration !== undefined
    const integrates = hasVelocity || hasAcceleration

    const value =
        alpha.value !== undefined ? compileScalarLevel(alpha.value, 'alpha', 'alpha.value', integrates, setters) : null
    const valueIsLive = !integrates && alpha.value !== undefined && isDynamicNumber(alpha.value)
    const velocity =
        alpha.velocity !== undefined
            ? compileScalarLevel(alpha.velocity, 'alphaVelocity', 'alpha.velocity', hasAcceleration, setters)
            : null
    if (alpha.acceleration !== undefined) {
        compileSpawnNumberToParticleField(alpha.acceleration, 'alphaAcceleration', 'alpha.acceleration', setters)
    }

    // A live value with nothing below is not clamped: its cap is not even drawn.
    const declaredMax = valueIsLive ? undefined : alpha.maxVelocity
    const clamps = declaredMax !== undefined
    if (declaredMax !== undefined) {
        const maxVelocity = compileSpawnDraw(declaredMax, setters, 'alpha.maxVelocity')
        setters.onSpawnSetters.push(spawnToFields(maxVelocity, 'maxAlphaVelocity'))
    }

    if (!hasAcceleration) {
        // Nothing changes the velocity within the step, so `u = v` and the value advances by exactly `v·dt`, with
        // the velocity under its cap. Apart from the step below: in one operation with it, this case, the most
        // common, paid for the branches of the others (measured: 7 % on 10 000 particles with a velocity).
        if (clamps) {
            onUpdateSetters.push((p) => {
                const max = p.maxAlphaVelocity
                if (max >= 0) {
                    if (p.alphaVelocity > max) p.alphaVelocity = max
                    else if (p.alphaVelocity < -max) p.alphaVelocity = -max
                }
            })
        }
        if (!integrates) return
        const sanitize = particleParameterSanitizer('alpha')
        if (value === null) {
            onUpdateSetters.push((p, ctx) => {
                p.alpha = sanitize(p.alpha + p.alphaVelocity * ctx.elapsedSec)
            })
        } else {
            const { accumulator, compose, stackless } = value
            onUpdateSetters.push((p, ctx) => {
                const mem = p['mem']
                mem[accumulator] += p.alphaVelocity * ctx.elapsedSec
                const raw = compose(p, ctx, mem[accumulator])
                const alpha = sanitize(raw)
                if (stackless) mem[accumulator] += alpha - raw
                p.alpha = alpha
            })
        }
        return
    }

    const sanitizeAlpha = particleParameterSanitizer('alpha')
    // The step of rotation (`compileRotation`), written out for alpha's fields.
    if (velocity === null && value === null) {
        onUpdateSetters.push((p, ctx) => {
            const dt = ctx.elapsedSec
            const max = p.maxAlphaVelocity
            if (clamps && max >= 0) {
                if (p.alphaVelocity > max) p.alphaVelocity = max
                else if (p.alphaVelocity < -max) p.alphaVelocity = -max
            }
            const start = p.alphaVelocity
            p.alphaVelocity += p.alphaAcceleration * dt
            if (clamps && max >= 0) {
                if (p.alphaVelocity > max) p.alphaVelocity = max
                else if (p.alphaVelocity < -max) p.alphaVelocity = -max
            }
            p.alpha = sanitizeAlpha(p.alpha + 0.5 * (start + p.alphaVelocity) * dt)
        })
        return
    }

    // A level composes: as the operations before this rule, one for the velocity, one for its cap and one for the
    // value, with `u` handed from the first to the last through this buffer. In fewer, the calls of the stacks
    // were not inlined and boxed their numbers (measured: one to eight boxes per particle and step).
    const start = new Float64Array(1)
    if (velocity === null) {
        onUpdateSetters.push((p, ctx) => {
            // The step starts under the cap: only a birth, or the host, can have put it over.
            if (clamps) {
                const max = p.maxAlphaVelocity
                if (max >= 0) {
                    if (p.alphaVelocity > max) p.alphaVelocity = max
                    else if (p.alphaVelocity < -max) p.alphaVelocity = -max
                }
            }
            start[0] = p.alphaVelocity
            p.alphaVelocity += p.alphaAcceleration * ctx.elapsedSec
        })
    } else {
        // Nothing is written at birth: the first step starts from the composed velocity before the acceleration,
        // under the cap, which without a stack corrects the accumulator as it does at the end of the step, so a
        // fixed and a Linked velocity step alike. Every later step starts from the one the previous ended with.
        // An operation of its own, for the same reason as above.
        onUpdateSetters.push((p, ctx) => {
            if (p.currentLife !== ctx.elapsedSec) return
            composeInto(velocity, p, ctx, start, 0)
            const composed = start[0]
            p.alphaVelocity = composed
            const max = p.maxAlphaVelocity
            if (clamps && max >= 0) {
                if (composed > max) p.alphaVelocity = max
                else if (composed < -max) p.alphaVelocity = -max
                if (velocity.stackless) p['mem'][velocity.accumulator] += p.alphaVelocity - composed
            }
        })
        const { accumulator, compose } = velocity
        onUpdateSetters.push((p, ctx) => {
            start[0] = p.alphaVelocity
            p['mem'][accumulator] += p.alphaAcceleration * ctx.elapsedSec
            p.alphaVelocity = compose(p, ctx, p['mem'][accumulator])
        })
    }
    if (clamps) {
        const correct = velocity !== null && velocity.stackless ? velocity.accumulator : -1
        onUpdateSetters.push((p) => {
            const max = p.maxAlphaVelocity
            if (max >= 0) {
                const unclamped = p.alphaVelocity
                if (unclamped > max) p.alphaVelocity = max
                else if (unclamped < -max) p.alphaVelocity = -max
                if (correct !== -1) p['mem'][correct] += p.alphaVelocity - unclamped
            }
        })
    }
    if (value === null) {
        onUpdateSetters.push((p, ctx) => {
            p.alpha = sanitizeAlpha(p.alpha + 0.5 * (start[0] + p.alphaVelocity) * ctx.elapsedSec)
        })
    } else if (value.stackless) {
        const { accumulator, compose } = value
        onUpdateSetters.push((p, ctx) => {
            p['mem'][accumulator] += 0.5 * (start[0] + p.alphaVelocity) * ctx.elapsedSec
            const raw = compose(p, ctx, p['mem'][accumulator])
            const alpha = sanitizeAlpha(raw)
            p['mem'][accumulator] += alpha - raw
            p.alpha = alpha
        })
    } else {
        const { accumulator, compose } = value
        onUpdateSetters.push((p, ctx) => {
            p['mem'][accumulator] += 0.5 * (start[0] + p.alphaVelocity) * ctx.elapsedSec
            p.alpha = sanitizeAlpha(compose(p, ctx, p['mem'][accumulator]))
        })
    }
}
