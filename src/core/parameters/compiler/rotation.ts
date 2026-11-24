import type { CompiledParticleParameters, ParticleLayerOptions } from '../../types'
import { clampAbs } from '../../utils'
import { ParameterTypeChecker } from '../ParameterTypeChecker'
import { PI_2 } from '../parametersDefinitions'
import {
    compileNonLinkedSpawnNumber,
    compileScalarLevel,
    compileSpawnNumberToParticleField,
    isDynamicNumber,
} from './modifiers'

/**
 * Rotation: value over velocity over acceleration. Every
 * declared level counts: a Linked or modulated one gives the base the levels
 * below it accumulate on. The integration is semi-implicit:
 * `a → v`, max velocity, `v → x`.
 */
export function compileRotation(options: ParticleLayerOptions, setters: CompiledParticleParameters) {
    const rotation = options.rotation
    if (!rotation || !ParameterTypeChecker.isObject(rotation)) return

    const { onUpdateSetters } = setters
    const hasVelocity = rotation.velocity !== undefined
    const hasAcceleration = rotation.acceleration !== undefined
    const integrates = hasVelocity || hasAcceleration

    const value =
        rotation.value !== undefined
            ? compileScalarLevel(rotation.value, 'rotation', 'rotation.value', integrates, setters)
            : null
    // Live with nothing below: phase B writes it, and there is nothing to clamp or integrate.
    const valueIsLive = !integrates && rotation.value !== undefined && isDynamicNumber(rotation.value)
    const velocity =
        rotation.velocity !== undefined
            ? compileScalarLevel(rotation.velocity, 'rotationVelocity', 'rotation.velocity', hasAcceleration, setters)
            : null
    if (rotation.acceleration !== undefined) {
        compileSpawnNumberToParticleField(
            rotation.acceleration,
            'rotationAcceleration',
            'rotation.acceleration',
            setters,
        )
    }

    if (hasAcceleration) {
        if (velocity === null) {
            onUpdateSetters.push((p, dt) => {
                p.rotationVelocity += p.rotationAcceleration * dt
            })
        } else {
            const { accumulator, compose } = velocity
            onUpdateSetters.push((p, dt, ctx) => {
                p['mem'][accumulator] += p.rotationAcceleration * dt
                p.rotationVelocity = compose(p, ctx, p['mem'][accumulator])
            })
        }
    }

    if (rotation.maxVelocity !== undefined && !valueIsLive) {
        const compiledMax = compileNonLinkedSpawnNumber(rotation.maxVelocity, setters, 'rotation.maxVelocity')
        setters.onSpawnSetters.push((p, ctx) => {
            p.maxRotationVelocity =
                typeof compiledMax === 'function' ? compiledMax(ctx.rng, ctx.listState) : compiledMax
        })
        if (velocity !== null && velocity.stackless) {
            const { accumulator } = velocity
            onUpdateSetters.push((p) => {
                const clamped = clampAbs(p.rotationVelocity, p.maxRotationVelocity)
                p['mem'][accumulator] += clamped - p.rotationVelocity
                p.rotationVelocity = clamped
            })
        } else {
            onUpdateSetters.push((p) => {
                p.rotationVelocity = clampAbs(p.rotationVelocity, p.maxRotationVelocity)
            })
        }
    }

    if (integrates) {
        if (value === null) {
            onUpdateSetters.push((p, dt) => {
                p.rotation += p.rotationVelocity * dt
                if (p.rotation >= PI_2) p.rotation -= PI_2
                else if (p.rotation <= -PI_2) p.rotation += PI_2
            })
        } else {
            // Not wrapped, as a live rotation is not: the stack may need the whole turn.
            const { accumulator, compose } = value
            onUpdateSetters.push((p, dt, ctx) => {
                p['mem'][accumulator] += p.rotationVelocity * dt
                p.rotation = compose(p, ctx, p['mem'][accumulator])
            })
        }
    }
}
