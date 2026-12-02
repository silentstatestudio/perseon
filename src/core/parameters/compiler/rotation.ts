import type { CompiledParticleParameters, ParticleLayerOptions } from '../../types'
import { ParameterTypeChecker } from '../ParameterTypeChecker'
import { PI_2 } from '../parametersDefinitions'
import {
    compileScalarLevel,
    composeInto,
    compileSpawnDraw,
    compileSpawnNumberToParticleField,
    isDynamicNumber,
    spawnToFields,
} from './modifiers'

/**
 * Rotation: value over velocity over acceleration. Every declared level
 * counts: a Linked or modulated one gives the base the levels below it
 * accumulate on. The rule of the position (`compileKinetics`), without its
 * forces: the step starts under the max velocity, with `u` the velocity at
 * that point; the acceleration adds `a·dt`, the clamp acts, and the value
 * advances by `½·(u + v)·dt`. Under a constant acceleration the value is
 * `v0·t + ½·a·t²` whatever the steps are; once the velocity rests on its cap,
 * `max·t`. Only the step in which the velocity reaches its cap differs
 * between rates, by at most `|a|·dt²/8`. With no acceleration `u = v`, and
 * the value advances by exactly `v·dt`.
 *
 * A Linked or modulated velocity composes over the acceleration
 * (`stack(base + accumulator)`); its `u` is the velocity the previous step
 * ended with, and, in the particle's first step, the composed velocity before
 * the acceleration, under the cap. Without a stack the clamp corrects the
 * accumulator.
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

    // A live value with nothing below is not clamped: its cap is not even drawn.
    const declaredMax = valueIsLive ? undefined : rotation.maxVelocity
    const clamps = declaredMax !== undefined
    if (declaredMax !== undefined) {
        const maxVelocity = compileSpawnDraw(declaredMax, setters, 'rotation.maxVelocity')
        setters.onSpawnSetters.push(spawnToFields(maxVelocity, 'maxRotationVelocity'))
    }

    // Comparisons in place, as the clamp of the kinetics velocity (`clampVelocity`): a helper returning the cap was slower.
    if (!hasAcceleration) {
        // Nothing changes the velocity within the step, so `u = v` and the value advances by exactly `v·dt`, with
        // the velocity under its cap. Apart from the step below: in one operation with it, this case, the most
        // common, paid for the branches of the others (measured: 7 % on 10 000 particles with a rotation velocity).
        if (clamps) {
            onUpdateSetters.push((p) => {
                const max = p.maxRotationVelocity
                if (max >= 0) {
                    if (p.rotationVelocity > max) p.rotationVelocity = max
                    else if (p.rotationVelocity < -max) p.rotationVelocity = -max
                }
            })
        }
        if (!integrates) return
        if (value === null) {
            onUpdateSetters.push((p, ctx) => {
                p.rotation += p.rotationVelocity * ctx.elapsedSec
                if (p.rotation >= PI_2) p.rotation -= PI_2
                else if (p.rotation <= -PI_2) p.rotation += PI_2
            })
        } else {
            // Not wrapped, as a live rotation is not: the stack may need the whole turn.
            const { accumulator, compose } = value
            onUpdateSetters.push((p, ctx) => {
                p['mem'][accumulator] += p.rotationVelocity * ctx.elapsedSec
                p.rotation = compose(p, ctx, p['mem'][accumulator])
            })
        }
        return
    }

    if (velocity === null && value === null) {
        onUpdateSetters.push((p, ctx) => {
            const dt = ctx.elapsedSec
            const max = p.maxRotationVelocity
            // The step starts under the cap: only a birth, or the host, can have put it over.
            if (clamps && max >= 0) {
                if (p.rotationVelocity > max) p.rotationVelocity = max
                else if (p.rotationVelocity < -max) p.rotationVelocity = -max
            }
            const start = p.rotationVelocity
            p.rotationVelocity += p.rotationAcceleration * dt
            if (clamps && max >= 0) {
                if (p.rotationVelocity > max) p.rotationVelocity = max
                else if (p.rotationVelocity < -max) p.rotationVelocity = -max
            }
            p.rotation += 0.5 * (start + p.rotationVelocity) * dt
            if (p.rotation >= PI_2) p.rotation -= PI_2
            else if (p.rotation <= -PI_2) p.rotation += PI_2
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
                const max = p.maxRotationVelocity
                if (max >= 0) {
                    if (p.rotationVelocity > max) p.rotationVelocity = max
                    else if (p.rotationVelocity < -max) p.rotationVelocity = -max
                }
            }
            start[0] = p.rotationVelocity
            p.rotationVelocity += p.rotationAcceleration * ctx.elapsedSec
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
            p.rotationVelocity = composed
            const max = p.maxRotationVelocity
            if (clamps && max >= 0) {
                if (composed > max) p.rotationVelocity = max
                else if (composed < -max) p.rotationVelocity = -max
                if (velocity.stackless) p['mem'][velocity.accumulator] += p.rotationVelocity - composed
            }
        })
        const { accumulator, compose } = velocity
        onUpdateSetters.push((p, ctx) => {
            start[0] = p.rotationVelocity
            p['mem'][accumulator] += p.rotationAcceleration * ctx.elapsedSec
            p.rotationVelocity = compose(p, ctx, p['mem'][accumulator])
        })
    }
    if (clamps) {
        const correct = velocity !== null && velocity.stackless ? velocity.accumulator : -1
        onUpdateSetters.push((p) => {
            const max = p.maxRotationVelocity
            if (max >= 0) {
                const unclamped = p.rotationVelocity
                if (unclamped > max) p.rotationVelocity = max
                else if (unclamped < -max) p.rotationVelocity = -max
                if (correct !== -1) p['mem'][correct] += p.rotationVelocity - unclamped
            }
        })
    }
    if (value === null) {
        onUpdateSetters.push((p, ctx) => {
            p.rotation += 0.5 * (start[0] + p.rotationVelocity) * ctx.elapsedSec
            if (p.rotation >= PI_2) p.rotation -= PI_2
            else if (p.rotation <= -PI_2) p.rotation += PI_2
        })
    } else {
        // Not wrapped, as a live rotation is not: the stack may need the whole turn.
        const { accumulator, compose } = value
        onUpdateSetters.push((p, ctx) => {
            p['mem'][accumulator] += 0.5 * (start[0] + p.rotationVelocity) * ctx.elapsedSec
            p.rotation = compose(p, ctx, p['mem'][accumulator])
        })
    }
}
