import type { CompiledParticleParameters, ParticleLayerOptions } from '../../types'
import { clampAbs } from '../../utils'
import { ParameterTypeChecker } from '../ParameterTypeChecker'
import { particleParameterSanitizer } from '../parameterValidation'
import {
    compileNonLinkedSpawnNumber,
    compileScalarLevel,
    compileSpawnNumberToParticleField,
    isDynamicNumber,
} from './modifiers'

/** Alpha: as rotation (`compileRotation`), with the value kept inside [0, 1]. */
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

    if (hasAcceleration) {
        if (velocity === null) {
            onUpdateSetters.push((p, dt) => {
                p.alphaVelocity += p.alphaAcceleration * dt
            })
        } else {
            const { accumulator, compose } = velocity
            onUpdateSetters.push((p, dt, ctx) => {
                p['mem'][accumulator] += p.alphaAcceleration * dt
                p.alphaVelocity = compose(p, ctx, p['mem'][accumulator])
            })
        }
    }

    if (alpha.maxVelocity !== undefined && !valueIsLive) {
        const compiledMax = compileNonLinkedSpawnNumber(alpha.maxVelocity, setters, 'alpha.maxVelocity')
        setters.onSpawnSetters.push((p, ctx) => {
            p.maxAlphaVelocity = typeof compiledMax === 'function' ? compiledMax(ctx.rng, ctx.listState) : compiledMax
        })
        if (velocity !== null && velocity.stackless) {
            const { accumulator } = velocity
            onUpdateSetters.push((p) => {
                const clamped = clampAbs(p.alphaVelocity, p.maxAlphaVelocity)
                p['mem'][accumulator] += clamped - p.alphaVelocity
                p.alphaVelocity = clamped
            })
        } else {
            onUpdateSetters.push((p) => {
                p.alphaVelocity = clampAbs(p.alphaVelocity, p.maxAlphaVelocity)
            })
        }
    }

    if (integrates) {
        const sanitizeAlpha = particleParameterSanitizer('alpha')
        if (value === null) {
            onUpdateSetters.push((p, dt) => {
                p.alpha += p.alphaVelocity * dt
                p.alpha = sanitizeAlpha(p.alpha)
            })
        } else if (value.stackless) {
            const { accumulator, compose } = value
            onUpdateSetters.push((p, dt, ctx) => {
                p['mem'][accumulator] += p.alphaVelocity * dt
                const raw = compose(p, ctx, p['mem'][accumulator])
                const alpha = sanitizeAlpha(raw)
                p['mem'][accumulator] += alpha - raw
                p.alpha = alpha
            })
        } else {
            const { accumulator, compose } = value
            onUpdateSetters.push((p, dt, ctx) => {
                p['mem'][accumulator] += p.alphaVelocity * dt
                p.alpha = sanitizeAlpha(compose(p, ctx, p['mem'][accumulator]))
            })
        }
    }
}
